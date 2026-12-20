// Test helpers shared by every tests/*.test.js: assertions, test runner, virtual pointer,
// settings presets, fake indicators, state snapshots and leak tracking.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Dash, DashIcon, DashItemContainer} from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

export const UUID = 'one-bar@shawnbale.github.io';
export const W = 1920, H = 1080;
export const POSITIONS = ['bottom', 'top', 'left', 'right'];
export const sleep = ms => Scripting.sleep(ms);

// Every file under the Gio.File `dir`, as sorted relative paths. `skipDir(relative path)` leaves a directory out.
export function filesIn(dir, skipDir = () => false, prefix = '') {
    const found = [];
    for (const info of dir.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null)) {
        const name = info.get_name();
        if (info.get_file_type() !== Gio.FileType.DIRECTORY)
            found.push(prefix + name);
        else if (!skipDir(`${prefix}${name}`))
            found.push(...filesIn(dir.get_child(name), skipDir, `${prefix}${name}/`));
    }
    return found.sort();
}

// ---------------------------------------------------------------- assertions and runner
export function ok(cond, msg = 'assertion failed') {
    if (!cond)
        throw new Error(msg);
}
export function eq(a, b, msg = '') {
    if (JSON.stringify(a) !== JSON.stringify(b))
        throw new Error(`${msg} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
export function near(a, b, tol = 1.5, msg = '') {
    if (Math.abs(a - b) > tol)
        throw new Error(`${msg} expected ~${b}, got ${a}`);
}

let passed = 0, failed = 0, skipped = 0;
// A test that cannot run in this environment (no Yaru, no Ubuntu Dock, ...) calls skip(reason): run.sh prints it as SKIP.
class Skip extends Error {}
// On an Ubuntu host (run.sh starts login.test.js in ubuntu mode there) Yaru and Ubuntu Dock must exist: that is a failure, not a skip.
export function skip(reason) {
    throw GLib.file_test('/usr/share/gnome-shell/modes/ubuntu.json', GLib.FileTest.EXISTS) ? new Error(`${reason}, but this is an Ubuntu host`) : new Skip(reason);
}
// Installed icon theme (e.g. 'Yaru': Ubuntu's, absent on Fedora) and extension (e.g. Ubuntu Dock).
export const hasIconTheme = name => GLib.get_system_data_dirs().some(d => GLib.file_test(`${d}/icons/${name}`, GLib.FileTest.IS_DIR));
export const hasExtension = uuid => !!Main.extensionManager.lookup(uuid);
const only = (GLib.getenv('ONEBAR_ONLY') ?? '').toLowerCase().split('|').filter(Boolean);
const cleanups = [];
// Register something to undo when the current test ends (pass or fail), newest first.
export const defer = fn => cleanups.push(fn);

export async function test(name, fn) {
    if (only.length && !only.some(o => name.toLowerCase().includes(o)))
        return;
    try {
        await fn();
        passed++;
        log(`PASS ${name}`);
    } catch (e) {
        if (e instanceof Skip) {
            skipped++;
            log(`SKIP ${name}: ${e.message}`);
        } else {
            failed++;
            log(`FAIL ${name}: ${e.message}\n   at ${(e.stack ?? '').split('\n').slice(0, 3).join(' <- ')}`);
        }
    }
    for (const fn of cleanups.splice(0).reverse()) {
        try {
            await fn();
        } catch (e) {
            log(`FAIL (cleanup after ${name}): ${e.message}`);
            failed++;
        }
    }
    if (Main.overview.visible)
        Main.overview.hide();
}

// Entry point for a test file: `export const run = harness(async () => {...})`.
// A GLib source removed twice (or after it fired) is only a GLib-CRITICAL without a JS stack. Log the stack
// instead; run.sh fails on those that come from the extension.
for (const [obj, fn] of [[GLib, 'source_remove'], [GLib.Source, 'remove']]) {
    const orig = obj[fn];
    obj[fn] = id => {
        if (!GLib.MainContext.default().find_source_by_id(id))
            log(`BAD-REMOVE ${id} ${new Error().stack.split('\n').slice(1, 5).join(' <- ')}`);
        return orig.call(obj, id);
    };
}

// `login`: the shell has already enabled One Bar at startup (see run.sh), so skip the setup that a test
// runs on a shell without it.
// What the shell looked like when the script started (login tests only; the script starts at startup-complete, with the
// startup overview, if the Shell shows one, still up): the extension instance the shell enabled, the overview state.
export const startup = {};
export const harness = (body, login = false) => {
    let started = false;
    // The Shell connects to startup-complete (its only listener) after importing the script, so a slow import misses it and
    // the script never runs (often on GNOME 51, whose startup is short): emit it again then.
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 3000, () => {
        if (Main.layoutManager._startingUp)
            return GLib.SOURCE_CONTINUE;
        if (!started) {
            log('HARNESS startup-complete came before the script was imported: emitted again');
            Main.layoutManager.emit('startup-complete');
        }
        return GLib.SOURCE_REMOVE;
    });
    return () => {
        if (started)   // (emitted again although the Shell was only slow: never run the script twice)
            return new Promise(() => {});
        started = true;
        return runScript(body, login);
    };
};
async function runScript(body, login) {
    log('HARNESS started');   // run.sh: a log without it is a shell that never ran its script
    try {
        if (login)
            Object.assign(startup, {state: ext()?.state, error: ext()?.error, obj: ext()?.stateObj, overview: Main.overview.visible,
                mode: Main.sessionMode.currentMode, enabledKey: global.settings.get_strv('enabled-extensions').includes(UUID),
                panelOut: Main.panel.get_parent() !== Main.layoutManager.panelBox, startingUp: Main.layoutManager._startingUp});
        await sleep(1500);
        // Park the pointer mid-screen first: it can start at (0, 0) (Fedora, GNOME 51), and the first move away from
        // there would push through the hot-corner barrier and open the overview.
        await parkPointer(300);
        if (!login) {
            // Two stock favourites, and a first overview round trip so the overview's own dash is built.
            setFavorites();
            Main.overview.show();
            await sleep(1000);
            Main.overview.hide();
            await sleep(1000);
        }
        await body();
    } catch (e) {
        failed++;
        log(`FAIL harness: ${e}\n   at ${e.stack}`);
    }
    log(`SUMMARY ${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ''}`);
    Meta.exit(failed ? Meta.ExitCode.ERROR : Meta.ExitCode.SUCCESS);
}

// ---------------------------------------------------------------- extension access and settings
export const ext = () => Main.extensionManager.lookup(UUID);
export const inst = () => ext().stateObj;
export const panel = () => Main.panel;
export const monitor = () => Main.layoutManager.primaryMonitor;
export const uiScale = () => St.ThemeContext.get_for_stage(global.stage).scale_factor;
const module = file => import(ext().dir.get_child(file).get_uri());
export const shellModule = module;   // a module of the running extension, e.g. 'shell/clock.js'
// Replaces UndoStack.prototype.do (every undoable change of enable() goes through it, or through on()) by
// `fn(register, change, undo)`: `register(change, undo)` does what the stock method does. Returns the function that puts it back.
export async function patchUndoDo(fn) {
    const {UndoStack} = await module('shell/undoStack.js'), real = UndoStack.prototype.do;
    UndoStack.prototype.do = function (change, undo) {
        return fn((c, u) => real.call(this, c, u), change, undo, this);
    };
    return () => (UndoStack.prototype.do = real);
}
// The errors of undos that fail from now on, until the test ends (not logged: run.sh fails on a logged error).
export async function undoErrors() {
    const {UndoStack} = await module('shell/undoStack.js'), real = UndoStack.report, errors = [];
    UndoStack.report = e => errors.push(String(e));
    defer(() => (UndoStack.report = real));
    return errors;
}
// The `step`-th undoable change counted from now (1-based) throws 'injected': before its change runs (its undo is registered
// first, as always), or right after it with `after`. Returns the function that stops it.
export function failDoAt(step, after = false) {
    let n = 0;
    return patchUndoDo((register, change, undo) => {
        if (++n !== step)
            return register(change, undo);
        if (after)
            register(change, undo);
        else
            register(() => {}, undo);
        throw new Error('injected');
    });
}
// Replaces UndoStack.prototype.add (an undo whose change has happened) by `fn(register, undo, stack)`; as patchUndoDo.
export async function patchUndoAdd(fn) {
    const {UndoStack} = await module('shell/undoStack.js'), real = UndoStack.prototype.add;
    UndoStack.prototype.add = function (undo) {
        return fn(u => real.call(this, u), undo, this);
    };
    return () => (UndoStack.prototype.add = real);
}
// Every registration of one enable() in order, as [owner class name, 'do' or 'add'] (`run` is what enable() runs).
export async function registrations(run) {
    const list = [], name = stack => stack._owner.constructor.name;
    const restores = [await patchUndoDo((register, change, undo, stack) => {
        list.push([name(stack), 'do']);
        return register(change, undo);
    }), await patchUndoAdd((register, undo, stack) => {
        list.push([name(stack), 'add']);
        return register(undo);
    })];
    try {
        run();
    } finally {
        restores.forEach(restore => restore());
    }
    return list;
}
// The `step`-th registration (do or add, counted from now, 1-based) throws 'injected' right after it: a do after its
// change ran, an add after its undo was registered. Returns the function that stops it.
export async function failRegistrationAt(step) {
    let n = 0;
    const restores = [await patchUndoDo((register, change, undo) => {
        register(change, undo);
        if (++n === step)
            throw new Error('injected');
    }), await patchUndoAdd((register, undo) => {
        register(undo);
        if (++n === step)
            throw new Error('injected');
    })];
    return () => restores.forEach(restore => restore());
}
// Every undo of enable() does its work and then throws, `which` of them only (1-based, in registration order; 0: all).
// `calls` counts the undos called.
export async function throwingUndos(which = 0) {
    let n = 0;
    const calls = {n: 0}, wrap = undo => {
        const mine = ++n;
        return () => {
            calls.n++;
            undo();
            if (!which || which === mine)
                throw new Error('injected undo');
        };
    };
    const restores = [await patchUndoDo((register, change, undo) => register(change, wrap(undo))),
        await patchUndoAdd((register, undo) => register(wrap(undo)))];
    return {calls, total: () => n, restore: () => restores.forEach(restore => restore())};
}
// The classes of the optional widgets: {OverflowTray, ClockBubble}.
export const widgets = async () => ({...await module('shell/overflowTray.js'), ...await module('shell/clockBubble.js')});
export const side = n => St.Side[n.toUpperCase()];

export async function enable() {
    Main.extensionManager.enableExtension(UUID);
    await sleep(150);
    // 51 serialises enable/disable behind an AsyncMutex: allow for a slow turn before judging the state.
    for (let i = 0; i < 30 && ext().state !== 1 /* ENABLED */ && ext().state !== 3 /* ERROR */; i++)
        await sleep(100);
    ok(ext().state === 1 /* ENABLED */, `extension state ${ext().state}: ${ext().error}`);
}
export async function disable() {
    Main.extensionManager.disableExtension(UUID);
    await sleep(150);
    for (let i = 0; i < 30 && ext().state === 1 /* ENABLED */; i++)   // (51 runs it behind an AsyncMutex)
        await sleep(100);
}

// ---------------------------------------------------------------- menus without animation
// PopupMenu open()/close() take a boolean-ish `animate` on 50 (one parameter: false means none, any object animates in a
// PopupSubMenu) and a `{animate}` object on 51 (`open(params = {})`: no counted parameter; a boolean or 0 there means the
// default, i.e. animated). The parameter count tells them apart, so this picks the argument that means "no animation".
const noAnimation = menu => (menu.open.length ? false : {animate: false});
// Show or hide `menu` at once, in this frame. Not for ModalDialog (its close() takes a timestamp).
export const showMenu = menu => menu.open(noAnimation(menu));
export const closeMenu = menu => menu.close(noAnimation(menu));

// The tests' baseline, not the schema's defaults (position: the schema says left; most tests were written for a bottom bar).
const DEFAULTS = {position: 'bottom', 'auto-hide': false, 'overflow-tray': true, 'clock-bubble': true, thickness: 48, monitor: '', 'panel-color': '', 'text-color': ''};
let prefsObj;
// The extension's settings, as a separate Gio.Settings object (same memory backend).
export function prefs() {
    const schemas = Gio.SettingsSchemaSource.new_from_directory(`${ext().path}/schemas`,
        Gio.SettingsSchemaSource.get_default(), false);
    return prefsObj ??= new Gio.Settings({settings_schema: schemas.lookup('org.gnome.shell.extensions.one-bar', false)});
}
export const setPref = (k, v) => prefs()[{string: 'set_string', number: 'set_int', boolean: 'set_boolean'}[typeof v]](k, v);
export function setPrefs(over = {}) {
    for (const [k, v] of Object.entries({...DEFAULTS, ...over}))
        setPref(k, v);
}
// GNOME's interface settings, with `keys` put back when the test ends.
export function interfaceSettings(...keys) {
    const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), saved = keys.map(k => iface.get_value(k));
    defer(() => keys.forEach((k, i) => iface.set_value(k, saved[i])));
    return iface;
}
// The theme's look of the bar or the stock panel `a`: colours and font (not its size: the bar sets that from its thickness),
// and those of its focused clock button (the focus ring carries the accent colour).
const rgba = c => c && [c.red, c.green, c.blue, c.alpha];
export function look(a) {
    const n = a.get_theme_node(), f = n.get_font(), clock = Main.panel.statusArea.dateMenu;
    clock.grab_key_focus();
    const c = clock.get_theme_node();
    global.stage.set_key_focus(null);
    return {bg: rgba(n.get_background_color()), fg: rgba(n.get_foreground_color()), family: f.get_family(), weight: f.get_weight(),
        focusBg: rgba(c.get_background_color()), focusFg: rgba(c.get_foreground_color()), focusShadow: rgba(c.get_box_shadow()?.color)};
}
// An AppIndicator-like fake (ubuntu-appindicators, appindicatorsupport): a PanelMenu.Button holding a 'panel-status-indicators-box'
// with its icon: fixed-size (its own icon-size setting, 16 px), `padding: 0`, and in compact mode `-natural-hpadding: 10px`.
// Returns the icon.
export function addIndicator(name, size, buttonStyle) {
    const b = new PanelMenu.Button(0.5, name), box = new St.BoxLayout({style_class: 'panel-status-indicators-box'});
    const icon = new St.Icon({icon_name: 'dialog-information-symbolic', style_class: 'system-status-icon'});
    if (size)
        icon.set({style: 'padding: 0', height: size, icon_size: size});
    box.add_child(icon);
    b.add_child(box);
    b.set_style(buttonStyle ?? null);
    Main.panel.addToStatusArea(name, b, 0, 'right');
    defer(() => b.destroy());
    return icon;
}
export const addIndicators = () => ({em: addIndicator('fakeEm'), fixed16: addIndicator('fakeFixed', 16), compact: addIndicator('fakeCompact', 16, '-natural-hpadding: 10px')});
// The ink [x, width] in px, in the label's own coordinates, of the wrapped line of its text that holds `needle`.
export function timeInk(label, needle) {
    const bytes = new TextEncoder().encode(label.text), it = label.clutter_text.get_layout().get_iter();   // (Pango indices count UTF-8 bytes)
    do {
        if (new TextDecoder().decode(bytes.slice(it.get_index(), it.get_index() + it.get_line_readonly().length)).includes(needle)) {
            const [ink] = it.get_line_extents();
            return [ink.x / Pango.SCALE, ink.width / Pango.SCALE];
        }
    } while (it.next_line());
    ok(false, `a line holds ${needle}`);
}
// The clock label showing the faked WallClock text `fake` as the stock binding writes it, the bar then showing `want`. The real
// clock's minute tick may overwrite it meanwhile, so it is written again (at most 3 times); the final text is asserted.
export async function showClockText(label, fake, want) {
    let n = 0;
    do {
        label.text = fake;
        await sleep(400);
    } while (label.text !== want && ++n < 3);
    eq(label.text, want, 'the faked clock text is shown without the pad');
}
// For a test that puts its own text in the clock: waits for the next minute if the stock tick would overwrite it within `seconds`.
export async function clearOfTick(seconds) {
    const left = 60 - GLib.DateTime.new_now_local().get_seconds();
    left < seconds && await sleep((left + 1) * 1000);
}
// Live settings object of the running extension.
export const settings = () => bar()._settings;

// ---------------------------------------------------------------- the parts of the running extension
// The Bar (shell/bar.js) holds them all.
export const bar = () => inst()._bar;
// Tests reach the extension's parts only through these, so a part that moves to another module is changed here once.
export const barActor = () => bar()?.actor;
export const ourDash = () => bar()?._ownDash?.actor;   // (null after disable())
export const barMenu = () => bar()._settingsMenu.popup;
export const overflowTray = () => bar()._tray;
export const clockBubble = () => bar()._bubble;
export const dragCover = () => bar()._edgeResize._dragCover;
export const slidOut = () => bar()._autoHide.isSlidOut;
export const placement = () => bar()._placement;
export const edgeDir = () => placement().edgeDir;
export const setEdgeDir = dir => (placement().edgeDir = dir);
export const barSide = () => placement().side;
export const appliedVertical = () => placement().isVertical;
export const logicalThickness = () => bar()._thickness.logical;
export const liveThickness = () => (bar()._thickness.isLive ? bar()._thickness.logical : null);
// Sets the live thickness, which applies it at once, as the drag and the slider do; null ends the drag (storing its value).
export function setLiveThickness(t) {
    if (t === null)
        bar()._thickness.commit();
    else
        bar()._thickness.setLive(t);
}
export const applySettings = () => bar()._apply();
export const paintBar = () => bar()._colors.paint();
export const pickColor = (key, title) => bar()._settingsMenu._pick(key, title);
export const colorPicker = () => bar()._colorPicker._picker;
export const stageEvent = event => bar()._edgeResize._onStageEvent(global.stage, event);
export const placeLabel = item => bar()._ownDash.placeLabel(item);
export const positionItems = () => bar()._settingsMenu._positionItems;
export const monitorItems = () => bar()._settingsMenu._monitorItems;
export const monitorSubmenu = () => bar()._settingsMenu._monitorSubmenu;
export const panelBoxes = () => bar()._boxes;
export const boxWrappers = () => bar()._wraps;
// Every undo the extension holds: the Bar's and those of the modules it made.
export const undoSize = () => bar()._undo.size + Object.values(bar()).reduce((n, part) => n + (part?._undo?.size ?? 0), 0);

// Disable (if needed), preset the settings, enable, park the pointer mid-screen. Returns the instance.
export async function fresh(over = {}) {
    if (ext().state === 1)
        await disable();
    setPrefs(over);
    await enable();
    await move(960, 540, 50);
    await sleep(500);
    return inst();
}

// Set the dash favourites to the first `n` installed apps (or the two stock defaults if n is omitted).
const shellSettings = () => new Gio.Settings({schema_id: 'org.gnome.shell'});
export function setFavorites(n) {
    const ids = n === undefined ? ['org.gnome.Nautilus.desktop', 'org.gnome.TextEditor.desktop']
        : Shell.AppSystem.get_default().get_installed().filter(a => a.should_show())
            .map(a => a.get_id()).sort().slice(0, n);
    if (ids.length < n)
        throw new Error(`only ${ids.length} apps for ${n} favourites (run.sh adds 70 dummy apps)`);
    shellSettings().set_strv('favorite-apps', ids);
    return ids;
}

// ---------------------------------------------------------------- virtual pointer
let _ptr;
const ptr = () => (_ptr ??= global.stage.get_context().get_backend().get_default_seat()
    .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE));
const now = () => GLib.get_monotonic_time();
export async function move(x, y, wait = 80) {
    ptr().notify_absolute_motion(now(), x, y);
    await sleep(wait);
}
export async function button(b, down, wait = 60) {
    ptr().notify_button(now(), b, down ? Clutter.ButtonState.PRESSED : Clutter.ButtonState.RELEASED);
    await sleep(wait);
}
export async function click(x, y, b = Clutter.BUTTON_PRIMARY) {
    await move(x, y);
    await button(b, true);
    await button(b, false, 200);
}
export const rclick = (x, y) => click(x, y, Clutter.BUTTON_SECONDARY);
// One wheel notch at the pointer (Clutter.ScrollDirection.UP / DOWN).
export async function scroll(direction, wait = 300) {
    ptr().notify_discrete_scroll(now(), direction, Clutter.ScrollSource.WHEEL, Clutter.ScrollFinishFlags.NONE);
    await sleep(wait);
}
let _kbd;
export async function keyEvent(keyval, pressed, wait = 300) {   // one press or one release, for keys held while others are typed
    _kbd ??= global.stage.get_context().get_backend().get_default_seat()
        .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    _kbd.notify_keyval(now(), keyval, pressed ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED);
    await sleep(wait);
}
export async function pressKey(keyval) {
    await keyEvent(keyval, true, 0);
    await keyEvent(keyval, false);
}
// A fullscreen window on or off, and the Shell's reaction.
export async function fullscreen(w, on, wait = 800) {
    on ? w.make_fullscreen() : w.unmake_fullscreen();
    await sleep(wait);
}
export const parkPointer = (wait = 100) => move(960, 540, wait);

// ---------------------------------------------------------------- geometry helpers
export const rect = a => [...a.get_transformed_position(), ...a.get_transformed_size()];
export const centre = a => {
    const [x, y, w, h] = rect(a);
    return [x + w / 2, y + h / 2];
};
export function workArea() {
    const r = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
    return [r.x, r.y, r.width, r.height];
}
// Expected bar rect and work area for a position and thickness in logical px (1920x1080 monitor).
export function expected(pos, thickness) {
    const t = thickness * uiScale();
    return {
        top: {bar: [0, 0, W, t], wa: [0, t, W, H - t]},
        bottom: {bar: [0, H - t, W, t], wa: [0, 0, W, H - t]},
        left: {bar: [0, 0, t, H], wa: [t, 0, W - t, H]},
        right: {bar: [W - t, 0, t, H], wa: [0, 0, W - t, H]},
    }[pos];
}
// A point on the hidden bar's 1 px sliver.
export const sliver = pos => ({top: [960, 0], bottom: [960, H - 1], left: [0, 540], right: [W - 1, 540]}[pos]);
// A point in the strip along the bar's inner edge that starts a resize drag: `d` px inside the bar,
// at coordinate `along` of the bar's length (default: a spot left of the screen centre / above it).
export const resizeStrip = (pos, along = pos === 'left' || pos === 'right' ? 600 : 700, t = 48, d = 1.5) =>
    ({top: [along, t - d], bottom: [along, H - t + d], left: [t - d, along], right: [W - t + d, along]}[pos]);
// Point `d` logical px from the bar's screen edge (toward the screen centre), at coordinate `along`.
export const pointAt = (pos, d, along) => ({top: [along ?? 700, d], bottom: [along ?? 700, H - d],
    left: [d, along ?? 600], right: [W - d, along ?? 600]}[pos]);
export const CURSOR = Clutter.CursorType;
export const resizeCursor = pos => pos === 'top' || pos === 'bottom' ? CURSOR.NS_RESIZE : CURSOR.EW_RESIZE;
export const isVertical = pos => pos === 'left' || pos === 'right';
// The bar's current thickness in px (its size across the short axis).
export const thickness = pos => rect(barActor())[isVertical(pos) ? 2 : 3];
// [start, end] of an actor along the bar's long axis.
export const span = (pos, a) => {
    const [x, y, w, h] = rect(a);
    return isVertical(pos) ? [y, y + h] : [x, x + w];
};
// How many px of the bar are on screen (it sticks out of the edge by thickness minus this).
export function visiblePx(pos) {
    const [x, y, w, h] = rect(barActor());
    return {bottom: H - y, top: y + h, left: x + w, right: W - x}[pos];
}
// A point on the bar's own background (not on any child) away from the resize strip, or throws with what covers its centre.
export function barBackground() {
    const bar = barActor(), [x0, y0, w, h] = rect(bar);
    for (let i = 0; i < 400; i++) {
        const [x, y] = w > h ? [x0 + 20 + i * (w - 40) / 400, y0 + h / 3] : [x0 + w / 3, y0 + 20 + i * (h - 40) / 400];
        if (global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y) === bar)
            return [x, y];
    }
    throw new Error(`no bar background point (bar ${[x0, y0, w, h]}; at its centre: ${pickAt(x0 + w / 2, y0 + h / 2)})`);
}
export const pickAt = (x, y) => global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
// App icons of our dash (the DashIcon buttons).
export const dashIcons = () => ourDash()._box.get_children().map(i => i.child).filter(c => c?.app);

// ---------------------------------------------------------------- fake third-party indicators
let fakes = 0;
// A PanelMenu.Button like the ones other extensions add; destroyed when the test ends unless `keep`.
export function addFake(box = 'right', keep = false) {
    const b = new PanelMenu.Button(0, 'fake');
    b.menu.addAction('Item', () => {});
    b.add_child(new St.Icon({icon_name: 'dialog-information-symbolic', style_class: 'system-status-icon'}));
    Main.panel.addToStatusArea(`fake${++fakes}`, b, 0, box);
    let gone = false;
    b.connect('destroy', () => (gone = true));   // tests may destroy it themselves
    if (!keep)
        defer(() => gone || b.destroy());
    return b;
}

// ---------------------------------------------------------------- the clock and its unread dot
export const clock = () => Main.panel.statusArea.dateMenu, label = () => clock()._clockDisplay, dot = () => clock()._indicator;
export const boxes = () => [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox];
// The clock's row (spacer, text, dot), the theme's gap in it, and its spacer.
export const row = () => clock().get_first_child(), gap = () => row().get_theme_node().get_length('spacing');
export const pad = () => row().get_children().find(c => c.get_constraints().some(k => k.source === dot()));
export const lines = () => label().clutter_text.get_layout().get_line_count();
// Until a relayout runs, an actor's size reads as its preferred size, which for the clock includes its 10 px margin: wait for it.
export async function relaidOut(a) {
    for (let i = 0; i < 50 && !a.has_allocation(); i++)
        await sleep(20);
}
// (Relaid out first: the minute may have changed just now.)
export const plain = async () => (await relaidOut(label()), {width: rect(label())[2], height: rect(label())[3], lines: lines()});
// Everything whose place along the bar must not depend on the dot.
export const layout = () => [...boxes(), ourDash(), clock()].map(a => rect(a).map(Math.round));
// The panel's boxes take only their natural size along the bar.
export function natural(vertical, msg) {
    boxes().forEach((b, i) => {
        const [, , w, h] = rect(b);
        near(vertical ? h : w, (vertical ? b.get_preferred_height(w) : b.get_preferred_width(h))[1], 1, `${msg}: box ${i}`);
    });
}
// A real notification; a low-urgency one shows no banner, only the dot. Destroyed when the test ends (and before: destroy()).
export function notify(source = MessageTray.getSystemSource(), urgency = MessageTray.Urgency.LOW) {
    const n = new MessageTray.Notification({source, title: 'Unread', body: 'text', urgency});
    n.connect('destroy', () => (n.gone = true));
    defer(() => n.gone || n.destroy());
    source.addNotification(n);
    return n;
}
// A fake indicator (its icon and an expanding label, in a row). Returns the indicator and the label.
export function addExpanding(side) {
    const b = addFake(side), text = new St.Label({text: 'abc', y_expand: true, y_align: Clutter.ActorAlign.CENTER});
    const r = new St.BoxLayout(), [icon] = b.get_children();
    b.remove_child(icon);
    [icon, text].forEach(a => r.add_child(a));
    b.add_child(r);
    return [b, text];
}

// ---------------------------------------------------------------- state snapshots
// The stock methods One Bar patches through InjectionManager (an own property where the stock class has none
// would hide later patches of the parent class, e.g. AppIcon.prototype.popupMenu, by other extensions).
const PATCHED = [[DashIcon.prototype, 'popupMenu'], [Dash.prototype, 'handleDragOver'], [Dash.prototype, '_adjustIconSize'],
    [DashItemContainer.prototype, 'showLabel']];
const deadBoxes = new WeakSet();
// Everything enable() must restore on disable().
const ids = new WeakMap();
let lastId = 0;
const idOf = actor => ids.get(actor) ?? (ids.set(actor, ++lastId), lastId);
export function snapshot() {
    const P = Main.panel, lm = Main.layoutManager, qs = P.statusArea.quickSettings;
    const clock = P.statusArea.dateMenu, text = clock._clockDisplay.clutter_text;
    const name = a => a.name || a.constructor.name;
    const boxes = [P._leftBox, P._centerBox, P._rightBox];
    for (const b of boxes)   // watched from the first snapshot on: a destroyed stock box is never alive again
        b._libWatched ||= !!b.connect('destroy', () => deadBoxes.add(b));
    // Hot-corner barrier lengths (0: no barrier).
    const barrier = b => (b ? Math.max(b.x2 - b.x1, b.y2 - b.y1) : 0);
    return {
        boxesAlive: boxes.map(b => !deadBoxes.has(b) && b.get_parent() === P),
        corners: lm.hotCorners.map(c => c && [barrier(c._verticalBarrier), barrier(c._horizontalBarrier)]),
        ownPatched: PATCHED.map(([proto, m]) => Object.hasOwn(proto, m)),
        panelIdx: lm.panelBox.get_children().indexOf(P), panelBoxKids: lm.panelBox.get_n_children(),
        panelKids: P.get_children().map(name),
        qsOrder: qs._indicators.get_children().map(idOf),   // the stock system indicator is added last
        panelGeom: [...P.get_transformed_position(), ...P.get_transformed_size()],
        boxKids: [P._leftBox, P._centerBox, P._rightBox].map(b => b.get_children().map(name)),
        orient: [P._leftBox, P._centerBox, P._rightBox, qs._indicators].map(a => a.orientation),
        wrap: text.line_wrap, align: text.line_alignment, clockH: clock.height,
        clockPrefH: clock.get_preferred_height(-1),
        arrows: Object.entries(P.statusArea).map(([k, i]) => [k, i.menu?._boxPointer?._arrowSide]),
        aligns: Object.entries(P.statusArea).map(([k, i]) => [k, i?.get_first_child()?.x_align]),
        clockIsStock: clock._clockDisplay.text === clock._clock.clock,   // (not the text itself: it changes with the minute)
        workArea: workArea(), uiKids: Main.uiGroup.get_n_children(), tracked: lm._trackedActors.length,
        cursor: global.stage.cursor_type, modal: Main.modalCount,
        overviewDash: [Main.overview.dash.visible, Main.overview.dash.natural_height_set],
        ctrlAltTab: Main.ctrlAltTabManager._items.map(i => i.root === P),
        _ui: Main.uiGroup.get_children(),   // not compared; names leaked actors in a failure message
    };
}
// Fails listing only the snapshot fields that differ from `base` (except those named in `skip`).
export function same(base, msg = '', skip = []) {
    const cur = snapshot(), bad = Object.keys(base).filter(k => k[0] !== '_' && !skip.includes(k) &&
        JSON.stringify(base[k]) !== JSON.stringify(cur[k]));
    if (!bad.length)
        return;
    const extra = cur._ui.filter(a => !base._ui.includes(a)).map(a => `${a.constructor.name}.${a.style_class}`);
    throw new Error(`${msg} snapshot differs: ${bad.map(k =>
        `${k}: ${JSON.stringify(base[k])} -> ${JSON.stringify(cur[k])}`).join('; ')} [new in uiGroup: ${extra}]`);
}

// ---------------------------------------------------------------- leak tracking (lifecycle tests)
const sources = new Map();
// Record every GLib timeout/idle source created from JS until it is removed or returns false.
export function trackSources() {
    for (const fn of ['timeout_add', 'idle_add']) {
        const orig = GLib[fn];
        GLib[fn] = function (...a) {
            const cb = a[a.length - 1];
            a[a.length - 1] = (...x) => {
                const r = cb(...x);
                if (!r)
                    sources.delete(id);
                return r;
            };
            const id = orig.apply(GLib, a);
            sources.set(id, new Error().stack.split('\n').slice(1, 3).join(' <- '));
            return id;
        };
    }
    for (const [obj, fn] of [[GLib.Source, 'remove'], [GLib, 'source_remove']]) {   // the stock Dash uses GLib.source_remove
        const remove = obj[fn];
        obj[fn] = id => {
            sources.delete(id);
            return remove.call(obj, id);
        };
    }
}
export const liveSources = () => [...sources.values()];
// Number of signal handlers connected on each object. Handler ids are process-wide counters, so
// probe every id up to the newest one.
export function liveHandlers(...objs) {
    const probe = global.stage.connect('notify::name', () => {});
    global.stage.disconnect(probe);
    return objs.map(o => {
        if (!(o instanceof GObject.Object))   // JS-only emitters (Main.overview, layoutManager)
            return Object.values(o._signalConnections ?? {}).filter(c => !c.disconnected).length;
        let n = 0;
        for (let id = 1; id <= probe; id++)
            n += GObject.signal_handler_is_connected(o, id) ? 1 : 0;
        return n;
    });
}

export async function screenshot(name) {
    const path = `${GLib.getenv('ONEBAR_SHOTS')}/${name}.png`;
    const stream = Gio.File.new_for_path(path).replace(null, false, Gio.FileCreateFlags.NONE, null);
    await new Shell.Screenshot().screenshot(false, stream);
    stream.close(null);
    return path;
}

// A maximized Wayland client window (tests/client-window.js) covering the work area; killed when the test ends.
// `name` makes a distinct application (and title): the same app id would only activate the first window again.
// (Use a new name per test: the last test's window may still be closing, and a request to a window that is gone kills the Shell.)
export async function clientWindow(name = '') {
    const proc = Gio.Subprocess.new(['gjs', '-m', `${ext().path}/tests/client-window.js`, name], Gio.SubprocessFlags.NONE);
    defer(() => proc.force_exit());
    for (let i = 0; i < 100; i++) {
        const w = global.get_window_actors().map(a => a.meta_window).find(w => w.title === `onebar-client${name}`);
        if (w) {
            await sleep(800);
            return w;
        }
        await sleep(100);
    }
    throw new Error('client window did not appear');
}

// The "Position" row of the bar menu (the first row is the "Minimize all windows" action).
export const positionRow = () => barMenu()._getMenuItems().find(i => i.label.text === 'Position');
