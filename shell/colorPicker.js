// SPDX-License-Identifier: GPL-3.0-or-later
// GTK's color dialog, run in a helper process (picker/color-picker.js): GTK cannot run inside the Shell.
// One dialog at a time. Its result is dropped when it comes after destroy() or a newer choice, and when it is no color
// (cancelled: the helper prints nothing).
import Gio from 'gi://Gio';

import {cssColor} from './colors.js';

export class ColorPicker {
    // `path` is the extension's directory.
    constructor(path) {
        this._path = path;
        this._picker = null;
    }

    // Opens the dialog on `startColor`; `alpha` lets the user choose transparency. `onColor(color)` gets an `rgba()`.
    choose(title, alpha, startColor, onColor) {
        this._picker?.force_exit();
        const picker = Gio.Subprocess.new(['gjs', '-m', `${this._path}/picker/color-picker.js`, title,
            alpha ? 'alpha' : '', startColor], Gio.SubprocessFlags.STDOUT_PIPE);
        this._picker = picker;
        picker.communicate_utf8_async(null, null, (_picker, res) => {
            const color = cssColor(picker.communicate_utf8_finish(res)[1].trim());
            if (this._picker === picker && color)
                onColor(color);
        });
    }

    destroy() {
        this._picker?.force_exit();   // (nothing is written after destroy())
        this._picker = null;
    }
}
