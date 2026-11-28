// The system widgets (quick-settings icons, clock, tray arrow, Activities dots) scale with the bar thickness,
// are centred across the bar, and keep a gap before the bar's end. Screenshots (Yaru-dark) go to $ONEBAR_SHOTS.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {harness, closeMenu, showMenu, test, ok, eq, near, fresh, sleep, screenshot, addFake, defer, setFavorites, rect, POSITIONS, uiScale,
    settings, inst, rclick, snapshot, same, setPrefs, ext, barBackground, centre, disable, enable, pickAt, W, H, skip, hasIconTheme} from './lib.js';

const qs = () => Main.panel.statusArea.quickSettings;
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
const icons = () => qs()._indicators.get_children().flatMap(c => c.visible ? [c, ...c.get_children()] : [])
    .filter(c => c.get_theme_node && c.style_class?.includes('system-status-icon') && c.mapped);
const iconSize = a => a.get_theme_node().get_length('icon-size') / uiScale();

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
    await test('scale: system icons grow with the thickness', async () => {
        let last = 0;
        // A VM without NetworkManager or a sound server (Debian, Arch) has no network or volume icon: only the power glyph is
        // left. Where fewer than two quick-settings icons exist, an external indicator like another extension's adds one
        // (the same stock class, so its icon is sized by the same theme rule as the real ones).
        await fresh({position: 'left'});
        if (icons().length < 2) {
            const ind = new QuickSettings.SystemIndicator();
            ind._addIndicator().icon_name = 'dialog-information-symbolic';
            qs().addExternalIndicator(ind);
            defer(() => ind.destroy());
        }
        for (const t of [32, 48, 64, 96]) {
            await fresh({position: 'left', thickness: t});
            const sizes = icons().map(iconSize), dot = Main.panel.statusArea.activities.get_first_child().get_first_child().get_first_child();
            ok(sizes.length >= 2, 'quick-settings icons found');
            near(sizes[0], t / 2.2 * 1.091, 1, `icon size at ${t}`);
            ok(sizes[0] > last, `icon size grows (${sizes[0]} after ${last})`);
            near(dot.get_theme_node().get_min_width() / uiScale(), t / 2.2 * 0.5455, 1, `Activities dot at ${t}`);
            last = sizes[0];
        }
    });
    await test('scale: quick-settings icons are centred across a vertical bar and keep a gap before the bar end', async () => {
        for (const pos of POSITIONS)
            for (const t of [32, 43, 64, 96]) {
                const E = await fresh({position: pos, thickness: t});
                const [bx, by, bw, bh] = rect(E._bar), vertical = pos === 'left' || pos === 'right';
                for (const i of icons()) {
                    // Laid out centred; a charging Yaru battery glyph is then deliberately shifted (see _alignBattery).
                    const [x, y, w, h] = rect(i);
                    near(vertical ? x - i.translation_x + w / 2 : y + h / 2, vertical ? bx + bw / 2 : by + bh / 2, 1, `${pos} ${t} icon centre`);
                    ok(w <= (vertical ? bw : bh) + 0.5, `${pos} ${t}: icon fits across the bar`);
                }
                const [x, y, w, h] = rect(qs());
                const gap = vertical ? by + bh - (y + h) : bx + bw - (x + w);
                ok(gap >= 6, `${pos} ${t}: ${gap} px between the last item and the bar end`);
            }
    });
    await test('scale: the overflow tray arrow follows the bar font in a vertical bar', async () => {
        for (const t of [32, 64, 96]) {
            const E = await fresh({position: 'left', thickness: t, 'overflow-tray': true});
            addFake();
            await sleep(500);
            const icon = E._tray._icon, box = icon.get_theme_node().get_content_box(icon.get_allocation_box());
            near(iconSize(icon), t / 2.2 * 1.091, 1, `tray arrow icon-size at ${t}`);
            near((box.x2 - box.x1) / uiScale(), t / 2.2 * 1.091, 1.5, `tray arrow drawn size at ${t} (no padding squeezing it)`);
        }
    });
    await test('scale: popups are not children of the bar, so they do not inherit its font size', async () => {
        const E = await fresh({position: 'bottom', thickness: 96});
        for (const a of [qs().menu.actor, Main.panel.statusArea.dateMenu.menu.actor, E._menu.actor, E._tray._popup, E._bubble._popup])
            ok(!E._bar.contains(a), 'popup outside the bar');
        near(E._bubble._label.get_theme_node().get_length('font-size') / uiScale(), 28 * 96 / 72, 1, 'bubble font');
    });
    await test('scale: popups keep their own font and size whatever the bar thickness (96 against 48)', async () => {
        const sizes = async t => {
            const E = await fresh({position: 'left', thickness: t, 'overflow-tray': true});
            const fake = addFake();
            await sleep(500);
            const out = {bubble: E._bubble._label.get_theme_node().get_length('font-size') / uiScale()};
            E._tray._toggle();
            await sleep(500);
            const icon = E._tray._content.get_first_child()?.get_first_child();
            ok(icon, 'the fake indicator is in the tray popup');
            out.trayIcon = icon.get_theme_node().get_length('icon-size') / uiScale();
            out.tray = E._tray._popup.get_transformed_size().map(Math.round);
            E._tray._toggle();
            fake.destroy();
            for (const [name, menu] of [['qs', Main.panel.statusArea.quickSettings.menu], ['date', Main.panel.statusArea.dateMenu.menu],
                ['ctx', E._menu]]) {
                showMenu(menu);
                await sleep(500);
                out[name] = menu.actor.get_transformed_size().map(Math.round);
                closeMenu(menu);
                await sleep(200);
            }
            return out;
        };
        const small = await sizes(48), big = await sizes(96);
        near(big.bubble, 28 * 96 / 72, 1, 'bubble font is its own 28pt');
        eq(big, small, 'popup sizes and fonts do not depend on the thickness');
    });
    await test('scale: the vertical clock is not clipped and re-measures when the thickness changes (setting, slider drag)', async () => {
        const clock = () => Main.panel.statusArea.dateMenu, fits = msg => {
            const c = clock(), want = c.get_first_child().get_preferred_height(inst()._bar.width - 2 * c._minHPadding)[1];
            near(c.height, want, 1, `clock height ${msg}`);
            ok(c.get_transformed_size()[0] <= inst()._bar.width + 0.5, `clock fits the width ${msg}`);
            const text = c._clockDisplay.clutter_text, [, nat] = text.get_preferred_height(text.width);
            ok(text.height >= nat - 1, `clock text ${text.height} not clipped (${nat}) ${msg}`);
        };
        for (const t of [32, 43, 64, 96]) {
            await fresh({position: 'left', thickness: t});
            fits(`at ${t}`);
        }
        await fresh({position: 'left', thickness: 32});
        for (const t of [96, 43]) {
            settings().set_int('thickness', t);
            await sleep(400);
            fits(`after the setting changed to ${t}`);
        }
        const E = inst();
        for (const t of [32, 96]) {   // a slider drag applies the thickness live
            E._liveThickness = t;
            E._apply();
            await sleep(400);
            fits(`during a drag at ${t}`);
        }
        E._liveThickness = null;
        E._apply();
    });
    await test('scale: Activities, the clock and the quick-settings button are inside the bar, whole and centred, at 32 and 96 in every position', async () => {
        for (const pos of POSITIONS)
            for (const t of [32, 96]) {
                const E = await fresh({position: pos, thickness: t}), vertical = pos === 'left' || pos === 'right';
                // Under a loaded parallel run the relayout can lag fresh()'s fixed wait: wait for the quick-settings
                // button to take the new thickness (up to 3 s) before measuring.
                for (let i = 0; i < 30 && Math.abs(rect(qs().container)[vertical ? 2 : 3] - rect(E._bar)[vertical ? 2 : 3]) > 1; i++)
                    await sleep(100);
                const [bx, by, bw, bh] = rect(E._bar);
                for (const [name, a] of [['Activities', Main.panel.statusArea.activities.container], ['clock', Main.panel.statusArea.dateMenu.container],
                    ['quick settings', qs().container]]) {
                    const [x, y, w, h] = rect(a), [nw, nh] = [a.get_preferred_width(-1)[0], a.get_preferred_height(-1)[0]];   // minimum: the padding may shrink
                    ok(x >= bx - 0.5 && y >= by - 0.5 && x + w <= bx + bw + 0.5 && y + h <= by + bh + 0.5, `${name} ${pos} ${t}: inside the bar`);
                    ok(w >= nw - 1 && h >= nh - 1, `${name} ${pos} ${t}: allocated ${w}x${h} for a minimum of ${nw}x${nh}`);
                    const [cx, cy] = centre(a);
                    near(vertical ? cx : cy, vertical ? bx + bw / 2 : by + bh / 2, 1.5, `${name} ${pos} ${t} centred`);
                }
                const dot = Main.panel.statusArea.activities.get_first_child().get_first_child().get_first_child();
                const [x, y, w, h] = rect(Main.panel.statusArea.activities.container), [dx, dy, dw, dh] = rect(dot);
                ok(dw > 0 && dx >= x - 0.5 && dy >= y - 0.5 && dx + dw <= x + w + 0.5 && dy + dh <= y + h + 0.5, `Activities pill holds its dots ${pos} ${t}`);
            }
    });
    await test('scale: screenshots of every position at 32, 43 and 96 in Yaru-dark, and the context menu on a left bar', async () => {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), old = iface.get_string('icon-theme');
        defer(() => (iface.set_string('icon-theme', old), setFavorites()));
        iface.set_string('icon-theme', 'Yaru-dark');
        setFavorites(4);
        const fake = addFake();
        defer(() => fake.destroy());
        for (const pos of POSITIONS)
            for (const t of [32, 43, 96]) {
                const E = await fresh({position: pos, thickness: t});
                await sleep(400);
                ok(Gio.File.new_for_path(await screenshot(`scale-${pos}-${t}`)).query_exists(null));
                if (pos === 'left') {
                    await rclick(...barBackground());
                    await sleep(500);
                    ok(E._menu.isOpen, 'menu open');
                    ok(Gio.File.new_for_path(await screenshot(`scale-${pos}-${t}-menu`)).query_exists(null));
                    closeMenu(E._menu);
                }
            }
    });
    await test('scale: the clock is 0.7em of the bar font in every position, and a 128 px bar with 30 favourites keeps usable icons', async () => {
        setFavorites(30);
        defer(() => setFavorites());
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos, thickness: 128});
            await sleep(800);
            // (get_length('font-size') resolves an em against the node's own font, so read the font itself.)
            const font = n => n.get_theme_node().get_font().get_size() / Pango.SCALE / uiScale();
            near(font(Main.panel.statusArea.dateMenu._clockDisplay) / font(E._bar), 0.7, 0.02, `clock font ${pos}`);
            if (pos === 'top' || pos === 'bottom')   // (a vertical bar has far less length for 30 icons)
                // 16: the test shell shows the real machine's indicators too (e.g. a VPN icon), which take room from the dash.
                ok(E._dash.iconSize >= 16, `${pos}: 30 favourites at 128 px get ${E._dash.iconSize} px icons`);
        }
    });
    await test('scale: Activities and Show Apps are 18 px apart in every position', async () => {
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos, thickness: 48}), vertical = pos === 'left' || pos === 'right';
            const [a, b] = [Main.panel.statusArea.activities, E._dash._showAppsIcon].map(x => {
                const [px, py, w, h] = rect(x);
                return vertical ? [py, py + h] : [px, px + w];
            });
            near(b[0] - a[1], 18, 0.5, `gap ${pos}`);
        }
    });
    await test('scale: the clock sits right before the system icons, with a gap that does not grow with the thickness', async () => {
        const firstIcon = a => { for (const c of a.get_children().filter(c => c.visible)) { const f = c instanceof St.Icon ? c : firstIcon(c); if (f) return f; } return null; };
        for (const pos of POSITIONS) {
            const gaps = [];
            for (const t of [32, 48, 96]) {
                const E = await fresh({position: pos, thickness: t}), vertical = pos === 'left' || pos === 'right';
                const span = a => { const [x, y, w, h] = rect(a); return vertical ? [y, y + h] : [x, x + w]; };
                near(span(Main.panel._rightBox)[0], span(Main.panel.statusArea.dateMenu)[1] + (vertical ? 10 * uiScale() : 0), 1,
                    `${pos} ${t}: the clock's button ends where the system icons begin (plus its fixed margin)`);
                const text = span(Main.panel.statusArea.dateMenu._clockDisplay), icon = span(firstIcon(Main.panel._rightBox));
                gaps.push(icon[0] - text[1]);
                if (vertical)
                    near(icon[0] - text[1], 16 * uiScale(), 2, `${pos} ${t}: 16 px from the clock text to the first icon`);
            }
            ok(Math.max(...gaps) - Math.min(...gaps) <= 3, `${pos}: the visible gap stays the same at 32/48/96 (${gaps})`);
        }
    });
    await test('scale: in a vertical bar with Yaru, a charging battery glyph is shifted so the battery lines up', async () => {
        if (!hasIconTheme('Yaru'))
            skip('the Yaru icon theme is not installed (its battery glyphs are the only ones drawn off-centre)');
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), old = iface.get_string('icon-theme');
        const icon = qs()._system._indicator, oldIcon = icon.gicon;
        defer(() => (iface.set_string('icon-theme', old), icon.gicon = oldIcon));
        const set = name => (icon.gicon = new Gio.ThemedIcon({name, use_default_fallbacks: false}));
        iface.set_string('icon-theme', 'Yaru-dark');
        for (const pos of ['left', 'right']) {
            await fresh({position: pos, thickness: 64});
            for (const name of ['battery-level-50-charging-symbolic', 'battery-level-50-plugged-in-symbolic', 'battery-level-100-charged-symbolic']) {
                set(name);
                await sleep(200);
                ok(icon.width > 0, 'battery icon allocated');
                near(icon.translation_x, -3 / 16 * icon.width, 0.5, `${pos} ${name}: shifted left by 3/16 of the icon`);
            }
            set('battery-level-50-symbolic');
            await sleep(100);
            eq(icon.translation_x, 0, `${pos}: on battery, not shifted`);
        }
        set('battery-level-50-charging-symbolic');
        await fresh({position: 'bottom', thickness: 64});
        eq(icon.translation_x, 0, 'horizontal bar: not shifted');
        await fresh({position: 'left', thickness: 64});
        await sleep(200);
        ok(icon.translation_x < 0, 'shifted again on a left bar');
        iface.set_string('icon-theme', 'Adwaita');
        await sleep(300);
        eq(icon.translation_x, 0, 'Adwaita draws the battery centred: not shifted');
        iface.set_string('icon-theme', 'Yaru-dark');
        await sleep(300);
        ok(icon.translation_x < 0, 'back to Yaru: shifted');
        await disable();
        eq(icon.translation_x, 0, 'disable leaves the stock indicator unshifted');
    });
    await test('scale: an indicator with two icons (e.g. Wi-Fi + VPN) stacks them in a vertical bar, also when it arrives late', async () => {
        const E = await fresh({position: 'left', thickness: 32});
        const ind = new St.BoxLayout({style_class: 'panel-status-indicators-box'});
        for (let i = 0; i < 2; i++)
            ind.add_child(new St.Icon({icon_name: 'network-vpn-symbolic', style_class: 'system-status-icon'}));
        qs()._indicators.insert_child_at_index(ind, 0);
        defer(() => ind.destroy());
        await sleep(300);
        const [bx, , bw] = rect(E._bar), [x, , w] = rect(ind);
        eq(ind.orientation, Clutter.Orientation.VERTICAL, 'stacked');
        ok(x >= bx - 0.5 && x + w <= bx + bw + 0.5, `fits across a 32 px bar: ${w} px wide`);
        settings().set_string('position', 'bottom');
        await sleep(300);
        eq(ind.orientation, Clutter.Orientation.HORIZONTAL, 'side by side again in a horizontal bar');
        settings().set_string('position', 'right');
        await sleep(300);
        eq(ind.orientation, Clutter.Orientation.VERTICAL, 'stacked again');
        await disable();
        eq(ind.orientation, Clutter.Orientation.HORIZONTAL, 'disable restores the stock horizontal row');
    });
    await test('scale: a ThemeContext scale-factor change 1 -> 2 -> 3 -> 1 re-measures the vertical clock with the new font (not clipped)', async () => {
        // notify::scale-factor comes before St restyles: a clock measured then keeps the old font's height.
        const ctx = St.ThemeContext.get_for_stage(global.stage), clock = Main.panel.statusArea.dateMenu;
        defer(async () => (ctx.scale_factor = 1, await sleep(500)));
        const E = await fresh({position: 'left'}), seen = [], bad = [];
        for (const s of [2, 3, 1]) {
            ctx.scale_factor = s;
            await sleep(800);
            const need = clock.get_first_child().get_preferred_height(clock.width - 2 * clock._minHPadding)[1];
            seen.push(`@${s}: needs ${Math.round(need)}, has ${Math.round(clock.height)}`);
            near(rect(E._bar)[2], 48 * s, 0.5, `bar thickness @${s}`);
            if (clock.height + 0.5 < need || clock.height > need + 0.5)
                bad.push(`@${s}: clock ${Math.round(clock.height)} px for ${Math.round(need)} px of text`);
        }
        log(`scale-factor clock: ${seen.join(', ')}`);
        ok(!bad.length, bad.join('; '));
    });
    await test('scale: long clock formats and a forced very long clock text keep quick settings on-screen; disable restores the clock', async () => {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), keys = ['clock-show-seconds', 'clock-show-weekday', 'clock-show-date'];
        defer(() => keys.forEach(k => iface.reset(k)));
        keys.forEach(k => iface.set_boolean(k, true));
        const clock = Main.panel.statusArea.dateMenu, disp = clock._clockDisplay, ct = disp.clutter_text, bad = [], seen = [];
        // Quick settings, the clock and Activities inside the on-screen bar and under the pointer.
        const check = tag => {
            const [bx, by, bw, bh] = rect(inst()._bar);
            for (const [n, a] of [['quick settings', qs()], ['clock', clock], ['Activities', Main.panel.statusArea.activities]]) {
                const [x, y, w, h] = rect(a), [cx, cy] = centre(a), hit = pickAt(cx, cy);
                if (!(w > 0 && x >= Math.max(bx, 0) - 0.5 && y >= Math.max(by, 0) - 0.5 &&
                    x + w <= Math.min(bx + bw, W) + 0.5 && y + h <= Math.min(by + bh, H) + 0.5))
                    bad.push(`${tag}: ${n} off the bar ${[x, y, w, h].map(Math.round)}`);
                else if (!hit || !(a.contains(hit) || hit.contains(a)))
                    bad.push(`${tag}: ${n} not reachable`);
            }
        };
        // With seconds shown, the stock clock writes a new text every second; the frame after it (not before) allocates and wraps it, so
        // a check landing in between sees the old allocation or an unwrapped layout (seen on Debian 51.0 in a loaded VM). A finding is
        // therefore taken again 150 ms later and counts only if it persists.
        const settled = async fn => {
            const n = bad.length;
            fn();
            if (bad.length > n) {
                bad.length = n;
                await sleep(150);
                fn();
            }
        };
        // Realistic clocks (weekday, date and seconds) fit whole: never ellipsized, a wrapped one never clipped.
        for (const pos of POSITIONS) {
            for (const t of [32, 48]) {
                await fresh({position: pos, thickness: t});
                await sleep(400);
                await settled(() => {
                check(`${pos}/${t}`);
                if (ct.get_layout().is_ellipsized())
                    bad.push(`${pos}/${t}: '${disp.text}' is ellipsized`);
                const need = clock.get_first_child().get_preferred_height(clock.width - 2 * clock._minHPadding)[1];
                if ((pos === 'left' || pos === 'right') && clock.height + 0.5 < need)
                    bad.push(`${pos}/${t}: clock clipped (${Math.round(clock.height)} < ${Math.round(need)})`);
                // ... and no wider than the bar (with seconds the time alone is wider: it breaks inside the word).
                const textW = ct.get_layout().get_pixel_extents()[1].width;
                if ((pos === 'left' || pos === 'right') && textW > rect(inst()._bar)[2] + 0.5)
                    bad.push(`${pos}/${t}: '${disp.text}' is ${textW} px wide in the bar`);
                });
            }
        }
        // Forced long texts (as a clock-changing extension may set): words that wrap past the bar's length, and one long word.
        iface.set_boolean('clock-show-seconds', false);   // so the forced text stays (until the next minute)
        const texts = {words: 'Thursday 26 November 2026 '.repeat(8), manyWords: 'Thursday 26 November 2026 '.repeat(40), noSpace: 'W'.repeat(200)};
        for (const pos of POSITIONS) {
            await fresh({position: pos, thickness: 32});
            for (const [n, txt] of Object.entries(texts)) {
                disp.text = txt;
                await sleep(200);
                if (disp.text !== txt)   // the minute changed
                    (disp.text = txt, await sleep(200));
                seen.push(`${pos}/${n}: clock ${rect(clock).map(Math.round)} qs ${rect(qs()).map(Math.round)}`);
                check(`${pos}/${n}`);
                // A vertical clock's text, wrapped inside words too long for the bar, is never wider than the bar.
                const textW = ct.get_layout().get_pixel_extents()[1].width, barW = rect(inst()._bar)[2];
                if ((pos === 'left' || pos === 'right') && textW > barW + 0.5)
                    bad.push(`${pos}/${n}: clock text ${textW} px wide in a ${Math.round(barW)} px bar`);
            }
        }
        log(`long clock: ${seen.join(' | ')}`);
        // disable() gives the stock clock back exactly: not ellipsized, not wrapped (stock wrap mode), no fixed height.
        await fresh({position: 'left'});
        disp.text = texts.manyWords;
        await sleep(200);
        await disable();
        eq([ct.ellipsize, ct.line_wrap, ct.line_wrap_mode, clock.natural_height_set],
            [Pango.EllipsizeMode.NONE, false, Pango.WrapMode.WORD, false], 'stock clock restored');
        await enable();
        ok(!bad.length, bad.join('; '));
    });
});
