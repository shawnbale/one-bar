// SPDX-License-Identifier: GPL-3.0-or-later
// One Bar: replaces the top panel and the dock with a single bar on any screen edge.
// What it changes in the Shell, which private internals it uses and what it writes: docs/INTERNALS.md.
// Requirements and decisions: SPEC.md. Settings live in the bar's right-click menu; there is no prefs window.
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Bar} from './shell/bar.js';

export default class OneBar extends Extension {
    enable() {
        this._bar = new Bar({settings: this.getSettings(), path: this.path});
        try {
            this._bar.build();
        } catch (e) {
            this.disable();   // GNOME never calls disable() after a failed enable()
            throw e;
        }
    }

    disable() {
        this._bar?.destroy();
        this._bar = null;
    }
}
