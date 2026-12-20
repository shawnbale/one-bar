// SPDX-License-Identifier: GPL-3.0-or-later
// Patches of the stock dash classes through InjectionManager. They are installed on the shared classes and act on our
// dash only: any other Dash (the overview's, a dock's) gets the stock behaviour. Inside the wrappers `this` is the
// patched DashIcon / Dash / DashItemContainer. Private internals touched: docs/INTERNALS.md.
import Clutter from 'gi://Clutter';

import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {Dash, DashIcon, DashItemContainer} from 'resource:///org/gnome/shell/ui/dash.js';

import {uiScale} from './actors.js';
import {UndoStack} from './undoStack.js';

export class DashPatches {
    // `dash` is our Dash, `bar` the bar actor, `placement` the bar's Placement (read live). `sizeSeparator()` and
    // `placeLabel(item)` are the bar's: the patches call them after resizing icons and showing a label.
    constructor({dash, bar, placement, sizeSeparator, placeLabel}) {
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            const inject = new InjectionManager();
            const ownPopupMenu = Object.hasOwn(DashIcon.prototype, 'popupMenu');
            // Registered before the patches: one that throws halfway is undone too.
            this._undo.add(() => {
                // Stock icons leave their menus in uiGroup.
                dash._box.get_children().forEach(c => c.child?._menu?.destroy());
                inject.clear();
                // popupMenu is inherited from AppIcon; inject.clear() restores it as DashIcon's own property, which
                // would hide later AppIcon.prototype.popupMenu patches (other extensions) from DashIcons, so it is
                // deleted again.
                if (!ownPopupMenu)
                    delete DashIcon.prototype.popupMenu;
            });
            this._patchPopupMenu(inject, dash, placement);
            this._patchHandleDragOver(inject, dash, placement);
            this._patchAdjustIconSize(inject, dash, placement, sizeSeparator);
            this._patchShowLabel(inject, bar, placeLabel);
        });
    }

    destroy() {
        this._undo.run();
    }

    // Stock app icon menus, but opening away from the bar.
    _patchPopupMenu(inject, dash, placement) {
        inject.overrideMethod(DashIcon.prototype, 'popupMenu', orig => function (...args) {
            if (dash.contains(this)) {   // never touch the overview's dash
                this._popupMenuSide = placement.side;
                this._menu?.actor.updateArrowSide(placement.side);
            }
            return orig.apply(this, args);
        });
    }

    // Stock reorder-by-drag compares the pointer's x with the box width; a vertical bar needs y.
    _patchHandleDragOver(inject, dash, placement) {
        inject.overrideMethod(Dash.prototype, 'handleDragOver', orig => function (source, actor, x, y, ...rest) {
            if (dash === this && placement.edgeDir[0]) {
                // The stock code turns x into a slot (an index in the box), leaving the placeholder and the separator
                // out of both the count and the box width. Find the slot under the pointer along y the same way, then
                // hand the stock code the x of that slot's middle.
                const others = [this._dragPlaceholder, this._separator].filter(Boolean);
                const slots = this._box.get_n_children() - others.length;
                const height = this._box.height - others.reduce((sum, a) => sum + a.height, 0);
                const width = this._box.width - others.reduce((sum, a) => sum + a.width, 0);
                const slot = Math.floor(y * slots / height);
                // Under RTL text the stock code reads x mirrored (slot = slots - x's slot); a vertical bar is never
                // mirrored.
                const xSlot = this.text_direction === Clutter.TextDirection.RTL ? slots - slot : slot;
                x = height > 0 && slots > 0 ? (xSlot + 0.5) * width / slots : 0;
            }
            return orig.call(this, source, actor, x, y, ...rest);
        });
    }

    // Stock sizing picks one of the fixed sizes (16 px icons in a 32 px bar): fill the thickness instead
    // (each button keeps its own small padding), and shrink only when the icons would overflow the room along the bar
    // (_maxWidth, in a vertical bar too: the dash's length plus Show Apps').
    _patchAdjustIconSize(inject, dash, placement, sizeSeparator) {
        inject.overrideMethod(Dash.prototype, '_adjustIconSize', orig => function () {
            const items = [...this._box.get_children(), this._showAppsIcon]
                .filter(a => a.child?._delegate?.icon && !a.animatingOut);
            // Each button's padding around its icon, per axis, measured on an icon that has its texture (a new icon in
            // a dash hidden under a fullscreen window has none yet; without any, keep the current size). The stock
            // method throws on a first icon without one (the overview's dash, hidden by us), which would stop its
            // _redisplay() before the new icons show.
            const probe = items.find(a => a.child._delegate.icon.icon);
            if (dash !== this || this._maxWidth < 0)
                return probe === items[0] ? orig.call(this) : undefined;
            if (!probe)
                return;
            const [buttonW, buttonH, iconW, iconH] = [probe.child, probe.child._delegate.icon.icon]
                .flatMap(a => a.get_preferred_size().slice(2));
            const n = items.length, padW = buttonW - iconW, padH = buttonH - iconH;
            const [padAlong, padCross] = placement.edgeDir[0] ? [padH, padW] : [padW, padH];
            const spacing = this.get_theme_node().get_length('spacing');
            // n + 1 shares: the icons, Show Apps (which has no padding) and one spare icon, whose length stays free.
            const along = (this._maxWidth - n * padAlong - (n - 1) * spacing) / (n + 1);
            const size = Math.max(12, Math.floor(Math.min(placement.thicknessPx - padCross, along) / uiScale()));
            if (size === this.iconSize)
                return;
            this.iconSize = size;
            this.emit('icon-size-changed');
            items.forEach(a => a.child._delegate.icon.setIconSize(size));
            sizeSeparator();
        });
    }

    // Labels beside the bar.
    _patchShowLabel(inject, bar, placeLabel) {
        inject.overrideMethod(DashItemContainer.prototype, 'showLabel', orig => function (...args) {
            orig.apply(this, args);
            if (bar.contains(this))   // the dash's items and Show Apps, not the overview's dash
                placeLabel(this);
        });
    }
}
