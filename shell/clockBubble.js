// SPDX-License-Identifier: GPL-3.0-or-later
// The clock bubble: shows the clock enlarged after the pointer rests on it. `new ClockBubble().build(side)` makes it;
// destroy() puts everything back, also after a build() that threw halfway (it returns undefined; extension.js uses that
// to clear its slot). Private internals touched: docs/INTERNALS.md.
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {makePopup} from './actors.js';

const HOVER_DELAY_MS = 1500;  // pointer must rest on the clock this long before the bubble shows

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
