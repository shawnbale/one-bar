// The bar's look: the vertical 12-hour clock without the figure-space pad, indicators centred across a vertical bar, and the
// stock panel's overview look; colours and font follow GNOME Settings live (all that as the stock panel). The app icons' own look: a
// soft shadow instead of the theme's opaque tile, and highlights that show on every panel color.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import System from 'system';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {
    harness, test, ok, eq, near, fresh, sleep, addFake, defer, rect, settings, inst, setPref, interfaceSettings, look,
    addIndicator, addIndicators, timeInk, showClockText, clearOfTick, disable, enable, dashIcons, clientWindow, move, button,
    centre, parkPointer, pressKey, barActor, ourDash, overflowTray, appliedVertical, paintBar
} from './lib.js';

// ---- The app icons' look: colors as [r, g, b, a], a and the alphas 0..1.
const rgba = c => [c.red, c.green, c.blue, c.alpha / 255];
// The color `c` painted over the opaque color `below`.
const over = (c, below) => [...[0, 1, 2].map(i => c[i] * c[3] + below[i] * (1 - c[3])), 1];
const luminance = c => [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => {
    const v = c[i] / 255;
    return sum + k * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
}, 0);
const contrast = (a, b) => {   // WCAG's contrast ratio, 1 to 21
    const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (light + 0.05) / (dark + 0.05);
};
const PANELS = ['rgb(97,53,131)', 'rgb(220,138,221)', 'rgb(0,0,0)', 'rgb(255,255,255)', 'rgb(128,128,128)', 'rgb(26,62,114)', 'rgb(38,162,105)',
    'rgb(246,211,45)', 'rgb(165,29,45)', 'rgb(210,165,240)'];   // (the last: the hardest one for the focus ring, with the purple accent)
// The tile of an app icon with the pseudo-classes `states`: its fill and its ring (null: none).
async function tile(a, ...states) {
    states.forEach(s => a.add_style_pseudo_class(s));
    await sleep(250);   // (the theme fades the tile over 100 ms)
    const node = a.icon.get_theme_node(), ring = node.get_box_shadow();
    const t = {fill: rgba(node.get_background_color()), ring: ring && ring.color.alpha ? {color: rgba(ring.color), width: ring.spread, inset: ring.inset} : null};
    states.forEach(s => a.remove_style_pseudo_class(s));
    return t;
}
// Show Apps as tile() takes an app icon: its pseudo-classes are on the button, its tile is the icon's.
const showApps = E => ({icon: ourDash()._showAppsIcon.icon, add_style_pseudo_class: c => ourDash().showAppsButton.add_style_pseudo_class(c),
    remove_style_pseudo_class: c => ourDash().showAppsButton.remove_style_pseudo_class(c)});
// Every theme at hand: GNOME's and (on Ubuntu) Yaru's, each light, dark and high contrast. Put back when the test ends.
async function eachTheme(fn) {
    const iface = interfaceSettings('color-scheme'), a11y = new Gio.Settings({schema_id: 'org.gnome.desktop.a11y.interface'});
    const load = css => (Main.setThemeStylesheet(css), Main.loadTheme());
    defer(() => (a11y.reset('high-contrast'), load(null)));
    const yaru = ['Yaru', 'Yaru-dark'].map(n => `/usr/share/themes/${n}/gnome-shell/gnome-shell.css`).filter(f => GLib.file_test(f, GLib.FileTest.EXISTS));
    for (const [name, css, scheme, contrasty] of [['GNOME light', null, 'prefer-light', false], ['GNOME dark', null, 'prefer-dark', false],
        ['GNOME high contrast', null, 'prefer-dark', true], ...yaru.map(f => [f, f, 'prefer-dark', false])]) {
        iface.set_string('color-scheme', scheme);
        a11y.set_boolean('high-contrast', contrasty);
        load(css);
        await sleep(800);
        await fn(name);
    }
}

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
        eq(appliedVertical(), true, 'the orientation change went through');
        await disable();
        eq(label.text, 'CUSTOM', 'disable: kept');
    });
    await test('scale: indicators swept into the overflow tray and back stay centred in a vertical bar and stock (FILL) in a horizontal one', async () => {
        const fake = addFake(), {CENTER, FILL} = Clutter.ActorAlign;
        for (const [pos, want] of [['left', CENTER], ['right', CENTER], ['bottom', FILL], ['left', CENTER]]) {
            await fresh({position: pos, 'overflow-tray': true});
            await sleep(500);
            ok(overflowTray()._content.contains(fake.container), `${pos}: the indicator is in the tray`);
            eq(fake.get_first_child().x_align, want, `${pos}: its first child's x_align in the tray`);
            // Back in the bar (the tray off) and into the tray again (on) while the bar stays vertical.
            settings().set_boolean('overflow-tray', false);
            await sleep(400);
            ok(!overflowTray() && fake.container.get_parent() === Main.panel._rightBox, `${pos}: back in the bar without the tray`);
            eq(fake.get_first_child().x_align, want, `${pos}: still ${want} in the bar`);
            settings().set_boolean('overflow-tray', true);
            await sleep(500);
            eq(fake.get_first_child().x_align, want, `${pos}: and again in the tray`);
        }
        await disable();
        eq(fake.get_first_child().x_align, FILL, 'disable: stock x_align');
    });
    await test('scale: the overview look follows the overview with auto-hide on, when enabled or disabled during it, and across a position or thickness change in it', async () => {
        const has = E => barActor().has_style_pseudo_class('overview');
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
            await fresh({position: pos, thickness: t, 'overflow-tray': false});
            icons.late ??= addIndicator('fakeLate', 16);   // added while the bar is up
            await sleep(400);
            const [bx, , bw] = rect(barActor());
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
            await fresh({position: overview ? 'right' : 'left'});
            if (overview) {
                Main.overview.show();
                await sleep(1000);
            }
            iface.set_string(key, value);   // while the bar is up
            await sleep(1500);   // the shell restyles
            const bar = look(barActor());
            await disable();
            await sleep(1500);
            eq(bar, look(Main.panel), `after ${key} = ${value}${overview ? ' in the overview' : ''}, the bar looks like the stock panel`);
            if (overview) {
                Main.overview.hide();
                await sleep(1000);
            }
        }
    });
    await test('icons: no tile at rest, a soft shadow that follows the icon, in every theme', async () => {
        await fresh({position: 'left'});
        await eachTheme(async name => {
            for (const a of dashIcons()) {
                const {fill, ring} = await tile(a), [found, shadow] = a.icon.icon.get_theme_node().lookup_shadow('icon-shadow', false);
                eq([fill[3], ring], [0, null], `${name}: no tile`);
                ok(found, `${name}: the icon has a shadow`);
                eq([shadow.xoffset, shadow.yoffset, shadow.blur, shadow.color.alpha], [0, 2, 4, 102], `${name}: the shadow`);
            }
        });
    });
    await test('icons: hover, pressed and checked show on every panel color, in every theme', async () => {
        await fresh({position: 'left'});
        await eachTheme(async name => {
            for (const states of [['hover'], ['checked'], ['hover', 'active']]) {
                const {fill, ring} = await tile(dashIcons()[0], ...states);
                for (const css of PANELS) {
                    const panel = rgba(Cogl.Color.from_string(css)[1]), filled = over(fill, panel);
                    const seen = Math.max(contrast(filled, panel), ring ? contrast(over(ring.color, filled), panel) : 1);
                    ok(seen >= 1.3, `${name}: ${states} on ${css}: contrast ${seen}`);
                }
            }
            const [hover, pressed] = [await tile(dashIcons()[0], 'hover'), await tile(dashIcons()[0], 'hover', 'active')];
            ok(pressed.fill[3] > hover.fill[3], `${name}: pressed is stronger than hover`);
        });
    });
    await test('icons: the keyboard focus ring stands out (3:1) on every panel color, with every accent color, in every theme, also hovered and pressed', async () => {
        await fresh({position: 'left'});
        const iface = interfaceSettings('accent-color'), accents = iface.settings_schema.get_key('accent-color').get_range().deepUnpack()[1].deepUnpack();
        await eachTheme(async name => {
            const rings = new Set();
            for (const accent of accents) {
                iface.set_string('accent-color', accent);
                await sleep(100);
                const {fill, ring} = await tile(dashIcons()[0], 'focus');
                eq([ring?.width, ring?.inset], [2, true], `${name}, ${accent}: a ring`);
                rings.add(ring.color.join());
                for (const css of PANELS) {
                    const panel = rgba(Cogl.Color.from_string(css)[1]), filled = over(fill, panel), seen = over(ring.color, filled);
                    const best = Math.max(contrast(seen, filled), contrast(filled, panel));
                    ok(best >= 3, `${name}, ${accent} on ${css}: contrast ${best}`);
                }
            }
            eq(rings.size, accents.length, `${name}: each accent color has its own ring`);
            for (const more of ['hover', 'active', 'checked'])
                eq((await tile(dashIcons()[0], 'focus', more)).ring?.width, 2, `${name}: the ring stays with ${more}`);
        });
    });
    await test('icons: with no font color chosen the running dots have the clock\'s color, so they show on the theme\'s bar, live in every theme and in the overview', async () => {
        await fresh({position: 'left'});
        const label = Main.panel.statusArea.dateMenu._clockDisplay;
        const seen = () => [dashIcons()[0]._dot.get_theme_node().get_background_color(), label.get_theme_node().get_foreground_color()].map(rgba);
        await eachTheme(async name => {
            const [dot, text] = seen();
            eq(dot, text, `${name}: the dot`);
            ok(contrast(dot, rgba(barActor().get_theme_node().get_background_color())) >= 3, `${name}: it shows on the bar`);
            Main.overview.show();
            await sleep(1000);
            eq(...seen(), `${name}: in the overview`);
            Main.overview.hide();
            await sleep(1000);
            eq(...seen(), `${name}: after it`);
        });
    });
    await test('icons: Show Apps has no tile at rest and the app icons\' highlights, in every theme', async () => {
        const E = await fresh({position: 'left'}), as = showApps(E);
        await eachTheme(async name => {
            for (const states of [[], ['hover'], ['checked'], ['focus'], ['hover', 'active'], ['focus', 'active']])
                eq(await tile(as, ...states), await tile(dashIcons()[0], ...states), `${name}: ${states}`);
            const radius = a => a.get_theme_node().get_border_radius(St.Corner.TOPLEFT);
            eq(radius(as.icon), radius(dashIcons()[0].icon), `${name}: the corners`);
        });
    });
    await test('icons: the overview\'s own dash keeps the theme\'s tiles, while One Bar runs and after', async () => {
        await disable();
        const tiles = () => Main.overview.dash._box.get_children().map(c => c.child).filter(c => c?.app).map(a => {
            const node = a.icon.get_theme_node();
            return [rgba(node.get_background_color()), a.icon.icon.get_theme_node().lookup_shadow('icon-shadow', false)[0]];
        });
        Main.overview.show();
        await sleep(1000);
        const stock = tiles();
        ok(stock.length && stock.every(([fill, shadow]) => fill[3] === 1 && !shadow), `the theme's tiles ${JSON.stringify(stock)}`);
        Main.overview.hide();
        await sleep(1000);
        await fresh({position: 'left'});
        eq(tiles(), stock, 'while One Bar runs');
        await disable();
        eq(tiles(), stock, 'after it');
    });
    await test('icons: the real pointer and the real Tab key show the highlights, on an app icon and on Show Apps', async () => {
        const E = await fresh({position: 'left'});
        for (const [target, a] of [[dashIcons()[0], dashIcons()[0]], [ourDash().showAppsButton, showApps(E)]]) {
            const rest = await tile(a), forced = [await tile(a, 'hover'), await tile(a, 'hover', 'active'), await tile(a, 'focus')];
            await move(...centre(target));
            ok(target.hover, 'hovered');
            eq(await tile(a), forced[0], 'the hovered tile');
            await button(Clutter.BUTTON_PRIMARY, true);
            eq(await tile(a), forced[1], 'the pressed tile');
            await move(960, 540);   // (released away from it: no click)
            await button(Clutter.BUTTON_PRIMARY, false);
            eq(await tile(a), rest, 'at rest again');
            let presses = 0;
            Main.panel.statusArea.dateMenu.grab_key_focus();
            for (; global.stage.key_focus !== target && presses < 40; presses++)
                await pressKey(Clutter.KEY_Tab);
            ok(global.stage.key_focus === target, `Tab reached it in ${presses} presses`);
            eq(await tile(a), forced[2], 'the focused tile');
            global.stage.set_key_focus(null);
        }
    });
    await test('icons: the running dots take the clock\'s color with no font color, also for apps that start later, and the chosen color wins', async () => {
        await fresh({position: 'left', 'overflow-tray': false});
        const label = Main.panel.statusArea.dateMenu._clockDisplay;
        const dots = () => ourDash()._box.get_children().map(c => c.child?._dot).filter(Boolean);
        const bg = a => a.get_theme_node().get_background_color().to_string(), clock = () => label.get_theme_node().get_foreground_color().to_string();
        const same = (want, msg) => eq([...new Set(dots().map(bg))], [want], msg);
        const n = dots().length;
        await clientWindow('dots');
        for (let i = 0; i < 100 && dots().length === n; i++)
            await sleep(100);
        ok(dots().length > n, 'a new app icon');
        same(clock(), 'an app started');
        setPref('text-color', 'rgb(224,27,36)');
        await sleep(300);
        same('#e01b24ff', 'the font color');
        setPref('text-color', '');
        await sleep(300);
        same(clock(), 'the font color reset');
        for (const [k, v] of [['thickness', 80], ['position', 'bottom'], ['auto-hide', true], ['auto-hide', false], ['position', 'right'], ['thickness', 48]]) {
            setPref(k, v);
            await sleep(500);
            same(clock(), `${k} ${v}`);
        }
        const iface = interfaceSettings('color-scheme'), seen = [];
        for (const scheme of ['prefer-light', 'prefer-dark', 'prefer-light']) {
            iface.set_string('color-scheme', scheme);
            await sleep(1500);
            same(clock(), scheme);
            seen.push(clock());
        }
        ok(seen[0] !== seen[1], `the color followed the style ${seen}`);
        eq(Main.panel.statusArea.activities.get_first_child().get_children().map(d => d._dot.style ?? null).filter(Boolean), [], 'the workspace dots keep the theme\'s');
        dots()[0].style = 'margin-left: 1px;';   // another extension's own
        setPref('text-color', 'rgb(26,95,180)');
        await sleep(300);
        ok(dots()[0].style.includes('margin-left: 1px;') && bg(dots()[0]) === '#1a5fb4ff', `the dot keeps its own style: ${dots()[0].style}`);
        setPref('text-color', '');
        await sleep(300);
        ok(dots()[0].style.includes('margin-left: 1px;') && bg(dots()[0]) === clock(), `and in the clock's color again: ${dots()[0].style}`);
    });
    await test('icons: the running dots in the overview, with the clock off the stage, and nothing left on the stock dash after disable', async () => {
        const label = Main.panel.statusArea.dateMenu._clockDisplay, stock = () => Main.overview.dash._box.get_children().map(c => c.child?._dot?.style ?? null);
        const before = stock();
        for (let i = 0; i < 2; i++) {
            Main.overview.show();
            await sleep(1000);
            await fresh({position: 'left'});   // enabled while the overview shows
            const dots = () => [...new Set(ourDash()._box.get_children().map(c => c.child?._dot).filter(Boolean).map(d => d.get_theme_node().get_background_color().to_string()))];
            const clock = () => label.get_theme_node().get_foreground_color().to_string();
            eq(dots(), [clock()], 'in the overview');
            Main.overview.hide();
            await sleep(1000);
            eq(dots(), [clock()], 'after it');
            const parent = label.get_parent(), at = parent.get_children().indexOf(label);
            parent.remove_child(label);   // (another extension took it off the stage)
            paintBar();
            eq(ourDash()._box.get_children().map(c => c.child?._dot?.style ?? null).filter(Boolean), [], 'no color to take: the dots are as the theme has them');
            parent.insert_child_at_index(label, at);
            paintBar();
            eq(dots(), [clock()], 'the clock back');
            await disable();
            eq(stock(), before, 'the stock dash\'s dots');
        }
    });
});
