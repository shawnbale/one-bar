// Lifecycle: enable/disable cycles in every position leave no trace (chrome, signal handlers, GLib
// sources, panel state); disable() in the middle of interactions restores the stock panel; a failed
// enable() or a failing undo still brings the stock panel back.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {AppIcon} from 'resource:///org/gnome/shell/ui/appDisplay.js';
import {Dash, DashIcon} from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {
    harness, closeMenu, showMenu, test, ok, eq, defer, ext, fresh, enable, disable, inst, sleep, move, button, click, rclick,
    parkPointer, centre, snapshot, same, addFake, barBackground, sliver, resizeStrip, trackSources, liveHandlers, liveSources,
    boxes, panel, POSITIONS, H, dashIcons, setFavorites, settings, widgets, barActor, ourDash, barMenu, overflowTray, clockBubble,
    dragCover, slidOut, pickColor, undoSize, patchUndoDo, failDoAt, undoErrors, bar, registrations, failRegistrationAt,
    throwingUndos, prefs, shellModule
} from './lib.js';

const watched = () => [Main.layoutManager.panelBox, panel()._leftBox, panel()._centerBox, panel()._rightBox, Main.overview, Main.layoutManager,
    global.stage, panel().statusArea.dateMenu, panel().statusArea.dateMenu.menu, panel().statusArea.quickSettings,
    panel().statusArea.quickSettings.menu, panel().statusArea.activities];

export const run = harness(async () => {
    trackSources();
    const fake = addFake('right', true);   // a third-party indicator, swept into the tray and restored each cycle
    await sleep(300);

    // One enable -> exercise everything -> disable cycle, with every feature on.
    const cycle = async pos => {
        await fresh({position: pos, 'auto-hide': true, thickness: 70});
        await sleep(800);
        ok(overflowTray() && clockBubble());
        await move(...centre(panel().statusArea.dateMenu), 100);
        await sleep(2300);
        overflowTray()._toggle();
        await sleep(400);
        Main.overview.show();
        await sleep(700);
        Main.overview.hide();
        await sleep(700);
        panel().statusArea.quickSettings.menu.open();
        await sleep(300);
        panel().statusArea.quickSettings.menu.close();
        await parkPointer();
        await disable();
        await sleep(1000);   // let ease callbacks and timers finish
    };
    // The shell lazily connects some of its own handlers on first use of the overview and menus, so the
    // reference for handlers and sources is the state after three warm-up cycles.
    const before = snapshot();
    for (let i = 0; i < 3; i++)
        await cycle('bottom');
    const warm = snapshot(), handlers0 = liveHandlers(...watched()), sources0 = liveSources().length;

    for (const pos of POSITIONS) {
        await test(`enable/disable x2 leaves no trace [${pos}]`, async () => {
            for (let i = 0; i < 2; i++) {
                await cycle(pos);
                ok(panel().get_parent() === Main.layoutManager.panelBox, 'panel back in the panel box');
                eq(Main.layoutManager.panelBox.get_children().indexOf(panel()), 0, 'at index 0');
                same(before, `cycle ${i}`, ['uiKids', 'tracked']);
                same(warm, `cycle ${i} (vs warm)`);
                eq(liveHandlers(...watched()), handlers0, 'signal handlers back to baseline');
                eq(liveSources().length, sources0, `GLib sources back to baseline: ${liveSources()}`);
            }
        });
    }
    await test('Main.panel works after disable (status area, menus, box order)', async () => {
        ok(panel().visible && panel().mapped, 'panel mapped');
        ok(panel().statusArea.quickSettings.container.get_parent() === panel()._rightBox);
        eq(panel().get_children().map(a => a.name), ['panelLeft', 'panelCenter', 'panelRight'], 'box order');
        await click(...centre(panel().statusArea.quickSettings));
        ok(panel().statusArea.quickSettings.menu.isOpen, 'quick settings opens by click');
        panel().statusArea.quickSettings.menu.close();
        await sleep(300);
    });


    // ------------------------------------------------------------------ disable in the middle of things
    await test('disable while the bar is auto-hidden, every position', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos, 'auto-hide': true});
            await sleep(1000);
            ok(slidOut(), `hidden at ${pos}`);
            await disable();
            same(warm, pos);
        }
        await sleep(1000);   // stray timers or ease callbacks must not error
    });
    await test('disable during a pending auto-hide timer', async () => {
        await fresh({'auto-hide': true});
        await move(...sliver('bottom'), 100);
        await parkPointer();   // the 600 ms hide timer is now pending
        await disable();
        await sleep(900);
        same(warm, '');
    });
    await test('disable in the middle of a resize drag', async () => {
        await fresh();
        await move(...resizeStrip('bottom'), 120);
        await button(Clutter.BUTTON_PRIMARY, true);
        await move(300, H - 90, 100);
        ok(dragCover(), 'dragging');
        await disable();
        eq(global.stage.cursor_type, Clutter.CursorType.INHERIT, 'cursor reset');
        await button(Clutter.BUTTON_PRIMARY, false);
        await move(500, 500, 100);
        same(warm, '');
    });
    await test('disable with the tray popup open puts the indicator back in the stock right box', async () => {
        await fresh();
        await sleep(300);
        eq(overflowTray()._button.visible, true, 'tray holds the fake indicator');
        await click(...centre(overflowTray()._button));
        await sleep(400);
        ok(overflowTray().isOpen);
        await disable();
        eq(fake.container.get_parent(), panel()._rightBox);
        same(warm, '');
    });
    await test('disable with the clock bubble, our menu or a stock indicator menu open', async () => {
        let E = await fresh();
        await move(...centre(panel().statusArea.dateMenu), 2500);
        ok(clockBubble()._popup.visible, 'bubble open');
        await disable();
        same(warm, 'bubble');
        E = await fresh();
        await rclick(...barBackground());
        ok(barMenu().isOpen, 'menu open');
        await disable();
        same(warm, 'menu');
        await fresh();
        await click(...centre(panel().statusArea.quickSettings));
        await sleep(400);
        ok(panel().statusArea.quickSettings.menu.isOpen);
        await disable();
        closeMenu(panel().statusArea.quickSettings.menu);
        await sleep(200);
        // A menu still fading out when the stock panel is back can be allocated once more at the old edge, and the stock BoxPointer
        // then flips its _arrowSide to BOTTOM (seen on Debian 51.0 and Arch 51.1). That leftover of a closed menu is stock behaviour,
        // recomputed at the next open, so the snapshot is compared after one more open and close. A disable() that left the user's
        // side (_userArrowSide) at BOTTOM would still show: the reopened menu would open with its arrow at the bottom.
        showMenu(panel().statusArea.quickSettings.menu);
        await sleep(300);
        eq(panel().statusArea.quickSettings.menu._boxPointer._userArrowSide, 0, 'the stock side (TOP) is the menu\'s own');
        closeMenu(panel().statusArea.quickSettings.menu);
        await sleep(300);
        same(warm, 'quick settings');
        eq(Main.modalCount, 0, 'no modal grab left behind');
        await parkPointer();
    });

    // A throw during enable() or in an undo must not leave the stock panel stranded. The Shell puts a
    // failed extension in ERROR state, so these call the extension object directly.
    await test('a throw early in enable() rolls the shell back to exactly how it was', async () => {
        await fresh();
        await disable();
        const base = snapshot(), realAddChrome = Main.layoutManager.addChrome, errors = await undoErrors();
        let thrown = false;
        Main.layoutManager.addChrome = () => {
            Main.layoutManager.addChrome = realAddChrome;
            throw new Error('injected');
        };
        defer(() => (Main.layoutManager.addChrome = realAddChrome));
        try {
            ext().stateObj.enable();
        } catch (e) {
            thrown = e.message === 'injected';
        }
        ok(thrown, 'enable() rethrows the failure');
        same(base, 'after the failed enable');
        ok(panel().get_parent() === Main.layoutManager.panelBox, 'panel in the panel box');
        eq(errors, [], 'rollback itself is quiet');
        ext().stateObj.enable();   // and the extension still works afterwards
        ok(barActor().get_parent(), 'second enable() builds the bar');
        ext().stateObj.disable();
        await sleep(300);   // the stock panel reallocates
        same(base, 'after enable + disable');
    });
    await test('a throw in enable() after the Dash exists destroys the Dash too', async () => {
        await fresh();
        await disable();
        const base = snapshot(), real = global.focus_manager.add_group.bind(global.focus_manager);
        let dash;
        global.focus_manager.add_group = (a, ...rest) => {
            if (a.name !== 'panel')   // the stock Dash registers itself the same way
                return real(a, ...rest);
            global.focus_manager.add_group = real;
            dash = ourDash();
            dash.connect('destroy', () => (dash.gone = true));
            throw new Error('injected');
        };
        defer(() => (global.focus_manager.add_group = real));
        let thrown = false;
        try {
            ext().stateObj.enable();
        } catch (e) {
            thrown = e.message === 'injected';
        }
        ok(thrown && dash?.gone, `Dash destroyed by the rollback (thrown ${thrown})`);
        same(base, 'after the failed enable');
    });
    await test('a throwing undo during disable() still puts Main.panel back into panelBox', async () => {
        await fresh();
        await disable();
        const base = snapshot(), dash = Main.overview.dash, errors = await undoErrors();
        await fresh();
        defer(() => {
            delete dash.set;
            dash.set({visible: true, height: -1});
        });
        const set = dash.set;
        dash.set = function (props) {   // the undo shows the dash again; the Shell's own state-change handler hides it
            if (!props.visible)
                return set.call(this, props);
            delete dash.set;
            throw new Error('injected undo');
        };
        await disable();
        eq(errors.length, 1, `the failing undo was logged once: ${errors}`);
        ok(panel().get_parent() === Main.layoutManager.panelBox, 'panel back in the panel box');
        eq(Main.layoutManager.panelBox.get_children().indexOf(panel()), 0, 'at index 0');
        eq(panel().get_children().map(a => a.name), ['panelLeft', 'panelCenter', 'panelRight'], 'boxes back in order');
        same(base, 'after the failing undo', ['overviewDash']);   // only the failed undo's change remains
    });

    // A throw halfway through a multi-step change must be undone too (each undo is registered before its change).
    // enable() through the extension object, as above, with the throw armed; `disarm` runs right after it.
    const failedEnable = (disarm, msg = 'injected') => {
        let thrown = null;
        try {
            ext().stateObj.enable();
        } catch (e) {
            thrown = e.message;
        }
        disarm();
        eq(thrown, msg, 'enable() rethrows the failure');
    };
    await test('a throw at any step of enable() (each change registered, then not run) rolls back to the stock shell, every undo coping', async () => {
        await fresh();
        await disable();
        await sleep(300);
        const base = snapshot(), logged = await undoErrors();   // (disable() reports an undo that throws)
        let restore = () => {};
        defer(() => restore());
        const changes = (await registrations(() => (ext().stateObj.enable(), ext().stateObj.disable())))
            .filter(([, kind]) => kind === 'do').length;
        let step = 1;
        for (; ; step++) {
            restore = await failDoAt(step);
            let thrown = null;
            try {
                ext().stateObj.enable();
            } catch (e) {
                thrown = e.message;
            }
            restore();
            if (thrown === null) {   // past the last step: it enabled
                ext().stateObj.disable();
                break;
            }
            eq(thrown, 'injected', `step ${step} rethrown`);
            await sleep(200);   // the stock panel reallocates
            same(base, `after a throw at step ${step}`);
            eq(logged, [], `no undo failed after a throw at step ${step}`);
        }
        eq(step - 1, changes, 'every undoable change of every module was tried');
        await sleep(300);
        same(base, 'after the sweep');
    });
    await test('every module registers its changes through its own UndoStack, so the fault injection reaches them all', async () => {
        await fresh();
        await disable();
        const list = await registrations(() => (ext().stateObj.enable(), ext().stateObj.disable()));
        const owners = kind => [...new Set(list.filter(r => r[1] === kind).map(r => r[0]))].sort();
        eq(owners('do'), ['AutoHide', 'Bar', 'Clock', 'ClockBubble', 'Colors', 'EdgeResize', 'OverflowTray', 'OverviewDashHider',
            'OwnDash', 'QuickSettingsTweaks', 'SettingsMenu', 'StatusAreaTweaks']);
        eq(owners('add'), ['AutoHide', 'Bar', 'Clock', 'ClockBubble', 'Colors', 'DashPatches', 'OverflowTray']);
        ok(list.length >= 65, `registrations: ${list.length}`);
    });
    await test('disable() undoes in the order the Shell needs: boxes, panel, tracking, bar last; the settings handler before the menu', async () => {
        await fresh();
        const lm = Main.layoutManager, B = bar(), events = [], restores = [];
        let recording = false;
        const note = tag => recording && events.push(tag);
        const wrap = (object, name, tag, when = () => true) => {
            const real = object[name], own = Object.hasOwn(object, name);
            object[name] = function (...args) {
                if (when(...args))
                    note(tag);
                return real.apply(this, args);
            };
            restores.push(() => (own ? (object[name] = real) : delete object[name]));
        };
        defer(() => restores.forEach(restore => restore()));
        const classes = {};
        for (const [file, names] of Object.entries({autoHide: ['AutoHide'], clock: ['Clock'], colors: ['Colors'],
            dash: ['OwnDash', 'OverviewDashHider'], dashPatches: ['DashPatches'], edgeResize: ['EdgeResize'],
            overflowTray: ['OverflowTray'], clockBubble: ['ClockBubble'], quickSettingsTweaks: ['QuickSettingsTweaks'],
            settingsMenu: ['SettingsMenu'], statusAreaTweaks: ['StatusAreaTweaks'], bar: ['Bar']})) {
            const mod = await shellModule(`shell/${file}.js`);
            names.forEach(name => (classes[name] = mod[name]));
        }
        for (const name of Object.keys(classes))
            if (name !== 'Bar')
                wrap(classes[name].prototype, 'destroy', `${name}.destroy`);
        wrap(classes.Bar.prototype, '_setOrientation', 'orientation(false)', vertical => !vertical);
        wrap(classes.EdgeResize.prototype, 'endDrag', 'endDrag');
        wrap(classes.StatusAreaTweaks.prototype, 'setPopupSides', 'popupSides(top)', side => side === St.Side.TOP);
        for (const [object, tag] of [[B._settings, 'settings'], [global.stage, 'stage'], [lm, 'layoutManager'],
            [global.display, 'display']])
            wrap(object, 'disconnectObject', `${tag} handlers off`, owner => owner === B);
        wrap(lm, 'trackChrome', 'panelBox tracked', (actor, flags) => actor === lm.panelBox && flags.affectsStruts);
        wrap(lm.panelBox, 'insert_child_at_index', 'panel back in panelBox', actor => actor === panel());
        wrap(panel(), 'insert_child_at_index', 'boxes back in panel', actor => B._boxes.includes(actor));
        B.actor.connect('destroy', () => note('bar destroyed'));
        // The hider puts the overview's dash back only after its handler for other extensions' changes is gone.
        wrap(Main.extensionManager, 'disconnectObject', 'extension handler off', owner => owner === B._hider);
        wrap(Main.overview.dash, 'set', 'overview dash shown', props => props.visible === true);
        recording = true;
        await disable();
        recording = false;
        const at = tag => {
            ok(events.includes(tag), `${tag} happened: ${events}`);
            return events.indexOf(tag);
        };
        const before = (a, b) => ok(at(a) < at(b), `${a} before ${b}: ${events}`);
        // The final group first, with every handler still connected.
        const group = ['endDrag', 'OverflowTray.destroy', 'ClockBubble.destroy', 'orientation(false)', 'popupSides(top)'];
        group.slice(1).forEach((tag, i) => before(group[i], tag));
        for (const tag of ['settings handlers off', 'stage handlers off', 'layoutManager handlers off', 'QuickSettingsTweaks.destroy',
            'Clock.destroy', 'StatusAreaTweaks.destroy', 'EdgeResize.destroy'])
            before('popupSides(top)', tag);
        before('orientation(false)', 'Clock.destroy');   // the clock's stock text and wrapping go back after the last fit
        before('orientation(false)', 'Colors.destroy');   // the last paint, then the colors are taken out
        // The menu and the colors after the handlers that could reach them; the hide timer after everything that arms it.
        before('settings handlers off', 'SettingsMenu.destroy');
        before('stage handlers off', 'AutoHide.destroy');
        before('layoutManager handlers off', 'AutoHide.destroy');
        before('OverflowTray.destroy', 'AutoHide.destroy');
        before('SettingsMenu.destroy', 'Colors.destroy');
        before('Colors.destroy', 'AutoHide.destroy');
        before('AutoHide.destroy', 'DashPatches.destroy');
        // The dash is patched and used until the boxes are back; the bar goes last.
        before('DashPatches.destroy', 'OverviewDashHider.destroy');
        before('extension handler off', 'overview dash shown');
        before('OverviewDashHider.destroy', 'boxes back in panel');
        before('boxes back in panel', 'panel back in panelBox');
        before('panel back in panelBox', 'panelBox tracked');
        before('panelBox tracked', 'OwnDash.destroy');
        before('OwnDash.destroy', 'bar destroyed');
    });
    await test('a throw right after any registration (a change that ran, or an undo added) rolls back to the stock shell', async () => {
        await fresh();
        await disable();
        await sleep(300);
        const base = snapshot(), logged = await undoErrors();
        let restore = () => {};
        defer(() => restore());
        const total = (await registrations(() => (ext().stateObj.enable(), ext().stateObj.disable()))).length;
        for (let step = 1; step <= total; step++) {
            restore = await failRegistrationAt(step);
            let thrown = null;
            try {
                ext().stateObj.enable();
            } catch (e) {
                thrown = e.message;
            }
            restore();
            eq(thrown, 'injected', `registration ${step} of ${total} rethrown`);
            eq(ext().stateObj._bar, null, `nothing kept after ${step}`);
            await sleep(150);
            same(base, `after a throw after registration ${step}`);
            eq(logged, [], `no undo failed after registration ${step}`);
        }
    });
    await test('an undo that throws (after its work) at any registration leaves every other undo run and the stock shell back', async () => {
        await fresh();
        await disable();
        await sleep(300);
        const base = snapshot(), logged = await undoErrors();
        let stop = () => {};
        defer(() => stop());
        const probe = await throwingUndos(-1);   // none throws: counts the undos
        ext().stateObj.enable();
        const total = probe.total();
        ext().stateObj.disable();
        probe.restore();
        ok(total >= 65, `undos: ${total}`);
        for (let which = 1; which <= total; which++) {
            const hook = await throwingUndos(which);
            stop = hook.restore;
            ext().stateObj.enable();
            const built = hook.total();
            ext().stateObj.disable();
            hook.restore();
            eq(hook.calls.n, built, `every undo was called when undo ${which} threw`);
            eq(logged.length, 1, `exactly the failing undo ${which} is reported`);
            logged.length = 0;
            await sleep(150);
            same(base, `after undo ${which} threw`);
        }
    });
    await test('a throw inside the constructor of the tray or the clock bubble, after its popup exists, leaves no trace', async () => {
        const {OverflowTray} = await widgets(), menu = panel().statusArea.dateMenu.menu, sweep = OverflowTray.prototype._sweep;
        for (const [name, arm, disarm] of [
            ['tray', () => (OverflowTray.prototype._sweep = () => {
                throw new Error('injected');
            }), () => (OverflowTray.prototype._sweep = sweep)],
            ['clock bubble', () => (menu.connectObject = () => {
                throw new Error('injected');
            }), () => delete menu.connectObject]]) {
            await fresh();
            await disable();
            await sleep(300);
            const base = snapshot(), handlers = liveHandlers(...watched());
            arm();
            defer(disarm);
            failedEnable(disarm);
            await sleep(300);
            same(base, `after a throw in the ${name}'s constructor`);
            eq(liveHandlers(...watched()), handlers, `no handler left by the ${name}`);
        }
    });
    await test('the tray or the bubble switched on at run time, with a constructor that throws halfway, leaves nothing and works the next time', async () => {
        const {OverflowTray} = await widgets(), sweep = OverflowTray.prototype._sweep;
        for (const [key, name, arm, disarm] of [
            ['overflow-tray', '_tray', () => (OverflowTray.prototype._sweep = () => {
                throw new Error('injected');
            }), () => (OverflowTray.prototype._sweep = sweep)],
            ['clock-bubble', '_bubble', () => (panel().statusArea.dateMenu.menu.connectObject = () => {
                throw new Error('injected');
            }), () => delete panel().statusArea.dateMenu.menu.connectObject]]) {
            await fresh({'auto-hide': true, [key]: false});
            await sleep(300);
            // Only what the tray and the bubble touch. (Not snapshot(): the bar is on, so its own geometry moves, and the
            // stock panel, off the stage now, cannot be measured: St logs an error.)
            const traces = () => ({
                boxKids: boxes().map(box => box.get_children().map(child => child.name || child.constructor.name)),
                uiKids: Main.uiGroup.get_n_children(), tracked: Main.layoutManager._trackedActors.length,
                arrows: Object.entries(panel().statusArea).map(([role, area]) => [role, area.menu?._boxPointer?._arrowSide]),
            });
            const base = traces(), handlers = liveHandlers(...watched()), real = settings().get_boolean;
            // The setting is read as on only inside this test's own _apply() calls: a throw in the 'changed' handler
            // would be logged as an error.
            settings().get_boolean = k => k === key || real.call(settings(), k);
            defer(() => delete settings().get_boolean);
            defer(disarm);
            arm();
            let thrown = null;
            try {
                bar()._apply();
            } catch (e) {
                thrown = e.message;
            }
            disarm();
            eq(thrown, 'injected', `${key}: _apply() rethrows the failure`);
            eq(bar()[name], null, `${key}: the field stays null`);
            eq(traces(), base, `${key}: no button, popup or indicator moved after the throw`);
            eq(liveHandlers(...watched()), handlers, `${key}: no handler left`);
            await parkPointer();
            bar()._autoHide.schedule();
            await sleep(1000);
            ok(slidOut(), `${key}: auto-hide still hides the bar`);
            bar()._apply();
            ok(bar()[name], `${key}: switched on again, it is made`);
            delete settings().get_boolean;
            bar()._apply();
            eq(bar()[name], null, `${key}: switched off, it is gone`);
            await sleep(300);
            eq(traces(), base, `${key}: after switching on and off`);
            eq(liveHandlers(...watched()), handlers, `${key}: no handler left after switching on and off`);
        }
    });
    await test('a throw halfway through the dash patches (its 2nd override) leaves no stock method patched', async () => {
        await fresh();
        await disable();
        const base = snapshot(), real = InjectionManager.prototype.overrideMethod, popupMenu = DashIcon.prototype.popupMenu;
        let n = 0;
        InjectionManager.prototype.overrideMethod = function (...a) {
            if (++n === 2)
                throw new Error('injected');
            return real.apply(this, a);
        };
        defer(() => (InjectionManager.prototype.overrideMethod = real));
        failedEnable(() => (InjectionManager.prototype.overrideMethod = real));
        ok(DashIcon.prototype.popupMenu === popupMenu, 'DashIcon.popupMenu is the stock method again');
        await sleep(300);   // the stock panel reallocates
        same(base, 'after the failed enable');
        await fresh();
        await disable();
        same(base, 'after a later enable + disable');
    });
    await test('a throw at the end of _apply() (ClockBubble) gives the hot corners their stock barrier back', async () => {
        const ifs = Main.layoutManager._interfaceSettings;
        ifs.set_boolean('enable-hot-corners', true);
        defer(() => ifs.reset('enable-hot-corners'));
        await fresh({thickness: 64, position: 'left'});   // vertical: the indicators' alignment and the clock text are changed too
        await disable();
        await sleep(300);
        const base = snapshot(), clock = panel().statusArea.dateMenu._clockDisplay;
        ok(base.corners[0]?.[0] > 0 && base.corners[0][0] !== 64, `a stock corner barrier: ${base.corners}`);
        clock.bind_property = () => {
            throw new Error('injected');   // the ClockBubble constructor, the last step of _apply()
        };
        defer(() => delete clock.bind_property);
        failedEnable(() => delete clock.bind_property);
        await sleep(300);
        same(base, 'after the failed enable');
    });
    await test('disable() mid item drag leaves no DND drag monitor on the destroyed dash (dragged from our bar, or anywhere)', async () => {
        setFavorites(4);
        defer(() => setFavorites());
        const dead = new Set(), orig = Dash.prototype._onItemDragMotion;
        let deadCalls = 0;
        Dash.prototype._onItemDragMotion = function (...a) {   // the monitor binds it at drag begin: count calls on dead dashes
            deadCalls += dead.has(this) ? 1 : 0;
            return orig.apply(this, a);
        };
        defer(() => (Dash.prototype._onItemDragMotion = orig));
        const release = () => button(Clutter.BUTTON_PRIMARY, false);
        defer(release);
        const drag = async (n, wait = false) => {   // drag the first favourite toward the 4th, n of 12 steps
            const [sx, sy] = centre(dashIcons()[0]), [tx, ty] = centre(dashIcons()[3]);
            await move(sx, sy, 100);
            await button(Clutter.BUTTON_PRIMARY, true, 100);
            for (let i = 1; i <= n; i++)
                await move(sx + (tx - sx) * i / 12, sy - 30 * Math.min(i, 6) / 6, 60);
            if (wait)
                await sleep(300);
        };
        let E = await fresh();
        ourDash().connect('destroy', d => dead.add(d));
        await drag(6);
        ok(Main.overview._inItemDrag, 'item drag running');
        await disable();
        await move(700, H - 200, 100);
        await release();
        await sleep(1200);
        eq([Main.modalCount, Main.overview._inItemDrag], [0, false], 'no modal, overview drag over');
        // A drag that started elsewhere (an app-grid icon): the overview tells every Dash.
        E = await fresh();
        ourDash().connect('destroy', d => dead.add(d));
        const src = {};
        Main.overview.beginItemDrag(src);
        await disable();
        Main.overview.endItemDrag(src);
        await fresh();
        await drag(12, true);
        await release();
        await sleep(1200);
        await disable();
        eq(deadCalls, 0, 'drag-motion calls on destroyed dashes');
    });
    await test('after enable + disable DashIcon.prototype has no own popupMenu: another extension\'s AppIcon patch still reaches it', async () => {
        await fresh();
        await disable();
        const real = AppIcon.prototype.popupMenu, patched = function (...a) {
            return real.apply(this, a);
        };
        AppIcon.prototype.popupMenu = patched;   // what another extension's InjectionManager does
        defer(() => (AppIcon.prototype.popupMenu = real));
        ok(DashIcon.prototype.popupMenu === patched, 'the AppIcon patch reaches DashIcon');
    });
    await test('quick-settings indicators coming and going while enabled do not grow the undo list', async () => {
        await fresh();
        const n0 = undoSize();
        for (let i = 0; i < 200; i++) {
            const ind = new QuickSettings.SystemIndicator();
            ind._addIndicator().icon_name = 'dialog-information-symbolic';
            panel().statusArea.quickSettings.addExternalIndicator(ind);
            ind.destroy();
        }
        ok(undoSize() - n0 < 10, `undo entries grew by ${undoSize() - n0}`);
        await disable();
    });
    // Another extension destroys the stock Activities button while One Bar runs.
    await test('Activities destroyed while enabled: settings changes and disable() still restore the stock boxes, clock and menus', async () => {
        await fresh({position: 'left'});
        await disable();
        const base = snapshot(), errors = await undoErrors();
        await fresh({position: 'left'});
        panel().statusArea.activities.destroy();
        defer(async () => {   // the Panel builds a new Activities button when it is missing
            panel()._updatePanel();
            await sleep(300);
        });
        settings().set_int('thickness', 56);   // _apply() -> _setOrientation()
        await sleep(300);
        await disable();
        await sleep(300);
        eq(errors, [], 'no failing undo');
        same(base, 'with Activities gone', ['boxKids', 'arrows', 'aligns']);
        eq(snapshot().boxKids.slice(1), base.boxKids.slice(1), 'centre and right boxes');
        eq(snapshot().arrows, base.arrows.filter(([k]) => k !== 'activities'), 'stock menu arrows');
        eq(snapshot().aligns, base.aligns.filter(([k]) => k !== 'activities'), 'indicator alignments');
    });
    await test('disable() with the system indicator not yet in the quick-settings box does not reorder it', async () => {
        await fresh();
        await disable();
        const qs = panel().statusArea.quickSettings, sys = qs._system, box = qs._indicators, real = box.set_child_above_sibling;
        const stray = [];   // calls Clutter rejects with a CRITICAL: a child that is not in the box
        box.set_child_above_sibling = (child, sibling) => (child.get_parent() === box || stray.push(child), real.call(box, child, sibling));
        box.remove_child(sys);   // as at login: created, not yet added
        defer(() => (delete box.set_child_above_sibling, sys.get_parent() || box.add_child(sys)));
        await enable();
        await disable();
        eq(stray.length, 0, 'nothing outside the box was reordered');
    });
    // Main.layoutManager's record of the stock panel's box: exactly one, with the stock flags (it moves to the end of the list).
    const panelBoxTracking = () => Main.layoutManager._trackedActors.filter(d => d.actor === Main.layoutManager.panelBox)
        .map(({actor, ...flags}) => flags);
    await test('panelBox is tracked exactly as stock after disable(), also after a throw before, inside or after its change', async () => {
        const lm = Main.layoutManager;
        lm._interfaceSettings.set_boolean('enable-hot-corners', true);
        defer(() => lm._interfaceSettings.reset('enable-hot-corners'));
        await fresh();
        await disable();
        await sleep(300);
        const stock = panelBoxTracking(), base = snapshot(), realTrack = lm.trackChrome;
        eq(stock.map(f => [f.affectsStruts, f.trackFullscreen]), [[true, true]], 'one record, stock flags');
        let restore = () => {};
        defer(() => (restore(), (lm.trackChrome = realTrack), lm.panelBox.set_height(-1)));
        // Which undoable change (in order) is the panelBox's: the one whose code names `track`.
        let step = 0, n = 0;
        restore = await patchUndoDo((register, change, undo) => {
            n++;
            if (String(change).includes('_trackPanelBox(false)'))
                step = n;
            return register(change, undo);
        });
        ext().stateObj.enable();
        restore();
        eq(panelBoxTracking().map(f => f.affectsStruts), [false], 'on: no strut');
        ext().stateObj.disable();
        eq(panelBoxTracking(), stock, 'after a plain disable');
        for (const where of ['before', 'inside', 'after']) {
            if (where === 'inside')   // untracked, then the tracking throws
                lm.trackChrome = () => {
                    lm.trackChrome = realTrack;
                    throw new Error('injected');
                };
            else
                restore = await failDoAt(step + (where === 'before' ? -1 : 1));
            failedEnable(() => (restore(), (lm.trackChrome = realTrack)));
            await sleep(200);
            eq(panelBoxTracking(), stock, `after a throw ${where} the change`);
            same(base, `after a throw ${where} the change`);
        }
        for (let i = 0; i < 5; i++) {
            await fresh({position: POSITIONS[i % 4]});
            await disable();
        }
        eq(panelBoxTracking(), stock, 'after five cycles');
        // The stock handlers still follow panelBox: a taller box moves the strut, the corners' barriers and the right panel barrier.
        lm.panelBox.set_height(40);
        await sleep(300);
        eq([lm.getWorkAreaForMonitor(0).y, lm._rightPanelBarrier?.y2, lm.hotCorners[0]._verticalBarrier.y2], [40, 40, 40], 'follows panelBox');
    });
    await test('disabled in the frame its menu opens: the menu and its grab are gone, nothing is logged (run.sh fails on a logged error)', async () => {
        await fresh();
        await disable();
        const base = snapshot();
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            barMenu().open();
            await disable();
            await sleep(400);
            same(base, pos);
        }
    });
    // Last: on the old code it destroys the stock left box (the Shell would need a restart).
    await test('a throw halfway through moving the panel boxes into the bar leaves the stock boxes alive in the panel', async () => {
        await fresh();
        await disable();
        const base = snapshot(), desc = Object.getOwnPropertyDescriptor(Dash.prototype, '_showAppsIcon');
        // A renamed private: our Dash's _showAppsIcon reads undefined in enable() itself (the 2nd of the five actors moved).
        Object.defineProperty(Dash.prototype, '_showAppsIcon', {configurable: true,
            get() {
                return new Error().stack.includes('_moveBoxesIn') ? undefined : this._libShowApps;
            },
            set(v) {
                this._libShowApps = v;
            }});
        const restore = () => (desc ? Object.defineProperty(Dash.prototype, '_showAppsIcon', desc) : delete Dash.prototype._showAppsIcon);
        defer(restore);
        let thrown = false;
        try {
            ext().stateObj.enable();
        } catch {
            thrown = true;
        }
        restore();
        ok(thrown, 'enable() failed as arranged');
        await sleep(300);
        same(base, 'after the failed enable');
        ok(panel().statusArea.activities?.container.get_parent() === panel()._leftBox, 'Activities in the stock left box');
    });

    // ------------------------------------------------------------------ what disable() leaves, and late callbacks
    // Objects, functions and timer ids still reachable from the extension object (EGO: nothing may be kept after disable()).
    const kept = e => Object.keys(e).filter(k => k !== 'metadata' &&
        (e[k] !== null && ['object', 'function'].includes(typeof e[k]) || /timer|source/i.test(k) && e[k]));
    // The actors that can carry a marker property of ours: each indicator's first child, the workspace dots and the dash's dots.
    const markable = () => [...Object.values(panel().statusArea).map(a => a?.get_first_child?.()),
        ...(panel().statusArea.activities?.get_first_child()?.get_children().map(a => a?._dot) ?? []),
        ...(ourDash()?._box.get_children().map(c => c.child?._dot) ?? [])].filter(Boolean);
    const marked = () => markable().filter(a => Object.keys(a).some(k => k.startsWith('_oneBar')));

    await test('disable() twice, or at once after a failed enable(), is harmless and keeps nothing; the next enable() works', async () => {
        const base = (await fresh(), await disable(), snapshot()), errors = await undoErrors();
        const E = ext().stateObj;
        E.disable();   // not enabled
        for (const arm of [false, true]) {
            let real;
            if (arm) {   // enable() fails at the Dash, deep inside
                real = Main.layoutManager.trackChrome;
                Main.layoutManager.trackChrome = () => {
                    Main.layoutManager.trackChrome = real;
                    throw new Error('injected');
                };
                defer(() => (Main.layoutManager.trackChrome = real));
                failedEnable(() => (Main.layoutManager.trackChrome = real));
            } else {
                E.enable();
            }
            E.disable();
            E.disable();
            eq(kept(E), [], `kept after disable() twice (failed enable: ${arm})`);
            await sleep(300);
            same(base, `after disable() twice (failed enable: ${arm})`);
        }
        await fresh({position: 'right'});
        ok(barActor().get_parent(), 'enable() after all that builds the bar');
        await disable();
        eq(errors, [], 'nothing failed');
    });

    await test('the extension keeps nothing after a throw at any step of enable() either', async () => {
        await fresh();
        await disable();
        const E = ext().stateObj;
        let restore = () => {};
        defer(() => restore());
        const left = [];
        for (let step = 1; step < 60; step++) {
            restore = await failDoAt(step);
            let thrown = false;
            try {
                E.enable();
            } catch {
                thrown = true;
            }
            restore();
            if (!thrown) {
                E.disable();
                break;
            }
            kept(E).length && left.push(`${step}: ${kept(E)}`);
            E.disable();   // a second one after the rollback
        }
        eq(left, [], 'fields still set after a failed enable()');
    });

    await test('a color picker answering after disable(), or after a newer one, changes no setting and logs nothing', async () => {
        await fresh({'text-color': ''});
        const errors = await undoErrors(), realNew = Gio.Subprocess.new, answers = [];
        const key = () => settings().get_string('text-color');
        Gio.Subprocess.new = () => ({force_exit() {}, communicate_utf8_async(_a, _b, cb) {
            answers.push(() => cb(this, null));
        }, communicate_utf8_finish: () => [true, '#00ff00', '']});
        defer(() => (Gio.Subprocess.new = realNew));
        const s = settings();
        pickColor('text-color', 'T');
        pickColor('text-color', 'T');   // the first is replaced
        answers[0]();
        eq(key(), '', 'a replaced picker is dropped');
        answers[1]();
        eq(key(), 'rgba(0,255,0,1)', 'the current one is taken');
        s.set_string('text-color', '');
        pickColor('text-color', 'T');
        await disable();
        answers[2]();
        eq(s.get_string('text-color'), '', 'a picker answering after disable() writes nothing');
        eq(errors, [], 'and logs nothing');
        s.reset('text-color');
    });

    await test('disable() during the slide animation, with a hide timer and a tray sweep pending, leaves no late error', async () => {
        const errors = await undoErrors();
        for (const pos of ['bottom', 'left']) {
            const E = await fresh({position: pos, 'auto-hide': true});
            await sleep(1000);
            await move(...sliver(pos), 60);   // the bar slides in
            await parkPointer(30);   // and the hide timer starts
            const extra = addFake('right');   // the tray's idle sweep is queued
            const hand = overflowTray(), autoHide = bar()._autoHide;
            await disable();
            extra.destroy();
            await sleep(1200);   // the 200 ms animation and the 600 ms timer
            ok(!hand._sweepSource && !autoHide._hideTimer, 'no source id is kept');
            eq(kept(E), [], `kept at ${pos}`);
        }
        eq(errors, [], 'no late callback failed');
    });

    await test('markers: removed when the text color is reset or the position changes, and a foreign style or alignment stays', async () => {
        await fresh({position: 'left', 'text-color': '#ff0000'});
        const E = inst();
        await sleep(300);
        const centred = marked().find(a => a._oneBarCentred);
        ok(centred, 'a vertical bar centres some indicator');
        const dots = () => [...panel().statusArea.activities.get_first_child().get_children()].map(a => a._dot).filter(Boolean);
        const dot = dots()[0], plainStyle = dot.style.replace(dot._oneBarStyle, '');
        dot.style = `${dot.style}border: 1px solid blue;`;   // another extension adds to it
        const foreign = dot.style.replace(dot._oneBarStyle, '');
        settings().set_string('text-color', '');   // reset: our part of the dot's style goes, the marker with it
        await sleep(300);
        ok(!('_oneBarStyle' in dot), 'no style marker on a dot after the reset');
        eq(dot.style, foreign, 'the foreign style stays');
        settings().set_string('text-color', '#00ff00');
        await sleep(300);
        ok(dot._oneBarStyle && dot.style.includes('border: 1px solid blue;'), 'the color is back, in front of the foreign style');
        // Another extension aligns the centred child itself: it stays so in the bar going horizontal and vertical again.
        const own = Clutter.ActorAlign.START;
        centred.x_align = own;
        defer(() => (centred.x_align = Clutter.ActorAlign.FILL));
        for (const pos of ['bottom', 'top', 'right', 'left', 'bottom'])
            settings().set_string('position', pos), await sleep(300), eq(centred.x_align, own, `foreign alignment at ${pos}`);
        ok(!('_oneBarCentred' in centred), 'no centring marker in a horizontal bar');
        settings().set_string('position', 'left');
        await sleep(300);
        await disable();
        eq(marked().length, 0, 'no marker after disable()');
        ok(!('_oneBarStyle' in dot) && dot.style === foreign, `the dot keeps the foreign style only: ${dot.style} (was ${plainStyle})`);
        eq(centred.x_align, own, 'the foreign alignment is still there');
        await enable();
        await sleep(300);
        ok(marked().length > 0 && E === inst(), 'markers are set again by the next enable()');
        await disable();
        eq(marked().length, 0, 'and gone again');
    });
    await test('disable() in the middle of a slider drag stores the thickness it reached, the menu open or not', async () => {
        for (const menuOpen of [false, true]) {
            await fresh({thickness: 40});
            const thickness = bar()._thickness;
            if (menuOpen)
                barMenu().open();
            thickness.begin();
            thickness.setLive(90);
            eq([prefs().get_int('thickness'), thickness.isLive], [40, true], 'live, not stored yet');
            await disable();
            eq(prefs().get_int('thickness'), 90, `stored (menu open: ${menuOpen})`);
            ok(!thickness.isLive, 'the drag is over');
        }
    });
    await test('a quick-settings system indicator that arrives while enabled is hooked once and goes back last on disable()', async () => {
        await fresh();
        await disable();
        await sleep(300);
        const qs = panel().statusArea.quickSettings, sys = qs._system, box = qs._indicators;
        const order = () => box.get_children().map(c => c === sys ? 'system' : c.constructor.name);
        const stock = order(), base = snapshot();
        box.remove_child(sys);   // as at login: created, not yet added
        defer(() => sys.get_parent() || box.add_child(sys));
        await enable();
        const undo0 = undoSize();
        box.add_child(sys);
        await sleep(200);
        ok(undoSize() - undo0 <= 4, `hooked once: ${undoSize() - undo0} undos`);
        const power = box.get_children().filter(c => c.icon_name === 'system-shutdown-symbolic')[0];
        ok(power, 'our power icon is there');
        const last = box.get_children().filter(c => c.visible).at(-1);
        ok(last === power || last === sys, 'the power glyph or the system indicator ends the group');
        await disable();
        await sleep(300);
        eq(order(), stock, 'the stock order is back');
        same(base, 'after the late indicator');
    });
    await test('enable, change settings, disable, enable with other settings: nothing of the first build is left', async () => {
        await fresh();
        await disable();
        await sleep(300);
        const base = snapshot(), errors = await undoErrors();
        for (const over of [{position: 'left', 'overflow-tray': false}, {position: 'top', 'clock-bubble': false, 'auto-hide': true},
            {position: 'right', 'overflow-tray': false, 'clock-bubble': false}, {position: 'bottom', thickness: 128}]) {
            await fresh(over);
            const E = bar();
            settings().set_string('position', over.position === 'left' ? 'bottom' : 'left');
            settings().set_boolean('overflow-tray', true);
            await sleep(300);
            await disable();
            await sleep(200);
            same(base, `after ${JSON.stringify(over)}`);
            eq(Object.keys(E).filter(k => E[k] !== null), [], 'the destroyed bar keeps nothing');
        }
        eq(errors, [], 'nothing failed');
    });
});
