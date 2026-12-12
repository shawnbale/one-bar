// Keyboard access: Ctrl+Alt+Tab focus group, Tab inside the bar, Escape, the Menu key, and the calendar / quick
// settings shortcuts revealing an auto-hidden bar.
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {harness, closeMenu, click, test, ok, eq, defer, fresh, inst, sleep, pressKey, keyEvent, panel, visiblePx, parkPointer, settings, dashIcons} from './lib.js';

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

    await test('Ctrl+Alt+Tab with the real keys lists "Top Bar", and choosing it puts key focus in our bar', async () => {
        const E = await fresh();
        global.stage.set_key_focus(null);
        const kbd = global.stage.get_context().get_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const key = (k, state) => kbd.notify_keyval(global.get_current_time() * 1000, k, state);
        const {PRESSED, RELEASED} = Clutter.KeyState, mods = [Clutter.KEY_Control_L, Clutter.KEY_Alt_L];
        defer(() => mods.forEach(k => key(k, RELEASED)));   // (a failed test must not leave them held)
        mods.forEach(k => key(k, PRESSED));
        await sleep(100);
        for (let i = 0; i < 4 && Main.ctrlAltTabManager._popup?._items[Main.ctrlAltTabManager._popup._selectedIndex].name !== 'Top Bar'; i++) {
            key(Clutter.KEY_Tab, PRESSED);
            key(Clutter.KEY_Tab, RELEASED);
            await sleep(400);
        }
        const popup = Main.ctrlAltTabManager._popup;
        ok(popup?._items.some(i => i.name === 'Top Bar' && i.proxy.mapped), 'the popup lists the bar');
        eq(popup._items[popup._selectedIndex].name, 'Top Bar', 'Tab reached it');
        mods.reverse().forEach(k => key(k, RELEASED));
        await sleep(600);
        ok(E._bar.contains(global.stage.key_focus), `key focus is in the bar: ${global.stage.key_focus}`);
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
        closeMenu(icon._menu);
        global.stage.set_key_focus(null);
    });

    await test('the settings menu from the keyboard: Down, Up and Tab visit every row (the Icon size slider and the switches too) and wrap; Left/Right on the slider row and Space on a switch work', async () => {
        const E = await fresh({thickness: 48});
        await focusTopBar();
        await pressKey(Clutter.KEY_Menu);
        ok(E._menu.isOpen, 'menu open');
        const rows = E._menu._getMenuItems().filter(r => r.label?.text), name = r => r?.label?.text ?? null;
        const row = () => rows.find(r => r === global.stage.key_focus || r.contains(global.stage.key_focus));
        const walk = async (key, n) => {
            const seen = [];
            for (let i = 0; i < n; i++) {
                await pressKey(key);
                seen.push(name(row()));
            }
            return seen;
        };
        const all = rows.map(name);
        eq(all, ['Minimize all windows', 'Position', 'Show on', 'Icon size', 'Auto-hide', 'Overflow tray', 'Clock bubble on hover',
                'Panel color', 'Font/system icons color', 'Reset colors']);
        for (const [key, label] of [[Clutter.KEY_Down, 'Down'], [Clutter.KEY_Tab, 'Tab'], [Clutter.KEY_Up, 'Up']]) {
            const seen = await walk(key, all.length * 2);
            ok(all.every(n => seen.includes(n)), `${label} reaches every row: ${seen}`);
            ok(seen.every(n => n !== null), `${label} never leaves the menu: ${seen}`);
            eq(seen.slice(0, all.length), seen.slice(all.length), `${label} cycles through the rows: wraps from the last to the first`);
        }
        // On the slider row (reached by keys alone) Right and Left change the thickness, then Space toggles a switch.
        for (let i = 0; i < all.length && name(row()) !== 'Icon size'; i++)
            await pressKey(Clutter.KEY_Down);
        eq(name(row()), 'Icon size', 'the slider row has key focus');
        ok(global.stage.key_focus instanceof Slider && row().has_style_pseudo_class('selected'), 'the slider has the key focus and its row shows the selected highlight');
        await pressKey(Clutter.KEY_Right);
        ok(settings().get_int('thickness') > 48, `Right on the slider row grows the bar: ${settings().get_int('thickness')}`);
        await pressKey(Clutter.KEY_Left);
        eq(settings().get_int('thickness'), 48, 'Left shrinks it back');
        eq(name(row()), 'Icon size', 'the focus stays on the slider row');
        await pressKey(Clutter.KEY_Down);
        eq(name(row()), 'Auto-hide', 'Down leaves the slider row for the first switch');
        ok(!rows.find(r => name(r) === 'Icon size').has_style_pseudo_class('selected'), 'and the slider row is no longer highlighted');
        await pressKey(Clutter.KEY_space);
        ok(settings().get_boolean('auto-hide'), 'Space toggled the switch');
        await pressKey(Clutter.KEY_space);
        ok(!settings().get_boolean('auto-hide'), 'and toggles it back');
        await pressKey(Clutter.KEY_Escape);
        ok(!E._menu.isOpen, 'Escape closes the menu');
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
            closeMenu(panel().menuManager.activeMenu);
            await sleep(400);
            global.stage.set_key_focus(null);
            await parkPointer();
            await sleep(1500);
            ok(E._slidOut && visiblePx('bottom') === 1, 'hidden again after the menu closed');
        });
    }
    await test('Return or Space on an item of the settings menu opened with the Menu key does only what the item does', async () => {
        for (const key of [Clutter.KEY_Return, Clutter.KEY_space]) {
            const E = await fresh();
            await focusTopBar();
            ok(global.stage.key_focus === panel().statusArea.activities, `Activities has the focus: ${global.stage.key_focus}`);
            await pressKey(Clutter.KEY_Menu);
            const item = E._menu._getMenuItems().find(i => i.label?.text === 'Reset colors');
            settings().set_string('panel-color', '#e01b24');
            item.grab_key_focus();
            await pressKey(key);
            await sleep(600);
            eq([settings().get_string('panel-color'), E._menu.isOpen, Main.overview.visible], ['', false, false], 'item done, menu closed, no overview');
            // The same key on Activities itself still opens the overview.
            await focusTopBar();
            await pressKey(key);
            await sleep(600);
            ok(Main.overview.visible, 'on Activities it opens the overview');
            Main.overview.hide();
            await sleep(800);
            global.stage.set_key_focus(null);
        }
    });
    // What each focused actor does with the keys is its own; the settings menu must not toggle (the app icons are left out of Return and
    // Space: they would launch the app).
    await test('Return, Space and the arrow facing away from the edge toggle the settings menu only with the bar itself focused', async () => {
        const E = await fresh({position: 'top'});
        const P = panel().statusArea, away = Clutter.KEY_Down;
        const targets = [[P.activities, [Clutter.KEY_Return, Clutter.KEY_space, away]], [E._dash.showAppsButton, [Clutter.KEY_Return, Clutter.KEY_space, away]],
            [dashIcons()[0], [away]], [P.dateMenu, [Clutter.KEY_Return, Clutter.KEY_space, away]], [P.quickSettings, [Clutter.KEY_Return, Clutter.KEY_space, away]]];
        for (const [actor, keys] of targets)
            for (const key of keys) {
                actor.grab_key_focus();
                await pressKey(key);
                await sleep(500);
                ok(!E._menu.isOpen, `${actor.constructor.name}: key ${key} did not open the settings menu`);
                Main.overview.visible && Main.overview.hide();
                Main.panel.menuManager.activeMenu?.close(false);
                await sleep(700);
            }
        E._bar.grab_key_focus();
        ok(global.stage.key_focus === E._bar, `the bar itself has the key focus: ${global.stage.key_focus}`);
        for (const key of [Clutter.KEY_Return, Clutter.KEY_space, away]) {
            await pressKey(key);
            ok(E._menu.isOpen, `key ${key} on the bar opens the menu`);
            closeMenu(E._menu);
            E._bar.grab_key_focus();
        }
        E._bar.grab_key_focus();
        await pressKey(Clutter.KEY_Up);
        ok(!E._menu.isOpen, 'the arrow toward the edge does not');
        P.activities.grab_key_focus();
        await pressKey(Clutter.KEY_Right);
        ok(global.stage.key_focus !== P.activities && E._bar.contains(global.stage.key_focus), `Right still moves the focus inside the bar: ${global.stage.key_focus}`);
        global.stage.set_key_focus(null);
    });
    // Held past the repeat delay, Return sends repeated presses (Clutter.EventFlags.FLAG_REPEATED; a virtual keyboard does repeat them).
    await test('Return held on a menu item past the repeat delay does nothing to the previously focused button, before or after its release', async () => {
        const E = await fresh();
        const P = panel().statusArea, repeats = [];
        const id = global.stage.connect('captured-event', (_s, e) => (e.type() === Clutter.EventType.KEY_PRESS && e.get_flags() & Clutter.EventFlags.FLAG_REPEATED && repeats.push(1), Clutter.EVENT_PROPAGATE));
        defer(() => global.stage.disconnect(id));
        for (const start of [P.activities, E._dash.showAppsButton]) {
            const was = start.checked, what = start.constructor.name;
            start.grab_key_focus();
            await pressKey(Clutter.KEY_Menu);
            E._menu._getMenuItems().find(i => i.label?.text === 'Reset colors').grab_key_focus();
            repeats.length = 0;
            await keyEvent(Clutter.KEY_Return, true, 1500);
            ok(repeats.length > 0, 'the held key repeats');
            ok(!E._menu.isOpen && global.stage.key_focus === start, `${what}: menu closed, focus back`);
            ok(!Main.overview.visible && !start.pressed, `${what}: nothing pressed while the key is held`);
            await keyEvent(Clutter.KEY_Return, false, 500);
            ok(!Main.overview.visible && !start.pressed && start.checked === was, `${what}: nothing after the release`);
            P.activities.grab_key_focus();
            await pressKey(Clutter.KEY_Return);
            await sleep(500);
            ok(Main.overview.visible, `${what}: a normal press on Activities works at once`);
            Main.overview.hide();
            await sleep(800);
        }
        global.stage.set_key_focus(null);
    });
    // A key held for a moment, as by a person: the release comes after the press has been handled (pressKey sends both at once).
    let kbd;
    const hold = async key => {
        kbd ??= global.stage.get_context().get_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        kbd.notify_keyval(global.get_current_time() * 1000, key, Clutter.KeyState.PRESSED);
        await sleep(150);
        kbd.notify_keyval(global.get_current_time() * 1000, key, Clutter.KeyState.RELEASED);
        await sleep(300);
    };
    // Return, Space and Escape on a menu item act on the press; the release then comes to whatever has the focus again.
    await test('a key that acted in the settings menu is not acted on again by the previously focused actor, and the next key works at once', async () => {
        const E = await fresh();
        const P = panel().statusArea, starts = [P.activities, E._dash.showAppsButton, dashIcons()[0]], launched = [];
        const rows = ['Reset colors', 'Auto-hide', 'Position', 'Icon size'];
        const apps = Shell.AppSystem.get_default(), id = apps.connect('app-state-changed', (_s, app) => launched.push(app.get_id()));
        defer(() => apps.disconnect(id));
        for (const start of starts)
            for (const key of [Clutter.KEY_Return, Clutter.KEY_space, Clutter.KEY_Escape])
                for (const name of rows) {
                    start.grab_key_focus();
                    await pressKey(Clutter.KEY_Menu);
                    if (start === dashIcons()[0]) {   // (the Menu key opens an app icon's own menu: use the bar's right click instead)
                        closeMenu(start._menu);
                        E._menu.open();
                    }
                    const item = E._menu._getMenuItems().find(i => i.label?.text === name);
                    item.grab_key_focus();
                    await hold(key);
                    await sleep(500);
                    const what = `${start.constructor.name}, key ${key}, ${name}`;
                    ok(!Main.overview.visible, `no overview after: ${what}`);
                    eq(launched, [], `no app started after: ${what}`);
                    E._menu.isOpen && closeMenu(E._menu);
                    settings().set_boolean('auto-hide', false);
                    // A normal key right after: Return on Activities opens the overview at once.
                    P.activities.grab_key_focus();
                    await hold(Clutter.KEY_Return);
                    await sleep(500);
                    ok(Main.overview.visible, `Return on Activities works right after: ${what}`);
                    Main.overview.hide();
                    await sleep(800);
                }
        global.stage.set_key_focus(null);
    });
    await test('a menu closed by a click after keys in it leaves no stale dropped key release', async () => {
        const E = await fresh();
        const P = panel().statusArea;
        for (const key of [Clutter.KEY_Return, Clutter.KEY_space, Clutter.KEY_Down]) {
            await focusTopBar();
            await pressKey(Clutter.KEY_Menu);
            ok(E._menu.isOpen, 'menu open');
            const sw = E._menu._getMenuItems().find(i => i.label?.text === 'Auto-hide');
            sw.grab_key_focus();
            await hold(key);   // (Return and Space toggle the switch and leave the menu open)
            settings().set_boolean('auto-hide', false);
            await click(960, 400);
            await sleep(500);
            ok(!E._menu.isOpen, 'closed by the click');
            P.activities.grab_key_focus();
            await hold(key === Clutter.KEY_Down ? Clutter.KEY_Return : key);
            await sleep(500);
            ok(Main.overview.visible, `the next key on Activities works at once after ${key}`);
            Main.overview.hide();
            await sleep(800);
        }
        global.stage.set_key_focus(null);
    });
    await test('a key typed on the bar while Return, pressed in the menu, is still held does not let its release through', async () => {
        const E = await fresh();
        await focusTopBar();
        await pressKey(Clutter.KEY_Menu);
        E._menu._getMenuItems().find(i => i.label?.text === 'Reset colors').grab_key_focus();
        await keyEvent(Clutter.KEY_Return, true);   // the item acts, the menu closes, the focus is back on Activities
        ok(!E._menu.isOpen && global.stage.key_focus === panel().statusArea.activities, 'menu closed, Activities focused');
        await pressKey(Clutter.KEY_a);
        await keyEvent(Clutter.KEY_Return, false);
        await sleep(600);
        ok(!Main.overview.visible, 'the held key\'s release did nothing');
        await pressKey(Clutter.KEY_Return);   // a whole press on Activities works at once
        await sleep(600);
        ok(Main.overview.visible, 'the next Return on Activities opens the overview');
        Main.overview.hide();
        await sleep(800);
        global.stage.set_key_focus(null);
    });
});
