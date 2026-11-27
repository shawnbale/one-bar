// What the GNOME 51 port touched, checked on both Shells (50 and 51): the menu open/close signatures, the reactive Dash,
// the Ctrl+Alt+Tab item list, the focus groups, the keyboard handling of the bar and of the context menu, and the
// Shell APIs that 51 removed (the extension must not use them).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import {Dash} from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {harness, test, ok, eq, fresh, inst, ext, disable, sleep, move, click, rclick, button, pressKey, parkPointer, centre, rect,
    addFake, barBackground, pickAt, dashIcons, positionRow, closeMenu, showMenu, visiblePx, sliver, uiScale, defer, panel,
    SHELL_MAJOR, POSITIONS} from './lib.js';

const items = () => Main.ctrlAltTabManager._items;
const itemOf = name => items().find(i => i.name === name);
// A point on the dash that is not an app icon (its far end: the icons are packed at the start).
function emptyDashPoint(E) {
    const [x0, y0, w, h] = rect(E._dash);
    return w > h ? [x0 + w - 20, y0 + h / 2] : [x0 + w / 2, y0 + h - 20];
}

export const run = harness(async () => {
    await test('showMenu / closeMenu open and close every kind of menu in the same frame, without animation', async () => {
        const E = await fresh(), P = Main.panel.statusArea, fake = addFake();
        dashIcons()[0].popupMenu();   // creates the app icon's menu (it opens animated)
        const icon = dashIcons()[0];
        closeMenu(icon._menu);
        const menus = {'our context menu': E._menu, 'quick settings': P.quickSettings.menu, 'calendar': P.dateMenu.menu,
            'an indicator': fake.menu, 'an app icon menu': icon._menu};
        for (const [name, menu] of Object.entries(menus)) {
            showMenu(menu);
            ok(menu.isOpen && menu._boxPointer.visible && menu._boxPointer.opacity === 255, `${name}: open at once (opacity ${menu._boxPointer.opacity})`);
            closeMenu(menu);
            ok(!menu.isOpen && !menu._boxPointer.visible, `${name}: closed and hidden in the same frame`);
        }
        const sub = positionRow(E).menu;   // a submenu animates its height (50: any truthy argument, 51: an object)
        showMenu(sub);
        ok(sub.isOpen && sub.actor.visible && sub.actor.height !== 0, 'submenu open at once');
        closeMenu(sub);
        ok(!sub.isOpen && !sub.actor.visible, 'submenu closed and hidden in the same frame');
        // Closing a menu that is not open is harmless.
        closeMenu(E._menu);
        await sleep(300);   // (a menu opened and destroyed in the same frame logs a stock JS ERROR on 50, see flows.test.js)
    });

    await test('monitors-changed closes an open context menu in the same frame, without its animation', async () => {
        const E = await fresh();
        showMenu(E._menu);
        ok(E._menu.isOpen && E._menu._boxPointer.visible, 'menu open');
        Main.layoutManager.emit('monitors-changed');
        ok(!E._menu.isOpen && !E._menu._boxPointer.visible, 'menu closed and hidden in the same frame');
        await sleep(300);
    });

    await test('Ctrl+Alt+Tab: "Top Bar" is retargeted to the bar, every other item is left alone (51 has a permanent "Windows" item), disable restores the list', async () => {
        await fresh();
        await disable();
        const snap = () => items().map(i => [i.name, i.root, i.proxy, i.focusCallback ?? null]);
        const before = snap();
        eq(before.filter(([n]) => n === 'Top Bar').length, 1, 'one Top Bar item to start with');
        ok(itemOf('Top Bar').root === panel(), 'Top Bar is the stock panel');
        // 51 registers a permanent "Windows" item with root global.window_group in the constructor (50 builds it in popup(); the
        // overview's own "Windows" group, root WorkspacesDisplay, exists on both).
        const win = before.find(([, root]) => root === global.window_group);
        log(`Ctrl+Alt+Tab items before enable: ${before.map(([n, root]) => `${n}:${root === global.window_group ? 'window_group' : root.constructor.name}`)}`);
        ok(SHELL_MAJOR < 51 || win, 'the permanent "Windows" item exists on 51');
        const E = await fresh();
        const during = snap();
        eq(during.filter(([n]) => n === 'Top Bar').length, 1, 'still one Top Bar item');
        ok(itemOf('Top Bar').root === E._bar, 'Top Bar is our bar');
        ok(!during.some(([n, root]) => root === panel()), 'no item points at the off-stage panel');
        ok(!during.some(([n, root]) => n !== 'Top Bar' && root === E._bar), 'the bar is in no other item');
        for (const [n, root, proxy, cb] of before.filter(([n]) => n !== 'Top Bar'))
            ok(during.some(([n2, r2, p2, c2]) => n2 === n && r2 === root && p2 === proxy && c2 === cb), `${n} is untouched`);
        const extra = during.filter(a => !before.some(b => b[0] === a[0] && b[1] === a[1]) && a[0] !== 'Top Bar');
        eq(extra.map(([n, root]) => [n, root === E._dash]), [['Dash', true]], 'the only new item is our dash\'s own group');
        await disable();
        const after = snap();
        eq(after.length, before.length, 'the same number of items after disable');
        for (const [n, root, proxy, cb] of before)
            ok(after.some(([n2, r2, p2, c2]) => n2 === n && r2 === root && p2 === proxy && c2 === cb), `${n} is back as it was`);
        await fresh();
    });

    await test('Ctrl+Alt+Tab: the popup would list the bar (its "Top Bar" item has a mapped proxy)', async () => {
        const E = await fresh(), top = itemOf('Top Bar');
        // CtrlAltTabManager.popup() lists the items whose `proxy` is mapped (it sorts by the proxy's position).
        log(`Ctrl+Alt+Tab Top Bar: root ${top.root === E._bar ? 'bar' : top.root}, proxy ${top.proxy === E._bar ? 'bar' : top.proxy === panel() ? 'stock panel' : top.proxy}, ` +
            `proxy mapped ${top.proxy.mapped}; listed: ${items().filter(i => i.proxy.mapped).map(i => i.name)}`);
        ok(top.proxy.mapped, 'the Top Bar item\'s proxy is mapped, so the popup lists it');
    });

    await test('focus groups: the stock Dash registers itself as a group (Tab would be stuck in it); in our bar the group is the bar', async () => {
        const E = await fresh(), fm = global.focus_manager;
        const stock = new Dash();
        Main.uiGroup.add_child(stock);
        defer(() => stock.destroy());
        ok(fm.get_group(stock._showAppsIcon) === stock, 'a stock Dash is its own focus group');
        ok(itemOf('Dash') && items().some(i => i.name === 'Dash' && i.root === stock), 'and a Ctrl+Alt+Tab group');
        eq([fm.get_group(E._dash._showAppsIcon) === E._bar, fm.get_group(dashIcons()[0]) === E._bar], [true, true], 'our dash\'s children belong to the bar\'s group');
        ok(fm.get_group(Main.panel.statusArea.quickSettings) === E._bar, 'and so do the panel boxes\' indicators');
    });

    await test('the Dash is reactive on 51: the empty dash space takes right-clicks only (a left or middle click does nothing), and keeps an auto-hide bar shown', async () => {
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos});
            await sleep(400);
            const [x, y] = emptyDashPoint(E);
            ok(E._bar.contains(pickAt(x, y)) && !E._dash._box.contains(pickAt(x, y)), `the empty point ${pos} is the bar or the dash`);
            for (const b of [Clutter.BUTTON_PRIMARY, Clutter.BUTTON_MIDDLE]) {
                await click(x, y, b);
                await sleep(200);
                ok(!E._menu.isOpen && !E._dragCover, `button ${b} on the empty dash space opens nothing ${pos}`);
            }
            await rclick(x, y);
            await sleep(400);
            ok(E._menu.isOpen, `right-click opens the menu ${pos}`);
            await pressKey(Clutter.KEY_Escape);
            await sleep(300);
            ok(!E._menu.isOpen, `Escape closes it ${pos}`);
        }
        const E = await fresh({'auto-hide': true});
        await sleep(1000);
        eq(visiblePx('bottom'), 1, 'hidden');
        await move(...sliver('bottom'), 500);
        await move(...emptyDashPoint(E), 300);
        await sleep(1500);
        eq(visiblePx('bottom'), 48 * uiScale(), 'the pointer on the empty dash space holds the bar');
        await parkPointer();
        await sleep(1500);
        eq(visiblePx('bottom'), 1, 'hides after it leaves');
    });

    await test('a click away from the open menu closes it; so does Escape; a click on a menu row does not close the menu of another row', async () => {
        for (const pos of ['bottom', 'left']) {
            const E = await fresh({position: pos});
            await rclick(...barBackground());
            await sleep(400);
            ok(E._menu.isOpen, `open ${pos}`);
            await click(960, 400);
            await sleep(400);
            ok(!E._menu.isOpen, `a click on the desktop closes it ${pos}`);
        }
        const E = await fresh();
        await rclick(...barBackground());
        await sleep(400);
        await click(...centre(positionRow(E)));
        await sleep(400);
        ok(E._menu.isOpen && positionRow(E).menu.isOpen, 'a click on the Position row opens its submenu and keeps the menu');
        await pressKey(Clutter.KEY_Escape);
        await sleep(300);
        ok(!E._menu.isOpen, 'Escape closes the menu');
    });

    await test('the focused bar toggles the settings menu with Return and Space and opens it with the arrow key that points away from the bar, at every position', async () => {
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos});
            const nav = {bottom: Clutter.KEY_Up, top: Clutter.KEY_Down, left: Clutter.KEY_Right, right: Clutter.KEY_Left}[pos];
            for (const key of [Clutter.KEY_Return, Clutter.KEY_space]) {
                E._bar.grab_key_focus();
                await sleep(100);
                ok(global.stage.key_focus === E._bar, `the bar has key focus ${pos}`);
                await pressKey(key);
                ok(E._menu.isOpen, `key ${key} opens the menu ${pos}`);
                closeMenu(E._menu);
                await sleep(100);
            }
            E._bar.grab_key_focus();
            await sleep(100);
            await pressKey(nav);
            ok(E._menu.isOpen && E._menu.actor.contains(global.stage.key_focus), `the arrow key opens it and moves the focus into it ${pos}: ${global.stage.key_focus}`);
            await pressKey(Clutter.KEY_Escape);
            await sleep(300);
            ok(!E._menu.isOpen, `Escape closes it ${pos}`);
        }
    });

    await test('the extension uses none of the Shell API that 51 removed', async () => {
        const gone = [/\bMain\.(iconSizes|defaultIconSize|defaultIconSizeIndex|smallIconSize|smallestIconSize)\b/, /\.vertical\b/,
            /Clutter\.get_default_backend/, /pointerWatcher/, /start-in-overview/, /\bvfunc_key_press_event\b/];
        for (const f of ['extension.js', 'widgets.js']) {
            const [, bytes] = Gio.File.new_for_path(`${ext().path}/${f}`).load_contents(null);
            const code = new TextDecoder().decode(bytes).split('\n').filter(l => !l.trim().startsWith('//'));
            for (const re of gone)
                ok(!code.some(l => re.test(l)), `${f} uses ${re}`);
        }
    });
});
