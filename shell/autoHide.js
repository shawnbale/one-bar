// SPDX-License-Identifier: GPL-3.0-or-later
// Auto-hide: slides the bar off its edge when nothing holds it, and back when something does. It keeps the bar shown while
// the pointer is on it, a privacy indicator is visible (it must never be hidden), a panel menu is open or key focus is
// inside the bar, Main.modalCount > 0, or `holds()` says so (the overflow tray is open, a thickness drag is running).
// Otherwise it slides out after HIDE_DELAY_MS. A hidden bar is clipped to its 1 px sliver so it never spills onto a
// neighbouring monitor. Private internals touched: docs/INTERNALS.md.
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UndoStack} from './undoStack.js';

const HIDE_DELAY_MS = 600;  // pointer must have left the bar this long before auto-hide slides it out

export class AutoHide {
    // `bar` is the bar actor, `placement` the bar's Placement (read live), `holds()` tells whether the overflow tray is open or
    // an edge drag is running. The bar calls schedule() when the auto-hide setting or the key focus changes.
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
            this._undo.add(() => (this._hideTimer && GLib.Source.remove(this._hideTimer), this._hideTimer = null));
            // Auto-hide re-evaluates on: hover, key focus / open panel menu, privacy indicators, the auto-hide setting.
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

    // Auto-hide must never hide a visible privacy indicator.
    // Quick settings creates its indicators asynchronously, so at login they may not exist yet:
    // look them up on every check and watch whatever lands in its indicator box.
    _watchPrivacyIndicators() {
        const areas = Main.panel.statusArea, qs = areas.quickSettings;
        this._privacyIndicators = () => [areas.screenRecording, areas.screenSharing,
            qs._camera, qs._volumeInput, qs._location, qs._remoteAccess];
        const watchVisible = a => a && this._undo.on(a, 'notify::visible', () => this.schedule());
        // Watch the privacy indicators, now and as they land (only those: each watch adds an undo, and other
        // extensions' indicators may come and go many times). Quick settings sets qs._camera etc. before adding them.
        this._privacyIndicators().forEach(watchVisible);
        this._undo.on(qs._indicators, 'child-added', (_box, child) => this._privacyIndicators().includes(child) && watchVisible(child));
    }

    // Move the bar off its edge (auto-hide on and hidden) or back, per `_slidOut` (read here, set by the
    // callers). It animates only with auto-hide on and `instant` falsy; with auto-hide off it just snaps
    // to the shown position.
    slide(instant) {
        const autoHide = this._settings.get_boolean('auto-hide'), [dx, dy] = this._placement.edgeDir;
        // When hidden, 1 px stays on screen so the bar still receives hover.
        const hidden = autoHide && this._slidOut, bar = this._bar;
        const offset = hidden ? this._placement.thicknessPx - 1 : 0;
        // The hidden bar sticks out of the screen edge; with a neighbouring monitor there it would paint over it and
        // catch its pointer, so clip the hidden bar to its sliver.
        const clip = () => hidden && bar.set_clip(dx < 0 ? bar.width - 1 : 0, dy < 0 ? bar.height - 1 : 0,
            dx ? 1 : bar.width, dy ? 1 : bar.height);
        if (!hidden)
            bar.remove_clip();
        // (With duration 0, ease() runs onComplete at once.)
        bar.ease({translation_x: dx * offset, translation_y: dy * offset,
            duration: autoHide && !instant ? 200 : 0, onComplete: clip});
    }

    // A panel menu is open or the keyboard focus is in the bar (Super+V, Ctrl+Alt+Tab, ...).
    _keyboardHeld() {
        return Main.panel.menuManager.activeMenu || this._bar.contains(global.stage.key_focus ?? global.stage);
    }

    // Re-decide the bar's auto-hide state; called whenever one of its inputs changes.
    //  - Hard hold (auto-hide off, pointer on the bar, privacy indicator visible): show now, no timer.
    //  - Soft hold (panel menu open or key focus in the bar): show now, but still arm the timer.
    //  - Timer: after HIDE_DELAY_MS it slides the bar out, unless a modal, the open tray, a drag or a soft
    //    hold is active; then it re-checks every HIDE_DELAY_MS, so the bar hides once the hold ends.
    schedule() {
        this._hideTimer && GLib.Source.remove(this._hideTimer);
        this._hideTimer = null;
        const held = !this._settings.get_boolean('auto-hide') || this._bar.hover || this._privacyIndicators().some(a => a?.visible);
        if (held || this._keyboardHeld()) {
            this._slidOut = false;   // _slidOut is cleared only here; _slide() then moves the bar to match
            this.slide();
        }
        if (held)
            return;
        this._hideTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HIDE_DELAY_MS, () => {
            if (Main.modalCount > 0 || this._holds() || this._keyboardHeld())
                return GLib.SOURCE_CONTINUE;
            this._hideTimer = null;
            this._slidOut = true;
            this.slide();
            return GLib.SOURCE_REMOVE;
        });
    }
}
