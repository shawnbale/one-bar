// Auto-hide: slide, hover, hold-offs (menus, tray, drag), privacy indicators, position changes.
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    harness, closeMenu, test, ok, eq, near, defer, fresh, settings, sleep, move, click, rclick, parkPointer, centre, rect,
    workArea, expected, sliver, visiblePx, barBackground, addFake, panel, POSITIONS, uiScale, W, H, disable, trackSources,
    liveSources, barActor, barMenu, overflowTray, slidOut, edgeDir
} from './lib.js';

export const run = harness(async () => {
    await test('auto-hide: slides out leaving a 1 px sliver, frees the struts, comes back on hover and when off', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            const t = 48 * uiScale();
            eq(workArea(), expected(pos, 48).wa, `struts reserved ${pos}`);
            settings().set_boolean('auto-hide', true);
            await sleep(1200);
            eq(visiblePx(pos), 1, `only a 1 px sliver left ${pos}`);
            eq(workArea(), [0, 0, W, H], `no struts while hidden ${pos}`);
            const [dx, dy] = edgeDir();
            near(barActor().translation_x, dx * (t - 1), 0.5, `translation x ${pos}`);
            near(barActor().translation_y, dy * (t - 1), 0.5, `translation y ${pos}`);
            await move(...sliver(pos), 400);
            eq(visiblePx(pos), t, `shown on hover ${pos}`);
            await parkPointer();
            await sleep(1200);
            eq(visiblePx(pos), 1, `hides again ${pos}`);
            settings().set_boolean('auto-hide', false);
            await sleep(500);
            eq(visiblePx(pos), t, `shown when auto-hide is off ${pos}`);
            eq(workArea(), expected(pos, 48).wa, `struts back ${pos}`);
        }
    });
    await test('auto-hide already on when the extension is enabled hides the bar', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos, 'auto-hide': true});
            await sleep(900);
            ok(slidOut(), `slid out ${pos}`);
            eq(visiblePx(pos), 1, `sliver only ${pos}`);
            eq(workArea(), [0, 0, W, H], `no struts ${pos}`);
        }
    });
    await test('auto-hide: stays while a menu or the tray popup is open, hides after they close', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos, 'auto-hide': true});
            const t = 48 * uiScale(), f = addFake();
            await sleep(1200);
            await move(...sliver(pos), 400);
            panel().statusArea.quickSettings.menu.open();
            await sleep(400);
            ok(Main.modalCount > 0, 'a menu is open');
            await parkPointer();
            await sleep(1600);
            eq(visiblePx(pos), t, `stays while a menu is open ${pos}`);
            panel().statusArea.quickSettings.menu.close();
            await sleep(1500);
            eq(visiblePx(pos), 1, `hides after the menu closes ${pos}`);
            await move(...sliver(pos), 400);
            overflowTray()._toggle();
            await sleep(300);
            await parkPointer();
            await sleep(1600);
            eq(visiblePx(pos), t, `stays while the tray is open ${pos}`);
            overflowTray()._toggle();
            await sleep(1500);
            eq(visiblePx(pos), 1, `hides after the tray closes ${pos}`);
            f.destroy();
        }
    });
    await test('auto-hide: right-click menu on the revealed bar keeps it shown', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos, 'auto-hide': true});
            await sleep(900);
            await move(...sliver(pos), 400);
            await rclick(...barBackground());
            await sleep(300);
            ok(barMenu().isOpen, `menu open ${pos}`);
            await parkPointer();
            await sleep(1500);
            ok(!slidOut(), `stays while our menu is open ${pos}`);
            closeMenu(barMenu());
            await sleep(1200);
            ok(slidOut(), `hides after it closes ${pos}`);
        }
    });
    await test('auto-hide: a visible privacy indicator keeps the bar shown until it goes away', async () => {
        await fresh({'auto-hide': true});
        const camera = panel().statusArea.quickSettings._camera;
        await sleep(900);
        ok(slidOut(), 'hidden to start with');
        camera.show();
        defer(() => camera.hide());
        await sleep(500);
        eq(visiblePx('bottom'), 48, 'shown while the camera indicator is visible');
        await sleep(1500);
        eq(visiblePx('bottom'), 48, 'and it stays');
        camera.hide();
        await sleep(1500);
        eq(visiblePx('bottom'), 1, 'hides once the indicator is gone');
        const recording = panel().statusArea.screenRecording;
        recording.show();
        defer(() => recording.hide());
        await sleep(500);
        eq(visiblePx('bottom'), 48, 'screen-recording indicator too');
    });
    await test('position change closes the context menu and never slides diagonally while hidden', async () => {
        await fresh();
        await rclick(...barBackground());
        await sleep(300);
        ok(barMenu().isOpen);
        settings().set_string('position', 'top');
        await sleep(100);
        ok(!barMenu().isOpen, 'menu closed by the position change');
        await fresh({'auto-hide': true});
        await sleep(900);
        near(barActor().translation_y, 47, 0.5, 'hidden at the bottom');
        settings().set_string('position', 'left');
        for (let i = 0; i < 12; i++) {
            await sleep(25);
            const b = barActor();
            ok(b.translation_x === 0 || b.translation_y === 0, `no diagonal slide (${b.translation_x}, ${b.translation_y})`);
        }
        near(barActor().translation_x, -47, 0.5, 'hidden at the left');
        eq(barActor().translation_y, 0);
    });
    await test('a key-focus change while hidden, then a settings change, keeps the bar hidden', async () => {
        for (const pos of ['bottom', 'left']) {
            await fresh({position: pos, 'auto-hide': true});
            await sleep(1200);
            ok(slidOut() && visiblePx(pos) === 1, `hidden to start with ${pos}`);
            global.stage.set_key_focus(Main.uiGroup);   // what a window switch does
            global.stage.set_key_focus(null);
            await sleep(50);
            ok(slidOut(), `still marked hidden after the focus change ${pos}`);
            settings().set_int('thickness', 49);   // any setting change runs _apply()
            for (let i = 0; i < 12; i++) {
                await sleep(40);
                ok(visiblePx(pos) <= 2, `no flash on-screen ${pos}: ${visiblePx(pos)} px visible`);
            }
        }
    });
    await test('disable() while the tray button has key focus leaves no timer behind', async () => {
        trackSources();
        const fake = addFake();
        await fresh({'auto-hide': true});
        await disable();
        await sleep(1000);
        const base = liveSources().length;
        await fresh({'auto-hide': true});
        await sleep(300);
        overflowTray()._button.grab_key_focus();
        await sleep(100);
        ok(barActor().contains(global.stage.key_focus), 'the tray button holds key focus');
        await disable();
        eq(liveSources().length, base, `no source armed by disable() itself: ${liveSources()}`);
        await sleep(800);
        eq(liveSources().length, base, `no leaked GLib sources: ${liveSources()}`);
        fake.destroy();
    });
});
