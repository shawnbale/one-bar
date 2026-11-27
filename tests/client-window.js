// A minimal Wayland client for the tests: one maximized GTK4 window (tests/lib.js clientWindow() spawns it).
// Optional argument: a name that makes the application id and the title distinct (one process per app id).
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

const name = System.programArgs[0] ?? '';
const app = new Gtk.Application({application_id: `local.onebar.TestClient${name}`});
app.connect('activate', () => new Gtk.ApplicationWindow({application: app, title: `onebar-client${name}`}).maximize() ?? app.get_active_window()?.present());
app.run([]);
