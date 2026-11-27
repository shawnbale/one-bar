// Whole-user flows driven by the virtual pointer and keyboard: every context-menu option by real clicks,
// right-click on a hidden bar, drag-resize then menu, Show Apps then Escape, repeated lock/unlock, a soak.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {harness, closeMenu, showMenu, test, ok, eq, defer, fresh, setPrefs, enable, disable, inst, settings, prefs, sleep, move, button,
    click, rclick, pressKey, parkPointer, centre, rect, snapshot, same, addFake, barBackground, pickAt, sliver, resizeStrip,
    thickness, visiblePx, trackSources, liveHandlers, liveSources, panel, POSITIONS, uiScale, ext, H} from './lib.js';

const watched = () => [panel()._leftBox, panel()._centerBox, panel()._rightBox, Main.overview, Main.layoutManager,
    global.stage, panel().statusArea.dateMenu, panel().statusArea.quickSettings, panel().statusArea.quickSettings.menu];

export const run = harness(async () => {
    trackSources();
    await test('context menu: every option works through real clicks, from a default enable', async () => {
        const E = await fresh();
        const item = label => E._menu._getMenuItems().find(i => i.label.text === label);
        const openMenu = async () => {
            if (!E._menu.isOpen) {
                await rclick(...barBackground());
                await sleep(300);
            }
            ok(E._menu.isOpen, 'menu open');
        };
        for (const [label, key] of [['Auto-hide', 'auto-hide'], ['Overflow tray', 'overflow-tray'], ['Clock bubble on hover', 'clock-bubble']]) {
            const before = prefs().get_boolean(key);
            await openMenu();
            await click(...centre(item(label)));
            await sleep(400);
            eq(prefs().get_boolean(key), !before, `${label} toggled by a click`);
            eq(item(label).state, !before, `${label} switch follows`);
            await openMenu();
            await click(...centre(item(label)));
            await sleep(400);
            eq(prefs().get_boolean(key), before, `${label} toggled back`);
            await parkPointer();
            await sleep(100);
            await openMenu();
        }
        for (const pos of ['left', 'top', 'right', 'bottom']) {
            await openMenu();
            if (!item('Position').menu.isOpen) {
                await click(...centre(item('Position')));
                await sleep(300);
            }
            await click(...centre(E._positionItems[pos]));
            await sleep(500);
            eq(prefs().get_string('position'), pos, `Position > ${pos} by clicks`);
            ok(!E._menu.isOpen, `menu closes after choosing ${pos}`);
            eq(thickness(pos), 48 * uiScale(), `bar at ${pos}`);
        }
        ok(E._tray && E._bubble, 'features back on');
    });

    await test('right-click on the sliver of a hidden bar opens the menu and keeps the bar shown (all positions)', async () => {
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos, 'auto-hide': true});
            await sleep(1000);
            eq(visiblePx(pos), 1, `hidden ${pos}`);
            // Not the vertical centre of a left/right bar: the dash's app icons sit there.
            await rclick(...(pos === 'left' || pos === 'right' ? [sliver(pos)[0], 250] : sliver(pos)));
            await sleep(500);
            ok(E._menu.isOpen, `menu opened from the sliver ${pos}`);
            await parkPointer();
            await sleep(1500);
            eq(visiblePx(pos), 48 * uiScale(), `bar stays while the menu is open ${pos}`);
            await pressKey(Clutter.KEY_Escape);
            await sleep(1500);
            ok(!E._menu.isOpen, `Escape closed it ${pos}`);
            eq(visiblePx(pos), 1, `hides afterwards ${pos}`);
        }
    });

    await test('right-click on the empty dash space next to the icons opens the menu (all positions)', async () => {
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos});
            await sleep(500);
            const [x0, y0, w, h] = rect(E._dash);
            // The dash fills the bar; its icons sit at the start, so the far end of it is empty.
            const [x, y] = w > h ? [x0 + w - 20, y0 + h / 2] : [x0 + w / 2, y0 + h - 20];
            ok(!E._dash._box.contains(pickAt(x, y)), `no icon at the empty dash space ${pos}`);   // the dash (51: reactive) or the bar (50)
            await rclick(x, y);
            await sleep(500);
            ok(E._menu.isOpen, `menu opened from the empty dash space ${pos}`);
            await pressKey(Clutter.KEY_Escape);
            await sleep(500);
        }
    });

    await test('moving the bar to another edge closes an open menu at once, without its animation', async () => {
        const E = await fresh({position: 'bottom'});
        showMenu(E._menu);
        ok(E._menu.isOpen, 'menu open');
        prefs().set_string('position', 'top');
        ok(!E._menu.isOpen && !E._menu._boxPointer.visible, 'menu closed and hidden in the same frame');
        // GNOME 50 logs a JS ERROR from layout.js _updateRegions (a destroyed BoxPointer) when the next test's disable()
        // destroys a menu that was opened in the same frame, before any frame ran: give it one.
        await sleep(300);
    });

    await test('drag-resize, then right-click, then toggles still work (all positions)', async () => {
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos});
            const t = 48, [sx, sy] = resizeStrip(pos), grow = {top: [0, 30], bottom: [0, -30], left: [30, 0], right: [-30, 0]}[pos];
            await move(sx, sy, 120);
            await button(Clutter.BUTTON_PRIMARY, true);
            await move(sx + grow[0], sy + grow[1], 120);
            await button(Clutter.BUTTON_PRIMARY, false);
            await sleep(400);
            ok(!E._dragCover, `drag ended ${pos}`);
            ok(settings().get_int('thickness') > t + 20, `thickness grew ${pos}: ${settings().get_int('thickness')}`);
            await rclick(...barBackground());
            await sleep(300);
            ok(E._menu.isOpen, `menu opens right after the drag ${pos}`);
            closeMenu(E._menu);
            await sleep(200);
        }
    });

    await test('Show Apps then Escape closes the overview and un-checks the button', async () => {
        const E = await fresh();
        const btn = E._dash.showAppsButton;
        await click(...centre(btn));
        await sleep(1200);
        ok(Main.overview.visible && btn.checked, 'app grid shown');
        await pressKey(Clutter.KEY_Escape);
        await sleep(300);
        await pressKey(Clutter.KEY_Escape);
        await sleep(1200);
        ok(!Main.overview.visible, 'overview closed');
        ok(!btn.checked, 'button un-checked');
        await click(...centre(btn));
        await sleep(1200);
        ok(Main.overview.visible, 'opens again');
        await click(...centre(btn));
        await sleep(1200);
        ok(!Main.overview.visible && !btn.checked, 'second click closes it');
    });

    await test('repeated lock/unlock with a tray indicator and auto-hide leaves the bar working', async () => {
        const fake = addFake('right', true);
        defer(() => fake.destroy());
        await fresh({'auto-hide': true});
        await sleep(900);
        // Signal handler counts are not compared here: the stock Shell itself adds a few per lock/unlock
        // round trip, with or without this extension.
        const sources = [];
        for (let i = 0; i < 4; i++) {
            Main.sessionMode.pushMode('unlock-dialog');
            await sleep(700);
            ok(ext().state !== 1 || !inst()?._bar?.get_parent(), `bar gone while locked (${i})`);
            ok(panel().get_parent() === Main.layoutManager.panelBox, `stock panel back while locked (${i})`);
            Main.sessionMode.popMode('unlock-dialog');
            await sleep(900);
            ok(ext().state === 1, `enabled again after unlock (${i}), state ${ext().state} ${ext().error}`);
            const E = inst();
            await parkPointer();
            await sleep(1200);
            eq(visiblePx('bottom'), 1, `hidden again after unlock (${i})`);
            ok(E._tray._button.visible && E._tray._content.get_children().length > 0, `fake in the tray (${i})`);
            await move(...sliver('bottom'), 400);
            eq(visiblePx('bottom'), 48 * uiScale(), `reveals on hover (${i})`);
            await parkPointer();
            await sleep(1200);
            sources.push(liveSources().length);
        }
        eq(sources.at(-1), sources[0], `GLib sources stay constant across unlocks: ${sources}`);
        await fresh();
    });

    await test('20 enable/disable cycles leak nothing', async () => {
        const fake = addFake('right', true);
        defer(() => fake.destroy());
        const cycle = async () => {
            await fresh({position: POSITIONS[Math.floor(Math.random() * 4)], 'auto-hide': true});
            await sleep(150);
            await move(960, H - 3, 60);
            await parkPointer(60);
            await disable();
            await sleep(150);
        };
        for (let i = 0; i < 3; i++)
            await cycle();
        await sleep(900);
        const base = snapshot(), h0 = liveHandlers(...watched()), s0 = liveSources().length;
        for (let i = 0; i < 20; i++)
            await cycle();
        await sleep(1000);
        same(base, 'after 20 cycles');
        eq(liveHandlers(...watched()), h0, 'signal handlers');
        eq(liveSources().length, s0, `GLib sources: ${liveSources()}`);
    });
    await test('quick settings moved out of the right box by another extension: the tray arrow is in the bar and opens the swept indicators', async () => {
        // (e.g. Top Bar Organizer.) The arrow is placed before quick settings' container, which then is not a child of _rightBox.
        const P = panel(), qc = P.statusArea.quickSettings.container;
        await fresh();
        await disable();
        const idx = P._rightBox.get_children().indexOf(qc);
        const restore = () => qc.get_parent() === P._centerBox && (P._centerBox.remove_child(qc), P._rightBox.insert_child_at_index(qc, idx));
        defer(restore);
        P._rightBox.remove_child(qc);
        P._centerBox.add_child(qc);
        const f = addFake();
        await enable();
        await move(960, 540, 400);
        const E = inst(), b = E._tray._button;
        log(`tray arrow with quick settings moved: parent ${b.get_parent() === P._rightBox ? '_rightBox' : b.get_parent()}, ` +
            `index ${P._rightBox.get_children().indexOf(b)} of ${P._rightBox.get_n_children()}`);
        ok(E._tray._content.contains(f.container), 'the indicator was swept into the tray');
        ok(b.get_parent() === P._rightBox && b.visible && E._bar.contains(b), 'the arrow is in the bar and shown');
        await click(...centre(b));
        await sleep(500);
        ok(E._tray.isOpen, 'a click on the arrow opens the tray');
        const [x, y] = centre(f);
        ok(f.contains(global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y)), 'the swept indicator is reachable in the tray');
        E._tray._toggle();
        await sleep(400);
        await disable();
        ok(P._rightBox.contains(f.container), 'disable puts the indicator back in the right box');
        restore();
        await enable();
    });
    // Last in the file: on a failing enable() the extension would stay in the ERROR state for the tests after it.
    await test('a null statusArea entry (an extension\'s `statusArea[role] = null`) breaks neither the tray nor enable()', async () => {
        const P = panel();
        await fresh();
        P.statusArea.nullRole = null;
        defer(() => delete P.statusArea.nullRole);
        const left = addFake('left');   // child-added on a box: the popup sides walk statusArea
        await sleep(300);
        const f = addFake();   // the tray's sweep walks statusArea
        await sleep(300);
        ok(inst()._tray._content.contains(f.container), 'a new indicator is still swept into the tray');
        settings().set_string('position', 'left');   // _apply() walks statusArea too
        await sleep(300);
        eq(left.menu._boxPointer._arrowSide, St.Side.LEFT, 'popup sides still follow the bar');
        await fresh();
        eq(ext().state, 1, `enable() with a null entry: ${ext().error}`);
        ok(inst()._tray._content.contains(f.container), 'swept again after re-enable');
    });
});
