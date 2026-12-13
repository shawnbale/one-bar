// The bar's look: the vertical 12-hour clock without the figure-space pad, indicators centred across a vertical bar, and the
// stock panel's overview look; colours and font follow GNOME Settings live (all as the stock panel).
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import System from 'system';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {harness, test, ok, eq, near, fresh, sleep, addFake, defer, rect, settings, inst, setPref, interfaceSettings, look, addIndicator, addIndicators,
    timeInk, showClockText, clearOfTick, disable, enable} from './lib.js';

// The stock text is written back by One Bar (the faked WallClock is not bound to the label): `step` makes it do that, and `stage`
// puts the stripped text up again. A real minute tick writes the real clock's text over it, so a miss is staged and tried again
// (at most 3 times, each step really run); the final text is asserted.
async function stockBack(label, fake, step, stage, what) {
    for (let n = 0; n < 3; n++) {
        await step();
        if (label.text === fake || n === 2)
            break;
        await stage();
    }
    eq(label.text, fake, what);
}

export const run = harness(async () => {
    await test('scale: a one-digit 12-hour time in a vertical clock is centred on its own digits (no figure-space pad)', async () => {
        const dm = Main.panel.statusArea.dateMenu, real = dm._clock, label = dm._clockDisplay;
        defer(() => ((dm._clock = real), (label.text = real.clock)));
        dm._clock = {clock: 'Nov 27\u2002\u20077:05 PM'};   // what GNOME's 12-hour WallClock shows at 7:05 PM
        for (const pos of ['left', 'right']) {
            await fresh({position: pos});
            await showClockText(label, dm._clock.clock, 'Nov 27\u20027:05 PM');   // (the stock binding's next tick)
            const [x, w] = timeInk(label, '7:05');
            near(x + w / 2, label.clutter_text.width / 2, 1.5, `${pos}: the time line is centred on its ink`);
            const stage = async () => (await fresh({position: pos}), await showClockText(label, dm._clock.clock, 'Nov 27\u20027:05 PM'));
            await stockBack(label, dm._clock.clock, async () => (settings().set_string('position', 'bottom'), await sleep(300)),
                stage, `${pos}: a horizontal bar shows the stock text again`);
            await stage();
            await stockBack(label, dm._clock.clock, disable, stage, `${pos}: disable restores the stock text`);
        }
    });
    await test('scale: the real WallClock in 12-hour format: a vertical bar never shows the figure-space pad, also after a stock tick, and the stock text comes back', async () => {
        // (GNOME pads a one-digit hour with U+2007 only while the hour has one digit: from 1 to 9 o'clock. Outside those hours
        // the stock text has no pad and the pad checks below hold trivially; the fake-clock test above covers every hour.)
        const iface = interfaceSettings('clock-format', 'clock-show-seconds', 'clock-show-date');
        iface.set_string('clock-format', '12h');
        iface.set_boolean('clock-show-seconds', false);
        const dm = Main.panel.statusArea.dateMenu, label = dm._clockDisplay;
        await sleep(500);
        const stock = dm._clock.clock;
        ok(/[AP]M|am|pm| /i.test(stock) || stock.includes(':'), `a time is shown (${JSON.stringify(stock)})`);
        for (const pos of ['left', 'right']) {
            await fresh({position: pos});
            await sleep(300);
            ok(!label.text.includes(' '), `${pos}: no pad in the label (${JSON.stringify(label.text)})`);
            eq(label.text, dm._clock.clock.replaceAll(' ', ''), `${pos}: the clock's text, without the pad`);
            // The stock binding writes the WallClock's text again on every tick and on a format change.
            label.text = dm._clock.clock;
            iface.set_boolean('clock-show-date', !iface.get_boolean('clock-show-date'));
            await sleep(500);
            ok(!label.text.includes(' '), `${pos}: no pad after the stock tick and a format change (${JSON.stringify(label.text)})`);
            iface.set_boolean('clock-show-date', !iface.get_boolean('clock-show-date'));
            await sleep(300);
            settings().set_string('position', 'bottom');
            await sleep(300);
            eq(label.text, dm._clock.clock, `${pos}: a horizontal bar shows the stock text, pad included`);
            await disable();
            eq(label.text, dm._clock.clock, `${pos}: disable leaves the stock text`);
        }
    });
    await test('scale: another extension\'s clock text is kept (never overwritten, no ping-pong on notify::text), also without a WallClock', async () => {
        const dm = Main.panel.statusArea.dateMenu, label = dm._clockDisplay, real = dm._clock;
        defer(() => ((dm._clock = real), (label.text = real.clock)));
        await fresh({position: 'bottom'});
        await clearOfTick(5);
        label.text = 'CUSTOM';
        settings().set_int('thickness', 56);   // an unrelated _apply()
        await sleep(400);
        eq(label.text, 'CUSTOM', 'horizontal: kept after an _apply()');
        let n = 0;
        const id = label.connect('notify::text', () => ++n < 200 && label.text !== 'CUSTOM' && (label.text = 'CUSTOM'));   // (capped: a loop must not hang the test)
        defer(() => label.disconnect(id));
        settings().set_string('position', 'left');
        await sleep(500);
        ok(n < 20, `no ping-pong (${n} notify::text)`);
        eq(label.text, 'CUSTOM', 'vertical: kept');
        dm._clock = null;   // another extension removed it: a position change must not throw halfway
        settings().set_string('position', 'right');
        await sleep(300);
        eq(inst()._vertical, true, 'the orientation change went through');
        await disable();
        eq(label.text, 'CUSTOM', 'disable: kept');
    });
    await test('scale: indicators swept into the overflow tray and back stay centred in a vertical bar and stock (FILL) in a horizontal one', async () => {
        const fake = addFake(), {CENTER, FILL} = Clutter.ActorAlign;
        for (const [pos, want] of [['left', CENTER], ['right', CENTER], ['bottom', FILL], ['left', CENTER]]) {
            const E = await fresh({position: pos, 'overflow-tray': true});
            await sleep(500);
            ok(E._tray._content.contains(fake.container), `${pos}: the indicator is in the tray`);
            eq(fake.get_first_child().x_align, want, `${pos}: its first child's x_align in the tray`);
            // Back in the bar (the tray off) and into the tray again (on) while the bar stays vertical.
            settings().set_boolean('overflow-tray', false);
            await sleep(400);
            ok(!E._tray && fake.container.get_parent() === Main.panel._rightBox, `${pos}: back in the bar without the tray`);
            eq(fake.get_first_child().x_align, want, `${pos}: still ${want} in the bar`);
            settings().set_boolean('overflow-tray', true);
            await sleep(500);
            eq(fake.get_first_child().x_align, want, `${pos}: and again in the tray`);
        }
        await disable();
        eq(fake.get_first_child().x_align, FILL, 'disable: stock x_align');
    });
    await test('scale: the overview look follows the overview with auto-hide on, when enabled or disabled during it, and across a position or thickness change in it', async () => {
        const has = E => E._bar.has_style_pseudo_class('overview');
        let E = await fresh({position: 'left', 'auto-hide': true});
        ok(!has(E), 'not in the overview');
        Main.overview.show();
        await sleep(1000);
        ok(has(E), 'in the overview');
        for (const [key, v] of [['position', 'right'], ['thickness', 64], ['position', 'bottom'], ['auto-hide', false]]) {
            setPref(key, v);
            await sleep(500);
            ok(has(E), `still in the overview look after ${key} = ${v}`);
        }
        await disable();   // while the overview is up
        ok(!Main.panel.get_parent() || Main.panel.get_parent() === Main.layoutManager.panelBox, 'the stock panel is back');
        Main.overview.hide();
        await sleep(1000);
        E = await fresh({position: 'left'});   // the overview is down: no look
        ok(!has(E), 'enabled outside the overview: stock look');
        await disable();
        Main.overview.show();
        await sleep(1000);
        await enable();   // enabled while the overview is up
        await sleep(300);
        E = inst();
        ok(has(E), 'enabled during the overview: the overview look at once');
        Main.overview.hide();
        await sleep(1000);
        ok(!has(E), 'and gone when it hides');
        Main.overview.show();
        await sleep(1000);
        Main.overview.hide();
        await sleep(1000);
        ok(!has(E), 'a second round trip too');
    });
    await test('scale: third-party indicators (AppIndicator-like: a content box with an em-sized, a fixed 16 px or a compact icon) are centred across a vertical bar at 32, 48 and 64, also when they arrive late', async () => {
        const icons = addIndicators();
        for (const [pos, t] of [['left', 32], ['right', 48], ['left', 64]]) {
            const E = await fresh({position: pos, thickness: t, 'overflow-tray': false});
            icons.late ??= addIndicator('fakeLate', 16);   // added while the bar is up
            await sleep(400);
            const [bx, , bw] = rect(E._bar);
            for (const [name, icon] of Object.entries(icons)) {
                const [x, , w] = rect(icon);
                near(x + w / 2, bx + bw / 2, 1, `${pos} ${t}: the ${name} indicator's icon is centred across the bar`);
            }
        }
    });
    await test('scale: an indicator whose own first child is START keeps it in a horizontal bar, a vertical one, and after disable', async () => {
        const b = new PanelMenu.Button(0.5, 'fakeStart'), box = new St.BoxLayout({x_align: Clutter.ActorAlign.START});
        b.add_child(box);
        Main.panel.addToStatusArea('fakeStart', b, 0, 'right');
        defer(() => b.destroy());
        for (const pos of ['bottom', 'left', 'bottom']) {
            await fresh({position: pos});
            await sleep(300);
            eq(box.x_align, Clutter.ActorAlign.START, `${pos}: its own x_align`);
        }
        await disable();
        eq(box.x_align, Clutter.ActorAlign.START, 'disable from a horizontal bar: still its own');
    });
    await test('scale: only the first children One Bar centred go back to FILL (an own CENTER stays), also after the garbage collector ran; a non-actor in statusArea is harmless', async () => {
        const {CENTER, FILL} = Clutter.ActorAlign, area = Main.panel.statusArea;
        // (No variable keeps a box: after the garbage collector only a JS property on its wrapper can tell ours from the owner's.)
        for (const [name, align] of [['fakeOwnCentre', CENTER], ['fakeStock', FILL]]) {
            const b = new PanelMenu.Button(0.5, name);
            b.add_child(new St.BoxLayout({x_align: align}));
            Main.panel.addToStatusArea(name, b, 0, 'right');
            defer(() => b.destroy());
        }
        area.fakeNotActor = {};
        defer(() => delete area.fakeNotActor);
        const aligns = () => [area.fakeOwnCentre.get_first_child().x_align, area.fakeStock.get_first_child().x_align];
        for (const [pos, want] of [['left', [CENTER, CENTER]], ['bottom', [CENTER, FILL]], ['left', [CENTER, CENTER]]]) {
            await fresh({position: pos});
            for (let i = 0; i < 3; i++) {
                System.gc();
                await sleep(100);
            }
            eq(aligns(), want, `${pos}: the alignments`);
        }
        await disable();
        eq(aligns(), [CENTER, FILL], 'disable from a vertical bar: ours FILL again, the own CENTER kept');
    });
    await test('scale: a clock writer that undoes the strip does not make One Bar loop', async () => {
        const dm = Main.panel.statusArea.dateMenu, label = dm._clockDisplay;
        defer(() => (label.text = dm._clock.clock));
        await fresh({position: 'left'});
        let n = 0;
        const id = label.connect('notify::text', () => ++n < 1000 && !label.text.startsWith('\u2007') && (label.text = '\u2007' + label.text));   // (capped: a loop must not hang the test)
        defer(() => label.disconnect(id));
        label.text = 'a\u2007b';
        ok(n < 100, `no ping-pong (${n} notify::text)`);
    });
    await test('scale: GNOME Settings changes made while One Bar runs reach the bar live, as they reach the stock panel: style, accent colour, font; also in the overview', async () => {
        const iface = interfaceSettings('color-scheme', 'accent-color', 'font-name');
        for (const [key, value, overview] of [['color-scheme', 'prefer-light', true], ['accent-color', 'green', true], ['font-name', 'Monospace 12'],
            ['color-scheme', 'prefer-dark', true], ['accent-color', 'purple'], ['font-name', 'Sans 10']]) {
            const E = await fresh({position: overview ? 'right' : 'left'});
            if (overview) {
                Main.overview.show();
                await sleep(1000);
            }
            iface.set_string(key, value);   // while the bar is up
            await sleep(1500);   // the shell restyles
            const bar = look(E._bar);
            await disable();
            await sleep(1500);
            eq(bar, look(Main.panel), `after ${key} = ${value}${overview ? ' in the overview' : ''}, the bar looks like the stock panel`);
            if (overview) {
                Main.overview.hide();
                await sleep(1000);
            }
        }
    });
});
