// SPDX-License-Identifier: GPL-3.0-or-later
// The bar's own stock Dash (the app icons and Show Apps), and the hiding of the overview's one. Private internals
// touched: docs/INTERNALS.md.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

import {Dash} from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UndoStack} from './undoStack.js';

export class OwnDash {
    // `placement` is the bar's Placement (read live).
    constructor({placement}) {
        this._placement = placement;
        this.actor = null;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => this._build());
    }

    get showAppsIcon() {
        return this.actor._showAppsIcon;
    }

    // What takes the bar's orientation along with the bar.
    get orientables() {
        return [this.actor._dashContainer, this.actor._box.layout_manager];
    }

    destroy() {
        this._undo.run();
        this.actor = null;
    }

    _build() {
        // (Destroyed by the undo as well, so a failed enable(), with the dash not yet in the bar, leaves no orphan.)
        this._undo.do(() => (this.actor = new Dash()), () => this._destroyDash());
        // (Too many icons must not paint over the clock. 51's Dash is reactive, so overview clicks don't fall through:
        // here it would cover the bar's empty space.)
        this.actor.set({x_expand: true, y_expand: true, clip_to_allocation: true, reactive: false});
        this._connectShowApps();
        // The stock dash creates the separator icon-tall: size it as soon as it is added.
        this._undo.on(this.actor._box, 'child-added', () => this.sizeSeparator());
        // Icons must fit the real room along the bar (y in a vertical one): the dash plus Show Apps, a sibling as
        // large as the icons. The dash's length alone depends on the icon size, which could then flip between two
        // values forever. (Show Apps comes before the dash, so its allocation is already the new one here.)
        this._undo.on(this.actor, 'notify::allocation', dash => {
            const axis = this._placement.edgeDir[0] ? 'height' : 'width';
            dash.setMaxSize(dash[axis] + dash._showAppsIcon[axis], this._placement.thicknessPx);
        });
    }

    _destroyDash() {
        const dash = this.actor;
        if (!dash)
            return;   // (null when new Dash() threw)
        // Mid-drag, a destroyed Dash would keep its DND drag monitor (it no longer hears the overview's item-drag-end).
        dash._endItemDrag();
        // The stock Dash never cancels its label timers when destroyed: one still pending would hit the dead dash.
        for (const timer of ['_showLabelTimeoutId', '_resetHoverTimeoutId']) {
            if (dash[timer] > 0)
                GLib.Source.remove(dash[timer]);
        }
        dash.destroy();
    }

    // A click on Show Apps opens the app grid (from the window picker too, through the overview's own Show Apps
    // button) or closes the overview; the button follows the overview's own (Super+A, Escape back to the windows).
    _connectShowApps() {
        const button = this.actor.showAppsButton;
        this._undo.on(button, 'clicked', b => {
            if (!b.checked)
                Main.overview.hide();
            else if (Main.overview.visible)
                Main.overview.dash.showAppsButton.checked = true;
            else
                Main.overview.showApps();
        });
        const overviewButton = Main.overview.dash.showAppsButton;
        this._undo.on(overviewButton, 'notify::checked', source => (button.checked = source.checked));
        this._undo.on(Main.overview, 'hiding', () => (button.checked = false));
    }

    // The stock separator is a vertical rule as tall as an icon; in a vertical bar it must be a thin horizontal one.
    sizeSeparator() {
        this.actor._separator?.set_height(this._placement.edgeDir[0] ? 1 : this.actor.iconSize);
    }

    // The dash (and Show Apps) only grow along the cross axis, so the icons stay packed.
    setVertical(vertical) {
        const {FILL, START} = Clutter.ActorAlign, {_dashContainer: container, _box: box} = this.actor;
        for (const actor of [box, this.showAppsIcon])
            actor.set({x_expand: vertical, y_expand: !vertical});
        // Vertically the dash would not shrink below its natural height and push the rest off-screen.
        box.min_height_set = vertical;
        this.sizeSeparator();
        // (Only an expanding container honours START in the dash's BinLayout.)
        container.set({x_expand: true, y_expand: true,
            x_align: vertical ? FILL : START, y_align: vertical ? START : FILL});
    }

    // Dash tooltip on the inside of the screen, next to the item.
    placeLabel(item) {
        const [dx, dy] = this._placement.edgeDir, label = item.label;
        const [x, y] = item.get_transformed_position();
        const [w, h] = item.get_transformed_size();
        const gap = label.get_theme_node().get_length('-y-offset');
        label.set_position(
            Math.clamp(x + (w - label.width) / 2 - dx * ((w + label.width) / 2 + gap),
                0, global.stage.width - label.width),
            Math.clamp(y + (h - label.height) / 2 - dy * ((h + label.height) / 2 + gap),
                0, global.stage.height - label.height));
    }
}

// The overview has its own stock dash: take it out of the layout. Another extension can bring it
// back (Ubuntu Dock's disable() shows it again), so every extension state change hides it again.
// (With Ubuntu Dock enabled, Main.overview.dash is the dock's own dash: leave that one alone.)
export class OverviewDashHider {
    constructor() {
        this._hidden = new Set();   // every stock Dash we hid (another extension may swap Main.overview.dash meanwhile)
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            this._undo.do(() => this._hide(), () => this._hidden.forEach(d => d.set({visible: true, height: -1})));
            this._undo.on(Main.extensionManager, 'extension-state-changed', () => this._hide());
        });
    }

    destroy() {
        this._undo.run();
    }

    _hide() {
        if (!(Main.overview.dash instanceof Dash))
            return;
        this._hidden.add(Main.overview.dash);
        this._hidden.forEach(d => d.set({visible: false, height: 0}));
    }
}
