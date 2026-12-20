// The "Icon size" slider and its neighbours: arrow keys, writes to dconf, interplay with the edge drag, the drag's
// stage-covering actor, and the power icon.
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {
    harness, closeMenu, scroll, test, ok, eq, near, fresh, prefs, settings, sleep, move, button, rclick, rect, centre,
    pressKey, pickAt, barBackground, defer, disable, clientWindow, resizeStrip, pointAt, thickness, uiScale, POSITIONS,
    barActor, ourDash, barMenu, dragCover, liveThickness, stageEvent
} from './lib.js';

const sliderOf = E => barMenu().box.get_children().flatMap(i => i.get_children?.() ?? []).find(a => a instanceof Slider);
// Open the context menu with a real right-click; returns the slider.
async function openMenu(E) {
    await rclick(...barBackground());
    await sleep(300);
    ok(barMenu().isOpen, 'menu open');
    return sliderOf(E);
}
const thicknessWrites = () => {
    const w = {n: 0}, id = prefs().connect('changed::thickness', () => w.n++);
    defer(() => prefs().disconnect(id));
    return w;
};

export const run = harness(async () => {
    // A failed test must not leave the virtual button pressed for the next one.
    const release = () => button(Clutter.BUTTON_PRIMARY, false);
    await test('Icon size slider: Left/Right arrow keys change the thickness, clamped to 32..128', async () => {
        const E = await fresh({thickness: 48}), slider = await openMenu(E);
        slider.grab_key_focus();
        await sleep(100);
        const key = pressKey;
        await key(Clutter.KEY_Right);
        const up = settings().get_int('thickness');
        ok(up > 48, `Right grows the bar: 48 -> ${up}`);
        eq(Math.round(rect(barActor())[3] / uiScale()), up, 'bar follows');
        await key(Clutter.KEY_Left);
        await key(Clutter.KEY_Left);
        ok(settings().get_int('thickness') < 48, `Left shrinks it: ${settings().get_int('thickness')}`);
        for (let i = 0; i < 20; i++)
            await key(Clutter.KEY_Left);
        eq(settings().get_int('thickness'), 32, 'clamped at the minimum');
        ok(barMenu().isOpen, 'menu stays open');
    });

    await test('Icon size slider: one arrow key is the stock tenth of the range, mirrored under RTL, and Right at the top stops at 128', async () => {
        const E = await fresh({thickness: 48}), slider = await openMenu(E), key = pressKey;
        slider.grab_key_focus();
        await sleep(100);
        const t = () => settings().get_int('thickness');
        await key(Clutter.KEY_Right);
        near(t() - 48, 9.6, 1, 'Right: a tenth of 32..128');
        await key(Clutter.KEY_Left);
        eq(t(), 48, 'Left undoes it');
        slider.set_text_direction(Clutter.TextDirection.RTL);
        await key(Clutter.KEY_Right);
        near(48 - t(), 9.6, 1, 'RTL: Right shrinks');
        await key(Clutter.KEY_Left);
        eq(t(), 48, 'RTL: Left undoes it');
        await key(Clutter.KEY_Left);
        near(t() - 48, 9.6, 1, 'RTL: Left grows');
        slider.set_text_direction(Clutter.TextDirection.LTR);
        for (let i = 0; i < 12; i++)
            await key(Clutter.KEY_Right);
        eq(t(), 128, 'Right clamps at the maximum');
        await key(Clutter.KEY_Right);
        eq([t(), barMenu().isOpen], [128, true], 'and stays there');
        slider.set_text_direction(Clutter.TextDirection.RTL);
        for (let i = 0; i < 14; i++)
            await key(Clutter.KEY_Right);
        eq(t(), 32, 'RTL: Right clamps at the minimum');
        eq(rect(barActor())[3], 32 * uiScale(), 'the bar follows');
    });

    await test('Icon size slider: a step after an outside thickness change starts from the new thickness', async () => {
        const E = await fresh({thickness: 48}), slider = await openMenu(E);
        slider.grab_key_focus();
        await sleep(100);
        const t = () => settings().get_int('thickness');
        await pressKey(Clutter.KEY_Right);
        settings().set_int('thickness', 125);
        await sleep(100);
        await pressKey(Clutter.KEY_Right);
        eq(t(), 128, 'Right after an outside change to 125 clamps at 128');
        settings().set_int('thickness', 40);
        await sleep(100);
        await move(...centre(slider), 100);
        await scroll(Clutter.ScrollDirection.UP);
        near(t(), 40 + 1.92, 1, 'a wheel notch continues from 40');
    });

    await test('Icon size slider: a wheel notch over the slider moves the thickness, one dconf write each', async () => {
        const E = await fresh({thickness: 48}), slider = await openMenu(E), writes = thicknessWrites();
        await move(...centre(slider), 150);
        const seen = [48];
        for (const dir of ['UP', 'DOWN', 'DOWN']) {
            await scroll(Clutter.ScrollDirection[dir]);
            seen.push(settings().get_int('thickness'));
        }
        ok(seen[1] > 48 && seen[2] < seen[1] && seen[3] < seen[2], `up grows, down shrinks, one notch at a time: ${seen}`);
        eq(writes.n, 3, 'one write per notch');
        ok(barMenu().isOpen, 'menu stays open');
    });

    await test('Icon size slider: a pointer drag moves the bar live and stores the value; later writes are stored too', async () => {
        const E = await fresh({thickness: 48}), slider = await openMenu(E), writes = thicknessWrites();
        const [x, y, w, h] = rect(slider), icon = ourDash().iconSize;
        await move(x + 10, y + h / 2, 100);
        defer(release);
        await button(Clutter.BUTTON_PRIMARY, true);
        const seen = [];
        for (const f of [0.2, 0.4, 0.6, 0.8]) {
            await move(x + w * f, y + h / 2, 80);
            seen.push(thickness('bottom'));
        }
        ok(seen.every((t, i) => !i || t > seen[i - 1]) && seen.at(-1) > 48, `bar follows the slider live: ${seen}`);
        eq(writes.n, 0, 'nothing is written while dragging');
        await button(Clutter.BUTTON_PRIMARY, false);
        eq(writes.n, 1, 'one dconf write, at drag-end');
        ok(!settings().get_has_unapplied(), 'nothing left pending');
        settings().set_boolean('auto-hide', true);
        eq(prefs().get_boolean('auto-hide'), true, 'a later write is stored');
        settings().set_boolean('auto-hide', false);
        await sleep(400);
        ok(ourDash().iconSize > icon + 20, `the icons follow the bar: ${icon} -> ${ourDash().iconSize}`);
        eq(prefs().get_int('thickness'), Math.round(32 + 96 * slider.value), 'stored value is the slider value');
        // The edge drag still works afterwards.
        closeMenu(barMenu());
        await sleep(200);
        await move(...resizeStrip('bottom', 700, prefs().get_int('thickness')), 100);
        defer(release);
        await button(Clutter.BUTTON_PRIMARY, true);
        ok(dragCover(), 'edge drag starts after a slider drag');
        await move(...pointAt('bottom', 100), 80);
        await button(Clutter.BUTTON_PRIMARY, false);
        eq(prefs().get_int('thickness'), 100, 'edge drag stored');
        near(slider.value, (100 - 32) / 96, 0.01, 'slider follows the edge drag');
    });

    await test('Icon size slider: closing the menu in the middle of a drag stores the live value, once', async () => {
        const E = await fresh({thickness: 48}), slider = await openMenu(E), writes = thicknessWrites();
        const [x, y, w, h] = rect(slider);
        await move(x + 10, y + h / 2, 100);
        defer(release);
        await button(Clutter.BUTTON_PRIMARY, true);
        await move(x + w * 0.7, y + h / 2, 80);
        const t = thickness('bottom');
        ok(t > 48 && writes.n === 0, `live, unwritten: ${t}, ${writes.n}`);
        closeMenu(barMenu());
        await button(Clutter.BUTTON_PRIMARY, false);
        await sleep(200);
        eq([writes.n, prefs().get_int('thickness')], [1, Math.round(t / uiScale())], 'stored once');
    });

    await test('edge drag and slider together: a slider change in the middle of an edge drag wins until the next motion and is stored', async () => {
        const E = await fresh({thickness: 48}), slider = await openMenu(E), writes = thicknessWrites();
        closeMenu(barMenu());
        await sleep(200);
        await move(...resizeStrip('bottom'), 100);
        defer(release);
        await button(Clutter.BUTTON_PRIMARY, true);
        await move(...pointAt('bottom', 70), 80);
        slider.value = 0.5;   // 80 px
        await sleep(100);
        eq(thickness('bottom'), 80 * uiScale(), 'bar follows the slider');
        await button(Clutter.BUTTON_PRIMARY, false);
        ok(!dragCover(), 'drag over');
        eq(prefs().get_int('thickness'), 80, 'stored the last value');
        eq(Math.round(32 + 96 * slider.value), prefs().get_int('thickness'), 'slider and setting agree');
    });

    await test('the drag cover covers the stage while dragging and never stays: release, lost release, disable, every position', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            const kids0 = Main.uiGroup.get_n_children();
            const start = async () => {
                await move(...resizeStrip(pos, undefined, prefs().get_int('thickness')), 100);
                defer(release);
                await button(Clutter.BUTTON_PRIMARY, true);
                ok(dragCover()?.get_parent() === Main.uiGroup, `cover on the stage ${pos}`);
                eq([dragCover().width, dragCover().height], [global.stage.width, global.stage.height], `covers the stage ${pos}`);
                await move(...pointAt(pos, 90), 80);
                ok(pickAt(960, 540) === dragCover(), `the cover takes the events away from everything else ${pos}`);
            };
            await start();
            await button(Clutter.BUTTON_PRIMARY, false);
            ok(!dragCover(), `no cover after release ${pos}`);
            eq(Main.uiGroup.get_n_children(), kids0, `nothing left in uiGroup after release ${pos}`);
            eq(global.stage.cursor_type, Clutter.CursorType.INHERIT, `cursor back ${pos}`);
            ok(pickAt(960, 540) !== null && !barActor().contains(pickAt(960, 540)), 'pointer events reach the shell again');

            await start();
            stageEvent({type: () => Clutter.EventType.MOTION, get_coords: () => [960, 540], get_state: () => 0});
            ok(!dragCover(), `no cover after a button-less motion ${pos}`);
            eq(Main.uiGroup.get_n_children(), kids0, `nothing left in uiGroup after a lost release ${pos}`);
            await button(Clutter.BUTTON_PRIMARY, false);

            await start();
            let gone = false;
            dragCover().connect('destroy', () => (gone = true));
            await disable();
            ok(gone, `disable destroys the cover mid-drag ${pos}`);
            ok(Main.uiGroup.get_children().every(a => !(a.reactive && a.width === global.stage.width && a.height === global.stage.height)), `no full-stage actor left ${pos}`);
            await button(Clutter.BUTTON_PRIMARY, false);
        }
    });

    await test('monitors-changed ends an edge drag and a slider drag: no cover, one write each', async () => {
        const E = await fresh(), writes = thicknessWrites(), kids0 = Main.uiGroup.get_n_children();
        defer(release);
        await move(...resizeStrip('bottom'), 100);
        await button(Clutter.BUTTON_PRIMARY, true);
        await move(...pointAt('bottom', 80), 80);
        ok(dragCover(), 'edge drag running');
        Main.layoutManager.emit('monitors-changed');
        await sleep(200);
        ok(!dragCover() && Main.uiGroup.get_n_children() === kids0, 'cover gone');
        eq([writes.n, prefs().get_int('thickness')], [1, 80], 'one write');
        await release();
        const slider = await openMenu(E), [x, y, w, h] = rect(slider);
        await move(x + 10, y + h / 2, 100);
        await button(Clutter.BUTTON_PRIMARY, true);
        await move(x + w * 0.8, y + h / 2, 80);
        Main.layoutManager.emit('monitors-changed');
        await sleep(200);
        ok(!barMenu().isOpen && liveThickness() === null, 'menu closed, drag ended');
        eq(writes.n, 2, 'one more write');
    });
    await test('the cover also works over a client window; a thicker bar and bigger icons follow', async () => {
        await fresh({position: 'right', thickness: 32});
        await clientWindow();
        const icon = ourDash().iconSize;
        await move(...resizeStrip('right', 600, 32), 100);
        defer(release);
        await button(Clutter.BUTTON_PRIMARY, true);
        for (const d of [40, 60, 80])
            await move(...pointAt('right', d, 500), 80);
        eq(thickness('right'), 80, 'thicker over the window');
        await button(Clutter.BUTTON_PRIMARY, false);
        await sleep(500);
        ok(ourDash().iconSize > icon + 20, `icons grew: ${icon} -> ${ourDash().iconSize}`);
        eq(prefs().get_int('thickness'), 80, 'stored');
    });

    await test('the quick-settings button shows exactly one power icon, with or without a battery', async () => {
        const qs = Main.panel.statusArea.quickSettings, toggle = qs._system._systemItem.powerToggle;
        const shown = () => {
            const n = [];
            const walk = a => {
                if (a.icon_name === 'system-shutdown-symbolic' && a.visible && a.get_parent()?.visible)
                    n.push(a);
                a.get_children?.().forEach(walk);
            };
            walk(qs._indicators);
            return n.length;
        };
        await fresh();
        const was = toggle.visible;
        defer(() => toggle.visible = was);
        for (const battery of [true, false, true]) {
            battery ? toggle.show() : toggle.hide();
            await sleep(200);
            eq(shown(), 1, `one visible power icon, battery ${battery}`);
        }
    });
});
