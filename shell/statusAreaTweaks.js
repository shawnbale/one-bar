// SPDX-License-Identifier: GPL-3.0-or-later
// What the bar changes in the panel's indicators (Main.panel.statusArea): popup menus open away from the bar, and in a
// vertical bar each indicator's content is centred. Private internals touched: docs/INTERNALS.md.
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UndoStack} from './undoStack.js';

export class StatusAreaTweaks {
    // `boxes` are the panel's three boxes, `placement` the bar's Placement (read live).
    constructor({boxes, placement}) {
        this._placement = placement;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            boxes.forEach(box => this._undo.on(box, 'child-added', () => {
                this.setPopupSides(placement.side);
                if (placement.isVertical)
                    this.centreIndicators(true);
            }));
        });
    }

    destroy() {
        this._undo.run();
    }

    // A vertical bar centres each indicator's content (an icon box packed to its natural width: filling the button's width would
    // leave each icon at the start of its box: quick settings' icons, an AppIndicator's box); `false` puts the stock FILL back.
    // The clock and Activities lay themselves out.
    centreIndicators(vertical) {
        const {statusArea: areas} = Main.panel, {CENTER, FILL} = Clutter.ActorAlign, [from, to] = vertical ? [FILL, CENTER] : [CENTER, FILL];
        for (const a of Object.values(areas)) {
            const content = a !== areas.dateMenu && a !== areas.activities && a?.get_first_child?.();   // (?.(): an extension may keep a non-actor)
            if (!content)
                continue;
            if (content.x_align === from && (vertical || content._oneBarCentred)) {   // (only what we centred goes back: an own CENTER, START or END stays)
                content._oneBarCentred = true;   // (a property of the wrapper, which lives as long as its actor)
                content.set({x_align: to});
            }
            if (!vertical)
                delete content._oneBarCentred;
        }
    }

    // Open popup menus of the panel indicators away from the bar.
    _setPopupSides(side) {
        Object.values(Main.panel.statusArea).forEach(a => a?.menu?._boxPointer?.updateArrowSide(side));   // (an extension may leave a null)
    }

    // Open popup menus of the panel indicators away from the bar.
    setPopupSides(side) {
        Object.values(Main.panel.statusArea).forEach(a => a?.menu?._boxPointer?.updateArrowSide(side));   // (an extension may leave a null)
    }
}
