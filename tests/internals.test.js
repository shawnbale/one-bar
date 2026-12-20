// What the GNOME 51 port touched, checked on both Shells (50 and 51): the menu open/close signatures, the reactive Dash,
// the Ctrl+Alt+Tab item list, the focus groups, the keyboard handling of the bar and of the context menu, and the
// Shell APIs that 51 removed (the extension must not use them).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import {Dash} from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {
    harness, test, ok, eq, filesIn, fresh, prefs, ext, disable, sleep, move, click, rclick, button, pressKey, parkPointer,
    centre, rect, addFake, barBackground, pickAt, dashIcons, positionRow, closeMenu, showMenu, visiblePx, sliver, uiScale,
    defer, panel, POSITIONS, barActor, ourDash, barMenu, dragCover
} from './lib.js';

const items = () => Main.ctrlAltTabManager._items;
const itemOf = name => items().find(i => i.name === name);
// A point on the dash that is not an app icon (its far end: the icons are packed at the start).
function emptyDashPoint() {
    const [x0, y0, w, h] = rect(ourDash());
    return w > h ? [x0 + w - 20, y0 + h / 2] : [x0 + w / 2, y0 + h - 20];
}

export const run = harness(async () => {
    await test('showMenu / closeMenu open and close every kind of menu in the same frame, without animation', async () => {
        await fresh();
        const P = Main.panel.statusArea, fake = addFake();
        dashIcons()[0].popupMenu();   // creates the app icon's menu (it opens animated)
        const icon = dashIcons()[0];
        closeMenu(icon._menu);
        const menus = {'our context menu': barMenu(), 'quick settings': P.quickSettings.menu, 'calendar': P.dateMenu.menu,
            'an indicator': fake.menu, 'an app icon menu': icon._menu};
        for (const [name, menu] of Object.entries(menus)) {
            showMenu(menu);
            ok(menu.isOpen && menu._boxPointer.visible && menu._boxPointer.opacity === 255, `${name}: open at once (opacity ${menu._boxPointer.opacity})`);
            closeMenu(menu);
            ok(!menu.isOpen && !menu._boxPointer.visible, `${name}: closed and hidden in the same frame`);
        }
        const sub = positionRow().menu;   // a submenu animates its height (50: any truthy argument, 51: an object)
        showMenu(sub);
        ok(sub.isOpen && sub.actor.visible && sub.actor.height !== 0, 'submenu open at once');
        closeMenu(sub);
        ok(!sub.isOpen && !sub.actor.visible, 'submenu closed and hidden in the same frame');
        // Closing a menu that is not open is harmless.
        closeMenu(barMenu());
        await sleep(300);   // (a menu opened and destroyed in the same frame logs a stock JS ERROR on 50, see flows.test.js)
    });

    await test('monitors-changed and a position change close an open context menu in the same frame, without its animation', async () => {
        for (const trigger of [() => Main.layoutManager.emit('monitors-changed'), () => prefs().set_string('position', 'top')]) {
            await fresh();
            showMenu(barMenu());
            ok(barMenu().isOpen && barMenu()._boxPointer.visible, 'menu open');
            trigger();
            ok(!barMenu().isOpen && !barMenu()._boxPointer.visible, 'menu closed and hidden in the same frame');
            await sleep(300);   // (a menu destroyed in the frame it opened logs a stock JS ERROR on 50: layout.js _updateRegions)
        }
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
        await fresh();
        const during = snap();
        eq(during.filter(([n]) => n === 'Top Bar').length, 1, 'still one Top Bar item');
        ok(itemOf('Top Bar').root === barActor() && itemOf('Top Bar').proxy.mapped, 'Top Bar is our bar, and its proxy is mapped (popup() lists only mapped proxies)');
        ok(!during.some(([n, root]) => root === panel()), 'no item points at the off-stage panel');
        ok(!during.some(([n, root]) => n !== 'Top Bar' && root === barActor()), 'the bar is in no other item');
        for (const [n, root, proxy, cb] of before.filter(([n]) => n !== 'Top Bar'))
            ok(during.some(([n2, r2, p2, c2]) => n2 === n && r2 === root && p2 === proxy && c2 === cb), `${n} is untouched`);
        const extra = during.filter(a => !before.some(b => b[0] === a[0] && b[1] === a[1]) && a[0] !== 'Top Bar');
        eq(extra.map(([n, root]) => [n, root === ourDash()]), [['Dash', true]], 'the only new item is our dash\'s own group');
        await disable();
        const after = snap();
        eq(after.length, before.length, 'the same number of items after disable');
        for (const [n, root, proxy, cb] of before)
            ok(after.some(([n2, r2, p2, c2]) => n2 === n && r2 === root && p2 === proxy && c2 === cb), `${n} is back as it was`);
    });

    await test('focus groups: the stock Dash registers itself as a group (Tab would be stuck in it); in our bar the group is the bar', async () => {
        await fresh();
        const fm = global.focus_manager;
        const stock = new Dash();
        Main.uiGroup.add_child(stock);
        defer(() => stock.destroy());
        ok(fm.get_group(stock._showAppsIcon) === stock, 'a stock Dash is its own focus group');
        ok(itemOf('Dash') && items().some(i => i.name === 'Dash' && i.root === stock), 'and a Ctrl+Alt+Tab group');
        eq([fm.get_group(ourDash()._showAppsIcon) === barActor(), fm.get_group(dashIcons()[0]) === barActor()], [true, true], 'our dash\'s children belong to the bar\'s group');
        ok(fm.get_group(Main.panel.statusArea.quickSettings) === barActor(), 'and so do the panel boxes\' indicators');
    });

    await test('the empty dash space picks the bar (our Dash is not reactive; the stock one on 51 is): it takes right-clicks only (a left or middle click does nothing), and keeps an auto-hide bar shown', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            await sleep(400);
            const [x, y] = emptyDashPoint();
            ok(pickAt(x, y) === barActor(), `the empty point ${pos} picks the bar itself: ${pickAt(x, y)}`);
            for (const b of [Clutter.BUTTON_PRIMARY, Clutter.BUTTON_MIDDLE]) {
                await click(x, y, b);
                await sleep(200);
                ok(!barMenu().isOpen && !dragCover(), `button ${b} on the empty dash space opens nothing ${pos}`);
            }
            await rclick(x, y);
            await sleep(400);
            ok(barMenu().isOpen, `right-click opens the menu ${pos}`);
        }
        await fresh({'auto-hide': true});
        await sleep(1000);
        eq(visiblePx('bottom'), 1, 'hidden');
        await move(...sliver('bottom'), 500);
        await move(...emptyDashPoint(), 300);
        await sleep(1500);
        eq(visiblePx('bottom'), 48 * uiScale(), 'the pointer on the empty dash space holds the bar');
        await parkPointer();
        await sleep(1500);
        eq(visiblePx('bottom'), 1, 'hides after it leaves');
    });

    await test('a click away from the open menu closes it; a click on a menu row does not close the menu of another row', async () => {
        for (const pos of ['bottom', 'left']) {
            await fresh({position: pos});
            await rclick(...barBackground());
            await sleep(400);
            ok(barMenu().isOpen, `open ${pos}`);
            await click(960, 400);
            await sleep(400);
            ok(!barMenu().isOpen, `a click on the desktop closes it ${pos}`);
        }
        await fresh();
        await rclick(...barBackground());
        await sleep(400);
        await click(...centre(positionRow()));
        await sleep(400);
        ok(barMenu().isOpen && positionRow().menu.isOpen, 'a click on the Position row opens its submenu and keeps the menu');
    });

    await test('the focused bar toggles the settings menu with Return and Space and opens it with the arrow key that points away from the bar, at every position', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            const nav = {bottom: Clutter.KEY_Up, top: Clutter.KEY_Down, left: Clutter.KEY_Right, right: Clutter.KEY_Left}[pos];
            for (const key of [Clutter.KEY_Return, Clutter.KEY_space]) {
                barActor().grab_key_focus();
                await sleep(100);
                ok(global.stage.key_focus === barActor(), `the bar has key focus ${pos}`);
                await pressKey(key);
                ok(barMenu().isOpen, `key ${key} opens the menu ${pos}`);
                closeMenu(barMenu());
                await sleep(100);
            }
            barActor().grab_key_focus();
            await sleep(100);
            await pressKey(nav);
            ok(barMenu().isOpen && barMenu().actor.contains(global.stage.key_focus), `the arrow key opens it and moves the focus into it ${pos}: ${global.stage.key_focus}`);
            await pressKey(Clutter.KEY_Escape);
            await sleep(300);
            ok(!barMenu().isOpen, `Escape closes it ${pos}`);
        }
    });

    await test('the extension uses none of the Shell API that 51 removed', async () => {
        const gone = [/\bMain\.(iconSizes|defaultIconSize|defaultIconSizeIndex|smallIconSize|smallestIconSize)\b/, /\.vertical\b/,
            /Clutter\.get_default_backend/, /pointerWatcher/, /start-in-overview/, /\bvfunc_key_press_event\b/];
        // Every .js file of the extension outside tests/ (the extension directory is a symlink to the repository:
        // dot-directories such as .git or .claude are skipped).
        const files = filesIn(Gio.File.new_for_path(ext().path), dir => dir.startsWith('.') || dir === 'tests')
            .filter(f => f.endsWith('.js'));
        ok(files.includes('extension.js') && files.includes('shell/overflowTray.js'), `the sources are found: ${files}`);
        for (const f of files) {
            const [, bytes] = Gio.File.new_for_path(`${ext().path}/${f}`).load_contents(null);
            const code = new TextDecoder().decode(bytes).split('\n').filter(l => !l.trim().startsWith('//'));
            for (const re of gone)
                ok(!code.some(l => re.test(l)), `${f} uses ${re}`);
        }
    });
});
