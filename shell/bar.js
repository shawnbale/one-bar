// SPDX-License-Identifier: GPL-3.0-or-later
// The bar: the one actor that replaces the panel and the dock. It moves the panel's boxes and the dash into itself,
// makes the modules that care for the parts, and applies the settings. What it changes in the Shell and which private
// internals it uses: docs/INTERNALS.md.
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {reparent, uiScale} from './actors.js';
import {AutoHide} from './autoHide.js';
import {Clock} from './clock.js';
import {ClockBubble} from './clockBubble.js';
import {ColorPicker} from './colorPicker.js';
import {Colors} from './colors.js';
import {OverviewDashHider, OwnDash} from './dash.js';
import {DashPatches} from './dashPatches.js';
import {EdgeResize} from './edgeResize.js';
import {OverflowTray} from './overflowTray.js';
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
        this._placement = new Placement();   // no edge until _apply() finds a monitor
        this._colorPicker = new ColorPicker(path);
        // Every part starts null: an undo of a change that never ran must not find the part of an earlier build.
        const parts = ['_ownDash', '_hider', '_dashPatches', '_autoHide', '_colors', '_settingsMenu', '_statusArea',
            '_edgeResize', '_quickSettings', '_clock', '_tray', '_bubble'];
        for (const part of parts)
            this[part] = null;
    }

    // Every change is registered with its undo (UndoStack) before it runs, so destroy() puts the stock shell back from
    // wherever build() stopped. The undos run last first; the order below is the order that matters.
    build() {
        this.actor = new St.BoxLayout({name: 'panel', reactive: true, track_hover: true});
        this._boxes = [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox];
        this._moveIn();
        this._makeParts();
        this._connectShell();
        this._undo.do(() => (this._quickSettings = new QuickSettingsTweaks({placement: this._placement})),
            () => this._quickSettings?.destroy());
        // The Clock reads the stock clock's text mode before the first _apply() changes it, and puts it back last.
        this._undo.do(() => (this._clock = new Clock({bar: this.actor, placement: this._placement})),
            () => this._clock?.destroy());
        this._registerFinalUndos();
        this._apply();
        this._autoHide.schedule();
    }

    destroy() {
        // A failing undo must not keep the stock panel from coming back (UndoStack.run() goes on past it).
        this._undo.run();
        // Nothing that is destroyed or disconnected may stay reachable.
        for (const key of Object.keys(this))
            this[key] = null;
    }

    // The bar goes first, so that its destroy() is the last undo; the panel's boxes are moved in after it and back
    // before.
    _moveIn() {
        const panel = Main.panel, {layoutManager, ctrlAltTabManager} = Main, {panelBox} = layoutManager;
        this._undo.do(() => layoutManager.addChrome(this.actor), () => this.actor.destroy());
        this._undo.do(() => (this._ownDash = new OwnDash({placement: this._placement})),
            () => this._ownDash?.destroy());
        // Tab moves inside the bar. The stock Dash makes itself a focus group too (dash.js, Ctrl+Alt+Tab): Tab would
        // never leave it.
        this._undo.do(() => {
            global.focus_manager.add_group(this.actor);
            global.focus_manager.remove_group(this._ownDash.actor);
        }, () => global.focus_manager.remove_group(this.actor));
        // The emptied panelBox must reserve nothing: while it is hidden (fullscreen) it keeps its old height, and the
        // stock code goes on making a strut of it. It still follows fullscreen (the notification banners follow its
        // visibility).
        this._undo.do(() => this._trackPanelBox(false), () => this._trackPanelBox(true));
        this._undo.do(() => panelBox.remove_child(panel), () => {
            reparent(panel, panelBox, 0);   // (also when the removal never ran)
            // After a failed enable() panelBox is not reallocated (same frame), so the stock code would not resize the
            // corners.
            layoutManager.hotCorners.forEach(corner => corner?.setBarrierSize(panelBox.height));
        });
        this._moveBoxesIn();
        this._undo.do(() => (this._hider = new OverviewDashHider()), () => this._hider?.destroy());
        // Ctrl+Alt+Tab "Top Bar" should focus our bar, not the off-stage panel.
        const tabItem = ctrlAltTabManager._items.find(item => item.root === panel) ?? {};
        // (popup() lists only items whose proxy is mapped, so the proxy follows too.)
        const retarget = target => {
            tabItem.root = target;
            tabItem.proxy = target;
        };
        this._undo.do(() => retarget(this.actor), () => retarget(panel));
    }

    // (Untracking an untracked actor does nothing, so the undo also works when the change never ran or stopped
    // halfway.)
    _trackPanelBox(affectsStruts) {
        const {layoutManager} = Main;
        layoutManager.untrackChrome(layoutManager.panelBox);
        layoutManager.trackChrome(layoutManager.panelBox, {affectsStruts, trackFullscreen: true});
    }

    // Activities (in the left box), then Show Apps (taken out of the dash; it dies with the bar), then the icons. Each
    // panel box sits in a wrapper of ours that never expands: the stock boxes' expand flags are computed from their
    // children (and change when an indicator's expanding child shows or hides), so a box could take the bar's free
    // room. A flag given to the constructor, even false, is not computed.
    _moveBoxesIn() {
        const wraps = this._boxes.map(() => new St.BoxLayout({x_expand: false, y_expand: false}));
        this._wraps = wraps;
        this._undo.do(() => {
            this._boxes.forEach((box, i) => reparent(box, wraps[i]));
            const inOrder = [wraps[0], this._ownDash.showAppsIcon, this._ownDash.actor, wraps[1], wraps[2]];
            inOrder.forEach(actor => reparent(actor, this.actor));
        }, () => this._boxes.forEach(box => reparent(box, Main.panel)));   // (the wrappers die with the bar)
    }

    // Each part destroys itself last-created first.
    _makeParts() {
        const settings = this._settings, actor = this.actor, placement = this._placement;
        // Stock app icon menus, but opening away from the bar; labels beside the bar; icons sized to the thickness.
        this._undo.do(() => (this._dashPatches = new DashPatches({ownDash: this._ownDash, bar: actor, placement})),
            () => this._dashPatches?.destroy());
        // Registered before the signal handlers and the _apply undo, so it runs after both: anything they arm (undoing
        // the tray can change key focus) is cleared here.
        const holds = () => Boolean(this._tray?.isOpen || this._edgeResize.isDragging);
        this._undo.do(() => (this._autoHide = new AutoHide({settings, bar: actor, placement, holds})),
            () => this._autoHide?.destroy());
        // (The picker is made in the constructor; this undo runs after those of the menu and the colors, which start
        // it.)
        this._undo.add(() => this._colorPicker.destroy());
        // (Registered before the signals, so it runs after them: it undoes the paint of _setOrientation(false) too.)
        this._undo.do(() => (this._colors = new Colors({settings, bar: actor, dash: this._ownDash.actor, placement,
            thickness: this._thickness})), () => this._colors?.destroy());
        this._undo.do(() => (this._settingsMenu = new SettingsMenu({settings, bar: actor, thickness: this._thickness,
            colorPicker: this._colorPicker, colors: this._colors})), () => this._settingsMenu?.destroy());
    }

    // The signals that reach more than one part, and the two parts (StatusAreaTweaks, EdgeResize) that must sit among
    // them in the undo order. Where one signal drives two parts, one handler calls them in order.
    _connectShell() {
        const {layoutManager} = Main, {panelBox} = layoutManager, settings = this._settings;
        // (The window group is hidden by the overview and the lock screen.)
        this._undo.on(global.display, 'in-fullscreen-changed', () => this._hideUnderFullscreen());
        this._undo.on(global.window_group, 'notify::visible', () => this._hideUnderFullscreen());
        // A drag's cover has the old stage size; an open menu would stay on the old monitor.
        this._undo.on(layoutManager, 'monitors-changed', () => {
            this._edgeResize.endDrag();
            this._settingsMenu.close();
            this._settingsMenu.fillMonitors();
            this._apply();
        });
        // The stock hot corners size their barriers from panelBox, which is empty now (0 px = dead corner).
        // (_apply() resizes them too.)
        this._undo.on(panelBox, 'notify::allocation', () => this._sizeCorners());
        this._undo.on(layoutManager, 'hot-corners-changed', () => this._sizeCorners());
        // 'changed' (not notify::scale-factor, which comes before the restyle): the clock is measured with the new
        // font.
        this._undo.on(St.ThemeContext.get_for_stage(global.stage), 'changed', () => this._apply());
        this._undo.do(() => (this._statusArea = new StatusAreaTweaks({boxes: this._boxes, placement: this._placement})),
            () => this._statusArea?.destroy());
        this._undo.on(this.actor, 'key-press-event', (_actor, event) => this._onKeyPress(event));
        this._undo.do(() => (this._edgeResize = new EdgeResize({bar: this.actor, placement: this._placement,
            thickness: this._thickness, onRightClick: fraction => this._settingsMenu.toggleAt(fraction)})),
        () => this._edgeResize?.destroy());
        // A grab (modal dialog, menu) opened mid edge-drag takes the release: end the drag then.
        this._undo.on(global.stage, 'notify::key-focus', () => {
            this._edgeResize.endDragIfModal();
            this._autoHide.schedule();
        });
        this._undo.on(settings, 'changed', () => this._apply(), 'changed::auto-hide', () => this._autoHide.schedule());
    }

    // Escape hands focus back to the window, as the stock panel does.
    _onKeyPress(event) {
        if (event.get_key_symbol() !== Clutter.KEY_Escape)
            return Clutter.EVENT_PROPAGATE;
        global.display.focus_default_window(event.get_time());
        return Clutter.EVENT_STOP;
    }

    // Registered before the first _apply(), which may throw halfway after it created the tray. One undo per step, so
    // one that throws does not skip the others. They run last first: the edge drag ends, the tray and the bubble go,
    // the orientation returns to horizontal (that also puts back the stock clock text and indicator alignments), and
    // the popup sides return to TOP. (The open panel menu is not closed first: one still fading out can be allocated
    // once more at the old edge and keep a flipped _arrowSide, but it is closed and its next open() recomputes it.)
    _registerFinalUndos() {
        this._undo.add(() => this._statusArea.setPopupSides(St.Side.TOP));
        this._undo.add(() => this._setOrientation(false));
        this._undo.add(() => this._destroyBubble());
        this._undo.add(() => this._destroyTray());
        this._undo.add(() => this._edgeResize.endDrag());
    }

    // Everything that depends on settings; idempotent, so it runs on every change.
    _apply() {
        const position = this._settings.get_string('position');
        const [dx, dy] = EDGES[position];
        const side = St.Side[position.toUpperCase()];
        // The monitor the bar lives on: the one whose connector the `monitor` setting names, else the primary.
        const connector = this._settings.get_string('monitor');
        const monitor = this._findMonitor(connector);
        this._placement.monitor = monitor;
        if (!monitor)
            return;   // monitors-changed with no monitor left
        const thicknessPx = this._thickness.logical * uiScale();   // physical px
        this._placement.thicknessPx = thicknessPx;
        this._sizeCorners();
        const sideChanged = side !== this._placement.side;
        if (sideChanged)
            this._settingsMenu.close();   // the open menu is anchored to the old edge
        this._placement.side = side;
        this._placement.edgeDir = [dx, dy];   // unit vector toward the bar's edge; [0] !== 0 means a vertical bar
        this._place();
        this._hideUnderFullscreen();
        this._autoHide.slide(sideChanged);   // a position change jumps instead of sliding across the screen
        this._setOrientation(dx !== 0);
        this._statusArea.setPopupSides(side);
        this._settingsMenu.update({position, connector, side});
        this._syncTray(side);
        this._syncBubble(side);
    }

    _findMonitor(connector) {
        const {layoutManager} = Main;
        const index = global.backend.get_monitor_manager().get_monitor_for_connector(connector);
        return layoutManager.monitors[index] ?? layoutManager.primaryMonitor;
    }

    // Position and size on the monitor, and the screen space it reserves.
    _place() {
        const {monitor, thicknessPx} = this._placement;
        const [dx, dy] = this._placement.edgeDir;
        const vertical = dx !== 0;
        const [width, height] = vertical ? [thicknessPx, monitor.height] : [monitor.width, thicknessPx];
        this.actor.set_position(dx > 0 ? monitor.x + monitor.width - width : monitor.x,
            dy > 0 ? monitor.y + monitor.height - height : monitor.y);
        this.actor.set_size(width, height);
        // Reserve screen space (struts) only while auto-hide is off.
        Main.layoutManager.untrackChrome(this.actor);
        Main.layoutManager.trackChrome(this.actor, {affectsStruts: !this._settings.get_boolean('auto-hide')});
    }

    // The tray and the clock bubble are created or destroyed to match their setting, then told the current side.
    _syncTray(side) {
        const wanted = this._settings.get_boolean('overflow-tray');
        if (wanted && !this._tray) {
            // (Stored before it is built: a build() that throws leaves it to the undo.)
            this._tray = new OverflowTray();
            this._tray.build(side);
        } else if (!wanted && this._tray) {
            this._destroyTray();
        }
        this._tray?.setSide(side);
    }

    _syncBubble(side) {
        const wanted = this._settings.get_boolean('clock-bubble');
        if (wanted && !this._bubble) {
            this._bubble = new ClockBubble();
            this._bubble.build(side);
        } else if (!wanted && this._bubble) {
            this._destroyBubble();
        }
        this._bubble?.setSide(side);
    }

    _destroyTray() {
        this._tray?.destroy();
        this._tray = null;
    }

    _destroyBubble() {
        this._bubble?.destroy();
        this._bubble = null;
    }

    // Hidden under a fullscreen window on the bar's own monitor, as the stock panel is (not for the overview or the
    // lock screen, which hide the window group). Not by trackChrome(), which looks the monitor up from where the bar
    // lies.
    _hideUnderFullscreen() {
        this.actor.visible = !(global.window_group.visible && this._placement.monitor?.inFullscreen);
    }

    // The stock hot corners size their barriers from panelBox, which is empty: use the bar thickness.
    _sizeCorners() {
        Main.layoutManager.hotCorners.forEach(corner => corner?.setBarrierSize(this._placement.thicknessPx));
    }

    _setOrientation(vertical) {
        const orientation = vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL;
        const orientables = [this.actor, ...this._boxes, ...this._wraps, ...this._ownDash.orientables];
        // (Another extension may have destroyed Activities.)
        const activities = Main.panel.statusArea.activities?.get_first_child();
        if (activities)
            orientables.push(activities);
        for (const actor of orientables)
            actor.orientation = orientation;
        this._clock.setOrientation(orientation);
        this._quickSettings.setOrientation(orientation);
        const wasVertical = this._placement.isVertical;
        // What is applied now (edgeDir[0] is what the position setting asks for; _apply() brings them together).
        this._placement.isVertical = vertical;
        this._quickSettings.alignBattery();
        this._colors.paint();   // (the font size first: the clock is measured with it)
        this._clock.fit();
        if (vertical || wasVertical)   // (a horizontal bar that never was vertical leaves the indicators alone)
            this._statusArea.centreIndicators(vertical);
        this._ownDash.setVertical(vertical);
    }
}
