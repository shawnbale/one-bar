// The login path: the shell enables One Bar during startup (run.sh: ubuntu mode where it exists, enabled-extensions and
// auto-hide preset), before the first overview, the async quick-settings indicators and the other extensions
// (Ubuntu Dock, which also hides the stock overview dash) have settled.
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import Clutter from 'gi://Clutter';

import {
    harness, startup, test, ok, eq, near, inst, sleep, screenshot, visiblePx, defer, move, button, click, centre, W,
    clientWindow, pointAt, resizeStrip, thickness, rect, uiScale, dashIcons, span, skip, hasExtension, addIndicator, label,
    barActor, ourDash, overflowTray, dragCover, slidOut, edgeDir, settings
} from './lib.js';

const DOCK = 'ubuntu-dock@ubuntu.com';
const overviewDashGone = () => {
    const d = Main.overview.dash;
    ok(!d.visible && d.height === 0 && d.get_preferred_height(-1)[1] === 0, `overview dash visible ${d.visible}, height ${d.height}`);
};

export const run = harness(async () => {
    await test('login: the shell enabled One Bar during startup, and its quick-settings indicators hold the auto-hidden bar', async () => {
        // The state captured by the harness before any test code ran: the shell enabled One Bar itself, during startup
        // (enabled-extensions in the preset keyfile), not a test; the script starts at startup-complete.
        ok(startup.enabledKey, 'One Bar is in enabled-extensions (the preset keyfile)');
        eq(startup.state, 1, `enabled by the shell at startup, state ${startup.state}: ${startup.error}`);
        ok(startup.obj && inst() === startup.obj, 'the instance the shell enabled at startup is the one running (no test enabled it again)');
        ok(startup.panelOut && barActor().mapped && !startup.startingUp, 'the bar replaced the panel when the startup animation finished');
        // GNOME 51 starts every session in the overview (50 on Ubuntu starts on the desktop): then the bar was enabled
        // while the startup overview ran, and has to hold up there.
        const gs = global.settings;   // 51 dropped the key and always starts in the overview; 50 follows it (Ubuntu's schema override: false)
        eq(startup.overview, !gs.settings_schema.has_key('start-in-overview') || gs.get_boolean('start-in-overview'), `startup overview: ${startup.overview}`);
        if (startup.overview) {
            eq(visiblePx('right'), 32, 'the startup overview holds the auto-hide bar');
            hasExtension(DOCK) || overviewDashGone();   // the stock dash is hidden before the user sees the startup overview (Ubuntu Dock's own is left alone)
            await screenshot('login-startup-overview');
            Main.overview.hide();
        }
        await sleep(1500);
        ok(slidOut() && visiblePx('right') === 1, 'auto-hidden');
        const qs = Main.panel.statusArea.quickSettings, camera = qs._camera;
        ok(camera && qs._indicators.contains(camera), 'indicators exist by now');
        camera.show();
        defer(() => camera.hide());
        await sleep(500);
        eq(visiblePx('right'), 32, 'a privacy indicator keeps the bar shown');
        camera.hide();
        await sleep(1500);
        eq(visiblePx('right'), 1, 'hides again');
    });
    await test('login: with Ubuntu Dock enabled, One Bar leaves the dock\'s own dash alone', async () => {
        if (!hasExtension(DOCK))
            skip('Ubuntu Dock is not installed (not an Ubuntu session)');
        const d = Main.overview.dash;   // the dock replaces the overview controls' dash with its own
        eq(d.constructor.name, 'DockDash', 'the dock is the overview\'s dash');
        ok(d.visible && d.height !== 0, `dock dash visible ${d.visible}, height ${d.height}`);
    });
    await test('login: the stock overview dash stays out of the Activities overview, also after Ubuntu Dock is disabled', async () => {
        const dock = hasExtension(DOCK);   // without it (Fedora) only the stock dash's part runs
        ok(!dock || Main.extensionManager.lookup(DOCK).state === 1, 'Ubuntu Dock is enabled at login (it hides the stock dash too)');
        Main.overview.show();
        await sleep(1200);
        dock || overviewDashGone();
        await screenshot('login-overview');
        Main.overview.hide();
        await sleep(800);
        if (!dock)
            return;
        // Its disable() shows the stock dash again; One Bar must hide it again.
        Main.extensionManager.disableExtension(DOCK);
        await sleep(1000);
        Main.overview.show();
        await sleep(1200);
        overviewDashGone();
        await screenshot('login-overview-dock-disabled');
        Main.overview.hide();
    });
    await test('login: the power icon was added even though quick settings built its indicators late, and follows the battery', async () => {
        const qs = Main.panel.statusArea.quickSettings, toggle = qs._system._systemItem.powerToggle;
        const power = qs._indicators.get_children().find(c => c.icon_name === 'system-shutdown-symbolic' && c.style_class === 'system-status-icon');
        ok(power, 'power icon present');
        const kids = qs._indicators.get_children();
        const names = kids.map(c => c.constructor.name);
        toggle.visible ? ok(kids.at(-1) === power && kids.indexOf(qs._system) === kids.indexOf(qs._brightness) - 1,
                `the power icon ends the group (added before the stock indicators existed), the battery leads: ${names}`)
            : ok(kids.at(-1) === qs._system, `without a battery the system indicator (the power glyph) ends the group: ${names}`);
        eq(power.visible, toggle.visible, 'shown together with the battery toggle, so the stock icon is never doubled');
        const was = toggle.visible;
        defer(() => (was ? toggle.show() : toggle.hide()));
        toggle.visible ? toggle.hide() : toggle.show();
        eq(power.visible, toggle.visible, 'follows it');
    });
    await test('login: Show Apps follows Activities at the start of the bar and opens and closes the app grid', async () => {
        const apps = ourDash().showAppsButton;
        eq(barActor().get_children().indexOf(ourDash()._showAppsIcon), 1, 'Show Apps follows Activities (the left box) in the bar');
        eq(edgeDir(), [1, 0], 'right bar from the preset');
        const act = span('right', Main.panel.statusArea.activities.container), appsSpan = span('right', ourDash()._showAppsIcon);
        near(act[0], rect(barActor())[1], 8, 'Activities at the top of a right bar');
        ok(appsSpan[0] >= act[1] && appsSpan[0] - act[1] < 40, `Show Apps right below Activities: ${act} ${appsSpan}`);
        const icons = dashIcons();
        ok(icons.length === 2 && span('right', icons[0])[0] < rect(barActor())[1] + 400, 'favourites packed at the start');
        await move(W - 1, 300, 600);   // reveal the auto-hidden bar, then click Show Apps like a user
        await click(...centre(apps));
        await sleep(1000);
        ok(Main.overview.visible && Main.overview.dash.height === 0, 'app grid open, stock dash still gone');
        await click(...centre(apps));
        await sleep(1000);
        ok(!Main.overview.visible, 'closed again');
    });
    await test('login: the font/system icons color reaches the icons in the session\'s own theme too (Yaru forces its icons\' color)', async () => {
        const qs = Main.panel.statusArea.quickSettings, icon = addIndicator('fakeLogin');
        const fg = a => a.get_theme_node().get_foreground_color().to_string();
        const icons = () => [label(), qs._system._indicator, overflowTray()?._icon ?? label(), ourDash()._showAppsIcon.icon].map(fg);
        const privacy = [qs._camera, qs._volumeInput].map(i => i.get_children().find(c => c.has_style_class_name('privacy-indicator'))).filter(Boolean);
        await sleep(500);
        const theme = icons();
        defer(() => settings().reset('text-color'));
        settings().set_string('text-color', '#00ff00');
        await sleep(500);
        eq([...new Set(icons())], ['#00ff00ff'], 'all of them');
        ok(overflowTray()._content.contains(icon) && fg(icon) !== '#00ff00ff', 'not in the tray');
        ok(privacy.length && privacy.every(a => fg(a) === '#ff7800ff'), `the privacy indicators are orange (${privacy.map(fg)})`);
        settings().reset('text-color');
        await sleep(500);
        eq(icons(), theme, 'the theme again');
    });
    await test('login: thickness 32 can be dragged thicker over a client window, and the icons grow', async () => {
        await clientWindow();
        const icon = ourDash().iconSize;
        ok(icon >= 16 && icon < 32, `icons at 32 px: ${icon}`);
        await move(...pointAt('right', 1), 100);   // the sliver reveals the hidden bar
        await sleep(500);
        ok(!slidOut(), 'revealed');
        await move(...resizeStrip('right', 600, 32), 100);
        await button(Clutter.BUTTON_PRIMARY, true);
        for (const d of [40, 60, 90])
            await move(...pointAt('right', d, 500), 80);
        eq(thickness('right'), 90 * uiScale(), 'thicker over the window');
        await button(Clutter.BUTTON_PRIMARY, false);
        await sleep(600);
        ok(ourDash().iconSize > icon + 30, `icons grew: ${icon} -> ${ourDash().iconSize}`);
        ok(!dragCover(), 'drag over');
    });
}, true);
