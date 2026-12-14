// Takes screenshots of every layout and popup into $ONEBAR_SHOTS (run.sh prints the directory) for a
// visual check; the only assertion is that each file was written. Each shot of the One Bar layouts (layout-<pos>-<t>,
// menu-<pos>, tray-<pos>, bubble-<pos>) comes with a <name>.json of measured actor rectangles, so that two Shell versions
// (and themes) can be compared by numbers, not only by eye (tests/vm.sh copies both back).
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {PACKAGE_VERSION} from 'resource:///org/gnome/shell/misc/config.js';

import {W, H, harness, closeMenu, test, ok, fresh, sleep, move, click, rclick, parkPointer, centre, screenshot, addFake,
    barBackground, setFavorites, defer, POSITIONS, positionRow, rect, dashIcons, uiScale, near, eq, disable, settings,
    look, addIndicators, timeInk, showClockText, interfaceSettings, clientWindow} from './lib.js';

const writeJson = (name, m) => Gio.File.new_for_path(`${GLib.getenv('ONEBAR_SHOTS')}/${name}.json`)
    .replace_contents(JSON.stringify(m, null, 1), null, false, Gio.FileCreateFlags.NONE, null);

const shot = async name => ok(Gio.File.new_for_path(await screenshot(name)).query_exists(null), name);

// ---- The app icons' look (the icons-* shots): measured from the screenshots' own pixels.
// With ONEBAR_BASELINE set the style assertions are skipped, so that the same test runs on main (to compare the rectangles it writes).
const BASELINE = !!GLib.getenv('ONEBAR_BASELINE');
const styleOk = (cond, msg) => BASELINE || ok(cond, msg);
// A screenshot's pixels: {w, h, at(x, y) -> [r, g, b]}. `keep`: leave its file in the shots directory (else delete it).
let tmpShots = 0;
async function pixels(keep) {
    const path = await screenshot(keep ?? `icons-tmp-${++tmpShots}`), pb = GdkPixbuf.Pixbuf.new_from_file(path);
    const data = pb.get_pixels(), n = pb.get_n_channels(), stride = pb.get_rowstride();
    keep ?? Gio.File.new_for_path(path).delete(null);
    return {w: pb.get_width(), h: pb.get_height(), at: (x, y) => [0, 1, 2].map(i => data[Math.round(y) * stride + Math.round(x) * n + i])};
}
// The largest and mean per-channel difference between two screenshots over the rectangle `r` [x, y, w, h] (whole pixels, clipped to the screen).
function diff(a, b, r) {
    let max = 0, sum = 0, n = 0, box = null;
    const [x0, y0] = [Math.max(Math.floor(r[0]), 0), Math.max(Math.floor(r[1]), 0)];
    for (let y = y0; y < Math.min(Math.ceil(r[1] + r[3]), a.h); y++)
        for (let x = x0; x < Math.min(Math.ceil(r[0] + r[2]), a.w); x++) {
            const d = Math.max(...a.at(x, y).map((v, i) => Math.abs(v - b.at(x, y)[i])));
            max = Math.max(max, d);
            sum += d;
            n++;
            if (d > 1)
                box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + 1), Math.max(box[3], y + 1)] : [x, y, x + 1, y + 1];
        }
    return {max, mean: sum / n, box};   // box: [x1, y1, x2, y2] of what differs by more than 1, or null
}
const SCREEN = [0, 0, W, H];
const inBox = (box, r, tol = 0) => !box || (box[0] >= r[0] - tol && box[1] >= r[1] - tol && box[2] <= r[0] + r[2] + tol && box[3] <= r[1] + r[3] + tol);
// What every icon rectangle looks like: the rectangles of the icons (tile, StIcon, dot) and of Show Apps, rounded.
const iconRects = E => ({icons: dashIcons().map(a => ({tile: rounded(a), icon: rounded(a.icon.icon), dot: a._dot?.mapped ? rounded(a._dot) : null})),
    showApps: rounded(E._dash._showAppsIcon), showAppsIcon: rounded(E._dash._showAppsIcon.icon)});
// The scene's "resting" picture: pointer parked, no key focus. Returns the pixels.
async function resting() {
    global.stage.set_key_focus(null);
    await parkPointer(300);
    return pixels();
}
// A shot of the bar `E` with the pointer on `hover` and the key focus on `focus` (icons or Show Apps' button), the highlights asserted by
// pixels: each differs from the resting picture within its own rectangle.
async function shotIcons(name, E, {hover, focus, expectDot = false} = {}) {
    const rest = await resting(), before = iconRects(E);
    if (focus)
        focus.grab_key_focus();
    if (hover)
        await move(...centre(hover), 400);
    await sleep(300);
    const lit = {};
    if (focus) {
        ok(focus.has_style_pseudo_class('focus'), `${name}: the focused icon has the focus pseudo-class`);
        lit.focus = focus;
    }
    if (hover) {
        ok(hover.has_style_pseudo_class('hover'), `${name}: the hovered icon has the hover pseudo-class`);
        lit.hover = hover;
    }
    const clip = rect(E._bar), hasDot = dashIcons().filter(a => a._dot?.mapped);
    const m = {...iconRects(E), hover: hover && rounded(hover), focus: focus && rounded(focus), dots: hasDot.length};
    eq(m.icons, before.icons, `${name}: no icon rectangle moves with hover or focus`);
    eq([m.showApps, m.showAppsIcon], [before.showApps, before.showAppsIcon], `${name}: Show Apps' rectangle does not move`);
    await shotWithGeometry(name, E, m);
    const pic = await pixels();   // (the shot itself was written by shotWithGeometry; this second one is for the numbers)
    const seen = {};
    for (const [k, a] of Object.entries(lit)) {
        const r = rect(a.icon ?? a), d = diff(pic, rest, r.map((v, i) => v + (i < 2 ? -3 : 6)));
        seen[k] = d;
        styleOk(d.max >= 25, `${name}: the ${k} highlight shows (largest change ${d.max}, mean ${d.mean.toFixed(1)})`);
    }
    if (expectDot) {
        ok(hasDot.length > 0, `${name}: a running dot is shown`);
        for (const a of hasDot) {
            const d = rect(a._dot), i = rect(a.icon.icon), c = a._dot.get_theme_node().get_background_color();
            ok(inBox([d[0], d[1], d[0] + d[2], d[1] + d[3]], clip), `${name}: the dot ${d} is inside the bar ${clip}`);
            // (the StIcon's own rectangle has a transparent margin of a pixel or two: the glyph itself must not be reached)
            ok(d[0] + d[2] <= i[0] + 2 || i[0] + i[2] <= d[0] + 2 || d[1] + d[3] <= i[1] + 2 || i[1] + i[3] <= d[1] + 2 || d[1] >= i[1] + i[3] - 2,
                `${name}: the dot ${d} does not overlap the icon ${i}`);
            if (!hover && !focus || (a !== hover && a !== focus)) {
                const px = pic.at(d[0] + d[2] / 2, d[1] + d[3] / 2), want = [c.red, c.green, c.blue];
                if (c.alpha === 255)
                    ok(px.every((v, k) => Math.abs(v - want[k]) <= 12), `${name}: the dot's pixel ${px} is its color ${want}`);
            }
        }
    }
    log(`SHOT ${name}: ${JSON.stringify(seen)}`);
    return {pic, rest, seen};
}

// Four favourites, real apps where there are (their icons are not flat), else the first installed ones.
function favourites4() {
    const have = ['org.gnome.Nautilus', 'org.gnome.TextEditor', 'org.gnome.Settings', 'org.gnome.Calculator', 'org.gnome.Console', 'org.gnome.Characters']
        .map(i => `${i}.desktop`).filter(i => Shell.AppSystem.get_default().lookup_app(i));
    if (have.length < 4)
        return setFavorites(4);
    const ids = have.slice(0, 4);
    new Gio.Settings({schema_id: 'org.gnome.shell'}).set_strv('favorite-apps', ids);
    return ids;
}
// The shadow of the app icons on a white bar at edge `pos`, thickness `t`: found by comparing the picture with the icons' shadow turned off
// (an inline style on each StIcon) and with no icons at all. Asserts: nothing is painted outside the bar, the shadow is not cut off at
// the edge of the dash or the bar, and there is a visible shadow below the icons. Returns the numbers; `keep`: the shot's name to keep.
async function shadowAt(pos, t, keep) {
    const E = await fresh({position: pos, thickness: t, 'panel-color': 'rgb(255,255,255)'});
    await sleep(500);
    const bar = rect(E._bar), dash = rect(E._dash), tiles = [...dashIcons(), E._dash._showAppsIcon], icons = tiles.map(a => a.icon.icon);
    const withShadow = await pixels(keep);
    icons.forEach(i => i.set_style('icon-shadow: none;'));
    await sleep(300);
    const flat = await pixels();
    icons.forEach(i => i.set_style(null));
    const hide = [E._dash, E._dash._showAppsIcon.get_parent()].filter((a, i, all) => a && all.indexOf(a) === i);
    hide.forEach(a => (a.opacity = 0));
    await sleep(300);
    const none = await pixels();
    hide.forEach(a => (a.opacity = 255));
    const inner = diff(withShadow, flat, SCREEN), all = diff(withShadow, none, SCREEN);
    const union = icons.map(rect).reduce((u, r) => [Math.min(u[0], r[0]), Math.min(u[1], r[1]), Math.max(u[2], r[0] + r[2]), Math.max(u[3], r[1] + r[3])], [1e9, 1e9, 0, 0]);
    // ...below the first icon: the shadow darkens the white bar under the glyph (the strip from the icon's lower part to 5 px below it)
    const [ix, iy, iw, ih] = rect(icons[0]);
    let darkest = 0;
    for (let y = iy + ih * 0.6; y < iy + ih + 5; y++)
        for (let x = ix; x < ix + iw; x++)
            darkest = Math.max(darkest, flat.at(x, y)[0] - withShadow.at(x, y)[0]);
    // ...at the dash's edges: the last pixel line of the dash on each side, over the icons' extent, holds only the faint tail of the blur (8 of 255 at most, not a cut-off shadow)
    const dashEdge = [[union[0], dash[1], union[2] - union[0], 1], [union[0], dash[1] + dash[3] - 1, union[2] - union[0], 1],
        [dash[0], union[1], 1, union[3] - union[1]], [dash[0] + dash[2] - 1, union[1], 1, union[3] - union[1]]].map(r => diff(withShadow, flat, r).max);
    const m = {pos, t, bar, dash, union, shadowBox: inner.box, paintedBox: all.box, darkest, dashEdge, maxShadowDiff: inner.max};
    log(`SHADOW ${JSON.stringify(m)}`);
    ok(inBox(all.box, bar), `${pos} ${t}: everything the dash paints is inside the bar ${bar}: ${all.box}`);
    styleOk(inner.box && inBox(inner.box, bar), `${pos} ${t}: the shadow ${inner.box} is inside the bar ${bar}`);
    styleOk(darkest >= 10, `${pos} ${t}: a visible shadow below the first icon (${darkest} levels darker than the bar)`);
    styleOk(Math.max(...dashEdge) <= 8, `${pos} ${t}: the shadow is not cut off at the dash's edges (${dashEdge})`);
    return m;
}

const THICKNESSES = [32, 48, 128];
const rounded = a => (a?.mapped ? rect(a).map(v => Math.round(v * 10) / 10) : null);
// A screenshot plus <name>.json: the rectangles (x, y, w, h in px) of the bar's parts and of the open popups.
async function shotWithGeometry(name, E, extra = {}) {
    const P = Main.panel.statusArea, icons = dashIcons(), clip = rect(E._dash);
    const inside = a => {   // an icon is fully visible when it lies inside the dash's own rectangle
        const [x, y, w, h] = rect(a);
        return x >= clip[0] - 0.5 && y >= clip[1] - 0.5 && x + w <= clip[0] + clip[2] + 0.5 && y + h <= clip[1] + clip[3] + 0.5;
    };
    const text = P.dateMenu._clockDisplay.clutter_text;
    const m = {
        shell: PACKAGE_VERSION, iconTheme: St.Settings.get().gtk_icon_theme, scale: uiScale(), position: E._side, thickness: E._thickness(),
        bar: rounded(E._bar), dash: rounded(E._dash), box: rounded(E._dash._box), showApps: rounded(E._dash._showAppsIcon), iconSize: E._dash.iconSize,
        icons: icons.length, iconsInside: icons.filter(inside).length, firstIcon: rounded(icons[0]), lastIcon: rounded(icons.at(-1)),
        activities: rounded(P.activities.container), clock: rounded(P.dateMenu.container), clockText: rounded(P.dateMenu._clockDisplay),
        clockLines: text.get_layout().get_line_count(), clockString: text.text, trayArrow: rounded(E._tray?._button),
        quickSettings: rounded(P.quickSettings.container), indicators: rounded(P.quickSettings._indicators),
        indicatorIcons: P.quickSettings._indicators.get_children().filter(c => c.visible).map(c => rounded(c)),
        ...extra,
    };
    // The measured numbers are checked too: every part inside the bar, the clock and quick settings apart, popups on screen
    // and clear of the bar.
    const within = (a, b) => a[0] >= b[0] - 1 && a[1] >= b[1] - 1 && a[0] + a[2] <= b[0] + b[2] + 1 && a[1] + a[3] <= b[1] + b[3] + 1;
    const apart = (a, b) => a[0] + a[2] <= b[0] + 1 || b[0] + b[2] <= a[0] + 1 || a[1] + a[3] <= b[1] + 1 || b[1] + b[3] <= a[1] + 1;
    for (const part of ['dash', 'activities', 'clock', 'quickSettings'])
        ok(within(m[part], m.bar), `${name}: ${part} ${m[part]} is inside the bar ${m.bar}`);
    ok(apart(m.clock, m.quickSettings), `${name}: the clock ${m.clock} and quick settings ${m.quickSettings} do not overlap`);
    for (const popup of ['menu', 'tray', 'bubble'].map(k => m[k]).filter(Boolean))
        ok(within(popup, [0, 0, global.stage.width, global.stage.height]) && apart(popup, m.bar), `${name}: popup ${popup} is on screen, clear of the bar ${m.bar}`);
    writeJson(name, m);
    await shot(name);
}

export const run = harness(async () => {
    await test('screenshots: every layout (4 positions x thickness 32 / 48 / 128) with 30 favourites', async () => {
        defer(() => setFavorites());
        setFavorites(30);
        addFake();
        for (const t of THICKNESSES)
            for (const pos of POSITIONS) {
                const E = await fresh({position: pos, thickness: t});
                await sleep(800);
                await shotWithGeometry(`layout-${pos}-${t}`, E);
            }
    });
    await test('screenshots: context menu, overflow tray (with a fake indicator) and clock bubble, each position, 30 favourites', async () => {
        defer(() => setFavorites());
        setFavorites(30);
        for (const pos of POSITIONS) {
            const f = addFake(), E = await fresh({position: pos});
            await sleep(500);
            await rclick(...barBackground());
            positionRow(E).menu.open();
            await sleep(600);
            await shotWithGeometry(`menu-${pos}`, E, {menu: rounded(E._menu.actor), menuOpen: E._menu.isOpen, arrowSide: E._menu.actor._arrowSide,
                menuItems: E._menu._getMenuItems().filter(i => i.mapped).map(i => [i.label?.text ?? null, rounded(i)])});
            closeMenu(E._menu);
            await parkPointer();
            await click(...centre(E._tray._button));
            await sleep(700);
            await shotWithGeometry(`tray-${pos}`, E, {tray: rounded(E._tray._popup), trayOpen: E._tray.isOpen, trayContent: rounded(E._tray._content),
                fake: rounded(f.container)});
            await click(...centre(E._tray._button));
            await parkPointer();
            await sleep(300);
            await move(...centre(Main.panel.statusArea.dateMenu), 2700);
            await shotWithGeometry(`bubble-${pos}`, E, {bubble: rounded(E._bubble._popup), bubbleVisible: E._bubble._popup.visible,
                bubbleLabel: rounded(E._bubble._label)});
            await parkPointer();
            await sleep(300);
            await rclick(...centre(dashIcons()[0]));
            await sleep(700);
            await shot(`app-menu-${pos}`);
            closeMenu(dashIcons()[0]._menu);
            f.destroy();
        }
    });
    await test('screenshots: overview and app grid with the bar, 30 favourites vertical and horizontal', async () => {
        const E = await fresh();
        Main.overview.show();
        await sleep(1200);
        await shot('overview-bottom');
        Main.overview.hide();
        await sleep(800);
        await click(...centre(E._dash.showAppsButton));
        await sleep(1500);
        await shot('app-grid-bottom');
        Main.overview.hide();
        await sleep(800);
        defer(() => setFavorites());
        setFavorites(30);
        await fresh({position: 'bottom'});
        await sleep(800);
        await shot('favourites-30-bottom');
        await fresh({position: 'left'});
        await sleep(800);
        await shot('favourites-30-left');
        await fresh({position: 'right', thickness: 96});
        Main.overview.show();
        await sleep(1200);
        await shot('overview-right-thick');
    });
    await test('screenshots: the Settings icon in the Yaru-dark theme at the default thickness and at 32', async () => {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), old = iface.get_string('icon-theme');
        defer(() => (iface.set_string('icon-theme', old), setFavorites()));
        iface.set_string('icon-theme', 'Yaru-dark');
        new Gio.Settings({schema_id: 'org.gnome.shell'}).set_strv('favorite-apps', ['org.gnome.Settings.desktop']);
        for (const t of [48, 32]) {
            await fresh({thickness: t});
            await sleep(600);
            await shot(`settings-icon-yaru-dark-${t}`);
        }
    });
    await test('screenshots: the new layout (Show Apps first, packed icons, power icon, Settings gear) in Yaru-dark, every position at 48 and 32', async () => {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), old = iface.get_string('icon-theme');
        defer(() => (iface.set_string('icon-theme', old), setFavorites()));
        iface.set_string('icon-theme', 'Yaru-dark');
        new Gio.Settings({schema_id: 'org.gnome.shell'}).set_strv('favorite-apps',
            ['org.gnome.Settings.desktop', 'org.gnome.Nautilus.desktop', 'org.gnome.TextEditor.desktop']);
        for (const t of [48, 32])
            for (const pos of POSITIONS) {
                await fresh({position: pos, thickness: t});
                await sleep(600);
                await shot(`yaru-layout-${pos}-${t}`);
            }
    });

    // ---- The app icons: a soft shadow instead of the theme's tile, and their highlights (the icons-* shots).
    await test('screenshots: icons: the bar\'s icons on several panel colors with hover, focus and a running dot; light, high contrast and scale 2; the shadow inside the bar on all four edges at 32, 48 and 128', async () => {
        const ids = favourites4();
        defer(() => setFavorites());
        await clientWindow();
        const pick = E => [dashIcons()[1], dashIcons()[2]], hold = {};
        const bar = async (name, over, extra) => {
            const E = await fresh({position: 'bottom', ...over});
            await sleep(500);
            const [hover, focus] = pick(E);
            return shotIcons(name, E, {hover, focus, expectDot: true, ...extra});
        };
        for (const [key, css] of [['none', ''], ['purple', 'rgb(97,53,131)'], ['pink', 'rgb(220,138,221)'], ['white', 'rgb(255,255,255)'],
            ['yellow', 'rgb(246,211,45)'], ['translucent', 'rgba(97,53,131,0.5)']])
            hold[key] = await bar(`icons-${key}`, {'panel-color': css});
        // Show Apps lit by the pointer, and by the keyboard
        for (const [name, css, how] of [['icons-showapps-hover-white', 'rgb(255,255,255)', 'hover'], ['icons-showapps-focus-purple', 'rgb(97,53,131)', 'focus']]) {
            const E = await fresh({position: 'bottom', 'panel-color': css});
            await sleep(500);
            const a = E._dash.showAppsButton;
            await shotIcons(name, E, {[how]: a, expectDot: true});
        }
        // The light and the high-contrast style, and display scale 2
        const iface = interfaceSettings('color-scheme'), a11y = new Gio.Settings({schema_id: 'org.gnome.desktop.a11y.interface'});
        defer(() => (a11y.reset('high-contrast'), Main.setThemeStylesheet(null), Main.loadTheme()));
        iface.set_string('color-scheme', 'prefer-light');
        await disable();
        await sleep(1500);
        await bar('icons-light', {});
        iface.set_string('color-scheme', 'prefer-dark');
        a11y.set_boolean('high-contrast', true);
        Main.setThemeStylesheet(null);
        Main.loadTheme();
        await sleep(1500);
        await bar('icons-high-contrast', {});
        a11y.reset('high-contrast');
        Main.loadTheme();
        await sleep(1500);
        const ctx = St.ThemeContext.get_for_stage(global.stage);
        defer(async () => (ctx.scale_factor = 1, await sleep(500)));
        ctx.scale_factor = 2;
        await sleep(800);
        await bar('icons-scale2', {'panel-color': 'rgb(97,53,131)'});
        ctx.scale_factor = 1;
        await sleep(800);
        // The shadow on all four edges at 32, 48 and 128 (the shots of 4 of them are kept)
        const keep = {'bottom-32': 1, 'top-48': 1, 'left-128': 1, 'right-32': 1};
        for (const t of THICKNESSES)
            for (const pos of POSITIONS)
                await shadowAt(pos, t, keep[`${pos}-${t}`] ? `icons-edge-${pos}-${t}` : undefined);
    });

    // ---- The three refinements as they look (the refine-* shots).
    await test('screenshots: refine-clock: a one-digit 12-hour time in a vertical clock, left and right at 32, 48 and 64, centred on its ink', async () => {
        const dm = Main.panel.statusArea.dateMenu, real = dm._clock, label = dm._clockDisplay;
        defer(() => ((dm._clock = real), (label.text = real.clock)));
        dm._clock = {clock: 'Nov 27\u2002\u20077:05 PM'};   // what GNOME's 12-hour WallClock shows at 7:05 PM (see look.test.js)
        for (const t of [32, 48, 64])
            for (const pos of ['left', 'right']) {
                const E = await fresh({position: pos, thickness: t});
                await showClockText(label, dm._clock.clock, 'Nov 27\u20027:05 PM');   // (the stock binding's next tick)
                const line = timeInk(label, '7:05'), lineW = label.clutter_text.width;
                near(line[0] + line[1] / 2, lineW / 2, 1.5, `${pos} ${t}: the time line is centred on its ink`);
                const [bx, , bw] = rect(E._bar), [lx, , lw] = rect(label);
                near(lx + lw / 2, bx + bw / 2, 2, `${pos} ${t}: the clock label is centred across the bar`);
                await shotWithGeometry(`refine-clock-${pos}-${t}`, E, {timeLine: line, clockLabelWidth: lineW});
            }
    });
    await test('screenshots: refine-indicators: AppIndicator-like indicators (em-sized, fixed 16 px, compact) centred across a vertical bar, left and right at 32, 48 and 64', async () => {
        const icons = addIndicators();
        for (const t of [32, 48, 64])
            for (const pos of ['left', 'right']) {
                const E = await fresh({position: pos, thickness: t, 'overflow-tray': false});
                await sleep(400);
                const [bx, , bw] = rect(E._bar), fake = {};
                for (const [name, icon] of Object.entries(icons)) {
                    const r = rect(icon);
                    fake[name] = rounded(icon);
                    near(r[0] + r[2] / 2, bx + bw / 2, 1, `${pos} ${t}: the ${name} indicator's icon is centred across the bar`);
                }
                await shotWithGeometry(`refine-indicators-${pos}-${t}`, E, {fakeIcons: fake, barCentre: bx + bw / 2});
            }
    });
    await test('screenshots: refine-style and refine-overview: the bar and the overview in the light and the dark style, with the stock panel\'s look measured to compare', async () => {
        const iface = interfaceSettings('color-scheme'), seen = {};
        for (const [scheme, key] of [['prefer-light', 'light'], ['prefer-dark', 'dark']]) {
            iface.set_string('color-scheme', scheme);
            await disable();
            await sleep(1500);   // the shell reloads its stylesheet
            const stock = look(Main.panel);
            Main.overview.show();
            await sleep(1200);
            const stockOverview = look(Main.panel);
            Main.overview.hide();
            await sleep(1200);
            const E = await fresh({position: 'left', thickness: 48}), extra = {scheme, stockLook: stock, stockOverviewLook: stockOverview};
            await shotWithGeometry(`refine-style-${key}`, E, {...extra, barLook: look(E._bar), overviewVisible: Main.overview.visible});
            eq(look(E._bar), stock, `${scheme}: the bar's look equals the stock panel's`);
            Main.overview.show();
            await sleep(1200);
            await shotWithGeometry(`refine-overview-${key}`, E, {...extra, barLook: look(E._bar), overviewVisible: Main.overview.visible});
            eq(look(E._bar), stockOverview, `${scheme}: in the overview too`);
            Main.overview.hide();
            await sleep(1200);
            eq(look(E._bar), stock, `${scheme}: and back`);
            seen[key] = {stock, stockOverview};
        }
        ok(JSON.stringify(seen.light.stock.bg) !== JSON.stringify(seen.dark.stock.bg), 'the light and the dark style differ in the panel background');
        ok(['light', 'dark'].some(k => JSON.stringify(seen[k].stock.bg) !== JSON.stringify(seen[k].stockOverview.bg)),
            'the stock theme styles the panel differently in the overview (else this test cannot tell the look from the plain one)');
    });
});
