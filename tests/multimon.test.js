// Two monitors (run.sh adds a 1280x720 one to the right of the 1920x1080 primary).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {harness, test, ok, eq, defer, parkPointer, clientWindow, disable, enable, fresh, inst, setPref, sleep, move, rclick, rect, pickAt, sliver, barBackground, label, dot, natural, notify, POSITIONS, W}
    from './lib.js';

const lm = Main.layoutManager;
// Pretend monitor `i` became the primary one.
async function setPrimary(i) {
    lm.primaryIndex = i;
    lm.primaryMonitor = lm.monitors[i];
    lm.emit('monitors-changed');
    await sleep(500);
}

// org.gnome.Mutter.DisplayConfig on the test's own private session bus (async: the shell serves it from this main loop).
const displayConfig = (method, params = null) => new Promise((resolve, reject) => Gio.DBus.session.call(
    'org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig', 'org.gnome.Mutter.DisplayConfig', method, params,
    null, Gio.DBusCallFlags.NONE, 5000, null, (c, r) => {
        try {
            resolve(c.call_finish(r).deep_unpack());
        } catch (e) {
            reject(e);
        }
    }));
// Apply a temporary layout: [[connector, x, y, primary], ...]; monitors left out are switched off (still connected).
async function applyLayout(layout) {
    const [serial, monitors] = await displayConfig('GetCurrentState');
    const mode = conn => {
        const modes = monitors.find(([[c]]) => c === conn)[1];
        return (modes.find(m => m[6]['is-current']?.deep_unpack()) ?? modes[0])[0];
    };
    const type = '(iiduba(ssa{sv}))';
    await displayConfig('ApplyMonitorsConfig', GLib.Variant.new_tuple([new GLib.Variant('u', serial), new GLib.Variant('u', 1),
        GLib.Variant.new_array(new GLib.VariantType(type), layout.map(([conn, x, y, primary]) =>
            new GLib.Variant(type, [x, y, 1.0, 0, primary, [[conn, mode(conn), {}]]]))),
        new GLib.Variant('a{sv}', {})]));
    await sleep(1200);
}

export const run = harness(async () => {
    await test('the second monitor exists, right of the primary', () => {
        eq(lm.monitors.length, 2, 'two monitors');
        eq([lm.monitors[1].x, lm.monitors[1].y], [W, 0], 'second monitor position');
    });

    await test('a monitor name equal to an Object.prototype key still checks "Primary display"', async () => {
        const checked = async m => (await fresh({monitor: m}), Object.entries(inst()._monitorItems).map(([k, i]) => `${k}:${i._ornament}`));
        const ref = await checked('');
        for (const m of ['toString', '__proto__', 'constructor'])
            eq(await checked(m), ref, m);
        ok(ref[0].endsWith(':2'), `Primary is checked: ${ref}`);
    });

    await test('a hidden bar does not cover or catch the pointer on a neighbouring monitor', async () => {
        await fresh({position: 'right', 'auto-hide': true});
        await sleep(1200);
        const bar = inst()._bar;
        ok(inst()._slidOut, 'hidden');
        // The hidden bar's untranslated body ends up over the second monitor's left edge.
        const over = pickAt(W + 10, 300);
        ok(!over || !bar.contains(over), `the bar must not be under the pointer on the other monitor (${over})`);
        await move(W + 10, 300, 100);
        await sleep(900);
        ok(inst()._slidOut, 'pointer on the other monitor does not reveal the bar');
        await move(...sliver('right'), 100);
        await sleep(500);
        ok(!inst()._slidOut, 'the sliver still reveals it');
        ok(bar.contains(pickAt(W - 20, 300)), 'revealed bar is pickable (clip removed)');
    });

    await test('Show on moves the bar to the chosen monitor and back; a missing connector falls back to the primary', async () => {
        const mm = global.backend.get_monitor_manager(), names = mm.get_monitors().map(m => m.get_connector());
        eq(names.length, 2, 'two connectors');
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos, 'auto-hide': true}), within = m => {
                const {x, y, width: w, height: h} = E._bar;   // untranslated, so a hidden bar counts too
                return x >= m.x - 1 && x + w <= m.x + m.width + 1 && y >= m.y - 1 && y + h <= m.y + m.height + 1;
            };
            ok(within(lm.monitors[0]), `starts on the primary ${pos}`);
            const items = E._menu._getMenuItems(), show = items.find(i => i.label.text === 'Show on');
            eq(show.menu._getMenuItems().length, 3, 'Primary display plus one per monitor');
            show.menu._getMenuItems()[2].activate(null);   // the second monitor's item
            await sleep(700);
            eq(E._settings.get_string('monitor'), names[1], 'setting written');
            ok(within(lm.monitors[1]), `moved to the second monitor ${pos}: ${rect(E._bar)}`);
            ok(E._slidOut, `still hidden there ${pos}`);
            eq(show.menu._getMenuItems().map(i => i._ornament), [0, 0, 2], 'second item checked');
            // Its sliver on the second monitor reveals it.
            const sy = pos === 'top' ? 0 : pos === 'bottom' ? 719 : 540;
            await move(pos === 'left' ? W : pos === 'right' ? W + 1279 : W + 640, sy, 100);
            await sleep(500);
            ok(!E._slidOut, `pointer on the second monitor's edge reveals the bar ${pos}`);
            await move(960, 540, 50);
            E._settings.set_string('monitor', 'no-such-connector');
            await sleep(700);
            ok(within(lm.monitors[0]), `unknown connector falls back to the primary ${pos}`);
            E._settings.set_string('monitor', '');
            await sleep(700);
            ok(within(lm.monitors[0]), `back on the primary ${pos}`);
        }
    });

    await test('Show on: unplugging the chosen monitor puts the bar back on the primary without errors, in every position', async () => {
        const mm = global.backend.get_monitor_manager(), second = mm.get_monitors()[1].get_connector();
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos, monitor: second});
            const onSecond = () => E._bar.x >= W - 1;
            ok(onSecond(), `on the second monitor ${pos}`);
            // Unplug: the monitor list shrinks and the connector no longer resolves.
            const [monitors, find] = [lm.monitors, mm.get_monitor_for_connector];
            defer(() => (lm.monitors = monitors, mm.get_monitor_for_connector = find));
            lm.monitors = monitors.slice(0, 1);
            mm.get_monitor_for_connector = () => -1;
            lm.emit('monitors-changed');
            await sleep(500);
            ok(!onSecond() && E._bar.x + E._bar.width <= W + 1, `back on the primary ${pos}: ${E._bar.x}`);
            eq(E._settings.get_string('monitor'), second, 'the choice is kept for when it is plugged in again');
            lm.monitors = monitors;
            mm.get_monitor_for_connector = find;
            lm.emit('monitors-changed');
            await sleep(500);
            ok(onSecond(), `and returns to the second monitor when it is back ${pos}`);
        }
    });

    await test('a primary change moves the bar, hidden or not, and closes an open menu', async () => {
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos, 'auto-hide': true});
            await sleep(1200);
            await setPrimary(1);
            const m = lm.monitors[1], [x, y, w, h] = rect(E._bar);
            ok(x >= m.x - 60 && x + w <= m.x + m.width + 60 && y >= m.y - 60 && y + h <= m.y + m.height + 60,
                `bar is on the new primary ${pos}: ${[x, y, w, h]}`);
            ok(E._slidOut, `still hidden ${pos}`);
            await setPrimary(0);
        }
        await fresh({position: 'bottom'});
        await rclick(...barBackground());
        await sleep(300);
        ok(inst()._menu.isOpen, 'menu open');
        await setPrimary(1);
        ok(!inst()._menu.isOpen, 'monitors-changed closes the menu');
        await setPrimary(0);
    });
    await test('Show on: a monitor switched off (still connected) is not listed, and "Primary display" stays ticked', async () => {
        const mm = global.backend.get_monitor_manager(), [first, second] = mm.get_monitors().map(m => m.get_connector());
        defer(() => applyLayout([[first, 0, 0, true], [second, W, 0, false]]));
        const E = await fresh({monitor: second});
        const shown = () => E._monitorSubmenu.menu._getMenuItems().map(i => `${i.label.text}:${i._ornament}`);
        eq(shown().length, 3, `both monitors listed: ${shown()}`);
        await applyLayout([[first, 0, 0, true]]);   // the second one off, as in Settings or with a closed laptop lid
        eq(mm.get_monitors().length, 2, 'the switched-off monitor is still connected');
        ok(E._bar.x + E._bar.width <= W + 1, `the bar is on the primary: ${rect(E._bar)}`);
        eq(E._settings.get_string('monitor'), second, 'the choice is kept');
        const items = shown();
        eq(items.length, 2, `only the active monitor is listed besides Primary display: ${items}`);
        ok(items[0].endsWith(':2') && items[1].endsWith(':0'), `"Primary display" is ticked: ${items}`);
        await applyLayout([[first, 0, 0, true], [second, W, 0, false]]);
        eq(shown().map(i => i.split(':').pop()), ['0', '0', '2'], 'switched on again: listed and ticked');
        ok(E._bar.x >= W - 1, `and the bar is back on it: ${rect(E._bar)}`);
    });
    await test('a long wrapped clock text in a vertical bar on the 720 px monitor keeps the bar end on that monitor', async () => {
        const second = global.backend.get_monitor_manager().get_monitors()[1].get_connector(), m = lm.monitors[1];
        const disp = Main.panel.statusArea.dateMenu._clockDisplay, txt = 'Thursday 26 November 2026 '.repeat(12), bad = [];
        for (const pos of ['left', 'right']) {
            for (const t of [32, 64]) {
                await fresh({position: pos, thickness: t, monitor: second});
                disp.text = txt;
                await sleep(300);
                if (disp.text !== txt)   // the minute changed
                    (disp.text = txt, await sleep(300));
                const [x, y, w, h] = rect(Main.panel.statusArea.quickSettings);
                if (!(x >= m.x - 0.5 && x + w <= m.x + m.width + 0.5 && y >= m.y - 0.5 && y + h <= m.y + m.height + 0.5))
                    bad.push(`${pos}/${t}: quick settings off the monitor ${[x, y, w, h].map(Math.round)}`);
            }
        }
        ok(!bad.length, bad.join('; '));
    });
    await test('the unread dot in a vertical bar on the second monitor and after the bar moves back and forth', async () => {
        const second = global.backend.get_monitor_manager().get_monitors()[1].get_connector();
        notify();
        for (const pos of ['left', 'right']) {
            await fresh({position: pos, monitor: second});
            await sleep(600);
            ok(dot().visible, 'the dot shows');
            for (const mon of [second, '', second]) {
                inst()._settings.set_string('monitor', mon);
                await sleep(700);
                const tag = `${pos}/${mon || 'primary'}`, m = lm.monitors[mon ? 1 : 0];
                const [bx, , bw] = rect(inst()._bar), [x, y, w, h] = rect(dot()), [, ty, , th] = rect(label());
                ok(bx >= m.x - 1 && bx + bw <= m.x + m.width + 1, `${tag}: the bar is on its monitor`);
                ok(w > 0 && x >= bx - 0.5 && x + w <= bx + bw + 0.5, `${tag}: the dot is inside the bar`);
                ok(y >= ty + th - 1 || y + h <= ty + 1, `${tag}: the dot is clear of the text`);
                const q = rect(Main.panel.statusArea.quickSettings);
                ok(q[1] + q[3] <= m.y + m.height + 0.5, `${tag}: quick settings on the monitor`);
                natural(true, tag);
            }
        }
    });
    await test('enabled on the second monitor under a fullscreen window on the primary: nothing is reserved at the primary\'s top', async () => {
        const primary = () => (r => [r.x, r.y, r.width, r.height])(lm.getWorkAreaForMonitor(0));
        await fresh({position: 'left', monitor: 'Meta-1'});
        await disable();
        const w = await clientWindow('gap');
        w.move_to_monitor(0);
        w.make_fullscreen();   // the Shell hides the stock panel's box, at its full height
        await sleep(800);
        eq(lm.monitors.map(m => m.inFullscreen), [true, false], 'fullscreen on the primary only');
        await enable();
        await sleep(800);
        eq(primary(), [0, 0, W, 1080], 'work area of the primary under the fullscreen window');
        w.unmake_fullscreen();
        await sleep(800);
        eq(primary(), [0, 0, W, 1080], 'work area of the primary after it');
    });
    await test('enabled under a fullscreen window: the bar is shown on the other monitor, and hidden on that one until fullscreen ends', async () => {
        await fresh({position: 'left'});
        await disable();
        const w = await clientWindow('full');
        w.move_to_monitor(0);
        w.make_fullscreen();
        await sleep(800);
        for (const [monitor, shown] of [['Meta-1', true], ['', false]]) {
            setPref('monitor', monitor);
            await enable();
            await sleep(800);
            eq(inst()._bar.visible, shown, `the bar, shown on '${monitor}'`);
            await disable();
            await sleep(300);
        }
        await enable();
        w.unmake_fullscreen();
        await sleep(800);
        ok(inst()._bar.visible, 'the bar comes back after fullscreen');
    });
    await test('a bar hidden under a fullscreen window on its monitor before it was allocated stays hidden through fullscreen changes on the other one', async () => {
        await fresh({position: 'left'});
        await disable();
        const w = await clientWindow('fullb'), other = await clientWindow('fullc');
        w.move_to_monitor(1);
        w.make_fullscreen();
        await sleep(800);
        setPref('monitor', 'Meta-1');
        await enable();
        await sleep(800);
        eq(inst()._bar.visible, false, 'hidden under it at once');
        other.move_to_monitor(0);
        for (const full of [true, false, true]) {
            full ? other.make_fullscreen() : other.unmake_fullscreen();
            await sleep(800);
            eq(inst()._bar.visible, false, `still hidden, the other monitor ${full ? 'fullscreen' : 'not'}`);
        }
        w.unmake_fullscreen();
        await sleep(800);
        ok(inst()._bar.visible, 'back when its own monitor leaves fullscreen');
    });
    await test('a bar slid out by auto-hide follows its own monitor\'s fullscreen, not the neighbour it overlaps', async () => {
        const w = await clientWindow('fulld');
        for (const [position, monitor, full, shown] of [['right', '', 1, true], ['left', 'Meta-1', 1, false], ['left', 'Meta-1', 0, true]]) {
            const E = await fresh({position, monitor, 'auto-hide': true});
            await parkPointer(1200);
            ok(E._slidOut, `${position} on '${monitor}' is slid out`);
            w.move_to_monitor(full);
            w.make_fullscreen();
            await sleep(800);
            eq(E._bar.visible, shown, `${position} on '${monitor}', monitor ${full} fullscreen`);
            w.unmake_fullscreen();
            await sleep(800);
            ok(E._bar.visible, 'visible after');
        }
    });
});
