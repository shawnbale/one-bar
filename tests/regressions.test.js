// Regression tests for specific fixes: dash overflow, the overview's stock dash, Ctrl+Alt+Tab target,
// centre-box popups, scale-factor changes, failed enable().
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';

import {
    harness, test, ok, eq, near, defer, UUID, ext, expected, workArea, fresh, disable, inst, settings, setFavorites, sleep,
    rect, side, snapshot, same, uiScale, addFake, panel, span, isVertical, W, H, POSITIONS, setPrefs, move, button, centre,
    dashIcons, enable, visiblePx, clientWindow, fullscreen, resizeStrip, pointAt, prefs, setPref, clock, label, lines,
    clearOfTick, barActor, ourDash, overflowTray, dragCover, slidOut, logicalThickness, applySettings
} from './lib.js';

const P = panel;
const overlap = (a, b) => a[0] < b[0] + b[2] - 1 && b[0] < a[0] + a[2] - 1 && a[1] < b[1] + b[3] - 1 && b[1] < a[1] + a[3] - 1;

// The overview's dash rebuilds its icons (and their labels in uiGroup) when shown, or else within 20 s, in the middle of a test:
// show it once first, after the favourites changed.
const overviewRoundTrip = async () => {
    Main.overview.show();
    await sleep(1000);
    Main.overview.hide();
    await sleep(1000);
};

export const run = harness(async () => {
    await test('30 favourites: icons shrink, the clock and quick settings stay fully on-screen and clear of the icons', async () => {
        defer(() => setFavorites());
        const stock = {};
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            await sleep(400);
            stock[pos] = ourDash().iconSize;
        }
        setFavorites(30);
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            const items = ourDash()._box.get_children();
            await sleep(800);
            ok(items.length >= 30, `dash holds all favourites (${items.length})`);
            const [, dashEnd] = span(pos, ourDash()), [centreStart] = span(pos, P()._centerBox), leftEnd = span(pos, P()._leftBox)[1];
            ok(centreStart >= dashEnd - 1, `dash ends before the clock ${pos}: ${dashEnd} vs ${centreStart}`);
            for (const item of items) {
                const [start, end] = span(pos, item);
                ok(start >= leftEnd - 1 && end <= centreStart + 1, `icon within [${leftEnd}, ${centreStart}] ${pos}: ${start}..${end}`);
            }
            ok(ourDash().iconSize >= 12, `icons shrank to fit, no smaller than the 12 px floor (${ourDash().iconSize}) ${pos}`);
            if (isVertical(pos))
                ok(ourDash().iconSize < stock[pos], `icons shrank below the default ${stock[pos]}: ${ourDash().iconSize} ${pos}`);
            for (const [name, a] of [['clock', P().statusArea.dateMenu], ['quick settings', P().statusArea.quickSettings]]) {
                const r = rect(a);
                ok(r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= W && r[1] + r[3] <= H, `${name} fully on-screen ${pos}: ${r}`);
                for (const item of items)
                    ok(!overlap(r, rect(item)), `${name} does not overlap a dash icon ${pos}: ${r} vs ${rect(item)}`);
            }
        }
    });
    await test('dash icons keep fitting when favourites go 2 -> 30 -> 8 and the bar moves', async () => {
        defer(() => setFavorites());
        await fresh({position: 'bottom'});
        for (const [n, pos] of [[30, 'bottom'], [30, 'left'], [8, 'left'], [30, 'top'], [8, 'right'], [2, 'bottom']]) {
            setFavorites(n);
            settings().set_string('position', pos);
            await sleep(900);
            const [, dashEnd] = span(pos, ourDash()), [centreStart] = span(pos, P()._centerBox);
            ok(centreStart >= dashEnd - 1, `${n} favourites at ${pos}: dash end ${dashEnd} vs clock ${centreStart}`);
            const last = ourDash()._box.get_children().at(-1);
            ok(span(pos, last)[1] <= centreStart + 1, `last icon ends before the clock (${n}, ${pos})`);
        }
    });

    await test("the overview's stock dash is hidden, gives its space back, and returns on disable", async () => {
        const dash = Main.overview.dash, controls = Main.overview._overview.controls;
        const workspacesHeight = async () => {
            Main.overview.show();
            await sleep(1200);
            const h = controls._workspacesDisplay.get_height();
            Main.overview.hide();
            await sleep(1000);
            return h;
        };
        await fresh();
        ok(!dash.visible && dash.height === 0, 'stock dash hidden with no height');
        const withBar = await workspacesHeight();
        await disable();
        ok(dash.visible && !dash.natural_height_set, 'stock dash restored');
        const stock = await workspacesHeight();
        ok(withBar > stock, `workspaces area is taller without the dash: ${withBar} vs ${stock}`);
        await fresh();
        ok(!dash.visible, 'hidden again after re-enable');
    });

    await test("the stock dash is restored on disable even if another extension swapped the overview's dash meanwhile", async () => {
        await fresh();
        const controls = Main.overview._overview._controls, stock = controls.dash;
        controls.dash = new St.Widget();   // what Ubuntu Dock does while it is enabled
        await disable();
        controls.dash = stock;
        ok(stock.visible && !stock.natural_height_set, `stock dash restored: visible ${stock.visible}, height ${stock.height}`);
    });
    await test('Ctrl+Alt+Tab "Top Bar" targets our bar, and the panel again after disable', async () => {
        const topBar = () => Main.ctrlAltTabManager._items.find(i => i.name === 'Top Bar');
        await fresh();
        ok(topBar().root === barActor(), 'retargeted to the bar');
        await disable();
        ok(topBar().root === P(), 'restored to the panel');
        const E2 = await fresh({position: 'left'});
        ok(topBar().root === E2._bar, 'and again after a re-enable');
    });

    await test('popups of a centre-box indicator open away from the bar', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            const centreIndicator = addFake('center');
            eq(centreIndicator.menu._boxPointer._arrowSide, side(pos), `arrow side on arrival ${pos}`);
            settings().set_string('position', pos === 'top' ? 'bottom' : 'top');
            eq(centreIndicator.menu._boxPointer._arrowSide, pos === 'top' ? St.Side.BOTTOM : St.Side.TOP, `follows a change ${pos}`);
            centreIndicator.destroy();
        }
    });

    await test('a scale-factor change re-applies the geometry', async () => {
        await fresh({position: 'left'});
        const context = St.ThemeContext.get_for_stage(global.stage);
        defer(async () => {
            context.scale_factor = 1;
            await sleep(300);
        });
        context.scale_factor = 2;
        await sleep(500);
        eq(uiScale(), 2);
        near(rect(barActor())[2], 96, 0.5, 'bar is twice as thick');
        eq(ourDash()._maxHeight, 96, 'icon budget scaled too');
        context.scale_factor = 1;
        await sleep(500);
        near(rect(barActor())[2], 48, 0.5, 'and back');
    });

    await test('tray popup content stacks vertically beside a left/right bar and horizontally for top/bottom', async () => {
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            eq(overflowTray()._content.orientation, isVertical(pos) ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL,
                `tray content orientation ${pos}`);
        }
    });
    await test('a vertical bar centres the clock', async () => {
        const clock = P().statusArea.dateMenu;
        for (const pos of ['left', 'right']) {
            await fresh({position: pos});
            const text = clock._clockDisplay.clutter_text, [bx, , bw] = rect(clock);
            const centred = text.line_alignment === Pango.Alignment.CENTER;
            const [tx, , tw] = rect(clock._clockDisplay);
            ok(centred || Math.abs(tx + tw / 2 - (bx + bw / 2)) <= 2,
                `clock centred ${pos}: alignment ${text.line_alignment}, text ${tx}+${tw} in button ${bx}+${bw}`);
        }
    });

    // Last in the file: the Shell leaves a failed extension in its ERROR state until it is reloaded.
    await test('hot corner: the overview opens from the corner at every position, and the stock barrier returns', async () => {
        const lm = Main.layoutManager, ifs = lm._interfaceSettings;
        ifs.set_boolean('enable-hot-corners', true);
        defer(() => ifs.reset('enable-hot-corners'));
        await sleep(400);
        await disable();
        await sleep(800);
        const stock = lm.hotCorners[0]._verticalBarrier.y2;
        for (const pos of POSITIONS) {
            await fresh({position: pos});
            await sleep(500);
            ok(lm.hotCorners[0]._verticalBarrier?.y2 > 0, `corner has a barrier ${pos}`);
            for (let i = 0; i < 8 && !Main.overview.visible; i++) {
                await move(0, 0, 30);
                await move(2, 1, 30);
            }
            await sleep(600);
            ok(Main.overview.visible, `pointer into the corner opens the overview ${pos}`);
            Main.overview.hide();
            await sleep(1500);
            await move(500, 500, 300);
        }
        ifs.set_boolean('enable-hot-corners', false);
        ifs.set_boolean('enable-hot-corners', true);
        await sleep(500);
        ok(lm.hotCorners[0]._verticalBarrier?.y2 > 0, 'corners rebuilt while enabled keep a barrier');
        await disable();
        await sleep(800);
        eq(lm.hotCorners[0]._verticalBarrier.y2, stock, 'stock barrier size after disable');
    });

    await test('hot corner barrier follows the bar thickness, then keeps it across a position change', async () => {
        const lm = Main.layoutManager, ifs = lm._interfaceSettings;
        ifs.set_boolean('enable-hot-corners', true);
        defer(() => ifs.reset('enable-hot-corners'));
        const len = () => lm.hotCorners[0]._verticalBarrier.y2 - lm.hotCorners[0]._verticalBarrier.y1;
        await fresh({position: 'bottom', thickness: 48});
        await sleep(300);
        eq(len(), 48 * uiScale(), 'barrier at the initial thickness');
        settings().set_int('thickness', 80);
        await sleep(300);
        eq(len(), 80 * uiScale(), 'barrier after a thickness change');
        settings().set_string('position', 'left');
        await sleep(300);
        eq(len(), 80 * uiScale(), 'barrier after a position change');
    });

    await test('a throw halfway through _apply() still rolls back the tray and its indicators', async () => {
        await disable();
        await sleep(200);
        const f = addFake();
        await sleep(100);
        const base = snapshot(), clock = P().statusArea.dateMenu._clockDisplay, orig = clock.bind_property;
        clock.bind_property = () => {
            throw new Error('boom');   // the ClockBubble constructor, after the tray was built
        };
        const mgr = Main.extensionManager, realReport = mgr.logExtensionError, reported = [];
        mgr.logExtensionError = (uuid, e) => reported.push(e.message);   // the failure is expected: keep it out of the log
        defer(async () => {
            clock.bind_property = orig;
            mgr.logExtensionError = realReport;
            // A failed enable leaves the extension in the error state and listed as enabled; undo both.
            Main.extensionManager.disableExtension(UUID);
            await sleep(400);
            ext().state = 2;   // INACTIVE
        });
        setPrefs();
        Main.extensionManager.enableExtension(UUID);
        await sleep(500);
        clock.bind_property = orig;
        eq(reported, ['boom'], 'enable failed as arranged');
        ok(f.container.get_parent() === P()._rightBox, 'the indicator is back in the right box');
        same(base, 'after a failed enable');
        eq(Main.uiGroup.get_n_children(), base._ui.length, 'no stray actors');
    });

    await test('vertical bar: the clock stays tall enough when its text gets longer', async () => {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        defer(() => iface.reset('clock-show-weekday'));
        await fresh({position: 'left'});
        const clock = P().statusArea.dateMenu;
        const need = () => clock.get_first_child().get_preferred_height(barActor().width - 2 * clock._minHPadding)[1];
        iface.set_boolean('clock-show-weekday', true);
        await sleep(700);
        near(clock.height, need(), 0.5, 'clock height follows its text');
    });

    await test('vertical bar: dragging a favourite along the bar reorders it like a horizontal bar', async () => {
        defer(() => setFavorites());
        const ids = () => AppFavorites.getAppFavorites().getFavorites().map(a => a.get_id());
        const dragTo = async (from, to) => {
            const [sx, sy] = centre(dashIcons()[from]), [tx, ty] = centre(dashIcons()[to]);
            await move(sx, sy, 100);
            await button(1, true, 100);
            for (let i = 1; i <= 12; i++)
                await move(sx + (tx - sx) * i / 12, sy + (ty - sy) * i / 12, 60);
            await sleep(400);
            await button(1, false, 100);
            await sleep(1200);
        };
        const result = {};
        for (const pos of ['bottom', 'left', 'right']) {
            setFavorites(8);
            await sleep(400);
            await fresh({position: pos});
            await sleep(800);
            const before = ids();
            await dragTo(0, 5);
            const after = ids();
            result[pos] = after.indexOf(before[0]);
            ok(result[pos] > 0 && result[pos] < 7, `${pos}: moved to the middle, not the end (index ${result[pos]})`);
        }
        eq(result.left, result.bottom, 'vertical and horizontal agree');
    });
    await test('monitors-changed with no primary monitor leaves the bar alone and does not throw', async () => {
        await fresh({position: 'bottom'});
        const lm = Main.layoutManager, real = lm.primaryMonitor, before = rect(barActor());
        const restore = () => Object.defineProperty(lm, 'primaryMonitor', {value: real, writable: true, configurable: true});
        Object.defineProperty(lm, 'primaryMonitor', {get: () => null, configurable: true});
        defer(restore);
        applySettings();   // what the monitors-changed handler calls
        restore();
        eq(rect(barActor()), before, 'bar geometry unchanged');
        ok(barActor().get_parent(), 'bar still on the stage');
    });
    await test('login: quick-settings indicators created after enable() still hold an auto-hidden bar', async () => {
        // At login GNOME builds these asynchronously, so they can be missing when the extension enables.
        const qs = panel().statusArea.quickSettings, names = ['_camera', '_volumeInput', '_location', '_remoteAccess'];
        const late = names.map(n => qs[n]);
        await fresh();
        await disable();
        names.forEach(n => (qs[n] = undefined));
        const index = qs._indicators.get_children().indexOf(late[0]);
        qs._indicators.remove_child(late[0]);
        defer(() => names.forEach((n, i) => (qs[n] = late[i])));
        defer(() => late[0].get_parent() || qs._indicators.insert_child_at_index(late[0], index));
        setPrefs({'auto-hide': true});
        await enable();
        await move(960, 540, 50);
        await sleep(1200);
        ok(slidOut(), 'enabled and hidden');
        names.forEach((n, i) => (qs[n] = late[i]));
        qs._indicators.insert_child_at_index(late[0], index);
        late[0].show();
        defer(() => late[0].hide());
        await sleep(500);
        eq(visiblePx('bottom'), 48, 'a camera indicator that appeared later keeps the bar shown');
        late[0].hide();
        await sleep(1500);
        eq(visiblePx('bottom'), 1, 'hides again once it goes away');
    });
    await test('app icons fill the bar thickness (not the next smaller stock size); the Settings icon is the 24 px+ Yaru gear', async () => {
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}), old = iface.get_string('icon-theme');
        defer(() => (iface.set_string('icon-theme', old), setFavorites()));
        iface.set_string('icon-theme', 'Yaru-dark');
        new Gio.Settings({schema_id: 'org.gnome.shell'}).set_strv('favorite-apps', ['org.gnome.Settings.desktop', 'org.gnome.Nautilus.desktop']);
        for (const [pos, t] of [['bottom', 32], ['bottom', 48], ['bottom', 96], ['left', 32], ['right', 48]]) {
            await fresh({position: pos, thickness: t});
            await sleep(500);
            const button = rect(dashIcons()[0])[isVertical(pos) ? 2 : 3];
            ok(ourDash().iconSize >= t - 16 && ourDash().iconSize < t, `icon ${ourDash().iconSize} px fills ${t} px ${pos}`);
            near(button, t * uiScale(), 1, `button spans the bar ${pos}`);
            ok(ourDash().iconSize >= 20 || t < 32, `Settings icon is not the 16 px Yaru ring ${pos}`);
        }
    });

    await test('32 px and 48 px vertical bars: the clock text, the workspace dots and the Activities pill stay inside the bar', async () => {
        for (const [pos, t] of [['right', 32], ['left', 32], ['right', 48], ['left', 48]]) {
            await fresh({position: pos, thickness: t});
            const [bx, , bw] = rect(barActor());
            await sleep(500);
            const inside = a => rect(a)[0] >= bx - 0.5 && rect(a)[0] + rect(a)[2] <= bx + bw + 0.5;
            const label = P().statusArea.dateMenu._clockDisplay;
            ok(label.clutter_text.get_layout().get_pixel_size()[0] <= rect(label)[2] + 0.5, `clock text fits its label ${pos} ${t}`);
            const dots = P().statusArea.activities.get_first_child();
            eq(dots.orientation, 1, `workspace dots are stacked ${pos} ${t}`);
            ok(dots.get_children().every(inside), `every workspace dot is inside the bar ${pos} ${t}`);
        }
        await disable();
        eq(P().statusArea.activities.get_first_child().orientation, 0, 'dots horizontal again after disable');
    });

    await test('vertical bar: the dash separator is a thin horizontal rule, a horizontal bar keeps the icon-tall one', async () => {
        setFavorites(2);
        for (const [pos, vertical] of [['right', true], ['bottom', false]]) {
            await fresh({position: pos});
            await clientWindow();
            await sleep(1500);
            const sep = ourDash()._separator;
            ok(sep, `separator exists (a running app that is not a favourite) ${pos}`);
            const [, , w, h] = rect(sep);
            ok(vertical ? h <= 2 && w > 20 : w <= 2 && h > 20, `separator ${w}x${h} ${pos}`);
            await disable();
        }
    });

    await test('too many icons are clipped to the dash: they do not paint over the clock', async () => {
        setFavorites(60);
        defer(() => setFavorites());
        await fresh({position: 'right', thickness: 48});
        await sleep(1000);
        ok(ourDash().clip_to_allocation, 'dash clips');
        const [, y, , h] = rect(ourDash()), last = dashIcons().at(-1);
        ok(rect(last)[1] + rect(last)[3] > y + h, 'the icons really overflow here');
        ok(rect(ourDash())[1] + h <= rect(P().statusArea.dateMenu)[1] + 1, 'the dash ends where the clock starts');
        await disable();
    });

    await test('edge drag: the release of another button does not end a left-button drag', async () => {
        await fresh({position: 'bottom', thickness: 48});
        await move(...resizeStrip('bottom'), 100);
        defer(() => button(Clutter.BUTTON_PRIMARY, false));
        await button(Clutter.BUTTON_PRIMARY, true);
        await move(...pointAt('bottom', 70), 80);
        await button(Clutter.BUTTON_SECONDARY, true);
        await button(Clutter.BUTTON_SECONDARY, false);
        ok(dragCover(), 'still dragging');
        await move(...pointAt('bottom', 90), 80);
        eq(logicalThickness(), 90, 'still resizing');
        await button(Clutter.BUTTON_PRIMARY, false);
        ok(!dragCover(), 'the left release ends it');
        eq(prefs().get_int('thickness'), 90, 'stored');
    });

    await test('settings written after a drag or a slider change are stored (GSettings delay mode is never used)', async () => {
        await fresh({position: 'bottom', thickness: 48});
        await move(...resizeStrip('bottom'), 100);
        await button(Clutter.BUTTON_PRIMARY, true);
        defer(() => button(Clutter.BUTTON_PRIMARY, false));
        await move(...pointAt('bottom', 70), 80);
        await button(Clutter.BUTTON_PRIMARY, false);
        settings().set_string('position', 'top');
        eq(prefs().get_string('position'), 'top', 'position stored after an edge drag');
        ok(!settings().get_has_unapplied(), 'nothing pending');
    });
    await test('disable() right after hovering an app icon: the stock dash\'s pending label timer finds a destroyed dash and does nothing', async () => {
        await fresh({position: 'left'});
        await move(...centre(dashIcons()[0]), 50);
        await disable();   // the timer (300 ms) is still pending; a JS error here fails the run (run.sh reads the log)
        await move(960, 540, 50);
        await sleep(900);
    });
    await test('a favourite added while the bar is hidden (fullscreen) is shown when the bar comes back', async () => {
        // At the default icon size (64) a new icon in an unmapped dash has no texture yet; the deferred-work
        // timeout (20 s, called directly here) then runs _redisplay on it.
        defer(() => setFavorites());
        const ids = setFavorites(3);
        await sleep(300);
        await fresh({position: 'bottom'});
        let t = 60;
        for (; t <= 100 && ourDash().iconSize !== 64; t++) {
            settings().set_int('thickness', t);
            await sleep(150);
        }
        eq(ourDash().iconSize, 64, `icon size 64 (thickness ${t})`);
        const extra = Shell.AppSystem.get_default().get_installed().filter(a => a.should_show())
            .map(a => a.get_id()).sort().find(id => !ids.includes(id));
        barActor().hide();   // what trackFullscreen does under a fullscreen window
        defer(() => barActor().show());
        AppFavorites.getAppFavorites().addFavoriteAtPos(extra, 0);
        await sleep(300);
        let error = '';
        try {
            ourDash()._redisplay();
        } catch (e) {
            error = e.message;
        }
        barActor().show();
        await sleep(800);
        const first = ourDash()._box.get_children()[0];
        eq(first.child?.app?.get_id(), extra, 'the new favourite is first');
        eq([first.scale_x, first.opacity, error], [1, 255, ''], 'and shown (scale, opacity, error)');
    });
    await test('vertical bar with RTL text: dragging over the top of the dash targets the top slot', async () => {
        defer(() => setFavorites());
        setFavorites(6);
        await sleep(300);
        await fresh({position: 'left'});
        await sleep(500);
        const src = dashIcons().at(-1);
        const slotAtTop = async dir => {
            ourDash().text_direction = dir;
            const [, by] = ourDash()._box.get_transformed_position(), [, dy] = ourDash().get_transformed_position();
            ourDash().handleDragOver(src, ourDash(), 10, by - dy + 5, 0);
            const pos = ourDash()._dragPlaceholderPos;
            ourDash()._clearDragPlaceholder();
            await sleep(800);   // the placeholder animates out; handleDragOver ignores the pointer meanwhile
            return pos;
        };
        defer(() => (ourDash().text_direction = Clutter.get_default_text_direction()));
        eq([await slotAtTop(Clutter.TextDirection.LTR), await slotAtTop(Clutter.TextDirection.RTL)], [0, 0], 'LTR, RTL');
    });
    // Last: on failure the extension stays in its error state.
    await test('the first enable() of a session with no monitor yet does not fail, and the bar appears with the monitor', async () => {
        await fresh();
        await disable();
        const lm = Main.layoutManager, real = lm.primaryMonitor, E = inst();
        E._edgeDir = E._thicknessPx = undefined;   // as on the Extension object of a new session (no _apply() ever ran)
        const restore = () => Object.defineProperty(lm, 'primaryMonitor', {value: real, writable: true, configurable: true});
        Object.defineProperty(lm, 'primaryMonitor', {get: () => null, configurable: true});
        defer(restore);
        Main.extensionManager.enableExtension(UUID);
        await sleep(200);
        restore();
        eq([ext().state, String(ext().error ?? '')], [1, ''], 'enabled');
        lm.emit('monitors-changed');
        await sleep(300);
        eq(rect(barActor())[3], 48, 'placed once a monitor is there');
    });
    // The emptied panelBox keeps its old height while it is hidden (a hidden actor is not laid out), and the Shell went on
    // reserving it: windows maximized 32 px below the top edge.
    await test('the stock panel\'s space is not reserved, also when its box is hidden while One Bar is enabled', async () => {
        const {panelBox} = Main.layoutManager;
        defer(() => panelBox.show());
        for (const pos of POSITIONS) {
            await disable();
            await sleep(400);
            panelBox.hide();
            await sleep(200);
            await fresh({position: pos});
            await sleep(500);
            eq(workArea(), expected(pos, 48).wa, `work area, box hidden before enable, ${pos}`);
            // Emptied while hidden, as on an unlock with a fullscreen window: the box keeps the height of what was in it.
            const filler = new St.Widget({height: 32});
            panelBox.add_child(filler);
            await sleep(200);
            panelBox.hide();
            await sleep(200);   // (a frame in between: emptied in the same one, the box still shrinks)
            filler.destroy();
            await sleep(300);
            eq([panelBox.height, workArea()], [32, expected(pos, 48).wa], `box height, work area, ${pos}`);
        }
    });
    await test('the stock panel reserves its space again after One Bar, also when enabled with its box hidden', async () => {
        const {panelBox} = Main.layoutManager;
        await disable();
        await overviewRoundTrip();
        const base = snapshot(), stock = workArea();
        ok(stock[1] > 0, `the stock panel reserves space at the top: ${stock}`);
        defer(() => panelBox.show());
        for (let i = 0; i < 3; i++) {
            panelBox.hide();
            await fresh({position: 'left'});
            await disable();
            await sleep(500);
            eq([panelBox.visible, workArea()], [true, stock], `the box is shown and reserves its space, round ${i}`);
            same(base, `round ${i}`);
        }
    });
    await test('fullscreen still hides the stock panel\'s box with One Bar on and after it', async () => {
        const {panelBox} = Main.layoutManager;
        await fresh({position: 'left'});
        const w = await clientWindow('gap');
        for (const on of [true, false]) {
            on || await disable();
            await fullscreen(w, true);
            eq(panelBox.visible, false, `hidden under a fullscreen window, One Bar ${on ? 'on' : 'off'}`);   // (notification banners follow it)
            await fullscreen(w, false);
            eq(panelBox.visible, true, `back after it, One Bar ${on ? 'on' : 'off'}`);
        }
    });
    await test('under a fullscreen window the bar is shown in the overview, and hidden again after it', async () => {
        await fresh({position: 'left'});
        const w = await clientWindow('gap');
        await fullscreen(w, true);
        eq(barActor().visible, false, 'hidden under the fullscreen window');
        for (const [name, show] of [['in the overview', true], ['after it', false]]) {
            show ? Main.overview.show() : Main.overview.hide();
            await sleep(1200);
            eq(barActor().visible, show, `the bar ${name}`);
        }
        await fullscreen(w, false);
        eq(barActor().visible, true, 'back after fullscreen');
    });
    await test('the clock fits its text as soon as a bar enabled or changed under a fullscreen window shows', async () => {
        // (While the bar is hidden, the clock is not restyled: it keeps its previous font.)
        const w = await clientWindow('clock');
        for (const [name, before, change, overview] of [
            ['enabled on the left', null, {position: 'left', thickness: 128}],
            ['enabled on the right', null, {position: 'right', thickness: 128}],
            ['made thinner', {position: 'left', thickness: 128}, {thickness: 48}],
            ['enabled, then the overview opened over it', null, {position: 'left', thickness: 128}, true],
        ]) {
            before && await fresh(before);
            await clearOfTick(8);   // (a tick measures the clock again)
            await fullscreen(w, true);
            before ? Object.entries(change).forEach(kv => setPref(...kv)) : await fresh(change);
            await sleep(300);
            eq(barActor().visible, false, `${name}: hidden under the fullscreen window`);
            overview ? (Main.overview.show(), await sleep(1200)) : await fullscreen(w, false);   // (the bar shows in the overview too)
            ok(lines() > 1, `${name}: the clock is wrapped`);
            near(rect(clock())[3], rect(label())[3], 1, `${name}: the clock is as high as its text`);
            overview && (Main.overview.hide(), await sleep(800), await fullscreen(w, false));
        }
    });
    await test('an app pinned from the bar shows in the overview\'s dash after One Bar, and logs no error', async () => {
        defer(() => setFavorites());
        const ids = setFavorites(3), dash = Main.overview.dash;
        await overviewRoundTrip();
        await fresh({position: 'left'});
        const extra = Shell.AppSystem.get_default().get_installed().filter(a => a.should_show())
            .map(a => a.get_id()).sort().find(id => !ids.includes(id));
        AppFavorites.getAppFavorites().addFavoriteAtPos(extra, 0);
        await sleep(300);
        let error = '';
        try {
            dash._redisplay();   // the Shell's deferred work does this within 20 s, the dash hidden and the new icon without a texture
        } catch (e) {
            error = e.message;
        }
        await disable();
        Main.overview.show();
        await sleep(1500);
        const first = dash._box.get_children()[0];
        eq([first.child?.app?.get_id(), first.scale_x, first.opacity, error], [extra, 1, 255, ''], 'first in the dash and shown, no error');
        Main.overview.hide();
        await sleep(800);
    });
});
