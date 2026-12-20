// SPDX-License-Identifier: GPL-3.0-or-later
// Fits the stock clock (statusArea.dateMenu) to the bar: in a vertical bar its text is wrapped and shortened and the unread dot
// goes below it; in a horizontal one the stock text and layout are as they were. Private internals touched: docs/INTERNALS.md.
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UndoStack} from './undoStack.js';

export class Clock {
    // `bar` is the bar actor, `placement` the bar's Placement (read live).
    constructor({bar, placement}) {
        this._bar = bar;
        this._placement = placement;
        this._clockWrites = this._clockSince = 0;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            const clock = Main.panel.statusArea.dateMenu;
            // (No closing of the open panel menu before the popup sides are reset: see the bar.)
            const clockText = clock._clockDisplay.clutter_text;
            const [ellipsize, wrapMode] = [clockText.ellipsize, clockText.line_wrap_mode];
            this._undo.add(() => clockText.set({ellipsize, line_wrap_mode: wrapMode}));
            // A wrapped (vertical) clock changes height when its text does (format settings).
            // (Only measures: restyling the bar from here would restyle the dot inside its own texture swap, which crashes the Shell.)
            const remeasure = () => this._placement.isVertical && this.fit();
            this._undo.on(clock._clockDisplay, 'notify::text', remeasure);
            // So does the unread dot below it. (The stock spacer's binding is connected in dateMenu.js's constructor, so it
            // has run by then. After a scale change the dot has its new size once its texture, a child, is replaced; notify::height
            // would come during allocation, and Clutter warns.)
            this._undo.on(clock._indicator, 'notify::visible', remeasure, 'child-added', remeasure);
            // And when the bar shows after being hidden (under a fullscreen window): St restyles only mapped widgets, so the clock
            // was measured with its old font. (The whole bar is mapped and styled by the time this fires.)
            this._undo.on(this._bar, 'notify::visible', remeasure);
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

    // The clock's text and size: the text wrapped and shortened, the dot below it, the height. Writes no style, so it can run
    // from the unread dot's texture swap.
    fit() {
        const clock = Main.panel.statusArea.dateMenu, row = clock.get_first_child(), text = clock._clockDisplay.clutter_text;
        // (Another extension may have taken the text out of the clock: it is then off the stage, and a vertical bar has nothing to fit.)
        const vertical = this._placement.isVertical && clock.contains(clock._clockDisplay);
        // The clock's dot goes below its text in a vertical bar; the spacer that balances it in a horizontal one is hidden there
        // (and then has the dot's visibility again, as the stock binding sets it).
        const spacer = row?.get_children().find(c => c.get_constraints().some(k => k.source === clock._indicator));
        spacer && (spacer.visible = !vertical && clock._indicator.visible);
        // The stock 12-hour clock pads a one-digit hour with a figure space (a digit wide, invisible): a wrapped line would
        // start with it and look off-centre. A vertical bar shows the clock's text without it, a horizontal one the stock text.
        // The stock binding rewrites the padded text on every tick and format change; that fires notify::text, whose handler
        // (enable()) calls this again and strips it again. Derived from the label's own text: another extension's text is only
        // stripped (which converges, so no ping-pong with one that re-sets its text on notify::text), and the stock text is put
        // back only if the label still holds it, stripped. No write when equal: it would only re-enter that handler.
        const label = clock._clockDisplay, stock = clock._clock?.clock, bare = stock?.replaceAll('\u2007', '');
        const shown = vertical ? label.text.replaceAll('\u2007', '') : label.text === bare ? stock : label.text;
        // (A writer that undoes our write on notify::text would loop for ever, each notify arriving after the last write returned:
        // at most 20 writes a second, then its text stays until the next second.)
        const now = GLib.get_monotonic_time();
        if (now - this._clockSince > GLib.USEC_PER_SEC)
            [this._clockSince, this._clockWrites] = [now, 0];
        if (label.text !== shown && this._clockWrites++ < 20)
            label.text = shown;
        // Wrapped at words, and inside a word too long for the bar's width (no single line spills out sideways).
        text.set({line_wrap: vertical, line_wrap_mode: Pango.WrapMode.WORD_CHAR});
        // Wrapped, the clock is taller; its button ignores the width when sizing its height. Measured unellipsized, its text gets
        // at most a quarter of the bar: a longer one (and one too wide for a horizontal bar) ends in "…" instead of
        // pushing quick settings off the bar. So the clock gets the row's height less what the text has over that quarter: the dot's
        // room comes on top and never costs the text.
        text.ellipsize = Pango.EllipsizeMode.NONE;
        const [need, total] = vertical ? [label, row].map(a => a.get_preferred_height(this._bar.width - 2 * clock._minHPadding)[1]) : [];
        clock.set_height(vertical ? total - Math.max(need - this._bar.height / 4, 0) : -1);
        text.ellipsize = vertical && need <= this._bar.height / 4 ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
    }
}
