// Keyboard access: Ctrl+Alt+Tab focus group, Tab inside the bar, Escape, the Menu key, and the calendar / quick
// settings shortcuts revealing an auto-hidden bar.
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {harness, test, ok, eq, defer, fresh, inst, sleep, pressKey, panel, visiblePx, parkPointer, settings, dashIcons} from './lib.js';

const topBar = () => Main.ctrlAltTabManager._items.find(i => i.name === 'Top Bar');
// What Ctrl+Alt+Tab does when "Top Bar" is chosen.
const focusTopBar = async () => {
    Main.ctrlAltTabManager.focusGroup(topBar());
    await sleep(300);
};

export const run = harness(async () => {
    await test('Ctrl+Alt+Tab focuses the bar, and Tab then moves key focus to another actor inside it', async () => {
        const E = await fresh();
        await focusTopBar();
        const first = global.stage.key_focus;
        ok(first && E._bar.contains(first), `key focus is inside the bar: ${first}`);
        await pressKey(Clutter.KEY_Tab);
        const second = global.stage.key_focus;
        ok(second && E._bar.contains(second), `still inside the bar: ${second}`);
        ok(second !== first, 'Tab moved the focus to a different actor');
        global.stage.set_key_focus(null);
    });

    await test('Tab cycles through the whole bar: Activities, Show Apps, the app icons, the clock and quick settings, then wraps', async () => {
        const E = await fresh();
        await focusTopBar();
        const first = global.stage.key_focus, stops = [];
        for (let i = 0; i < 12; i++) {
            const f = global.stage.key_focus;
            ok(f && E._bar.contains(f) && f.mapped, `stop ${i} is a mapped actor inside the bar: ${f}`);
            stops.push(f);
            await pressKey(Clutter.KEY_Tab);
        }
        const P = panel().statusArea, names = stops.map(a => a.constructor.name);
        for (const a of [P.activities, E._dash.showAppsButton, ...dashIcons(), P.dateMenu, P.quickSettings])
            ok(stops.includes(a), `Tab reaches ${a}: ${names}`);
        ok(stops.indexOf(first, 1) > 0, `and wraps back to the first stop: ${names}`);
        global.stage.set_key_focus(null);
    });

    await test('the Menu key on the focused bar opens the settings menu, which then works from the keyboard; on an app icon it opens the app menu', async () => {
        const E = await fresh();
        await focusTopBar();
        await pressKey(Clutter.KEY_Menu);
        ok(E._menu.isOpen, 'the settings menu opened from the keyboard');
        ok(E._menu.actor.contains(global.stage.key_focus), `the menu has key focus: ${global.stage.key_focus}`);
        const autoHide = E._menu._getMenuItems().find(i => i.label?.text === 'Auto-hide');
        for (let i = 0; i < 12 && global.stage.key_focus !== autoHide; i++)
            await pressKey(Clutter.KEY_Down);
        ok(global.stage.key_focus === autoHide, `Down arrows reach the Auto-hide switch (focus: ${global.stage.key_focus})`);
        await pressKey(Clutter.KEY_Return);
        ok(settings().get_boolean('auto-hide'), 'Return toggled it');
        settings().set_boolean('auto-hide', false);
        await pressKey(Clutter.KEY_Escape);
        ok(!E._menu.isOpen, 'Escape closes the menu');

        const icon = dashIcons()[0];
        icon.grab_key_focus();
        await pressKey(Clutter.KEY_Menu);
        ok(icon._menu?.isOpen, 'the Menu key on an app icon opens its app menu');
        ok(!E._menu.isOpen, 'not the settings menu');
        icon._menu.close(0);
        global.stage.set_key_focus(null);
    });

    await test('Escape on the focused bar hands focus back to the default window', async () => {
        await fresh();
        const calls = [];
        global.display.focus_default_window = t => calls.push(t);
        defer(() => delete global.display.focus_default_window);
        await focusTopBar();
        ok(inst()._bar.contains(global.stage.key_focus), 'bar focused');
        await pressKey(Clutter.KEY_Escape);
        eq(calls.length, 1, 'focus_default_window called once');
    });

    for (const [name, toggle] of [['Super+V (calendar)', () => panel().toggleCalendar()],
        ['Super+S (quick settings)', () => panel().toggleQuickSettings()]]) {
        await test(`${name} reveals an auto-hidden bar while its menu is open, and it hides after close`, async () => {
            const E = await fresh({'auto-hide': true});
            await sleep(1200);
            ok(E._slidOut && visiblePx('bottom') === 1, 'hidden to start with');
            toggle();
            await sleep(900);
            ok(!E._slidOut && visiblePx('bottom') === 48, `bar revealed (${visiblePx('bottom')})`);
            await sleep(1500);
            ok(!E._slidOut, 'and stays while the menu is open');
            ok(panel().menuManager.activeMenu, 'a panel menu is open');
            panel().menuManager.activeMenu.close(0);
            await sleep(400);
            global.stage.set_key_focus(null);
            await parkPointer();
            await sleep(1500);
            ok(E._slidOut && visiblePx('bottom') === 1, 'hidden again after the menu closed');
        });
    }
});
