// The chosen colors ("Panel color", "Font/system icons color", "Reset colors") and the picker that chooses them.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {
    harness, test, ok, eq, defer, fresh, disable, sleep, rect, setPref, prefs, click, pressKey, closeMenu, showMenu, snapshot,
    same, clientWindow, interfaceSettings, addIndicator, notify, look, label, dot, parkPointer, POSITIONS, barActor, ourDash,
    barMenu, overflowTray, colorPicker
} from './lib.js';

const RED = '#e01b24', BLUE = 'rgb(26,95,180)', BLUE_HEX = '#1a5fb4ff', RED_HEX = '#e01b24ff';
const area = () => Main.panel.statusArea;
const fg = a => a.get_theme_node().get_foreground_color().to_string();
const bg = a => a.get_theme_node().get_background_color().to_string();
const dots = () => area().activities.get_first_child().get_children().map(d => d._dot);   // the workspace dots
const runningDots = () => ourDash()._box.get_children().map(c => c.child?._dot).filter(Boolean);
// Every single-color part of the bar and how its color is read.
const parts = () => ({clock: fg(label()), quickSettings: fg(area().quickSettings._indicators.get_children().find(c => c.visible)),
    showApps: fg(ourDash()._showAppsIcon.icon.icon ?? ourDash()._showAppsIcon.icon), unread: fg(dot()), arrow: overflowTray() ? fg(overflowTray()._icon) : [],
    workspaceDots: dots().map(bg), runningDots: runningDots().map(bg)});
const flat = p => [...new Set(Object.values(p).flat())];
const item = text => barMenu()._getMenuItems().find(i => i.label?.text === text);
const overview = async shown => {
    Main.overview[shown ? 'show' : 'hide']();
    await sleep(1000);
};
// The picker's window, once it is up (null: none came).
const picker = async title => {
    for (let i = 0; i < 100; i++) {
        const w = global.get_window_actors().map(a => a.meta_window).find(x => x.title === title);
        if (w) {
            await sleep(800);
            return w;
        }
        await sleep(100);
    }
    return null;
};
const pickers = () => global.get_window_actors().map(a => a.meta_window).filter(w => ['Panel color', 'Font/system icons color'].includes(w.title));
const gone = async () => {
    for (let i = 0; i < 50 && pickers().length; i++)
        await sleep(100);
    return pickers().length === 0;
};
// A click in the picker, at a place relative to its frame (negative x: from the right).
const clickIn = (w, x, y) => {
    const r = w.get_frame_rect();
    return click(r.x + (x < 0 ? r.width + x : x), r.y + y);
};
const SELECT = [-45, 24], CANCEL = [45, 24], SWATCH = [34, 73];   // (the first palette color: #99c1f1)
const choose = text => {
    showMenu(barMenu());
    item(text).activate(Clutter.get_current_event());
    closeMenu(barMenu());
};

export const run = harness(async () => {
    await pressKey(Clutter.KEY_Shift_L);   // (makes the virtual keyboard: a client misses a key pressed as the keyboard appears)
    await test('menu: a divider, Panel color, Font/system icons color and Reset colors end it', async () => {
        await fresh();
        const items = barMenu()._getMenuItems().slice(-5);
        ok(items[0] instanceof PopupMenu.PopupSwitchMenuItem, 'the old last item is a switch');
        ok(items[1] instanceof PopupMenu.PopupSeparatorMenuItem, 'a divider');
        eq(items.slice(2).map(i => i.label.text), ['Panel color', 'Font/system icons color', 'Reset colors']);
    });
    for (const pos of POSITIONS) {
        await test(`${pos}: the panel color applies live, with its transparency, and '' is the theme's again`, async () => {
            await fresh({position: pos});
            const theme = bg(barActor()), text = flat(parts());
            for (const [set, want] of [[RED, RED_HEX], [BLUE, BLUE_HEX], ['rgba(26,95,180,0.6)', '#1a5fb499'], ['', theme]]) {
                setPref('panel-color', set);
                await sleep(400);
                eq(bg(barActor()), want, set);
                eq(flat(parts()), text, `${set}: the text is the theme's`);
            }
        });
        await test(`${pos}: the font/system icons color reaches every single-color part, live, and '' is the theme's again`, async () => {
            const icon = addIndicator('fakeColor');
            await fresh({position: pos, 'overflow-tray': false});
            setPref('overflow-tray', true);   // (the tray's arrow needs an indicator)
            notify();
            await sleep(400);
            const theme = parts(), back = bg(barActor());
            setPref('text-color', RED);
            await sleep(400);
            eq(flat(parts()), [RED_HEX], JSON.stringify(parts()));
            ok(overflowTray()._content.contains(icon), 'the indicator is in the tray');
            ok(fg(icon) !== RED_HEX, 'the tray popup keeps its own color');
            setPref('overflow-tray', false);
            await sleep(400);
            eq(fg(icon), RED_HEX, 'an indicator in the bar has it');
            setPref('overflow-tray', true);
            setPref('text-color', '');
            await sleep(400);
            eq(parts(), theme, 'the theme again');
            eq(bg(barActor()), back, 'the panel color never changed');
        });
    }
    for (const pos of ['left', 'bottom']) {
        await test(`${pos}: the colors change in every order while the unread dot shows, and the clock keeps its size`, async () => {
            await fresh({position: pos});
            notify();
            await sleep(500);
            const size = rect(Main.panel.statusArea.dateMenu).slice(2);
            for (const [key, value] of [['text-color', RED], ['panel-color', BLUE], ['text-color', BLUE], ['panel-color', ''], ['text-color', ''], ['text-color', RED]]) {
                setPref(key, value);
                await sleep(300);
                eq(rect(Main.panel.statusArea.dateMenu).slice(2), size, `${key} ${value}`);
            }
            for (const p of ['bottom', 'left', 'top', 'right', pos]) {
                setPref('position', p);
                setPref('text-color', p === pos ? RED : BLUE);
                setPref('thickness', p === 'top' ? 96 : 48);
                await sleep(400);
            }
            eq([fg(dot()), fg(label())], [RED_HEX, RED_HEX], 'the dot and the text');
            eq(rect(Main.panel.statusArea.dateMenu).slice(2), size, 'in the end');
        });
    }
    await test('nothing is restyled while the unread dot swaps its icon texture (restyling the dot there crashes the Shell)', async () => {
        await disable();
        let swap = false, swaps = 0;
        const writes = [], on = (o, signal, f) => {
            const id = o.connect(signal, f);
            defer(() => o.disconnect(id));
        };
        on(dot(), 'child-added', () => (swap = true, swaps++));   // (before the extension's handler)
        await fresh({position: 'left'});
        const bar = barActor();
        on(dot(), 'child-added', () => void (swap = false));   // (after it)
        for (const p of ['style', 'style-class'])
            bar.connect(`notify::${p}`, () => swap && writes.push(`${p}: ${bar.style} / ${bar.style_class}`));
        notify();
        await sleep(400);
        for (const [key, value] of [['text-color', RED], ['panel-color', BLUE], ['thickness', 96], ['text-color', BLUE], ['text-color', ''], ['thickness', 48],
            ['position', 'bottom'], ['text-color', RED], ['position', 'left'], ['text-color', '']]) {
            setPref(key, value);
            await sleep(300);
        }
        await overview(true);
        await overview(false);
        ok(swaps > 3, `textures were swapped (${swaps})`);
        eq(writes, [], 'style writes during a swap');
    });
    await test('a value that is no color is the theme; the bar keeps its font size', async () => {
        await fresh({position: 'left'});
        const theme = [bg(barActor()), ...flat(parts())], size = barActor().get_theme_node().get_font().get_size();
        for (const bad of ['nonsense', '#12', 'red; font-size: 90px', '}']) {
            setPref('panel-color', bad);
            setPref('text-color', bad);
            await sleep(300);
            eq([bg(barActor()), ...flat(parts())], theme, bad);
            eq(barActor().get_theme_node().get_font().get_size(), size, `${bad}: font size`);
        }
    });
    await test('the colors stay through thickness, position, monitor and style changes', async () => {
        await fresh({position: 'left', 'panel-color': BLUE, 'text-color': RED});
        for (const [k, v] of [['thickness', 80], ['position', 'bottom'], ['thickness', 48], ['position', 'right'], ['auto-hide', true], ['auto-hide', false]]) {
            setPref(k, v);
            await sleep(500);
            eq(bg(barActor()), BLUE_HEX, `${k} ${v}: panel`);
            eq(flat({...parts(), arrow: []}), [RED_HEX], `${k} ${v}: text ${JSON.stringify(parts())}`);
        }
    });
    await test('parts that come later have the color: a workspace, a running app, an indicator', async () => {
        await fresh({position: 'left', 'text-color': RED, 'overflow-tray': false});
        const n = dots().length, r = runningDots().length;
        const icon = addIndicator('fakeLateColor');
        await clientWindow();
        const mutter = new Gio.Settings({schema_id: 'org.gnome.mutter'});
        defer(() => mutter.reset('dynamic-workspaces'));
        mutter.set_boolean('dynamic-workspaces', false);   // (a dynamic one appended empty goes again)
        global.workspace_manager.append_new_workspace(false, global.get_current_time());
        await sleep(1500);
        ok(dots().length > n && runningDots().length > r, `more dots (${n} -> ${dots().length}, ${r} -> ${runningDots().length})`);
        eq(flat({...parts(), arrow: []}), [RED_HEX], JSON.stringify(parts()));
        eq(fg(icon), RED_HEX, 'the late indicator');
    });
    await test('an app that starts gets a running dot in the color (nothing else repaints it)', async () => {
        await fresh({position: 'left', 'text-color': RED, 'overflow-tray': false});
        const n = runningDots().length;
        await clientWindow('late');
        await sleep(1000);
        ok(runningDots().length > n, 'a new app icon');
        eq([...new Set(runningDots().map(bg))], [RED_HEX], 'the running dots');
    });
    await test("another extension's inline style on a workspace dot stays, while a color is set and after", async () => {
        await disable();
        const [a, b] = dots(), styles = () => [a, b].map(x => x.style);
        defer(() => [a, b].forEach(x => (x.style = null)));
        a.style = 'margin-left: 1px;';   // set before ours
        await fresh({position: 'left', 'text-color': RED});
        b.style = `${b.style} margin-left: 2px;`;   // and while ours is set
        setPref('text-color', BLUE);
        await sleep(300);
        eq([a, b].map(bg), [BLUE_HEX, BLUE_HEX], 'both have the color');
        ok(styles().every(x => x.includes('margin-left')), `and their own style (${styles()})`);
        await disable();
        eq(styles().map(x => x.trim()), ['margin-left: 1px;', 'margin-left: 2px;'], 'only their own after disable');
    });
    await test('the privacy and screen-recording/sharing indicators keep the theme colors', async () => {
        await fresh({position: 'left'});
        const {screenRecording: rec, screenSharing: share, quickSettings: qs} = area(), all = [rec, share, qs._camera, qs._volumeInput, qs._location]
            .flatMap(a => [a, ...(a?.get_children() ?? []).flatMap(c => [c, ...c.get_children()])]).filter(a => a instanceof St.Widget);
        ok(all.length > 5, 'found them');
        const shown = [rec, share].filter(Boolean).map(a => [a, a.visible]);
        defer(() => shown.forEach(([a, v]) => (a.visible = v)));
        shown.forEach(([a]) => (a.visible = true));
        await sleep(300);
        const privacy = all.filter(a => a.has_style_class_name('privacy-indicator') || [rec, share].some(b => b?.contains(a)));
        ok(privacy.length > 3, `privacy parts (${privacy.length})`);
        const theme = privacy.map(fg);
        setPref('text-color', '#00ff00');
        setPref('panel-color', BLUE);
        await sleep(400);
        eq(privacy.map(fg), theme, 'their colors');
    });
    await test('in the overview the bar has the theme look, and the chosen colors outside it', async () => {
        await fresh({position: 'left'});
        notify();
        await overview(true);
        const theme = [bg(barActor()), parts()];
        await overview(false);
        setPref('panel-color', BLUE);
        setPref('text-color', RED);
        await sleep(400);
        for (let i = 0; i < 2; i++) {
            await overview(true);
            eq([bg(barActor()), parts()], theme, 'in the overview');
            await overview(false);
            eq(bg(barActor()), BLUE_HEX, 'panel, outside');
            eq(flat({...parts(), arrow: []}), [RED_HEX], `text, outside ${JSON.stringify(parts())}`);
        }
        await overview(true);
        await fresh({position: 'left', 'panel-color': BLUE, 'text-color': RED});   // enabled while the overview shows
        ok(Main.overview.visible, 'still in the overview');
        eq(bg(barActor()), theme[0], 'enabled in the overview');
        await overview(false);
        eq(bg(barActor()), BLUE_HEX, 'panel, outside');
    });
    for (const pos of ['left', 'bottom']) {
        await test(`${pos}: disable leaves the stock panel without a trace of the colors`, async () => {
            await disable();
            const styles = () => [...Object.values(area()).flatMap(a => [a, ...a.get_children()]), ...dots(), ...(dot() ? [dot()] : [])].map(a => [a.style ?? null, a.style_class ?? null]);
            const base = snapshot(), s = styles(), stock = look(Main.panel), d = dots().map(bg), c = fg(label());
            for (let i = 0; i < 2; i++) {
                await fresh({position: pos, 'panel-color': BLUE, 'text-color': RED});
                await disable();
                await sleep(400);
                same(base, 'after disable');
                eq(styles(), s, 'inline styles and classes');
                eq(dots().map(a => a.style), dots().map(() => null), 'the workspace dots have no inline style');
                eq([look(Main.panel), dots().map(bg), fg(label())], [stock, d, c], 'the stock look');
            }
        });
    }
    await test('with a color chosen, the rest still follows GNOME Settings live', async () => {
        await fresh({position: 'left', 'panel-color': BLUE});
        const before = fg(label());
        const iface = interfaceSettings('color-scheme');
        iface.set_string('color-scheme', 'prefer-light');
        await sleep(1500);
        const light = fg(label());
        eq(bg(barActor()), BLUE_HEX, 'the chosen color');
        setPref('panel-color', '');
        await sleep(400);
        const theme = bg(barActor());
        await disable();
        await sleep(400);
        eq([light, theme], [fg(label()), bg(Main.panel)], `the rest (before: ${before})`);
    });
    await test('Reset colors puts both back to the theme', async () => {
        await fresh({position: 'left'});
        const theme = [bg(barActor()), ...flat(parts())];
        setPref('panel-color', BLUE);
        setPref('text-color', RED);
        await sleep(300);
        choose('Reset colors');
        await sleep(400);
        eq([prefs().get_string('panel-color'), prefs().get_string('text-color')], ['', '']);
        eq([bg(barActor()), ...flat(parts())], theme, 'the theme');
    });
    for (const [title, key, other] of [['Panel color', 'panel-color', 'text-color'], ['Font/system icons color', 'text-color', 'panel-color']]) {
        await test(`${title}: the picker opens with the current color; Select stores the choice, Cancel and Escape change nothing`, async () => {
            await fresh({position: 'left', [key]: BLUE});
            const hex = () => Cogl.Color.from_string(prefs().get_string(key))[1].to_string();
            const changed = [], id = prefs().connect(`changed::${key}`, () => changed.push(prefs().get_string(key)));
            defer(() => prefs().disconnect(id));
            for (const [how, act, want] of [['Cancel', w => clickIn(w, ...CANCEL), BLUE_HEX], ['Escape', () => pressKey(Clutter.KEY_Escape), BLUE_HEX],
                ['Select the current color', w => clickIn(w, ...SELECT), BLUE_HEX],
                ['Select another', async w => (await clickIn(w, ...SWATCH), await clickIn(w, ...SELECT)), '#99c1f1ff']]) {
                choose(title);
                const w = await picker(title);
                ok(w, `${how}: the picker opened`);
                ok(w.has_focus(), `${how}: it has the focus`);
                await act(w);
                ok(await gone(), `${how}: it closed`);
                await sleep(400);
                eq(hex(), want, how);
                how === 'Cancel' && eq(changed, [], 'Cancel wrote nothing');
            }
            eq(prefs().get_string(other), '', 'the other color');
            await parkPointer();
        });
        await test(`${title}: with no color chosen, the picker starts from the theme's`, async () => {
            await fresh({position: 'left'});
            const theme = key === 'panel-color' ? bg(barActor()) : fg(label());
            choose(title);
            const w = await picker(title);
            ok(w, 'the picker opened');
            await clickIn(w, ...SELECT);
            ok(await gone(), 'it closed');
            await sleep(400);
            eq(Cogl.Color.from_string(prefs().get_string(key))[1].to_string(), theme, 'the color it started from');
            await parkPointer();
        });
    }
    // (a loaded GPU driver shows in the process's memory map; that the pattern finds one here is shown by the second test)
    await test('the picker starts no GPU driver (loading them took most of the time until it showed)', async () => {
        await fresh({position: 'left'});
        choose('Panel color');
        const id = colorPicker().get_identifier();
        ok(await picker('Panel color'), 'it opened');
        const maps = new TextDecoder().decode(GLib.file_get_contents(`/proc/${id}/maps`)[1]);
        ok(maps.includes('libgtk-4'), 'the picker\'s own process');
        eq([...new Set(maps.match(/lib(vulkan_|nvidia|gallium)[^/ \n]*/g))], [], 'GPU drivers');
        await pressKey(Clutter.KEY_Escape);
        ok(await gone(), 'closed');
    });
    await test('a GSK_RENDERER the user set is kept, and the picker still returns the color', async () => {
        await fresh({position: 'left'});
        const was = GLib.getenv('GSK_RENDERER');
        defer(() => was === null ? GLib.unsetenv('GSK_RENDERER') : GLib.setenv('GSK_RENDERER', was, true));
        GLib.setenv('GSK_RENDERER', 'ngl', true);
        choose('Panel color');
        const id = colorPicker().get_identifier();
        const w = await picker('Panel color');
        ok(w, 'it opened');
        const maps = new TextDecoder().decode(GLib.file_get_contents(`/proc/${id}/maps`)[1]);
        ok(/lib(vulkan_|nvidia|gallium)/.test(maps), 'it draws as the user chose (with the GPU)');
        await clickIn(w, ...SWATCH);
        await clickIn(w, ...SELECT);
        ok(await gone(), 'closed');
        await sleep(400);
        eq(Cogl.Color.from_string(prefs().get_string('panel-color'))[1].to_string(), '#99c1f1ff', 'the chosen color');
    });
    await test('one picker at a time: a second choice replaces the first', async () => {
        await fresh({position: 'left'});
        choose('Panel color');
        ok(await picker('Panel color'), 'first');
        choose('Font/system icons color');
        const w = await picker('Font/system icons color');
        ok(w, 'second');
        eq(pickers().map(x => x.title), ['Font/system icons color'], 'only the second');
        await clickIn(w, ...SWATCH);
        await clickIn(w, ...SELECT);
        ok(await gone(), 'closed');
        await sleep(400);
        eq(prefs().get_string('panel-color'), '', 'the panel color');
        ok(prefs().get_string('text-color'), 'the text color');
        await parkPointer();
    });
    await test('disable closes the picker, at once or while it starts, and nothing is written afterwards', async () => {
        for (const wait of [100, 2500]) {
            await fresh({position: 'left'});
            choose('Panel color');
            await sleep(wait);
            await disable();
            await sleep(1500);
            eq(pickers().length, 0, `after ${wait} ms`);
            eq(prefs().get_string('panel-color'), '', 'nothing written');
        }
    });
    await test('opened in the overview with no color chosen, the picker starts from the bar\'s color outside it', async () => {
        await fresh();
        const start = title => {   // the color _pick() hands the picker
            const real = Gio.Subprocess.new, calls = [];
            Gio.Subprocess.new = (argv, flags) => (calls.push(argv), real.call(Gio.Subprocess, ['true'], flags));
            try {
                item(title).activate(null);
            } finally {
                Gio.Subprocess.new = real;
            }
            return calls[0].at(-1);
        };
        const titles = ['Panel color', 'Font/system icons color'], outside = titles.map(start);
        await overview(true);
        const inside = titles.map(start);
        await overview(false);
        eq(inside, outside, 'the same start colors');
    });
});
