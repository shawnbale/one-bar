// SPDX-License-Identifier: GPL-3.0-or-later
// Paints the bar in the chosen colors (none in the overview, which has the theme's look), sizes its font to the
// thickness and colors the workspace and running dots. Private internals touched: docs/INTERNALS.md.
import Cogl from 'gi://Cogl';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UndoStack} from './undoStack.js';

const PANEL_EM = 2.2;   // the theme's panel height in em (Yaru: #panel {height: 2.2em})

// A color setting as an `rgba()` St takes in an inline style (it drops 8-digit hex); '' if it is no color.
export const cssColor = s => {
    const [ok, c] = Cogl.Color.from_string(s);
    return ok ? `rgba(${c.red},${c.green},${c.blue},${c.alpha / 255})` : '';
};

export class Colors {
    constructor({settings, bar, dash, placement, thickness}) {
        this._settings = settings;
        this._bar = bar;
        this._dash = dash;
        this._placement = placement;
        this._thickness = thickness;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            // Registered first, so it runs last: after the signals are gone, whatever paints the bar takes its colors
            // out.
            this._undo.add(() => this.paint(false));
            this._followOverview();
            // The stock dash creates its items without our color. (After OwnDash's own handler on it: the separator is
            // sized first.)
            this._undo.on(dash._box, 'child-added', () => this.paint());
            // New workspaces get dots in the text color.
            const workspaces = Main.panel.statusArea.activities?.get_first_child();
            if (workspaces)
                this._undo.on(workspaces, 'child-added', () => this.paint());
        });
    }

    destroy() {
        this._undo.run();
    }

    // The theme's color for the setting `key`, as the picker starts from it: the panel's background or the clock's
    // text.
    themeColor(key) {
        const bar = this._bar, inOverview = bar.has_style_pseudo_class('overview');
        if (inOverview)
            bar.remove_style_pseudo_class('overview');   // (the overview's look is transparent: ask for the other one)
        const color = key === 'panel-color'
            ? cssColor(bar.get_theme_node().get_background_color().to_string())
            : this._clockForeground();
        if (inOverview)
            bar.add_style_pseudo_class('overview');
        return color;
    }

    // The bar's style class and inline style (the font size: the theme sizes its panel and icons in em, so
    // thickness/PANEL_EM scales them all; and the chosen colors, none in the overview, which has the theme's look),
    // and the style of what the stylesheet cannot color: the workspace and running dots, whose color is a background.
    // Each is one write of the final value.
    paint(colored = true) {
        const inOverview = this._bar.has_style_pseudo_class('overview');
        const chosen = key => colored && !inOverview ? cssColor(this._settings.get_string(key)) : '';
        const panel = chosen('panel-color');
        const text = chosen('text-color');
        const classes = [];
        if (this._placement.isVertical)
            classes.push('one-bar-vertical');
        if (text)
            classes.push('one-bar-text');
        this._bar.style_class = classes.join(' ');
        let style = `font-size: ${this._thickness.logical / PANEL_EM}px;`;
        if (panel)
            style += `background-color: ${panel};`;
        if (text)
            style += `color: ${text};`;
        this._bar.style = style;
        this._paintDots(text, colored);
    }

    // The stock panel's 'overview' look (transparent in the overview): the bar is #panel too, so the theme does the
    // rest. The chosen colors are off there: the bar is painted again.
    _followOverview() {
        const bar = this._bar;
        this._undo.on(Main.overview, 'showing', () => {
            bar.add_style_pseudo_class('overview');
            this.paint();
        }, 'hiding', () => {
            bar.remove_style_pseudo_class('overview');
            this.paint();
        });
        if (Main.panel.has_style_pseudo_class('overview'))
            bar.add_style_pseudo_class('overview');   // (no undo: the bar is destroyed with its class)
    }

    _paintDots(text, colored) {
        const fill = color => color ? `background-color: ${color};` : '';
        const workspaces = Main.panel.statusArea.activities?.get_first_child();
        for (const item of workspaces?.get_children() ?? []) {
            if (item?._dot)
                this._stamp(item._dot, fill(text));
        }
        // The running dots are white in every theme and showed only on the theme's dark tile, which is gone: with no
        // font color they take the clock's.
        const running = fill(text || (colored ? this._clockForeground() : ''));
        for (const item of this._dash._box.get_children()) {
            if (item.child?._dot)
                this._stamp(item.child._dot, running);
        }
    }

    // The clock's text color, the theme's ('' when the label is off the stage, taken away by another extension: it has
    // no theme node then).
    _clockForeground() {
        const clock = Main.panel.statusArea.dateMenu._clockDisplay;
        return clock.get_stage() ? cssColor(clock.get_theme_node().get_foreground_color().to_string()) : '';
    }

    // Inline style `css` ('': none) in front of the actor's own. Only what was put there (the first occurrence: it is
    // in front) is taken out again, so a style another extension gave the actor stays.
    _stamp(actor, css) {
        const own = (actor.style ?? '').replace(actor._oneBarStyle ?? '', '');
        if (css)
            actor._oneBarStyle = css;
        else
            delete actor._oneBarStyle;   // (no property of ours stays on the Shell's actor)
        actor.style = css || own ? css + own : null;
    }
}
