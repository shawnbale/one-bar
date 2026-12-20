// SPDX-License-Identifier: GPL-3.0-or-later
// The clock bubble: shows the clock enlarged after the pointer rests on it. Private internals touched:
// docs/INTERNALS.md.
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {makePopup} from './actors.js';
import {UndoStack} from './undoStack.js';

const HOVER_DELAY_MS = 1500;   // the pointer must rest on the clock this long before the bubble shows

export class ClockBubble {
    // `side` is the bar's St.Side.
    constructor(side) {
        this._showTimer = null;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            this._dateMenu = Main.panel.statusArea.dateMenu;
            this._label = new St.Label({style_class: 'one-bar-clock-bubble'});
            this._popup = makePopup(side, this._label);
            this._undo.add(() => this._popup.destroy());
            // Mirror the panel clock's text for the bubble's whole life.
            this._binding = this._dateMenu._clockDisplay.bind_property('text', this._label, 'text',
                GObject.BindingFlags.SYNC_CREATE);
            this._undo.add(() => this._binding.unbind());
            this._undo.add(() => this._cancelTimer());
            this._undo.on(this._dateMenu, 'notify::hover', () => this._restartHoverTimer());
            this._undo.on(this._dateMenu.menu, 'open-state-changed', () => this._restartHoverTimer());
        });
    }

    setSide(side) {
        this._popup.close(BoxPointer.PopupAnimation.NONE);   // as in OverflowTray.setSide
        this._popup.updateArrowSide(side);
    }

    destroy() {
        this._undo.run();
    }

    _cancelTimer() {
        if (this._showTimer)
            GLib.Source.remove(this._showTimer);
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
