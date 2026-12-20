// SPDX-License-Identifier: GPL-3.0-or-later
// Fits the stock clock (statusArea.dateMenu) to the bar: in a vertical bar its text is wrapped and shortened and the
// unread dot goes below it; in a horizontal one the stock text and layout are as they were. Private internals touched:
// docs/INTERNALS.md.
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UndoStack} from './undoStack.js';

const FIGURE_SPACE = '\u2007';
const MAX_WRITES_PER_SECOND = 20;

export class Clock {
    // `bar` is the bar actor, `placement` the bar's Placement (read live).
    constructor({bar, placement}) {
        this._bar = bar;
        this._placement = placement;
        this._writes = 0;
        this._writesSince = 0;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            // Taken before the first fit(), and put back last.
            const text = Main.panel.statusArea.dateMenu._clockDisplay.clutter_text;
            const {ellipsize, line_wrap_mode: wrapMode} = text;
            this._undo.add(() => text.set({ellipsize, line_wrap_mode: wrapMode}));
            this._remeasureOnChange();
        });
    }

    destroy() {
        this._undo.run();
    }

    // The clock's row (spacer, text, dot) takes the bar's orientation; another extension may have emptied the clock.
    setOrientation(orientation) {
        const row = Main.panel.statusArea.dateMenu.get_first_child();
        if (row)
            row.orientation = orientation;
    }

    // The clock's text and size: the text wrapped and shortened, the dot below it, the height. Writes no style, so it
    // can run from the unread dot's texture swap.
    fit() {
        const clock = Main.panel.statusArea.dateMenu;
        // (Another extension may have taken the text out of the clock: it is then off the stage, and a vertical bar has
        // nothing to fit.)
        const vertical = this._placement.isVertical && clock.contains(clock._clockDisplay);
        this._fitSpacer(clock, vertical);
        this._fitText(clock, vertical);
        this._fitHeight(clock, vertical);
    }

    // A wrapped (vertical) clock changes height when its text does (format settings). (Only measures: restyling the
    // bar from here would restyle the dot inside its own texture swap, which crashes the Shell.)
    _remeasureOnChange() {
        const clock = Main.panel.statusArea.dateMenu;
        const remeasure = () => {
            if (this._placement.isVertical)
                this.fit();
        };
        this._undo.on(clock._clockDisplay, 'notify::text', remeasure);
        // So does the unread dot below it. The stock binding that shows or hides the spacer was connected earlier (in
        // dateMenu.js), so the spacer is already updated when this runs. After a scale change the dot has its new size
        // once its texture, a child, is replaced; notify::height would come during allocation, and Clutter warns.
        this._undo.on(clock._indicator, 'notify::visible', remeasure, 'child-added', remeasure);
        // And when the bar shows after being hidden (under a fullscreen window): St restyles only mapped widgets, so
        // the clock was measured with its old font. (The whole bar is mapped and styled by the time this fires.)
        this._undo.on(this._bar, 'notify::visible', remeasure);
    }

    // The clock's dot goes below its text in a vertical bar; the spacer that balances it in a horizontal one is hidden
    // there (and then has the dot's visibility again, as the stock binding sets it).
    _fitSpacer(clock, vertical) {
        const row = clock.get_first_child();
        const balancesDot = child => child.get_constraints().some(c => c.source === clock._indicator);
        const spacer = row?.get_children().find(balancesDot);
        if (spacer)
            spacer.visible = !vertical && clock._indicator.visible;
    }

    // The stock 12-hour clock pads a one-digit hour with a figure space (a digit wide, invisible); a wrapped line
    // would start with it and look off-centre. So a vertical bar shows the text without it, a horizontal bar the
    // stock text.
    //
    // The stock binding rewrites the padded text on every tick and format change; that fires notify::text, whose
    // handler calls fit() again, which strips it again. The text shown is derived from the label's own text: another
    // extension's text is only stripped (that converges), and the stock text is put back only if the label holds it,
    // stripped. Nothing is written when the text is equal: it would only re-enter that handler.
    _fitText(clock, vertical) {
        // (`_clock?.`: dateMenu._clock exists in Shell 50, not checked in 51; without it there is no stock text.)
        const label = clock._clockDisplay, stock = clock._clock?.clock;
        const stockBare = stock?.replaceAll(FIGURE_SPACE, '');
        const shown = this._textToShow(label.text, stock, stockBare, vertical);
        // A writer that undoes our write on notify::text would loop for ever, each notify after the last write
        // returned.
        const now = GLib.get_monotonic_time();
        if (now - this._writesSince > GLib.USEC_PER_SEC) {
            this._writesSince = now;
            this._writes = 0;
        }
        if (label.text !== shown && this._writes++ < MAX_WRITES_PER_SECOND)
            label.text = shown;
        // Wrapped at words, and inside a word too long for the bar's width (no single line spills out sideways).
        label.clutter_text.set({line_wrap: vertical, line_wrap_mode: Pango.WrapMode.WORD_CHAR});
    }

    _textToShow(current, stock, stockBare, vertical) {
        if (vertical)
            return current.replaceAll(FIGURE_SPACE, '');
        return current === stockBare ? stock : current;
    }

    // Wrapped, the clock is taller; its button ignores the width when sizing its height. Measured unellipsized, its
    // text gets at most a quarter of the bar: a longer one (and one too wide for a horizontal bar) ends in "…" instead
    // of pushing quick settings off the bar. So the clock gets the row's height less what the text has over that
    // quarter: the dot's room comes on top and never costs the text.
    _fitHeight(clock, vertical) {
        const label = clock._clockDisplay, text = label.clutter_text, quarter = this._bar.height / 4;
        text.ellipsize = Pango.EllipsizeMode.NONE;
        if (!vertical) {
            clock.set_height(-1);
            text.ellipsize = Pango.EllipsizeMode.END;
            return;
        }
        const width = this._bar.width - 2 * clock._minHPadding;
        const naturalHeight = actor => actor.get_preferred_height(width)[1];
        const need = naturalHeight(label);
        const total = naturalHeight(clock.get_first_child());
        clock.set_height(total - Math.max(need - quarter, 0));
        text.ellipsize = need <= quarter ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
    }
}
