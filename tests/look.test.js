// The bar's look: the vertical 12-hour clock without the figure-space pad, indicators centred across a vertical bar, and the
// stock panel's overview look; colours and font follow GNOME Settings live (all as the stock panel).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {harness, test, ok, eq, near, fresh, sleep, addFake, defer, rect, settings, inst, snapshot, same, setPrefs, ext, disable, enable} from './lib.js';

// The theme's look of the bar or the stock panel `a`: colours and font (not its size: the bar sets that from its thickness),
// and those of its focused clock button (the focus ring carries the accent colour).
const rgba = c => c && [c.red, c.green, c.blue, c.alpha];
function look(a) {
    const n = a.get_theme_node(), f = n.get_font(), clock = Main.panel.statusArea.dateMenu;
    clock.grab_key_focus();
    const c = clock.get_theme_node();
    global.stage.set_key_focus(null);
    return {bg: rgba(n.get_background_color()), fg: rgba(n.get_foreground_color()), family: f.get_family(), weight: f.get_weight(),
        focusBg: rgba(c.get_background_color()), focusFg: rgba(c.get_foreground_color()), focusShadow: rgba(c.get_box_shadow()?.color)};
}

export const run = harness(async () => {
    await test('scale: a one-digit 12-hour time in a vertical clock is centred on its own digits (no figure-space pad)', async () => {
        const dm = Main.panel.statusArea.dateMenu, real = dm._clock, label = dm._clockDisplay;
        defer(() => ((dm._clock = real), (label.text = real.clock)));
        dm._clock = {clock: 'Nov 27\u2002\u20077:05 PM'};   // what GNOME's 12-hour WallClock shows at 7:05 PM
        for (const pos of ['left', 'right']) {
            await fresh({position: pos});
            label.text = dm._clock.clock;   // the stock binding's next tick
            await sleep(300);
            eq(label.text, 'Nov 27\u20027:05 PM', `${pos}: shown without the pad`);
            const layout = label.clutter_text.get_layout(), lineW = label.clutter_text.width;
            const bytes = new TextEncoder().encode(label.text), it = layout.get_iter();   // (Pango indices count UTF-8 bytes)
            while (!new TextDecoder().decode(bytes.slice(it.get_index(), it.get_index() + it.get_line_readonly().length)).includes('7:05'))
                ok(it.next_line(), 'a line holds the time');
            const [ink] = it.get_line_extents();   // in layout coordinates, Pango units
            near((ink.x + ink.width / 2) / Pango.SCALE, lineW / 2, 1.5, `${pos}: the time line is centred on its ink`);
            settings().set_string('position', 'bottom');
            await sleep(300);
            eq(label.text, dm._clock.clock, `${pos}: a horizontal bar shows the stock text again`);
            settings().set_string('position', pos);
            await sleep(300);
            await disable();
            eq(label.text, dm._clock.clock, `${pos}: disable restores the stock text`);
        }
    });
    await test('scale: the real WallClock in 12-hour format: a vertical bar never shows the figure-space pad, also after a stock tick, and the stock text comes back', async () => {
        // (GNOME pads a one-digit hour with U+2007 only while the hour has one digit: from 1 to 9 o'clock. Outside those hours
        // the stock text has no pad and the pad checks below hold trivially; the fake-clock test above covers every hour.)
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), keys = ['clock-format', 'clock-show-seconds', 'clock-show-date'];
        const saved = keys.map(k => iface.get_value(k));
        defer(() => keys.forEach((k, i) => iface.set_value(k, saved[i])));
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
            typeof v === 'number' ? settings().set_int(key, v) : typeof v === 'boolean' ? settings().set_boolean(key, v) : settings().set_string(key, v);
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
    await test('scale: a Settings change made while the overview is up reaches the bar as it reaches the stock panel', async () => {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), keys = ['color-scheme', 'accent-color'];
        const saved = keys.map(k => iface.get_value(k));
        defer(() => keys.forEach((k, i) => iface.set_value(k, saved[i])));
        for (const [key, value] of [['color-scheme', 'prefer-light'], ['accent-color', 'orange'], ['color-scheme', 'prefer-dark']]) {
            const E = await fresh({position: 'right'});
            Main.overview.show();
            await sleep(1000);
            iface.set_string(key, value);
            await sleep(1800);
            const bar = look(E._bar), overlay = E._bar.has_style_pseudo_class('overview');
            await disable();
            await sleep(500);
            eq(bar, look(Main.panel), `after ${key} = ${value} in the overview, the bar looks like the stock panel in it`);
            ok(overlay, 'with the overview look');
            Main.overview.hide();
            await sleep(1000);
        }
    });
    await test('scale: a rollback of a failed enable() in a vertical bar leaves every indicator\'s x_align and the clock text stock', async () => {
        await fresh({position: 'left'});
        await disable();
        await sleep(500);   // the stock panel reallocates, what the last bar had in uiGroup is gone
        const base = snapshot();
        setPrefs({position: 'left'});
        const proto = Object.getPrototypeOf(ext().stateObj), real = proto._scheduleAutoHide;
        proto._scheduleAutoHide = () => {
            throw new Error('injected late');
        };
        defer(() => (proto._scheduleAutoHide = real));
        let thrown = false;
        try {
            ext().stateObj.enable();
        } catch (e) {
            thrown = e.message === 'injected late';
        }
        ok(thrown, 'enable() rethrows');
        proto._scheduleAutoHide = real;
        await sleep(300);
        same(base, 'after the late failure');
    });
    await test('scale: third-party indicators (AppIndicator-like: a content box with an em-sized, a fixed 16 px or a compact icon) are centred across a vertical bar at 32, 48 and 64, also when they arrive late', async () => {
        // An AppIndicator (ubuntu-appindicators, appindicatorsupport) is a PanelMenu.Button holding a 'panel-status-indicators-box'
        // with its icon: fixed-size (its own icon-size setting, 16 px), `padding: 0`, and in compact mode `-natural-hpadding: 10px`.
        const make = (name, size, buttonStyle) => {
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
        };
        const icons = {em: make('fakeEm'), fixed16: make('fakeFixed', 16), compact: make('fakeCompact', 16, '-natural-hpadding: 10px')};
        for (const [pos, t] of [['left', 32], ['right', 48], ['left', 64]]) {
            const E = await fresh({position: pos, thickness: t, 'overflow-tray': false});
            icons.late ??= make('fakeLate', 16);   // added while the bar is up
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
    await test('scale: the bar takes the stock panel\'s colours and font from the theme, in light and dark styles and in the overview', async () => {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), old = iface.get_string('color-scheme');
        defer(() => iface.set_string('color-scheme', old));
        for (const scheme of ['prefer-light', 'prefer-dark']) {
            iface.set_string('color-scheme', scheme);
            await disable();
            await sleep(1500);   // the shell reloads its stylesheet
            const stock = look(Main.panel);
            Main.overview.show();
            await sleep(1200);
            const stockOverview = look(Main.panel);
            Main.overview.hide();
            await sleep(1200);
            const E = await fresh({position: 'left'});
            eq(look(E._bar), stock, `${scheme}: the bar looks like the stock panel`);
            Main.overview.show();
            await sleep(1200);
            eq(look(E._bar), stockOverview, `${scheme}: in the overview too`);
            Main.overview.hide();
            await sleep(1200);
            eq(look(E._bar), stock, `${scheme}: and back`);
        }
    });
    await test('scale: GNOME Settings changes made while One Bar runs reach the bar live, as they reach the stock panel: style, accent colour, font', async () => {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), keys = ['color-scheme', 'accent-color', 'font-name'];
        const saved = keys.map(k => iface.get_value(k));
        defer(() => keys.forEach((k, i) => iface.set_value(k, saved[i])));
        for (const [key, value] of [['color-scheme', 'prefer-light'], ['accent-color', 'green'], ['font-name', 'Monospace 12'],
            ['color-scheme', 'prefer-dark'], ['accent-color', 'purple'], ['font-name', 'Sans 10']]) {
            const E = await fresh({position: 'left'});
            await sleep(500);
            iface.set_string(key, value);   // while the bar is up
            await sleep(1500);   // the shell restyles
            const bar = look(E._bar);
            await disable();
            await sleep(1500);
            eq(bar, look(Main.panel), `after ${key} = ${value}, the bar looks like the stock panel`);
        }
    });
});
