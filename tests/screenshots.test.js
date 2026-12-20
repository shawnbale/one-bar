// Takes screenshots of every layout and popup into $ONEBAR_SHOTS (run.sh prints the directory) for a
// visual check; the only assertion is that each file was written. Each shot of the One Bar layouts (layout-<pos>-<t>,
// menu-<pos>, tray-<pos>, bubble-<pos>) comes with a <name>.json of measured actor rectangles, so that two Shell versions
// (and themes) can be compared by numbers, not only by eye (tests/vm.sh copies both back).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {PACKAGE_VERSION} from 'resource:///org/gnome/shell/misc/config.js';

import {
    W, H, harness, closeMenu, test, ok, fresh, sleep, move, click, rclick, parkPointer, centre, screenshot, addFake,
    barBackground, setFavorites, defer, POSITIONS, positionRow, rect, dashIcons, uiScale, near, eq, disable, settings, look,
    addIndicators, timeInk, showClockText, interfaceSettings, clientWindow, barActor, ourDash, barMenu, overflowTray,
    clockBubble, barSide, logicalThickness
} from './lib.js';

const writeJson = (name, m) => Gio.File.new_for_path(`${GLib.getenv('ONEBAR_SHOTS')}/${name}.json`)
    .replace_contents(JSON.stringify(m, null, 1), null, false, Gio.FileCreateFlags.NONE, null);

const shot = async name => ok(Gio.File.new_for_path(await screenshot(name)).query_exists(null), name);

// A screenshot's pixels: at(x, y) is the red value (enough on a white bar).
async function pixels(name) {
    const pb = GdkPixbuf.Pixbuf.new_from_file(await screenshot(name)), data = pb.get_pixels(), [n, stride] = [pb.get_n_channels(), pb.get_rowstride()];
    return {at: (x, y) => data[y * stride + x * n]};
}
// The app icons' shadow on a white bar, found by comparing the picture with one without it: nothing of it is outside the bar, and the
// outermost pixel lines of the dash, which clips its icons, hold only the blur's faint tail (a cut-off shadow would be dark there).
async function shadowIsWhole(pos, t) {
    await fresh({position: pos, thickness: t, 'panel-color': 'rgb(255,255,255)'});
    await parkPointer(500);
    const icons = dashIcons().map(a => a.icon.icon);   // (only now: an icon is made anew when its size changes)
    const box = a => (([x, y, w, h]) => [Math.floor(x), Math.floor(y), Math.ceil(x + w) - 1, Math.ceil(y + h) - 1])(rect(a));
    const bar = box(barActor()), dash = box(ourDash());   // (before the styles below, which unsettle the dash's size for a moment)
    const lit = await pixels(`icons-edge-${pos}-${t}`);
    icons.forEach(i => i.set_style('icon-shadow: none;'));
    await sleep(300);
    const flat = await pixels(`icons-edge-${pos}-${t}-no-shadow`);
    ok(icons.every((i, n) => i === dashIcons()[n].icon.icon), `${pos} ${t}: the icons are still the same`);
    icons.forEach(i => i.set_style(null));
    const within = (x, y, [x1, y1, x2, y2]) => x >= x1 && x <= x2 && y >= y1 && y <= y2;
    const inner = dash.map((v, i) => v + (i < 2 ? 1 : -1)), most = {outside: 0, edge: 0, inside: 0};
    for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
            const where = !within(x, y, bar) ? 'outside' : within(x, y, inner) ? 'inside' : within(x, y, dash) ? 'edge' : null;
            if (where)   // (the rest of the bar has the clock, which may tick)
                most[where] = Math.max(most[where], Math.abs(flat.at(x, y) - lit.at(x, y)));
        }
    ok(most.outside <= 1 && most.edge <= 8 && most.inside >= 10, `${pos} ${t}: the shadow's darkest pixel ${JSON.stringify(most)}`);
}

const THICKNESSES = [32, 48, 128];
const rounded = a => (a?.mapped ? rect(a).map(v => Math.round(v * 10) / 10) : null);
// A screenshot plus <name>.json: the rectangles (x, y, w, h in px) of the bar's parts and of the open popups.
async function shotWithGeometry(name, E, extra = {}) {
    const P = Main.panel.statusArea, icons = dashIcons(), clip = rect(ourDash());
    const inside = a => {   // an icon is fully visible when it lies inside the dash's own rectangle
        const [x, y, w, h] = rect(a);
        return x >= clip[0] - 0.5 && y >= clip[1] - 0.5 && x + w <= clip[0] + clip[2] + 0.5 && y + h <= clip[1] + clip[3] + 0.5;
    };
    const text = P.dateMenu._clockDisplay.clutter_text;
    const m = {
        shell: PACKAGE_VERSION, iconTheme: St.Settings.get().gtk_icon_theme, scale: uiScale(), position: barSide(), thickness: logicalThickness(),
        bar: rounded(barActor()), dash: rounded(ourDash()), box: rounded(ourDash()._box), showApps: rounded(ourDash()._showAppsIcon), iconSize: ourDash().iconSize,
        icons: icons.length, iconsInside: icons.filter(inside).length, firstIcon: rounded(icons[0]), lastIcon: rounded(icons.at(-1)),
        activities: rounded(P.activities.container), clock: rounded(P.dateMenu.container), clockText: rounded(P.dateMenu._clockDisplay),
        clockLines: text.get_layout().get_line_count(), clockString: text.text, trayArrow: rounded(overflowTray()?._button),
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
            positionRow().menu.open();
            await sleep(600);
            await shotWithGeometry(`menu-${pos}`, E, {menu: rounded(barMenu().actor), menuOpen: barMenu().isOpen, arrowSide: barMenu().actor._arrowSide,
                menuItems: barMenu()._getMenuItems().filter(i => i.mapped).map(i => [i.label?.text ?? null, rounded(i)])});
            closeMenu(barMenu());
            await parkPointer();
            await click(...centre(overflowTray()._button));
            await sleep(700);
            await shotWithGeometry(`tray-${pos}`, E, {tray: rounded(overflowTray()._popup), trayOpen: overflowTray().isOpen, trayContent: rounded(overflowTray()._content),
                fake: rounded(f.container)});
            await click(...centre(overflowTray()._button));
            await parkPointer();
            await sleep(300);
            await move(...centre(Main.panel.statusArea.dateMenu), 2700);
            await shotWithGeometry(`bubble-${pos}`, E, {bubble: rounded(clockBubble()._popup), bubbleVisible: clockBubble()._popup.visible,
                bubbleLabel: rounded(clockBubble()._label)});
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
        await fresh();
        Main.overview.show();
        await sleep(1200);
        await shot('overview-bottom');
        Main.overview.hide();
        await sleep(800);
        await click(...centre(ourDash().showAppsButton));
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

    // ---- The app icons (the icons-* shots; their colors are measured in look.test.js).
    await test('screenshots: icons: hover, focus and a running dot on several panel colors and at scale 2', async () => {
        const ctx = St.ThemeContext.get_for_stage(global.stage);
        defer(async () => (ctx.scale_factor = 1, setFavorites(), await sleep(800)));
        setFavorites(4);
        await clientWindow();
        for (const [name, color, scale] of [['theme', '', 1], ['purple', 'rgb(97,53,131)', 1], ['pink', 'rgb(220,138,221)', 1],
            ['white', 'rgb(255,255,255)', 1], ['yellow', 'rgb(246,211,45)', 1], ['scale2', 'rgb(97,53,131)', 2]]) {
            ctx.scale_factor = scale;
            await fresh({position: 'bottom', 'panel-color': color});
            await sleep(800);
            await move(...centre(dashIcons()[1]), 400);
            dashIcons()[2].grab_key_focus();
            await sleep(300);
            await shot(`icons-${name}`);
            global.stage.set_key_focus(null);
        }
    });
    await test('screenshots: icons: the shadow is whole and inside the bar, on all four edges at 32, 48 and 128', async () => {
        defer(() => setFavorites());
        setFavorites(2);   // (few enough to keep their full size at 128 px)
        for (const t of THICKNESSES)
            for (const pos of POSITIONS)
                await shadowIsWhole(pos, t);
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
                const [bx, , bw] = rect(barActor()), [lx, , lw] = rect(label);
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
                const [bx, , bw] = rect(barActor()), fake = {};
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
            await shotWithGeometry(`refine-style-${key}`, E, {...extra, barLook: look(barActor()), overviewVisible: Main.overview.visible});
            eq(look(barActor()), stock, `${scheme}: the bar's look equals the stock panel's`);
            Main.overview.show();
            await sleep(1200);
            await shotWithGeometry(`refine-overview-${key}`, E, {...extra, barLook: look(barActor()), overviewVisible: Main.overview.visible});
            eq(look(barActor()), stockOverview, `${scheme}: in the overview too`);
            Main.overview.hide();
            await sleep(1200);
            eq(look(barActor()), stock, `${scheme}: and back`);
            seen[key] = {stock, stockOverview};
        }
        ok(JSON.stringify(seen.light.stock.bg) !== JSON.stringify(seen.dark.stock.bg), 'the light and the dark style differ in the panel background');
        ok(['light', 'dark'].some(k => JSON.stringify(seen[k].stock.bg) !== JSON.stringify(seen[k].stockOverview.bg)),
            'the stock theme styles the panel differently in the overview (else this test cannot tell the look from the plain one)');
    });
});
