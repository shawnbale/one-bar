// SPDX-License-Identifier: GPL-3.0-or-later
// Where the bar is and how thick it is: the state that several modules read while the bar applies its settings. Read
// it live, never copy it: handlers run in the middle of an apply and must see the values as they are at that moment.

// edge name -> (dx, dy), the unit vector from the screen centre toward that edge.
export const EDGES = {top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0]};
export const MIN_PX = 32, MAX_PX = 128;   // bar thickness range in logical px (the schema's range)

// What the bar applied last. Only the Bar writes it (_apply() and _setOrientation()); the others read it.
export class Placement {
    constructor() {
        this.side = null;          // St.Side of the screen edge the bar sits on
        this.edgeDir = [0, 0];     // unit vector from the screen centre toward that edge; [0, 0] until a monitor
        this.isVertical = false;   // the orientation applied (what edgeDir asks for is applied a few statements later)
        this.monitor = null;       // the monitor the bar lives on; null when none is connected
        this.thicknessPx = 0;      // physical px, as last applied
    }
}

// The bar's thickness in logical px: the stored setting, or while a drag runs the value it has reached.
export class Thickness {
    // `onLiveChange` is called when a drag changes the value: the bar applies it at once.
    constructor(settings, onLiveChange) {
        this._settings = settings;
        this._onLiveChange = onLiveChange;
        this._live = null;
    }

    get logical() {
        return this._live ?? this._settings.get_int('thickness');
    }

    get isLive() {
        return this._live !== null;
    }

    begin() {
        this._live = this.logical;
    }

    setLive(thickness) {
        this._live = thickness;
        this._onLiveChange();
    }

    // End a drag: store its value (one dconf write per drag) and let the stored value rule again.
    commit() {
        const thickness = this._live;
        this._live = null;
        if (thickness !== null)
            this._settings.set_int('thickness', thickness);
    }
}
