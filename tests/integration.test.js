// Integration: the enabled extension in all four positions, driven through settings and the virtual
// pointer: structure, geometry, popup menus, app icons, Show Apps, tray, clock bubble.
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {
    harness, closeMenu, test, ok, eq, near, fresh, disable, settings, sleep, move, click, rclick, parkPointer, pointAt, centre,
    rect, workArea, pressKey, expected, side, POSITIONS, uiScale, addFake, barBackground, dashIcons, span, positionRow,
    clientWindow, defer, prefs, enable, liveHandlers, barActor, ourDash, barMenu, overflowTray, clockBubble, barSide,
    positionItems, boxes
} from './lib.js';

const P = () => Main.panel;
// Which side of `outer` the box `inner` sits on, for a bar at `pos` (the inside is toward the screen centre).
const onInside = (pos, inner, outer, slack = 2) => ({
    top: inner[1] >= outer[1] + outer[3] - slack, bottom: inner[1] + inner[3] <= outer[1] + slack,
    left: inner[0] >= outer[0] + outer[2] - slack, right: inner[0] + inner[2] <= outer[0] + slack,
}[pos]);

export const run = harness(async () => {
    await test('enable puts the bar in place of the panel; disable gives the panel back', async () => {
        await fresh();
        ok(P().get_parent() === null, 'Main.panel is off the stage');
        eq(barActor().get_children().map(a => a.name ?? a.get_first_child().name), [   // (the panel's boxes are in wrappers)
            'panelLeft', null, 'dash', 'panelCenter', 'panelRight']);
        eq(barActor().name, 'panel');
        ok(Main.layoutManager._trackedActors.some(a => a.actor === barActor()), 'bar tracked as chrome');
        await disable();
        ok(Main.layoutManager.panelBox.get_child_at_index(0) === P(), 'panel back at index 0');
        eq(P().get_children().map(a => a.name), ['panelLeft', 'panelCenter', 'panelRight']);
    });

    await test('app icons are packed at the start of the bar, Activities, then Show Apps (a gap between), then the icons', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            const first = ([a, b]) => a <= b + 1;
            const [bar, apps, act, dash, centre] = [barActor(), ourDash()._showAppsIcon, P().statusArea.activities,
                ourDash()._box, P()._centerBox].map(a => span(pos, a));
            const icons = dashIcons(), [barStart] = span(pos, barActor());
            ok(icons.length >= 2, 'favourites present');
            ok(Math.abs(act[0] - bar[0]) < 8, `Activities at the very start ${pos}: ${act} in ${bar}`);
            ok(first([act[1], apps[0]]) && first([apps[1], span(pos, icons[0])[0]]), `Activities, Show Apps, icons in order ${pos}`);
            // (the button itself: its container also holds its 6 px margin in a vertical bar)
            ok(apps[0] - act[1] >= 10 * uiScale() - 1, `a gap between Activities and Show Apps ${pos}: ${act} ${apps}`);
            ok(span(pos, icons[0])[0] - apps[1] < 20, `icons follow Show Apps directly ${pos}`);
            ok(span(pos, icons.at(-1))[1] < (bar[0] + centre[0]) / 2, `icons are not centred ${pos}`);
        }
    });

    await test('a fresh schema puts the bar on the left, and enable() follows it', async () => {
        await fresh();
        await disable();
        prefs().reset('position');
        await enable();
        eq(prefs().get_string('position'), 'left');
        eq(barSide(), St.Side.LEFT, 'bar is on the left edge');
    });

    await test('Minimize all windows: the active workspace\'s normal windows only; the menu closes; they restore', async () => {
        await fresh({position: 'left'});
        const ws = global.workspace_manager, item = () => barMenu()._getMenuItems()[0];
        const run = async () => {
            await rclick(...barBackground());
            await sleep(300);
            ok(barMenu().isOpen, 'menu open');
            item().activate(null);
            await sleep(600);
            ok(!barMenu().isOpen, 'menu closed after the action');
        };
        // Nothing to minimize: no error, the menu still closes.
        await run();
        const win = await clientWindow('A'), other = await clientWindow('B'), away = await clientWindow('C');
        ok(win.get_pid() !== other.get_pid() && win !== other && win.get_gtk_application_id() !== other.get_gtk_application_id(), 'two distinct client windows');
        const home = ws.get_active_workspace();
        ws.append_new_workspace(false, global.get_current_time());
        const elsewhere = ws.get_workspace_by_index(ws.n_workspaces - 1);
        defer(() => ws.get_active_workspace_index() !== home.index() && home.activate(global.get_current_time()));
        away.change_workspace(elsewhere);
        await sleep(300);
        ok(win.get_workspace() === home && away.get_workspace() === elsewhere, 'one window on another workspace');
        other.minimize();   // already minimized: left alone
        await sleep(500);
        const fake = (type, over = {}) => ({get_window_type: () => type, skip_taskbar: false, can_minimize: () => true,
            minimized: false, minimize() { this.minimized = true; }, ...over});
        const list = [fake(Meta.WindowType.NORMAL), fake(Meta.WindowType.DESKTOP),
            fake(Meta.WindowType.DOCK), fake(Meta.WindowType.NORMAL, {skip_taskbar: true}),
            fake(Meta.WindowType.NORMAL, {can_minimize: () => false})];
        const orig = home.list_windows;
        home.list_windows = () => [...orig.call(home), ...list];
        defer(() => delete home.list_windows);
        ok(!win.minimized && other.minimized, 'one shown, one already minimized');
        await run();
        ok(win.minimized && other.minimized, 'real normal windows of the active workspace minimized');
        ok(!away.minimized, 'the window on another workspace is untouched');
        eq(list.map(w => w.minimized), [true, false, false, false, false], 'only the normal, minimizable, taskbar window');
        await run();   // all minimized already: harmless
        ok(win.minimized && other.minimized && !away.minimized, 'a second run changes nothing');
        win.unminimize();
        other.unminimize();
        await sleep(600);
        ok(!win.minimized && !other.minimized, 'the windows restore normally');
        win.activate(global.get_current_time());
        await sleep(300);
        ok(global.display.focus_window === win || !win.minimized, 'restored window can be focused');
    });

    await test('the power glyph ends the quick-settings group: the system indicator last without a battery, leading with one (our icon last)', async () => {
        await fresh();
        const qs = P().statusArea.quickSettings, toggle = qs._system._systemItem.powerToggle, was = toggle.visible;
        defer(() => (toggle.visible = was));
        const power = qs._indicators.get_children().find(c => c.icon_name === 'system-shutdown-symbolic' && c.style_class === 'system-status-icon');
        const kids = () => qs._indicators.get_children(), names = () => kids().map(c => c.constructor.name).join(' ');
        for (const battery of [false, true, false, true]) {
            battery ? toggle.show() : toggle.hide();
            // Other extensions' indicators land after the stock ones (add_child) or before the brightness one (addExternalIndicator).
            const late = [new St.BoxLayout(), new St.BoxLayout()];
            qs._indicators.add_child(late[0]);
            qs._indicators.insert_child_below(late[1], qs._brightness);
            ok(kids().at(-1) === (battery ? power : qs._system) && power.visible === battery, `battery ${battery}: the power glyph (ours with a battery, else the system indicator) ends the group: ${names()}`);
            battery && eq(kids().indexOf(qs._system), kids().indexOf(qs._brightness) - 1, `the system indicator leads the non-privacy icons: ${names()}`);
            late.forEach(a => a.destroy());
        }
    });

    await test('the quick-settings button has a power icon, removed on disable', async () => {
        const qs = P().statusArea.quickSettings, count = () => qs._indicators.get_children()
            .filter(c => c.icon_name === 'system-shutdown-symbolic').length;
        await disable();
        const before = count();
        // The power icon shows only while the battery toggle does: fake a battery where there is none (a VM).
        const toggle = qs._system._systemItem.powerToggle, was = toggle.visible;
        toggle.show();
        defer(() => (toggle.visible = was));
        await fresh();
        const power = qs._indicators.get_children().find(c => c.icon_name === 'system-shutdown-symbolic' && c.style_class === 'system-status-icon');
        ok(power?.visible && power.mapped && qs.contains(power), 'power icon shown inside the quick-settings button');
        const kids = () => qs._indicators.get_children(), names = () => kids().map(c => c.constructor.name).join(' ');
        ok(kids().at(-1) === power, `the power icon ends the group: ${names()}`);
        eq(kids().indexOf(qs._system), kids().indexOf(qs._brightness) - 1, `the battery leads the non-privacy icons: ${names()}`);
        await disable();
        eq(count(), before, 'power icon removed on disable');
        ok(kids().at(-1) === qs._system, `disable puts the battery back last, as stock: ${names()}`);
    });

    await test('the context menu has an Icon size slider bound to the thickness', async () => {
        await fresh({position: 'bottom'});
        const slider = barMenu().box.get_children()
            .flatMap(i => i.get_children?.() ?? []).find(a => a instanceof Slider);
        ok(slider, 'slider in the menu');
        near(slider.value, (48 - 32) / 96, 0.01, 'starts at the thickness');
        slider.value = 0.5;
        await sleep(300);
        eq(settings().get_int('thickness'), 80, 'slider sets the thickness');
        eq(rect(barActor())[3], 80 * uiScale(), 'bar follows');
        settings().set_int('thickness', 128);
        near(slider.value, 1, 0.01, 'slider follows the setting');
    });

    await test('geometry, struts, orientation, clock wrap and arrow sides, every position and thickness', async () => {
        await fresh();
        const k = uiScale();
        for (const pos of POSITIONS) {
            for (const t of [32, 48, 77, 128]) {
                const msg = `${pos}/${t}`, vertical = pos === 'left' || pos === 'right';
                settings().set_string('position', pos);
                settings().set_int('thickness', t);
                await sleep(350);
                eq(rect(barActor()), expected(pos, t).bar, `bar ${msg}`);
                eq(workArea(), expected(pos, t).wa, `work area ${msg}`);
                const o = vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL;
                for (const a of [barActor(), ...boxes(), ourDash()._dashContainer, ourDash()._box.layout_manager,
                    P().statusArea.quickSettings._indicators])
                    eq(a.orientation, o, `orientation ${msg}`);
                eq(P().statusArea.dateMenu._clockDisplay.clutter_text.line_wrap, vertical, `wrap ${msg}`);
                if (vertical)
                    ok(P().statusArea.dateMenu.get_transformed_size()[0] <= t * k + 1, `clock fits ${msg}`);
                ok(ourDash().iconSize <= t * k, `icon size ${ourDash().iconSize} fits ${msg}`);
                eq(ourDash()._maxHeight, t * k, `dash thickness ${msg}`);
                for (const [role, ind] of Object.entries(P().statusArea)) {
                    if (ind.menu?._boxPointer)
                        eq(ind.menu._boxPointer._arrowSide, side(pos), `${role} arrow ${msg}`);
                }
                eq(overflowTray()._popup._arrowSide, side(pos), `tray side ${msg}`);
                eq(clockBubble()._popup._arrowSide, side(pos), `bubble side ${msg}`);
                eq(barMenu().actor._arrowSide, side(pos), `menu side ${msg}`);
            }
        }
        settings().set_string('position', 'top');
        await sleep(300);
        eq(P().statusArea.dateMenu._clockDisplay.clutter_text.line_wrap, false, 'unwrapped when horizontal again');
        near(P().statusArea.dateMenu.height, 128, 1, 'clock height follows the bar');
    });

    await test('dash items and Show Apps sit inside the bar; icon size follows thickness', async () => {
        await fresh({position: 'left'});
        const bar = rect(barActor());
        const inside = a => {
            const r = rect(a);
            return r[0] >= bar[0] - 1 && r[1] >= bar[1] - 1 && r[0] + r[2] <= bar[0] + bar[2] + 1 &&
                r[1] + r[3] <= bar[1] + bar[3] + 1;
        };
        const items = ourDash()._box.get_children();
        ok(items.length >= 2 && items.every(inside), 'app icons inside the bar');
        ok(ourDash()._showAppsIcon.visible && ourDash()._showAppsIcon.mapped && inside(ourDash().showAppsButton), 'Show Apps visible');
        const [w, h] = ourDash()._showAppsIcon.get_transformed_size();
        ok(w > 8 && h > 8, `Show Apps size ${w}x${h}`);
        settings().set_int('thickness', 128);
        await sleep(500);
        const big = ourDash().iconSize;
        settings().set_int('thickness', 32);
        await sleep(500);
        ok(big > ourDash().iconSize, `icon size ${big} > ${ourDash().iconSize}`);
    });

    await test('monitors-changed re-applies the geometry', async () => {
        await fresh({position: 'right'});
        barActor().set_size(10, 10);
        barActor().set_position(5, 5);
        Main.layoutManager.emit('monitors-changed');
        await sleep(300);
        eq(rect(barActor()), expected('right', 48).bar);
    });

    await test('overflow-tray / clock-bubble settings create and destroy the widgets live', async () => {
        await fresh();
        ok(overflowTray() && clockBubble());
        settings().set_boolean('overflow-tray', false);
        settings().set_boolean('clock-bubble', false);
        await sleep(200);
        ok(!overflowTray() && !clockBubble());
        settings().set_boolean('overflow-tray', true);
        settings().set_boolean('clock-bubble', true);
        await sleep(200);
        ok(overflowTray() && clockBubble());
    });

    // ------------------------------------------------------------------ context menu
    await test('right-click on the bar background opens the menu on the inside; Escape closes it', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            await rclick(...barBackground());
            await sleep(300);
            ok(barMenu().isOpen, `open ${pos}`);
            eq(barMenu().actor._arrowSide, side(pos), `arrow ${pos}`);
            ok(onInside(pos, rect(barMenu().actor), rect(barActor())), `menu on the inside ${pos}`);
            eq(barMenu()._getMenuItems().map(i => i.label.text).filter(Boolean), ['Minimize all windows', 'Position', 'Show on', 'Icon size', 'Auto-hide', 'Overflow tray', 'Clock bubble on hover',
                'Panel color', 'Font/system icons color', 'Reset colors']);
            positionRow().menu.open();
            await sleep(300);
            const checked = Object.entries(positionItems()).filter(([, i]) => i._ornament === PopupMenu.Ornament.CHECK);
            eq(checked.map(([name]) => name), [pos], 'only the current position is checked');
            await pressKey(Clutter.KEY_Escape);
            ok(!barMenu().isOpen, `Escape closes the menu ${pos}`);
        }
    });

    await test('menu switches and the Position items change the settings and follow them', async () => {
        await fresh();
        const menuItem = label => barMenu()._getMenuItems().find(i => i.label.text === label);
        const open = async () => {
            await rclick(...barBackground());
            await sleep(300);
            ok(barMenu().isOpen, 'menu open');
        };
        for (const [label, key] of [['Auto-hide', 'auto-hide'], ['Overflow tray', 'overflow-tray'],
            ['Clock bubble on hover', 'clock-bubble']]) {
            for (let i = 0; i < 2; i++) {   // on, then back (stock switch items close the menu on click)
                await move(...pointAt('bottom', 0.5), 500);   // auto-hide, just turned on, may have hidden the bar: the pointer at the edge brings it back
                await open();
                const was = settings().get_boolean(key);
                eq(menuItem(label).state, was, `${key} switch shows the current value`);
                await click(...centre(menuItem(label)));
                eq(settings().get_boolean(key), !was, `${key} toggled by click`);
                await sleep(300);
            }
        }
        await open();
        await click(...centre(positionRow()));
        await sleep(300);
        ok(positionRow().menu.isOpen, 'Position submenu opens');
        for (const pos of ['top', 'left', 'right', 'bottom']) {
            await click(...centre(positionItems()[pos]));
            await sleep(500);
            eq(settings().get_string('position'), pos, `position ${pos} chosen by click`);
            ok(!barMenu().isOpen, 'menu closes after choosing');
            for (const [name, item] of Object.entries(positionItems()))
                eq(item._ornament, name === pos ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE, `ornament ${name} @${pos}`);
            await parkPointer();
            await open();
            if (!positionRow().menu.isOpen) {
                await click(...centre(positionRow()));
                await sleep(300);
            }
        }
        closeMenu(barMenu());
        settings().set_boolean('clock-bubble', false);
        eq(menuItem('Clock bubble on hover').state, false, 'a settings change moves the switch');
    });

    // ------------------------------------------------------------------ app icons
    await test('disable() leaves no binding of the menu switches; a later writability change touches no destroyed item', async () => {
        // bind() binds a switch's 'sensitive' to the key's writability too (a dconf lock); both bindings must go.
        await fresh();
        const s = settings();
        await disable();
        for (const key of ['auto-hide', 'overflow-tray', 'clock-bubble'])
            s.backend.writable_changed(`/org/gnome/shell/extensions/one-bar/${key}`);   // what a lock change does
        await sleep(100);
        eq(liveHandlers(s)[0], 0, 'handlers left on the old settings object');
    });
    await test('right-click on an app icon opens the stock app menu, away from the bar, not ours', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            const icon = dashIcons()[0];
            ok(dashIcons().length >= 2, 'dash has favourites');
            await rclick(...centre(icon));
            await sleep(500);
            ok(icon._menu?.isOpen, `app menu open ${pos}`);
            ok(!barMenu().isOpen, `bar menu not opened over an icon ${pos}`);
            eq(icon._menu._boxPointer._arrowSide, side(pos), `arrow side ${pos}`);
            const labels = icon._menu._getMenuItems().map(i => i.label?.text).filter(Boolean);
            ok(icon._menu.constructor.name === 'AppMenu' && icon._menu._newWindowItem && icon._menu._detailsItem &&
                icon._menu._toggleFavoriteItem, 'stock AppMenu');
            ok(labels.some(l => /New Window/i.test(l)) && labels.some(l => /Unpin/i.test(l)) &&
                labels.some(l => /Details/i.test(l)), `stock entries in [${labels}]`);
            ok(onInside(pos, rect(icon._menu.actor), rect(icon), 4), `menu on the inside of the icon ${pos}`);
            closeMenu(icon._menu);
            await sleep(200);
        }
    });
    await test('app menu direction follows a later position change (menu already created)', async () => {
        await fresh({position: 'bottom'});
        const icon = dashIcons()[0];
        await rclick(...centre(icon));
        await sleep(400);
        closeMenu(icon._menu);
        await sleep(200);
        settings().set_string('position', 'left');
        await sleep(500);
        await rclick(...centre(icon));
        await sleep(500);
        eq(icon._menu._boxPointer._arrowSide, St.Side.LEFT);
        closeMenu(icon._menu);
    });
    await test('dash tooltips open on the inside, centred on the icon, every position', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            const cont = ourDash()._box.get_children()[1], icon = cont.child;
            await move(...centre(icon), 900);
            ok(cont.label.visible && cont.label.opacity > 0, `label shown ${pos}`);
            const l = rect(cont.label), r = rect(icon);
            ok(onInside(pos, l, rect(barActor()), 1), `tooltip on the inside ${pos}: ${l} vs bar ${rect(barActor())}`);
            if (pos === 'top' || pos === 'bottom')
                near(l[0] + l[2] / 2, r[0] + r[2] / 2, 3, 'centred');
            else
                near(l[1] + l[3] / 2, r[1] + r[3] / 2, 3, 'centred');
            await parkPointer(200);
        }
    });

    await test('Show Apps opens and closes the app grid and stays in sync with the overview', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            const btn = ourDash().showAppsButton;
            await click(...centre(btn));
            await sleep(1500);
            ok(Main.overview.visible && btn.checked, `overview open, button checked ${pos}`);
            eq(Main.overview._overview.controls._stateAdjustment.value, 2, 'app grid state');
            Main.overview.hide();
            await sleep(1200);
            ok(!btn.checked, `button unchecked when the overview hides ${pos}`);
        }
        const btn = ourDash().showAppsButton;
        await click(...centre(btn));
        await sleep(1200);
        await click(...centre(btn));
        await sleep(1200);
        ok(!Main.overview.visible && !btn.checked, 'second click closes the overview');
    });
    // The overview's page: 0 hidden, 1 window picker, 2 app grid.
    const page = () => Math.round(Main.overview._overview.controls._stateAdjustment.value);
    await test('Show Apps from the window picker (Activities, Super, the hot corner): one click shows the app grid', async () => {
        await fresh({position: 'bottom'});
        const btn = ourDash().showAppsButton;
        Main.overview.show();
        await sleep(1200);
        eq(page(), 1, 'window picker');
        await click(...centre(btn));
        await sleep(1200);
        ok(Main.overview.visible, 'the overview stays open');
        eq(page(), 2, `one click shows the app grid (button checked ${btn.checked})`);
    });
    await test('Show Apps follows an app grid opened by Super+A, and a click closes it', async () => {
        await fresh({position: 'bottom'});
        const btn = ourDash().showAppsButton;
        Main.overview.showApps();   // Super+A with the overview hidden
        await sleep(1200);
        eq(page(), 2, 'app grid');
        eq(btn.checked, true, 'Show Apps is lit while the app grid shows');
        await click(...centre(btn));
        await sleep(1200);
        ok(page() !== 2, `the click leaves the app grid (page ${page()}, checked ${btn.checked})`);
    });
    await test('Show Apps, Escape back to the window picker, then Show Apps shows the app grid again', async () => {
        await fresh({position: 'bottom'});
        const btn = ourDash().showAppsButton;
        await click(...centre(btn));
        await sleep(1200);
        eq(page(), 2, 'app grid');
        await pressKey(Clutter.KEY_Escape);
        await sleep(800);
        ok(Main.overview.visible && page() === 1, `Escape: window picker (page ${page()})`);
        eq(btn.checked, false, 'the button follows the overview');
        await click(...centre(btn));
        await sleep(1200);
        ok(Main.overview.visible, `the overview stays open (checked ${btn.checked})`);
        eq(page(), 2, 'and shows the app grid');
    });

    // ------------------------------------------------------------------ overflow tray
    await test('tray: indicators swept before and after enable, arrows follow, toggled off returns them', async () => {
        const early = addFake();
        await fresh();
        await sleep(300);
        eq(early.container.get_parent(), overflowTray()._content, 'pre-existing indicator swept');
        ok(overflowTray()._button.visible);
        const late = addFake();
        await sleep(300);
        eq(late.container.get_parent(), overflowTray()._content, 'late indicator swept');
        eq(late.menu._boxPointer._arrowSide, St.Side.BOTTOM, 'late indicator menu opens away from the bar');
        for (const builtIn of ['quickSettings', 'dateMenu'])
            ok(P().statusArea[builtIn].container.get_parent() !== overflowTray()._content, `${builtIn} not swept`);
        settings().set_string('position', 'left');
        await sleep(300);
        eq(late.menu._boxPointer._arrowSide, St.Side.LEFT, 'arrow follows the position');
        settings().set_boolean('overflow-tray', false);
        await sleep(300);
        ok(early.container.get_parent() === P()._rightBox && late.container.get_parent() === P()._rightBox, 'back on the bar');
        settings().set_boolean('overflow-tray', true);
        await sleep(300);
        eq(late.container.get_parent(), overflowTray()._content, 'swept again');
        await disable();
        eq(late.container.get_parent(), P()._rightBox, 'restored on disable');
    });
    await test('tray: arrow opens the popup on the inside; an indicator inside keeps its own menu', async () => {
        for (const pos of POSITIONS) {
            const f = addFake();
            await fresh({position: pos});
            const btn = overflowTray()._button;
            await sleep(300);
            await click(...centre(btn));
            await sleep(500);
            ok(overflowTray().isOpen, `open ${pos}`);
            ok(onInside(pos, rect(overflowTray()._popup), rect(btn)), `tray popup on the inside ${pos}`);
            await click(...centre(f));
            await sleep(500);
            ok(f.menu.isOpen, `indicator menu opens inside the popup ${pos}`);
            ok(overflowTray().isOpen, 'tray stays open (non-modal)');
            closeMenu(f.menu);
            await sleep(200);
            await click(...centre(btn));
            await sleep(500);
            ok(!overflowTray().isOpen, `closed by the second click ${pos}`);
            f.destroy();
        }
    });
    await test('tray: arrow hidden while empty, shown with an indicator, hidden again', async () => {
        await fresh();
        ok(!overflowTray()._button.visible);
        const f = addFake();
        await sleep(300);
        ok(overflowTray()._button.visible);
        f.destroy();
        await sleep(300);
        ok(!overflowTray()._button.visible);
    });

    // ------------------------------------------------------------------ clock bubble
    await test('clock bubble: after 1.5 s, on the inside, hides on unhover; none when switched off', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            const clock = P().statusArea.dateMenu;
            await move(...centre(clock), 1000);
            ok(!clockBubble()._popup.visible, `not at 1 s ${pos}`);
            await sleep(1500);
            ok(clockBubble()._popup.visible, `shown ${pos}`);
            eq(clockBubble()._popup._arrowSide, side(pos));
            eq(clockBubble()._label.text, clock._clockDisplay.text);
            ok(onInside(pos, rect(clockBubble()._popup), rect(clock)), `bubble on the inside ${pos}`);
            await parkPointer(200);
            ok(!clockBubble()._popup.visible, `hidden on unhover ${pos}`);
        }
        await fresh({'clock-bubble': false});
        await move(...centre(P().statusArea.dateMenu), 2500);
        ok(!clockBubble(), 'no bubble when switched off');
        await parkPointer();
    });
    await test('clock bubble: not shown while the calendar is open', async () => {
        await fresh();
        await click(...centre(P().statusArea.dateMenu));
        await sleep(2500);
        ok(P().statusArea.dateMenu.menu.isOpen, 'calendar opens');
        ok(!clockBubble()._popup.visible);
        closeMenu(P().statusArea.dateMenu.menu);
    });
});
