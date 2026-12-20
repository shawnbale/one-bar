// SPDX-License-Identifier: GPL-3.0-or-later
// The bar's inner edge as a handle: dragging it changes the thickness, and the pointer shows a resize cursor over it.
// Also the right-click on the bare bar, which is decided from the same pick of the actor under the pointer. An edge
// drag covers the stage below the modal dialogs (a dialog that opens mid-drag stays clickable, and its grab ends the
// drag, as a menu's does); the cursor is set on the bar, never on the stage. Private internals touched:
// docs/INTERNALS.md.
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {uiScale} from './actors.js';
import {MAX_PX, MIN_PX} from './placement.js';
import {UndoStack} from './undoStack.js';

const {MOTION, BUTTON_PRESS, BUTTON_RELEASE} = Clutter.EventType;
const GRAB_PX = 4;   // logical px of the bar's inner edge that start a thickness drag

export class EdgeResize {
    // `bar` is the bar actor, `placement` and `thickness` the bar's Placement and Thickness (read live).
    // `onRightClick(fraction)` is called for a right-click on the bare bar, `fraction` (0..1) along the bar.
    constructor({bar, placement, thickness, onRightClick}) {
        this._bar = bar;
        this._placement = placement;
        this._thickness = thickness;
        this._onRightClick = onRightClick;
        this._dragCover = null;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            this._undo.on(global.stage, 'captured-event', (stage, event) => this._onStageEvent(stage, event));
        });
    }

    get isDragging() {
        return Boolean(this._dragCover);
    }

    // A grab (modal dialog, menu) opened mid edge-drag takes the release: end the drag then.
    endDragIfModal() {
        if (Main.modalCount > 0 && this._dragCover)
            this.endDrag();
    }

    destroy() {
        this.endDrag();
        this._undo.run();
    }

    endDrag() {
        this._dragCover?.destroy();
        this._dragCover = null;
        this._thickness.commit();
        this._setResizeCursor(false);
    }

    // Resize cursor on or off; the comparison avoids resetting the cursor on every motion event.
    _setResizeCursor(on) {
        const type = Clutter.CursorType;   // vertical bar: the resize runs along x
        const cursor = !on ? type.INHERIT : this._placement.edgeDir[0] ? type.EW_RESIZE : type.NS_RESIZE;
        // On the bar (and the drag cover), not the stage: a stage cursor would be drawn over grabs (dialogs, menus) and
        // would overwrite one that other Shell code set (the dwell-click crosshair).
        if (this._bar.cursor_type !== cursor)
            this._bar.cursor_type = cursor;
    }

    // Stage-wide capture (runs before any actor sees the event): drag-resize via the inner-edge strip (left button),
    // resize cursor on hover, and right-click on bare bar background toggling the menu.
    _onStageEvent(_stage, event) {
        const type = event.type();
        const monitor = this._placement.monitor;
        if (!monitor || ![MOTION, BUTTON_PRESS, BUTTON_RELEASE].includes(type))
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = event.get_coords();
        const fromEdge = this._distanceFromEdge(monitor, x, y);
        if (this._dragCover)
            return this._onDragEvent(event, fromEdge);
        // Only pick when the pointer is within the bar's thickness of that edge.
        const near = fromEdge >= 0 && fromEdge <= this._placement.thicknessPx;
        const target = near ? global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y) : null;
        return this._onBarEvent(event, target, fromEdge);
    }

    // Distance of the pointer from the screen edge the bar sits on (grows toward the screen centre).
    _distanceFromEdge(monitor, x, y) {
        const [dx, dy] = this._placement.edgeDir;
        return dx * ((dx > 0 ? monitor.x + monitor.width : monitor.x) - x) +
            dy * ((dy > 0 ? monitor.y + monitor.height : monitor.y) - y);
    }

    _onDragEvent(event, fromEdge) {
        const type = event.type();
        if (type === MOTION && event.get_state() & Clutter.ModifierType.BUTTON1_MASK)
            this._thickness.setLive(Math.clamp(Math.round(fromEdge / uiScale()), MIN_PX, MAX_PX));   // stored later
        else if (type === MOTION || (type === BUTTON_RELEASE && event.get_button() === 1))
            this.endDrag();   // the release, or a motion without the button (a lost release)
        return Clutter.EVENT_STOP;
    }

    _onBarEvent(event, target, fromEdge) {
        const type = event.type();
        const bar = this._bar;
        const thicknessPx = this._placement.thicknessPx;
        // The strip spans the whole inner edge, over icons too: the resize cursor tells the user they are in it.
        const onResizeEdge = target && bar.contains(target) && fromEdge > thicknessPx - GRAB_PX * uiScale();
        if (type === MOTION) {
            this._setResizeCursor(onResizeEdge);
        } else if (type === BUTTON_PRESS && onResizeEdge && event.get_button() === 1) {
            this._startDrag();
            return Clutter.EVENT_STOP;
        } else if (type === BUTTON_PRESS && event.get_button() === 3 && target === bar) {
            // Right-click only counts on the bar background, not on an indicator or app icon.
            const [x, y] = event.get_coords();
            this._onRightClick(this._placement.edgeDir[0] ? (y - bar.y) / bar.height : (x - bar.x) / bar.width);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    // A client window under the pointer would take the events, so a transparent actor covers the stage for the drag (a
    // Clutter grab alone does not stop the window from getting them). It goes below the modal dialogs: one that opens
    // mid-drag (polkit, end session) must stay clickable.
    _startDrag() {
        this._dragCover = new St.Widget({reactive: true, cursor_type: this._bar.cursor_type,
            width: global.stage.width, height: global.stage.height});
        Main.uiGroup.insert_child_below(this._dragCover, Main.layoutManager.modalDialogGroup);
    }
}
