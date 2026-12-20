// SPDX-License-Identifier: GPL-3.0-or-later
// The bar: the one actor that replaces the panel and the dock, and the Shell parts it moves into itself.
// What it changes in the Shell and which private internals it uses: docs/INTERNALS.md.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {reparent, uiScale} from './actors.js';
import {AutoHide} from './autoHide.js';
import {Clock} from './clock.js';
import {ClockBubble} from './clockBubble.js';
import {Colors} from './colors.js';
import {OverviewDashHider, OwnDash} from './dash.js';
import {DashPatches} from './dashPatches.js';
import {ColorPicker} from './colorPicker.js';
import {OverflowTray} from './overflowTray.js';
import {EdgeResize} from './edgeResize.js';
import {EDGES, Placement, Thickness} from './placement.js';
import {QuickSettingsTweaks} from './quickSettingsTweaks.js';
import {SettingsMenu} from './settingsMenu.js';
import {StatusAreaTweaks} from './statusAreaTweaks.js';
import {UndoStack} from './undoStack.js';

export class Bar {
    constructor({settings, path}) {
        this._settings = settings;
        this._undo = new UndoStack(this);
        this._thickness = new Thickness(settings, () => this._apply());
        // (Also _ownDash and _settingsMenu: an undo of a change that never ran must not hit the objects of an earlier build.)
        this._ownDash = this._settingsMenu = this._tray = this._bubble = this._autoHide = this._edgeResize = this._clock = this._colors = this._statusArea = this._quickSettings = null;
        this._colorPicker = new ColorPicker(path);
        this._placement = new Placement();   // no edge until _apply() finds a monitor
    }

    build() {
        const panel = Main.panel, ctx = St.ThemeContext.get_for_stage(global.stage);
        const settings = this._settings;
        this._boxes = [panel._leftBox, panel._centerBox, panel._rightBox];
        this._bar = new St.BoxLayout({name: 'panel', reactive: true, track_hover: true});

        // The bar goes first so that its destroy() is the last undo; the panel's boxes are moved in
        // after it and moved back before.
        this._undo.do(() => Main.layoutManager.addChrome(this._bar), () => this._bar.destroy());
        // (?.: undefined when the constructor threw; it has rolled itself back.)
        this._undo.do(() => (this._ownDash = new OwnDash({placement: this._placement})), () => this._ownDash?.destroy());
        // Tab moves inside the bar. The stock Dash makes itself a focus group too (dash.js, Ctrl+Alt+Tab): Tab would never leave it.
        this._undo.do(() => (global.focus_manager.add_group(this._bar), global.focus_manager.remove_group(this._ownDash.actor)),
            () => global.focus_manager.remove_group(this._bar));
        // The emptied panelBox must reserve nothing: while it is hidden (fullscreen) it keeps its old height, and the stock
        // code goes on making a strut of it. It still follows fullscreen (the notification banners follow its visibility).
        // (Untracking an untracked actor does nothing, so the undo also works when the change never ran or stopped halfway.)
        const {layoutManager: lm} = Main, {panelBox} = lm, track = struts => (lm.untrackChrome(panelBox),
            lm.trackChrome(panelBox, {affectsStruts: struts, trackFullscreen: true}));
        this._undo.do(() => track(false), () => track(true));
        this._undo.do(() => panelBox.remove_child(panel), () => {
            reparent(panel, panelBox, 0);   // (also when the removal never ran)
            // After a failed enable() panelBox is not reallocated (same frame), so the stock code would not resize the corners.
            lm.hotCorners.forEach(c => c?.setBarrierSize(panelBox.height));
        });
        // Activities (in the left box), then Show Apps (taken out of the dash; it dies with the bar), then the icons.
        // Each panel box sits in a wrapper of ours that never expands: the stock boxes' expand flags are computed from their
        // children (and change when an indicator's expanding child shows or hides), so a box could take the bar's free room.
        // A flag given to the constructor, even false, is not computed.
        const wraps = this._wraps = this._boxes.map(() => new St.BoxLayout({x_expand: false, y_expand: false}));
        this._undo.do(() => (this._boxes.forEach((b, i) => reparent(b, wraps[i])),
                [wraps[0], this._ownDash.showAppsIcon, this._ownDash.actor, wraps[1], wraps[2]].forEach(a => reparent(a, this._bar))),
            () => this._boxes.forEach(b => reparent(b, panel)));   // (the wrappers die with the bar)
        this._undo.do(() => (this._hider = new OverviewDashHider()), () => this._hider?.destroy());
        // Ctrl+Alt+Tab "Top Bar" should focus our bar, not the off-stage panel.
        const tabItem = Main.ctrlAltTabManager._items.find(i => i.root === panel) ?? {};
        // (popup() lists only items whose proxy is mapped, so the proxy follows too.)
        this._undo.do(() => (tabItem.root = tabItem.proxy = this._bar), () => (tabItem.root = tabItem.proxy = panel));

        // Stock app icon menus, but opening away from the bar; labels beside the bar; icons sized to the thickness.
        // (?.: undefined when the constructor threw; it has rolled itself back.)
        this._undo.do(() => (this._dashPatches = new DashPatches({dash: this._ownDash.actor, bar: this._bar, placement: this._placement,
            sizeSeparator: () => this._ownDash.sizeSeparator(), placeLabel: item => this._ownDash.placeLabel(item)})),
        () => this._dashPatches?.destroy());

        // Registered before the signal handlers and the _apply undo, so it runs after both: anything they
        // arm (undoing the tray can change key focus) is cleared here.
        this._undo.do(() => (this._autoHide = new AutoHide({settings, bar: this._bar, placement: this._placement,
            holds: () => Boolean(this._tray?.isOpen || this._edgeResize.isDragging)})), () => this._autoHide?.destroy());
        this._undo.add(() => this._colorPicker.destroy());
        // (Registered before the signals, so it runs after them: it undoes the paint of _setOrientation(false) too.)
        this._undo.do(() => (this._colors = new Colors({settings, bar: this._bar, dash: this._ownDash.actor, placement: this._placement,
            thickness: this._thickness})), () => this._colors?.destroy());
        // (?.: undefined when the constructor threw; it has rolled itself back.)
        this._undo.do(() => (this._settingsMenu = new SettingsMenu({settings, bar: this._bar, thickness: this._thickness,
            colorPicker: this._colorPicker, colors: this._colors})), () => this._settingsMenu?.destroy());
        // (The window group is hidden by the overview and the lock screen.)
        this._undo.on(global.display, 'in-fullscreen-changed', () => this._hideUnderFullscreen());
        this._undo.on(global.window_group, 'notify::visible', () => this._hideUnderFullscreen());
        // A drag's cover has the old stage size; an open menu would stay on the old monitor.
        this._undo.on(Main.layoutManager, 'monitors-changed',
            () => (this._edgeResize.endDrag(), this._settingsMenu.close(), this._settingsMenu.fillMonitors(), this._apply()));
        // The stock hot corners size their barriers from panelBox, which is empty now (0 px = dead corner).
        // (_apply() resizes them too.)
        this._undo.on(panelBox, 'notify::allocation', () => this._sizeCorners());
        this._undo.on(Main.layoutManager, 'hot-corners-changed', () => this._sizeCorners());
        // 'changed' (not notify::scale-factor, which comes before the restyle): the clock is measured with the new font.
        this._undo.on(ctx, 'changed', () => this._apply());
        this._undo.do(() => (this._statusArea = new StatusAreaTweaks({boxes: this._boxes, placement: this._placement})),
            () => this._statusArea?.destroy());
        this._undo.on(this._bar, 'key-press-event', (_bar, e) => {
            if (e.get_key_symbol() !== Clutter.KEY_Escape)
                return Clutter.EVENT_PROPAGATE;
            global.display.focus_default_window(e.get_time());   // Escape hands focus back to the window, as the stock panel does
            return Clutter.EVENT_STOP;
        });
        this._undo.do(() => (this._edgeResize = new EdgeResize({bar: this._bar, placement: this._placement,
            thickness: this._thickness, onRightClick: fraction => this._settingsMenu.toggleAt(fraction)})),
        () => this._edgeResize?.destroy());
        // A grab (modal dialog, menu) opened mid edge-drag takes the release: end the drag then.
        this._undo.on(global.stage, 'notify::key-focus', () => (this._edgeResize.endDragIfModal(), this._autoHide.schedule()));
        this._undo.on(settings, 'changed', () => this._apply(),
            'changed::auto-hide', () => this._autoHide.schedule());
        this._undo.do(() => (this._quickSettings = new QuickSettingsTweaks({placement: this._placement})),
            () => this._quickSettings?.destroy());

        // The undos go first: _apply() may throw halfway, after it created the tray. One undo per step, so one that
        // throws does not skip the others; popped last first: _endDrag, tray, bubble, orientation (_setOrientation(false) also
        // puts back the stock clock text and indicator alignments), popup sides, and the stock clock's ellipsize and wrap
        // mode (_setOrientation(false) leaves a horizontal clock ellipsized).
        // (destroy() returns undefined, so the slot is cleared.)
        // (?.: undefined when the constructor threw; it has rolled itself back.)
        // The Clock captures the stock ellipsize and wrap mode before the first _apply() changes them, and puts them back last.
        this._undo.do(() => (this._clock = new Clock({bar: this._bar, placement: this._placement})), () => this._clock?.destroy());
        // (No closing of the open panel menu before the popup sides are reset: a menu still fading out can be allocated once more
        // at the old edge and keep a flipped _arrowSide, but that is on a closed menu and its next open() recomputes it.)
        this._undo.add(() => this._statusArea.setPopupSides(St.Side.TOP));
        this._undo.add(() => this._setOrientation(false));
        this._undo.add(() => (this._bubble = this._bubble?.destroy()));
        this._undo.add(() => (this._tray = this._tray?.destroy()));
        this._undo.add(() => this._edgeResize.endDrag());
        this._apply();
        this._autoHide.schedule();
    }

    destroy() {
        // A failing undo must not keep the stock panel from coming back (UndoStack.run() goes on past it).
        this._undo.run();
        // Nothing that is destroyed or disconnected may stay reachable.
        this._undo = this._settings = this._bar = this._boxes = this._wraps = this._ownDash = this._hider = this._settingsMenu = this._tray =
            this._bubble = this._autoHide = this._edgeResize = this._clock = this._colors = this._statusArea = this._quickSettings = this._colorPicker = this._dashPatches =
            this._placement = this._thickness = null;
    }

    // Everything that depends on settings; idempotent, so it runs on every change.
    _apply() {
        const settings = this._settings, bar = this._bar;
        const position = settings.get_string('position'), [dx, dy] = EDGES[position];
        const side = St.Side[position.toUpperCase()];
        // The monitor the bar lives on: the one whose connector the `monitor` setting names, else the primary.
        const lm = Main.layoutManager, connector = settings.get_string('monitor');
        const monitor = this._placement.monitor = lm.monitors[global.backend.get_monitor_manager().get_monitor_for_connector(connector)] ?? lm.primaryMonitor;
        if (!monitor)
            return;   // monitors-changed with no monitor left
        const thickPx = this._thickness.logical * uiScale();   // physical px
        this._placement.thicknessPx = thickPx;
        this._sizeCorners();
        const vertical = dx !== 0, [w, h] = vertical ? [thickPx, monitor.height] : [monitor.width, thickPx];
        const sideChanged = side !== this._placement.side;
        if (sideChanged)
            this._settingsMenu.close();   // the open menu is anchored to the old edge
        this._placement.side = side;
        this._placement.edgeDir = [dx, dy];   // unit vector toward the bar's edge; [0] !== 0 means a vertical bar

        bar.set_position(dx > 0 ? monitor.x + monitor.width - w : monitor.x,
            dy > 0 ? monitor.y + monitor.height - h : monitor.y);
        bar.set_size(w, h);
        // Reserve screen space (struts) only while auto-hide is off.
        Main.layoutManager.untrackChrome(bar);
        Main.layoutManager.trackChrome(bar, {affectsStruts: !settings.get_boolean('auto-hide')});
        this._hideUnderFullscreen();
        this._autoHide.slide(sideChanged);   // a position change jumps instead of sliding across the screen
        this._setOrientation(vertical);
        this._statusArea.setPopupSides(side);
        this._settingsMenu.update({position, connector, side});

        // Optional widgets: create or destroy to match their setting, then tell them the current side.
        // (destroy() returns undefined, which clears the slot.)
        for (const [key, prop, Widget] of [
            ['overflow-tray', '_tray', OverflowTray],
            ['clock-bubble', '_bubble', ClockBubble],
        ]) {
            if (settings.get_boolean(key) !== !!this[prop])
                // (Stored before it is built: a build() that throws halfway leaves it to the undo's destroy().)
                this[prop] ? (this[prop] = this[prop].destroy()) : (this[prop] = new Widget()).build(side);
            this[prop]?.setSide(side);
        }
    }

    // Hidden under a fullscreen window on the bar's own monitor, as the stock panel is (not for the overview or the lock screen,
    // which hide the window group). Not by trackChrome(), which looks the monitor up from where the bar lies.
    _hideUnderFullscreen() {
        this._bar.visible = !(global.window_group.visible && this._placement.monitor?.inFullscreen);
    }

    // The stock hot corners size their barriers from panelBox, which is empty: use the bar thickness.
    _sizeCorners() {
        Main.layoutManager.hotCorners.forEach(c => c?.setBarrierSize(this._placement.thicknessPx));
    }

    _setOrientation(vertical) {
        const o = vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL;
        for (const a of [this._bar, ...this._boxes, ...this._wraps, ...this._ownDash.orientables,
            Main.panel.statusArea.activities?.get_first_child()])
            a && (a.orientation = o);   // another extension may have destroyed Activities
        this._clock.setOrientation(o);
        this._quickSettings.setOrientation(o);
        const wasVertical = this._placement.isVertical;
        this._placement.isVertical = vertical;   // what is applied now (edgeDir[0] is what the position setting asks for; _apply() brings them together)
        this._quickSettings.alignBattery();
        this._colors.paint();   // (the font size first: the clock is measured with it)
        this._clock.fit();
        (vertical || wasVertical) && this._statusArea.centreIndicators(vertical);   // (a horizontal bar that never was vertical leaves them alone)
        this._ownDash.setVertical(vertical);
    }
}
