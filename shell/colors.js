// SPDX-License-Identifier: GPL-3.0-or-later
import Cogl from 'gi://Cogl';

// A color setting as an `rgba()` St takes in an inline style (it drops 8-digit hex); '' if it is no color.
export const cssColor = s => {
    const [ok, c] = Cogl.Color.from_string(s);
    return ok ? `rgba(${c.red},${c.green},${c.blue},${c.alpha / 255})` : '';
};
