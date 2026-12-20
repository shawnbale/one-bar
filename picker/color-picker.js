#!@GJS@ -m
// SPDX-License-Identifier: GPL-3.0-or-later
// GTK's color dialog, run by One Bar as `gjs -m color-picker.js TITLE ALPHA INITIAL` (GTK cannot run inside the
// Shell): ALPHA is 'alpha' to let the user choose transparency, INITIAL the color it opens with. Prints the chosen
// color on stdout; prints nothing when the dialog is cancelled or closed.
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const [title, alpha, initial] = ARGV;
Gio._promisify(Gtk.ColorDialog.prototype, 'choose_rgba', 'choose_rgba_finish');
// The CPU draws: loading the GPU drivers took most of the time until the dialog showed.
GLib.setenv('GSK_RENDERER', 'cairo', false);
Adw.init();   // (without it GTK looks like the old one)
const color = new Gdk.RGBA();
color.parse(initial);
try {
    const dialog = new Gtk.ColorDialog({title, with_alpha: alpha === 'alpha'});
    print((await dialog.choose_rgba(null, color, null)).to_string());
} catch (e) {
    // A cancelled or closed dialog is no error; anything else goes to stderr (stdout stays empty: no color).
    const dismissed = e instanceof GLib.Error &&
        [Gtk.DialogError.DISMISSED, Gtk.DialogError.CANCELLED].some(code => e.matches(Gtk.DialogError, code));
    if (!dismissed)
        printerr(e);
}
