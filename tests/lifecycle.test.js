// Lifecycle: enable/disable cycles in every position leave no trace (chrome, signal handlers, GLib
// sources, panel state); disable() in the middle of interactions restores the stock panel; a failed
// enable() or a failing undo still brings the stock panel back.
import Clutter from 'gi://Clutter';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {AppIcon} from 'resource:///org/gnome/shell/ui/appDisplay.js';
import {Dash, DashIcon} from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {harness, closeMenu, showMenu, test, ok, eq, defer, ext, fresh, enable, disable, inst, sleep, move, button, click, rclick,
    parkPointer, centre, snapshot, same, addFake, barBackground, sliver, resizeStrip, trackSources,
    liveHandlers, liveSources, panel, POSITIONS, H, dashIcons, setFavorites, settings, widgets} from './lib.js';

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
        ok(inst()._tray && inst()._bubble);
        await move(...centre(panel().statusArea.dateMenu), 100);
        await sleep(2300);
        inst()._tray._toggle();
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
            const E = await fresh({position: pos, 'auto-hide': true});
            await sleep(1000);
            ok(E._slidOut, `hidden at ${pos}`);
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
        const E = await fresh();
        await move(...resizeStrip('bottom'), 120);
        await button(Clutter.BUTTON_PRIMARY, true);
        await move(300, H - 90, 100);
        ok(E._dragCover, 'dragging');
        await disable();
        eq(global.stage.cursor_type, Clutter.CursorType.INHERIT, 'cursor reset');
        await button(Clutter.BUTTON_PRIMARY, false);
        await move(500, 500, 100);
        same(warm, '');
    });
    await test('disable with the tray popup open puts the indicator back in the stock right box', async () => {
        const E = await fresh();
        await sleep(300);
        eq(E._tray._button.visible, true, 'tray holds the fake indicator');
        await click(...centre(E._tray._button));
        await sleep(400);
        ok(E._tray.isOpen);
        await disable();
        eq(fake.container.get_parent(), panel()._rightBox);
        same(warm, '');
    });
    await test('disable with the clock bubble, our menu or a stock indicator menu open', async () => {
        let E = await fresh();
        await move(...centre(panel().statusArea.dateMenu), 2500);
        ok(E._bubble._popup.visible, 'bubble open');
        await disable();
        same(warm, 'bubble');
        E = await fresh();
        await rclick(...barBackground());
        ok(E._menu.isOpen, 'menu open');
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
    const captureErrors = () => {
        const errors = [], real = globalThis.logError;
        globalThis.logError = (e, msg) => errors.push(`${msg ?? ''} ${e.message}`);
        defer(() => (globalThis.logError = real));
        return errors;
    };
    await test('a throw early in enable() rolls the shell back to exactly how it was', async () => {
        await fresh();
        await disable();
        const base = snapshot(), realAddChrome = Main.layoutManager.addChrome, errors = captureErrors();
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
        ok(inst()._bar.get_parent(), 'second enable() builds the bar');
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
            dash = ext().stateObj._dash;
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
        const base = snapshot(), dash = Main.overview.dash, errors = captureErrors();
        await fresh();
        defer(() => {
            delete dash.set;
            dash.set({visible: true, height: -1});
        });
        dash.set = () => {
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
        const base = snapshot(), proto = Object.getPrototypeOf(ext().stateObj), realDo = proto._do, realLog = globalThis.logError;
        const logged = [];
        globalThis.logError = (e, ...a) => (logged.push(String(e)), realLog(e, ...a));   // disable() logs an undo that throws
        defer(() => ((proto._do = realDo), (globalThis.logError = realLog)));
        let step = 1;
        for (; ; step++) {
            let n = 0;
            proto._do = function (change, undo) {
                if (++n !== step)
                    return realDo.call(this, change, undo);
                this._undo.push(undo);
                throw new Error('injected');
            };
            let thrown = null;
            try {
                ext().stateObj.enable();
            } catch (e) {
                thrown = e.message;
            }
            proto._do = realDo;
            if (thrown === null) {   // past the last step: it enabled
                ext().stateObj.disable();
                break;
            }
            eq(thrown, 'injected', `step ${step} rethrown`);
            await sleep(200);   // the stock panel reallocates
            same(base, `after a throw at step ${step}`);
            eq(logged, [], `no undo failed after a throw at step ${step}`);
        }
        ok(step > 30, `every step was tried (${step - 1})`);
        await sleep(300);
        same(base, 'after the sweep');
    });
    await test('a throw inside the build() of the tray or the clock bubble, after its popup exists, leaves no trace', async () => {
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
            same(base, `after a throw in the ${name}'s build()`);
            eq(liveHandlers(...watched()), handlers, `no handler left by the ${name}`);
        }
    });
    await test('a throw halfway through _patchDash (its 2nd override) leaves no stock method patched', async () => {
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
        E._dash.connect('destroy', d => dead.add(d));
        await drag(6);
        ok(Main.overview._inItemDrag, 'item drag running');
        await disable();
        await move(700, H - 200, 100);
        await release();
        await sleep(1200);
        eq([Main.modalCount, Main.overview._inItemDrag], [0, false], 'no modal, overview drag over');
        // A drag that started elsewhere (an app-grid icon): the overview tells every Dash.
        E = await fresh();
        E._dash.connect('destroy', d => dead.add(d));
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
        const E = await fresh(), n0 = E._undo.length;
        for (let i = 0; i < 200; i++) {
            const ind = new QuickSettings.SystemIndicator();
            ind._addIndicator().icon_name = 'dialog-information-symbolic';
            panel().statusArea.quickSettings.addExternalIndicator(ind);
            ind.destroy();
        }
        ok(E._undo.length - n0 < 10, `undo entries grew by ${E._undo.length - n0}`);
        await disable();
    });
    // Another extension destroys the stock Activities button while One Bar runs.
    await test('Activities destroyed while enabled: settings changes and disable() still restore the stock boxes, clock and menus', async () => {
        await fresh({position: 'left'});
        await disable();
        const base = snapshot(), errors = captureErrors();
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
        const stock = panelBoxTracking(), base = snapshot(), proto = Object.getPrototypeOf(ext().stateObj), realDo = proto._do, realTrack = lm.trackChrome;
        eq(stock.map(f => [f.affectsStruts, f.trackFullscreen]), [[true, true]], 'one record, stock flags');
        defer(() => ((proto._do = realDo), (lm.trackChrome = realTrack), lm.panelBox.set_height(-1)));
        // Which _do (in order) is the panelBox's: the one whose code names `track`.
        let step = 0, n = 0;
        proto._do = function (change, undo) {
            String(change).includes('track(') && (step = n + 1);
            n++;
            return realDo.call(this, change, undo);
        };
        ext().stateObj.enable();
        proto._do = realDo;
        eq(panelBoxTracking().map(f => f.affectsStruts), [false], 'on: no strut');
        ext().stateObj.disable();
        eq(panelBoxTracking(), stock, 'after a plain disable');
        for (const where of ['before', 'inside', 'after']) {
            let m = 0;
            proto._do = function (change, undo) {
                if (++m !== step + (where === 'before' ? -1 : 1))
                    return realDo.call(this, change, undo);
                this._undo.push(undo);
                throw new Error('injected');
            };
            if (where === 'inside') {   // untracked, then the tracking throws
                proto._do = realDo;
                lm.trackChrome = () => {
                    lm.trackChrome = realTrack;
                    throw new Error('injected');
                };
            }
            failedEnable(() => ((proto._do = realDo), (lm.trackChrome = realTrack)));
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
            const E = await fresh({position: pos});
            E._menu.open();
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
                return new Error().stack.split('\n')[1].startsWith('enable') ? undefined : this._libShowApps;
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
});
