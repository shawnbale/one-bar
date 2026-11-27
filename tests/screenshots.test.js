// Takes screenshots of every layout and popup into $ONEBAR_SHOTS (run.sh prints the directory) for a
// visual check; the only assertion is that each file was written. Each shot of the One Bar layouts (layout-<pos>-<t>,
// menu-<pos>, tray-<pos>, bubble-<pos>) comes with a <name>.json of measured actor rectangles, so that two Shell versions
// (and themes) can be compared by numbers, not only by eye (tests/vm.sh copies both back).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import Pango from 'gi://Pango';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {PACKAGE_VERSION} from 'resource:///org/gnome/shell/misc/config.js';

import {harness, closeMenu, test, ok, fresh, sleep, move, click, rclick, parkPointer, centre, screenshot, addFake,
    barBackground, setFavorites, defer, POSITIONS, positionRow, rect, dashIcons, uiScale, near, eq, disable, settings} from './lib.js';

// The theme's look of the bar or the stock panel `a` (colours, font), as scale.test.js's look() measures it.
const rgba = c => c && [c.red, c.green, c.blue, c.alpha];
function look(a) {
    const n = a.get_theme_node(), f = n.get_font();
    return {bg: rgba(n.get_background_color()), fg: rgba(n.get_foreground_color()), family: f.get_family(), weight: f.get_weight()};
}
const writeJson = (name, m) => Gio.File.new_for_path(`${GLib.getenv('ONEBAR_SHOTS')}/${name}.json`)
    .replace_contents(JSON.stringify(m, null, 1), null, false, Gio.FileCreateFlags.NONE, null);

const shot = async name => ok(Gio.File.new_for_path(await screenshot(name)).query_exists(null), name);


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

    // ---- The three refinements as they look (refine-*: compared across platforms by tests/ shots-refine scripts).
    await test('screenshots: refine-clock: a one-digit 12-hour time in a vertical clock, left and right at 32, 48 and 64, centred on its ink', async () => {
        const dm = Main.panel.statusArea.dateMenu, real = dm._clock, label = dm._clockDisplay;
        defer(() => ((dm._clock = real), (label.text = real.clock)));
        dm._clock = {clock: 'Nov 27  7:05 PM'};   // what GNOME's 12-hour WallClock shows at 7:05 PM (see scale.test.js)
        for (const t of [32, 48, 64])
            for (const pos of ['left', 'right']) {
                const E = await fresh({position: pos, thickness: t});
                label.text = dm._clock.clock;   // the stock binding's next tick
                await sleep(500);
                eq(label.text, 'Nov 27 7:05 PM', `${pos} ${t}: shown without the pad`);
                const layout = label.clutter_text.get_layout(), lineW = label.clutter_text.width;
                const bytes = new TextEncoder().encode(label.text), it = layout.get_iter();
                let line = null;
                do {
                    const s = new TextDecoder().decode(bytes.slice(it.get_index(), it.get_index() + it.get_line_readonly().length));
                    if (s.includes('7:05')) {
                        const [ink] = it.get_line_extents();
                        line = [ink.x / Pango.SCALE, ink.width / Pango.SCALE];
                        break;
                    }
                } while (it.next_line());
                ok(line, `${pos} ${t}: a line holds the time`);
                near(line[0] + line[1] / 2, lineW / 2, 1.5, `${pos} ${t}: the time line is centred on its ink`);
                const [bx, , bw] = rect(E._bar), [lx, , lw] = rect(label);
                near(lx + lw / 2, bx + bw / 2, 2, `${pos} ${t}: the clock label is centred across the bar`);
                await shotWithGeometry(`refine-clock-${pos}-${t}`, E, {timeLine: line, clockLabelWidth: lineW});
            }
    });
    await test('screenshots: refine-indicators: AppIndicator-like indicators (em-sized, fixed 16 px, compact) centred across a vertical bar, left and right at 32, 48 and 64', async () => {
        const make = (name, size, buttonStyle) => {   // as in scale.test.js's third-party indicator test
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
    for (const [what, name] of [['overview', 'refine-overview'], ['style', 'refine-style']]) {
        await test(`screenshots: ${name}: ${what === 'overview' ? 'the overview open' : 'the bar'} in the light and the dark style, with the stock panel's look measured to compare`, async () => {
            const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), old = iface.get_string('color-scheme');
            defer(() => iface.set_string('color-scheme', old));
            const seen = {};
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
                const E = await fresh({position: 'left', thickness: 48});
                await sleep(500);
                if (what === 'overview') {
                    Main.overview.show();
                    await sleep(1200);
                }
                const bar = look(E._bar), want = what === 'overview' ? stockOverview : stock;
                await shotWithGeometry(`${name}-${key}`, E, {scheme, barLook: bar, stockLook: stock, stockOverviewLook: stockOverview,
                    overviewVisible: Main.overview.visible});
                eq(bar, want, `${scheme}: the bar's look equals the stock panel's${what === 'overview' ? ' in the overview' : ''}`);
                seen[key] = {stock, stockOverview};
                if (what === 'overview') {
                    Main.overview.hide();
                    await sleep(1000);
                }
            }
            ok(JSON.stringify(seen.light.stock.bg) !== JSON.stringify(seen.dark.stock.bg), 'the light and the dark style differ in the panel background');
            if (what === 'overview')
                ok(['light', 'dark'].some(k => JSON.stringify(seen[k].stock.bg) !== JSON.stringify(seen[k].stockOverview.bg)),
                    'the stock theme styles the panel differently in the overview (else this test cannot tell the look from the plain one)');
        });
    }
});
