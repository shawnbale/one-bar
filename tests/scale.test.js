// The system widgets (quick-settings icons, clock, tray arrow, Activities dots) scale with the bar thickness,
// are centred across the bar, and keep a gap before the bar's end. Screenshots (Yaru-dark) go to $ONEBAR_SHOTS.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {
    harness, closeMenu, showMenu, test, ok, eq, near, fresh, sleep, screenshot, addFake, defer, setFavorites, rect, POSITIONS,
    uiScale, settings, rclick, same, barBackground, centre, disable, enable, pickAt, W, H, skip, hasIconTheme, barActor,
    ourDash, barMenu, overflowTray, clockBubble, setLiveThickness
} from './lib.js';

const qs = () => Main.panel.statusArea.quickSettings;
const icons = () => qs()._indicators.get_children().flatMap(c => c.visible ? [c, ...c.get_children()] : [])
    .filter(c => c.get_theme_node && c.style_class?.includes('system-status-icon') && c.mapped);
const iconSize = a => a.get_theme_node().get_length('icon-size') / uiScale();

export const run = harness(async () => {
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
                await fresh({position: pos, thickness: t});
                const [bx, by, bw, bh] = rect(barActor()), vertical = pos === 'left' || pos === 'right';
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
            await fresh({position: 'left', thickness: t, 'overflow-tray': true});
            addFake();
            await sleep(500);
            const icon = overflowTray()._icon, box = icon.get_theme_node().get_content_box(icon.get_allocation_box());
            near(iconSize(icon), t / 2.2 * 1.091, 1, `tray arrow icon-size at ${t}`);
            near((box.x2 - box.x1) / uiScale(), t / 2.2 * 1.091, 1.5, `tray arrow drawn size at ${t} (no padding squeezing it)`);
        }
    });
    await test('scale: popups are not children of the bar, so they do not inherit its font size', async () => {
        await fresh({position: 'bottom', thickness: 96});
        for (const a of [qs().menu.actor, Main.panel.statusArea.dateMenu.menu.actor, barMenu().actor, overflowTray()._popup, clockBubble()._popup])
            ok(!barActor().contains(a), 'popup outside the bar');
        near(clockBubble()._label.get_theme_node().get_length('font-size') / uiScale(), 28 * 96 / 72, 1, 'bubble font');
    });
    await test('scale: popups keep their own font and size whatever the bar thickness (96 against 48)', async () => {
        const sizes = async t => {
            await fresh({position: 'left', thickness: t, 'overflow-tray': true});
            const fake = addFake();
            await sleep(500);
            const out = {bubble: clockBubble()._label.get_theme_node().get_length('font-size') / uiScale()};
            overflowTray()._toggle();
            await sleep(500);
            const icon = overflowTray()._content.get_first_child()?.get_first_child();
            ok(icon, 'the fake indicator is in the tray popup');
            out.trayIcon = icon.get_theme_node().get_length('icon-size') / uiScale();
            out.tray = overflowTray()._popup.get_transformed_size().map(Math.round);
            overflowTray()._toggle();
            fake.destroy();
            for (const [name, menu] of [['qs', Main.panel.statusArea.quickSettings.menu], ['date', Main.panel.statusArea.dateMenu.menu],
                ['ctx', barMenu()]]) {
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
            const c = clock(), want = c.get_first_child().get_preferred_height(barActor().width - 2 * c._minHPadding)[1];
            near(c.height, want, 1, `clock height ${msg}`);
            ok(c.get_transformed_size()[0] <= barActor().width + 0.5, `clock fits the width ${msg}`);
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
        for (const t of [32, 96]) {   // a slider drag applies the thickness live
            setLiveThickness(t);
            await sleep(400);
            fits(`during a drag at ${t}`);
        }
        setLiveThickness(null);
    });
    await test('scale: Activities, the clock and the quick-settings button are inside the bar, whole and centred, at 32 and 96 in every position', async () => {
        for (const pos of POSITIONS)
            for (const t of [32, 96]) {
                await fresh({position: pos, thickness: t});
                const vertical = pos === 'left' || pos === 'right';
                // Under a loaded parallel run the relayout can lag fresh()'s fixed wait: wait for the quick-settings
                // button to take the new thickness (up to 3 s) before measuring.
                for (let i = 0; i < 30 && Math.abs(rect(qs().container)[vertical ? 2 : 3] - rect(barActor())[vertical ? 2 : 3]) > 1; i++)
                    await sleep(100);
                const [bx, by, bw, bh] = rect(barActor());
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
                await fresh({position: pos, thickness: t});
                await sleep(400);
                ok(Gio.File.new_for_path(await screenshot(`scale-${pos}-${t}`)).query_exists(null));
                if (pos === 'left') {
                    await rclick(...barBackground());
                    await sleep(500);
                    ok(barMenu().isOpen, 'menu open');
                    ok(Gio.File.new_for_path(await screenshot(`scale-${pos}-${t}-menu`)).query_exists(null));
                    closeMenu(barMenu());
                }
            }
    });
    await test('scale: the clock is 0.7em of the bar font in every position, and a 128 px bar with 30 favourites keeps usable icons', async () => {
        setFavorites(30);
        defer(() => setFavorites());
        for (const pos of POSITIONS) {
            await fresh({position: pos, thickness: 128});
            await sleep(800);
            // (get_length('font-size') resolves an em against the node's own font, so read the font itself.)
            const font = n => n.get_theme_node().get_font().get_size() / Pango.SCALE / uiScale();
            near(font(Main.panel.statusArea.dateMenu._clockDisplay) / font(barActor()), 0.7, 0.02, `clock font ${pos}`);
            if (pos === 'top' || pos === 'bottom')   // (a vertical bar has far less length for 30 icons)
                // 16: the test shell shows the real machine's indicators too (e.g. a VPN icon), which take room from the dash.
                ok(ourDash().iconSize >= 16, `${pos}: 30 favourites at 128 px get ${ourDash().iconSize} px icons`);
        }
    });
    await test('scale: Activities and Show Apps are 18 px apart in every position', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos, thickness: 48});
            const vertical = pos === 'left' || pos === 'right';
            const [a, b] = [Main.panel.statusArea.activities, ourDash()._showAppsIcon].map(x => {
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
                await fresh({position: pos, thickness: t});
                const vertical = pos === 'left' || pos === 'right';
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
        await fresh({position: 'left', thickness: 32});
        const ind = new St.BoxLayout({style_class: 'panel-status-indicators-box'});
        for (let i = 0; i < 2; i++)
            ind.add_child(new St.Icon({icon_name: 'network-vpn-symbolic', style_class: 'system-status-icon'}));
        qs()._indicators.insert_child_at_index(ind, 0);
        defer(() => ind.destroy());
        await sleep(300);
        const [bx, , bw] = rect(barActor()), [x, , w] = rect(ind);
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
        await fresh({position: 'left'});
        const seen = [], bad = [];
        for (const s of [2, 3, 1]) {
            ctx.scale_factor = s;
            await sleep(800);
            const need = clock.get_first_child().get_preferred_height(clock.width - 2 * clock._minHPadding)[1];
            seen.push(`@${s}: needs ${Math.round(need)}, has ${Math.round(clock.height)}`);
            near(rect(barActor())[2], 48 * s, 0.5, `bar thickness @${s}`);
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
            const [bx, by, bw, bh] = rect(barActor());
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
                    if ((pos === 'left' || pos === 'right') && textW > rect(barActor())[2] + 0.5)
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
                const textW = ct.get_layout().get_pixel_extents()[1].width, barW = rect(barActor())[2];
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
