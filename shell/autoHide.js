// SPDX-License-Identifier: GPL-3.0-or-later
// Auto-hide: slides the bar off its edge when nothing holds it, and back when something does. It keeps the bar shown
// while the pointer is on it, a privacy indicator is visible (it must never be hidden), a panel menu is open or key
// focus is inside the bar, Main.modalCount > 0, or `holds()` says so (the overflow tray is open, a thickness drag is
// running). Otherwise it slides out after HIDE_DELAY_MS. A hidden bar is clipped to its 1 px sliver so it never spills
// onto a neighbouring monitor. Private internals touched: docs/INTERNALS.md.
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UndoStack} from './undoStack.js';

const HIDE_DELAY_MS = 600;   // the pointer must have left the bar this long before auto-hide slides it out
const SLIDE_MS = 200;

export class AutoHide {
    // `bar` is the bar actor, `placement` the bar's Placement (read live), `holds()` tells whether the overflow tray is
    // open or an edge drag is running. The bar calls schedule() when the auto-hide setting or the key focus changes.
    constructor({settings, bar, placement, holds}) {
        this._settings = settings;
        this._bar = bar;
        this._placement = placement;
        this._holds = holds;
        this._hideTimer = null;
        this._slidOut = null;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            // Registered first, so it runs after the signals below are disconnected: anything they arm is cleared here.
            this._undo.add(() => this._stopTimer());
            // Re-evaluated here on hover and on the privacy indicators; the Bar also calls schedule() on key focus and
            // on the auto-hide setting.
            this._undo.on(bar, 'notify::hover', () => this.schedule());
            this._watchPrivacyIndicators();
        });
    }

    get isSlidOut() {
        return this._slidOut;
    }

    destroy() {
        this._undo.run();
    }

    // Move the bar off its edge (auto-hide on and hidden) or back, per `_slidOut` (read here, set by the callers). It
    // animates only with auto-hide on and `instant` falsy; with auto-hide off it just snaps to the shown position.
    slide(instant) {
        const autoHide = this._settings.get_boolean('auto-hide');
        const [dx, dy] = this._placement.edgeDir;
        const hidden = autoHide && this._slidOut;
        // When hidden, 1 px stays on screen so the bar still receives hover.
        const offset = hidden ? this._placement.thicknessPx - 1 : 0;
        if (!hidden)
            this._bar.remove_clip();
        const onComplete = () => {
            if (hidden)
                this._clipToSliver(dx, dy);
        };
        // (With duration 0, ease() runs onComplete at once.)
        this._bar.ease({translation_x: dx * offset, translation_y: dy * offset,
            duration: autoHide && !instant ? SLIDE_MS : 0, onComplete});
    }

    // Re-decide the bar's auto-hide state; called whenever one of its inputs changes.
    //  - Hard hold (auto-hide off, pointer on the bar, privacy indicator visible): show now, no timer.
    //  - Soft hold (panel menu open or key focus in the bar): show now, but still arm the timer.
    //  - Timer: after HIDE_DELAY_MS it slides the bar out, unless a modal, the open tray, a drag or a soft hold is
    //    active; then it re-checks every HIDE_DELAY_MS, so the bar hides once the hold ends.
    schedule() {
        const hardHold = !this._settings.get_boolean('auto-hide') || this._bar.hover || this._privacyIndicatorShown();
        if (hardHold || this._keyboardHeld()) {
            this._slidOut = false;   // cleared only here; slide() then moves the bar to match
            this.slide();
        }
        this._stopTimer();
        if (hardHold)
            return;
        this._hideTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HIDE_DELAY_MS, () => this._onTimer());
    }

    _onTimer() {
        if (Main.modalCount > 0 || this._holds() || this._keyboardHeld())
            return GLib.SOURCE_CONTINUE;
        this._hideTimer = null;
        this._slidOut = true;
        this.slide();
        return GLib.SOURCE_REMOVE;
    }

    _stopTimer() {
        if (this._hideTimer)
            GLib.Source.remove(this._hideTimer);
        this._hideTimer = null;
    }

    // The hidden bar sticks out of the screen edge; with a neighbouring monitor there it would paint over it and catch
    // its pointer, so the hidden bar is clipped to its sliver.
    _clipToSliver(dx, dy) {
        const bar = this._bar;
        bar.set_clip(dx < 0 ? bar.width - 1 : 0, dy < 0 ? bar.height - 1 : 0, dx ? 1 : bar.width, dy ? 1 : bar.height);
    }

    // A panel menu is open or the keyboard focus is in the bar (Super+V, Ctrl+Alt+Tab, ...).
    _keyboardHeld() {
        return Main.panel.menuManager.activeMenu || this._bar.contains(global.stage.key_focus ?? global.stage);
    }

    // Auto-hide must never hide a visible privacy indicator. Quick settings creates its indicators asynchronously, so
    // at login they may not exist yet: they are looked up on every check, and whatever lands in its indicator box is
    // watched.
    _privacyIndicators() {
        const areas = Main.panel.statusArea, quickSettings = areas.quickSettings;
        return [areas.screenRecording, areas.screenSharing, quickSettings._camera, quickSettings._volumeInput,
            quickSettings._location, quickSettings._remoteAccess];
    }

    _privacyIndicatorShown() {
        return this._privacyIndicators().some(indicator => indicator?.visible);
    }

    // Watched now and as they land (only those: each watch adds an undo, and other extensions' indicators may come and
    // go many times). Quick settings sets its _camera etc. before adding them.
    _watchPrivacyIndicators() {
        const watch = indicator => {
            if (indicator)
                this._undo.on(indicator, 'notify::visible', () => this.schedule());
        };
        this._privacyIndicators().forEach(watch);
        this._undo.on(Main.panel.statusArea.quickSettings._indicators, 'child-added', (_box, child) => {
            if (this._privacyIndicators().includes(child))
                watch(child);
        });
    }
}
