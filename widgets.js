// SPDX-License-Identifier: GPL-3.0-or-later
// Two optional add-ons for One Bar.
//   OverflowTray: moves third-party indicators out of the panel's right box into a popup behind an
//                 arrow button; Shell-owned indicators (BUILT_INS) always stay in the bar.
//   ClockBubble:  shows the clock enlarged after the pointer rests on it.
// `new X().build(side)` makes either; destroy() puts everything back, also after a build() that threw halfway (it
// returns undefined; extension.js uses that to clear its slot). `reparent` is also used by extension.js.
//
// Private GNOME Shell internals touched: Main.panel._rightBox (indicators are moved in and out of it),
// statusArea[*].container (to identify them; null entries are skipped; the arrow goes before quick settings' container,
// or first if another extension moved that out of the right box), statusArea.dateMenu._clockDisplay (the text we mirror).
// BoxPointer is used as a plain non-modal popup; setSide() closes an open one (the bar moved under it).
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const HOVER_DELAY_MS = 1500;  // pointer must rest on the clock this long before the bubble shows
// Symbolic arrow per bar side, indexed by St.Side (TOP, RIGHT, BOTTOM, LEFT).
const ARROW_ICONS = ['pan-down-symbolic', 'pan-start-symbolic', 'pan-up-symbolic', 'pan-end-symbolic'];
// Shell-owned indicators that stay in the bar (privacy and accessibility indicators must stay visible).
const BUILT_INS = ['activities', 'quickSettings', 'dateMenu', 'a11y', 'keyboard',
    'dwellClick', 'screenRecording', 'screenSharing'];

// Move `actor` to `parent` at `index` (-1 appends), detaching it from its old parent first.
export function reparent(actor, parent, index = -1) {
    actor.get_parent()?.remove_child(actor);
    parent.insert_child_at_index(actor, index);
}

// A non-modal BoxPointer chrome with `child` as its content, hidden until opened.
function makePopup(side, child) {
    const popup = new BoxPointer.BoxPointer(side, {style_class: 'popup-menu-content', child});
    popup.add_style_class_name('popup-menu-boxpointer');
    Main.layoutManager.addChrome(popup);
    popup.hide();
    return popup;
}

export class OverflowTray {
    build(side) {
        this._content = new St.BoxLayout();
        this._popup = makePopup(side, this._content);
        this._icon = new St.Icon({icon_name: ARROW_ICONS[side], style_class: 'system-status-icon'});
        this._button = new St.Button({style_class: 'panel-button', child: this._icon,
            can_focus: true, track_hover: true});
        this._button.connect('clicked', () => this._toggle());
        // Before quick settings, unless another extension moved it out of the right box (then first: a null sibling).
        const qs = Main.panel.statusArea.quickSettings.container;
        Main.panel._rightBox.insert_child_below(this._button, qs.get_parent() === Main.panel._rightBox ? qs : null);

        this._content.connectObject('child-added', () => this._syncVisibility(),
            'child-removed', () => this._syncVisibility(), this);
        Main.panel._rightBox.connectObject('child-added', () => this._queueSweep(), this);
        Main.overview.connectObject('showing', () => this._popup.close(BoxPointer.PopupAnimation.NONE), this);
        this.setSide(side);
        this._sweep();
        return this;
    }

    get isOpen() {
        return this._popup.visible;
    }

    setSide(side) {
        this._popup.close(BoxPointer.PopupAnimation.NONE);   // the bar moved or changed: an open popup would stay behind
        this._icon.icon_name = ARROW_ICONS[side];
        this._popup.updateArrowSide(side);
        // Stack the tray's contents the way the bar runs.
        this._content.orientation = side === St.Side.LEFT || side === St.Side.RIGHT
            ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL;
    }

    destroy() {
        Main.panel._rightBox.disconnectObject(this);
        Main.overview.disconnectObject(this);
        this._sweepSource && GLib.Source.remove(this._sweepSource);
        this._sweepSource = null;
        // Index 0 in reverse keeps the original order.
        for (const c of this._content?.get_children().reverse() ?? [])
            reparent(c, Main.panel._rightBox, 0);
        this._popup?.destroy();
        this._button?.destroy();
    }

    _toggle() {
        this._popup.setPosition(this._button, 0.5);
        if (this.isOpen)
            this._popup.close(BoxPointer.PopupAnimation.FULL);
        else
            this._popup.open(BoxPointer.PopupAnimation.FULL);
    }

    // The arrow button is shown only while the tray holds something.
    _syncVisibility() {
        const empty = this._content.get_n_children() === 0;
        this._button.visible = !empty;
        if (empty)
            this._popup.close(BoxPointer.PopupAnimation.NONE);
    }

    // Deferred: child-added fires mid-insertion, so don't reparent from inside it.
    _queueSweep() {
        this._sweepSource ||= GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._sweepSource = null;
            this._sweep();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Move every non-built-in indicator from the bar into the popup, in bar order. destroy() walks the
    // popup backwards inserting each at index 0, which restores the original order.
    _sweep() {
        const areas = Object.entries(Main.panel.statusArea);
        for (const child of Main.panel._rightBox.get_children()) {
            // The statusArea role owning this child; children outside statusArea (our arrow) have none.
            // (An extension may leave a null in statusArea.)
            const [role] = areas.find(([, a]) => a?.container === child) ?? [];
            if (role && !BUILT_INS.includes(role))
                reparent(child, this._content);
        }
        this._syncVisibility();
    }
}

export class ClockBubble {
    build(side) {
        this._dateMenu = Main.panel.statusArea.dateMenu;
        this._label = new St.Label({style_class: 'one-bar-clock-bubble'});
        // Mirror the panel clock's text for the bubble's whole life (the binding goes with the label).
        this._dateMenu._clockDisplay.bind_property('text', this._label, 'text',
            GObject.BindingFlags.SYNC_CREATE);
        this._popup = makePopup(side, this._label);
        this._dateMenu.connectObject('notify::hover', () => this._restartHoverTimer(), this);
        this._dateMenu.menu.connectObject('open-state-changed', () => this._restartHoverTimer(), this);
        return this;
    }

    setSide(side) {
        this._popup.close(BoxPointer.PopupAnimation.NONE);   // as in OverflowTray.setSide
        this._popup.updateArrowSide(side);
    }

    destroy() {
        this._dateMenu?.disconnectObject(this);
        this._dateMenu?.menu.disconnectObject(this);
        this._cancelTimer();
        this._popup?.destroy();
    }

    _cancelTimer() {
        this._showTimer && GLib.Source.remove(this._showTimer);
        this._showTimer = null;
    }

    // Hide the bubble, then (re)start the hover timer if the pointer is still on a closed clock.
    _restartHoverTimer() {
        this._cancelTimer();
        this._popup.close(BoxPointer.PopupAnimation.NONE);
        if (!this._dateMenu.hover || this._dateMenu.menu.isOpen)
            return;
        this._showTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_DELAY_MS, () => {
            this._showTimer = null;
            this._popup.setPosition(this._dateMenu, 0.5);
            this._popup.open(BoxPointer.PopupAnimation.FULL);
            return GLib.SOURCE_REMOVE;
        });
    }
}
