// Takes screenshots of every layout and popup into $ONEBAR_SHOTS (run.sh prints the directory) for a
// visual check; the only assertion is that each file was written.
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {harness, test, ok, fresh, sleep, move, click, rclick, parkPointer, centre, screenshot, addFake,
    barBackground, setFavorites, defer, POSITIONS, positionRow} from './lib.js';

const P = () => Main.panel;
const shot = async name => ok(Gio.File.new_for_path(await screenshot(name)).query_exists(null), name);

export const run = harness(async () => {
    await test('screenshots: each position, with a tray indicator', async () => {
        addFake();
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            await sleep(400);
            await shot(`bar-${pos}`);
        }
    });
    await test('screenshots: tray popup, clock bubble, context menu and app menu, each position', async () => {
        for (const pos of POSITIONS) {
            const f = addFake(), E = await fresh({position: pos});
            await sleep(300);
            await click(...centre(E._tray._button));
            await sleep(600);
            await shot(`tray-open-${pos}`);
            await click(...centre(E._tray._button));
            await move(...centre(P().statusArea.dateMenu), 2600);
            await shot(`clock-bubble-${pos}`);
            await parkPointer();
            await rclick(...barBackground());
            positionRow(E).menu.open();
            await sleep(500);
            await shot(`context-menu-${pos}`);
            E._menu.close(0);
            await parkPointer();
            await rclick(...centre(E._dash._box.get_children()[0].child));
            await sleep(600);
            await shot(`app-menu-${pos}`);
            E._dash._box.get_children()[0].child._menu.close(0);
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
                await shot(`layout-${pos}-${t}`);
            }
    });
});
