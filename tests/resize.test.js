// Thickness resize drag: cursor, clamping, strip over buttons, auto-hide hold-off, single GSettings write,
// modal dialogs and grabs that open mid-drag or while the resize cursor shows.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

import {harness, closeMenu, test, ok, eq, defer, fresh, disable, inst, settings, prefs, sleep, move, button, click,
    rclick, parkPointer, centre, rect, workArea, expected, sliver, resizeStrip, visiblePx, pickAt,
    dashIcons, panel, pointAt, clientWindow, resizeCursor, thickness, CURSOR, POSITIONS, uiScale, W, H, pressKey,
    isVertical, setFavorites, span, addFake, fullscreen} from './lib.js';

// The hotspot of the cursor mutter really draws (arrow and resize cursors differ). The drawn cursor follows the
// actor under the pointer one pointer event late, so the pointer is wiggled onto (x, y) first.
const hot = () => String(global.backend.get_cursor_tracker().get_hot());
async function drawnAt(x, y) {
    await move(x + 1, y, 200);
    await move(x, y, 500);
    return hot();
}
// A stock modal dialog (like polkit's or the end-session one) with one button, also bound to Escape; closed when the test ends.
function modalDialog() {
    const d = new ModalDialog.ModalDialog(), st = {d, clicked: 0};
    d.contentLayout.add_child(new St.Label({text: 'test dialog'}));
    st.button = d.addButton({label: 'OK', key: Clutter.KEY_Escape, action: () => (st.clicked++, d.close(0))});
    let gone = false;
    d.connect('destroy', () => (gone = true));
    defer(() => gone || d.close(0));
    d.open();
    return st;
}
// Press on the bottom bar's strip and drag to 70 px; the release is deferred.
async function startDrag(E) {
    await move(...resizeStrip('bottom'), 120);
    defer(() => button(Clutter.BUTTON_PRIMARY, false));
    await button(Clutter.BUTTON_PRIMARY, true);
    await move(...pointAt('bottom', 70), 100);
    ok(E._dragCover && E._thickness() === 70, 'dragging');
}

// The icon size (logical px) the bar's length allows, from geometry measured on the bar and independent of the extension's formula:
// the largest size at which every item's button (the apps' padding counted for Show Apps too), the gaps between them and one spare icon
// (no padding) fit the length of the dash plus Show Apps (a sibling outside the dash). Also the size at which the bar's thickness
// lets the buttons fit across. `fits` says whether the size is the length's limit (and not the thickness').
function geometry(pos, E, thicknessPx) {
    const dash = E._dash, sc = uiScale(), len = a => span(pos, a)[1] - span(pos, a)[0];
    const cells = [...dash._box.get_children().filter(c => c.child?.app), dash._showAppsIcon];
    const icon = c => c.child._delegate.icon.icon, n = cells.length;
    const others = dash._box.get_children().filter(c => c.visible && !c.child?.app);   // (the separator of a running app that is not a favourite)
    ok(n >= 3 && others.length <= 1, `app icons, Show Apps and at most a separator in the dash (${n}, ${others.length})`);
    const [first, second] = [span(pos, cells[0]), span(pos, cells[1])], gap = second[0] - first[1];
    // (Show Apps has no padding of its own, but is counted with the app buttons' padding, as the stable layouts' sizes need.)
    const pad = len(cells[0]) - len(icon(cells[0])), fixed = n * pad + (n - 1) * gap + others.reduce((sum, c) => sum + len(c), 0);
    const room = len(dash) + len(dash._showAppsIcon);
    const total = size => fixed + (n + 1) * size * sc;
    let along = Math.floor((room - fixed) / (n + 1) / sc);
    while (total(along + 1) <= room + 0.5) along++;
    while (total(along) > room + 0.5) along--;
    const [bw, bh, iw, ih] = [...rect(cells[0].child).slice(2), ...rect(icon(cells[0])).slice(2)];
    const across = Math.floor((thicknessPx * sc - (isVertical(pos) ? bw - iw : bh - ih)) / sc);
    return {along, across, size: Math.max(12, Math.min(along, across)), limited: along < across, n, room, gap, fixed};
}

export const run = harness(async () => {
    // ------------------------------------------------------------------ resize drag
    await test('resize drag: cursor on the inner edge only, live thickness, clamped, ends on release', async () => {
        for (const pos of POSITIONS) {
            const E = await fresh({position: pos});
            await move(...pointAt(pos, 25), 100);
            eq(E._bar.cursor_type, CURSOR.INHERIT, `no resize cursor mid-bar ${pos}`);
            await move(...pointAt(pos, 47), 150);
            eq(E._bar.cursor_type, resizeCursor(pos), `resize cursor on the inner edge ${pos}`);
            await button(Clutter.BUTTON_PRIMARY, true);
            await move(...pointAt(pos, 80), 120);
            eq(E._thickness(), 80, `thickness follows the pointer ${pos}`);
            eq(rect(E._bar), expected(pos, 80).bar, `bar follows ${pos}`);
            eq(workArea(), expected(pos, 80).wa, `work area follows ${pos}`);
            eq(E._dash._maxHeight, 80 * uiScale(), 'dash icon budget follows');
            await move(...pointAt(pos, 3), 120);
            eq(E._thickness(), 32, `clamped low ${pos}`);
            await move(...pointAt(pos, 700), 120);
            eq(E._thickness(), 128, `clamped high ${pos}`);
            await move(...pointAt(pos, 100), 120);
            await button(Clutter.BUTTON_PRIMARY, false);
            ok(!E._dragCover, 'drag ended');
            eq(settings().get_int('thickness'), 100);
            await move(...pointAt(pos, 130), 120);
            eq(settings().get_int('thickness'), 100, `no resizing after release ${pos}`);
            await parkPointer();
            eq(E._bar.cursor_type, CURSOR.INHERIT, `cursor reset on leave ${pos}`);
            await move(...pointAt(pos, 99), 100);
            await button(Clutter.BUTTON_SECONDARY, true);
            await button(Clutter.BUTTON_SECONDARY, false);
            eq(settings().get_int('thickness'), 100, `a right-click on the edge does not resize ${pos}`);
            closeMenu(E._menu);
        }
    });
    await test('resize strip covers the whole inner edge over buttons; a click elsewhere on them still works', async () => {
        for (const pos of ['bottom', 'left']) {
            const E = await fresh({position: pos}), clock = panel().statusArea.dateMenu;
            const along = pos === 'bottom' ? centre(clock)[0] : centre(clock)[1];
            const spot = resizeStrip(pos, along);
            const target = pickAt(...spot);
            ok(target && target !== E._bar && E._bar.contains(target), `a bar child is under the strip at ${spot}: ${target}`);
            await move(...spot, 150);
            eq(E._bar.cursor_type, resizeCursor(pos), `resize cursor over the clock ${pos}`);
            await button(Clutter.BUTTON_PRIMARY, true);
            ok(E._dragCover, `press over the clock starts a drag ${pos}`);
            await button(Clutter.BUTTON_PRIMARY, false);
            ok(!E._dragCover && !panel().statusArea.dateMenu.menu.isOpen, `released; the calendar did not open ${pos}`);
            await click(...centre(clock));
            await sleep(400);
            ok(panel().statusArea.dateMenu.menu.isOpen, `clicking the middle of the clock still opens the calendar ${pos}`);
            closeMenu(panel().statusArea.dateMenu.menu);
            await parkPointer();
            const icon = dashIcons()[0];
            await rclick(...centre(icon));
            await sleep(400);
            ok(icon._menu?.isOpen, `right-click on the middle of an app icon still opens its menu ${pos}`);
            closeMenu(icon._menu);
        }
    });
    await test('resize drag does not hide an auto-hide bar even when the pointer leaves it', async () => {
        const E = await fresh({'auto-hide': true});
        await sleep(900);
        await move(...sliver('bottom'), 400);
        await move(...resizeStrip('bottom'), 100);
        await button(Clutter.BUTTON_PRIMARY, true);
        ok(E._dragCover);
        await move(960, 300, 100);   // far away: the bar is no longer hovered and thickness is clamped to 128
        await sleep(1800);
        ok(!E._slidOut && E._bar.translation_y === 0, 'still fully shown after 1.8 s mid-drag');
        eq(visiblePx('bottom'), 128 * uiScale());
        await button(Clutter.BUTTON_PRIMARY, false);
        await sleep(1500);
        ok(E._slidOut, 'hides once the drag is over');
    });
    await test('resize drag causes exactly one dconf write, at its end (no GSettings delay mode); one cut short by disable stores the last step', async () => {
        const E = await fresh();
        let writes = 0;
        const id = prefs().connect('changed::thickness', () => writes++);
        defer(() => prefs().disconnect(id));
        await move(...resizeStrip('bottom'), 100);
        await button(Clutter.BUTTON_PRIMARY, true);
        for (const d of [55, 60, 70, 85, 100])
            await move(...pointAt('bottom', d), 60);
        eq(thickness('bottom'), 100, 'bar follows the pointer live');
        eq(writes, 0, 'nothing is written while dragging');
        await button(Clutter.BUTTON_PRIMARY, false);
        eq([writes, prefs().get_int('thickness')], [1, 100], 'one write, at the release');
        ok(!settings().get_has_unapplied(), 'nothing pending');
        settings().set_string('position', 'bottom');
        settings().set_boolean('auto-hide', true);
        eq(prefs().get_boolean('auto-hide'), true, 'a write after the drag is stored');
        settings().set_boolean('auto-hide', false);

        await move(...pointAt('bottom', 99), 100);
        await button(Clutter.BUTTON_PRIMARY, true);
        await move(...pointAt('bottom', 60), 100);
        ok(E._dragCover);
        await disable();
        await button(Clutter.BUTTON_PRIMARY, false);
        eq(prefs().get_int('thickness'), 60, 'the last step before the disable was stored');
    });
    await test('resize drag grows the bar over a client window, and a lost release cannot leave it stuck', async () => {
        for (const pos of ['bottom', 'right']) {
            const E = await fresh({position: pos});
            await clientWindow();   // maximized: the pointer leaves the bar for a Wayland client
            await move(...resizeStrip(pos), 100);
            await button(Clutter.BUTTON_PRIMARY, true);
            for (const d of [55, 70, 90, 110])
                await move(...pointAt(pos, d), 80);
            eq(thickness(pos), 110, `bar grew while the pointer was over the window ${pos}`);
            await button(Clutter.BUTTON_PRIMARY, false);
            ok(!E._dragCover, `released over the window ${pos}`);
            eq(prefs().get_int('thickness'), 110, `stored ${pos}`);

            await move(...resizeStrip(pos, undefined, 110), 100);
            await button(Clutter.BUTTON_PRIMARY, true);
            ok(E._dragCover, `second drag ${pos}`);
            // The release never arrived: a motion event without the button held.
            const motion = {type: () => Clutter.EventType.MOTION, get_coords: () => pointAt(pos, 120), get_state: () => 0};
            E._onStageEvent(global.stage, motion);
            ok(!E._dragCover && E._bar.cursor_type === CURSOR.INHERIT, `button-less motion ends the drag ${pos}`);
            await button(Clutter.BUTTON_PRIMARY, false);
        }
    });
    // ------------------------------------------------------------------ grabs during a drag, and the drawn cursor
    await test('a modal dialog opened mid-drag (polkit, end session) stays clickable; its grab ends the drag', async () => {
        const E = await fresh();
        await startDrag(E);
        const st = modalDialog();
        await sleep(600);
        ok(!E._dragCover && prefs().get_int('thickness') === 70, 'the dialog\'s grab ended the drag and stored its value');
        const [bx, by] = centre(st.button);
        ok(pickAt(bx, by) !== E._dragCover, `the cover is not over the dialog's button (${pickAt(bx, by)})`);
        await move(bx, by, 150);
        await button(Clutter.BUTTON_PRIMARY, false, 200);   // goes to the dialog's grab: the drag cannot see it
        await click(bx, by);
        await sleep(300);
        eq(st.clicked, 1, 'the dialog button got the click');
        await move(960, 300, 150);
        ok(!E._dragCover, 'the first motion after the dialog closed ended the drag');
        eq(prefs().get_int('thickness'), 70, 'the drag value was stored');
    });
    await test('a modal dialog or quick settings opened mid-drag from the keyboard ends the drag; Escape closes the dialog', async () => {
        let E = await fresh();
        await startDrag(E);
        panel().toggleQuickSettings();
        await sleep(600);
        ok(!E._dragCover && prefs().get_int('thickness') === 70, 'quick settings\' grab ended the drag and stored its value');
        closeMenu(panel().statusArea.quickSettings.menu);
        await button(Clutter.BUTTON_PRIMARY, false, 200);
        E = await fresh();
        await startDrag(E);
        const st = modalDialog();
        await sleep(600);
        ok(!E._dragCover, 'the dialog\'s grab ended the drag');
        await button(Clutter.BUTTON_PRIMARY, false, 200);
        await pressKey(Clutter.KEY_Escape);
        await sleep(400);
        eq([st.clicked, Main.modalCount], [1, 0], 'Escape closed the dialog');
        await move(960, 500, 150);
        ok(!E._dragCover, 'the drag ended');
        eq(prefs().get_int('thickness'), 70, 'stored');
    });
    await test('the resize cursor is not drawn over a modal dialog or quick settings opened from the keyboard while the pointer is on the strip', async () => {
        for (const [name, open, close] of [
            ['dialog', () => modalDialog().d, d => d.close(0)],
            ['quick settings', () => panel().toggleQuickSettings(), () => closeMenu(panel().statusArea.quickSettings.menu)]]) {
            await fresh();
            const arrow = await drawnAt(960, 400), resize = await drawnAt(...resizeStrip('bottom'));
            ok(arrow !== resize, `the arrow (${arrow}) and resize (${resize}) cursors are told apart`);
            const handle = open();
            await sleep(600);
            const drawn = await drawnAt(960, 400);
            close(handle);
            await sleep(300);
            ok(drawn !== resize, `no resize cursor drawn while the ${name} has the grab (${drawn})`);
        }
    });
    await test('a stage cursor set by other Shell code (the dwell-click crosshair) survives pointer motion, also over the strip', async () => {
        const E = await fresh();
        await move(900, 500, 100);
        global.stage.cursor_type = CURSOR.CROSSHAIR;   // what pointerA11yTimeout.js does during a dwell gesture
        defer(() => (global.stage.cursor_type = CURSOR.INHERIT));
        await move(903, 502, 100);
        eq(global.stage.cursor_type, CURSOR.CROSSHAIR, 'kept after motion');
        await move(...resizeStrip('bottom'), 150);
        eq(E._bar.cursor_type, resizeCursor('bottom'), 'the strip still shows the resize cursor');
        await move(903, 502, 150);
        eq(global.stage.cursor_type, CURSOR.CROSSHAIR, 'kept after a visit to the strip');
    });
    await test('no resize arrow is left drawn after a client window under the still pointer closes, or after a position change', async () => {
        await fresh();
        const resize = await drawnAt(...resizeStrip('bottom'));
        const win = await clientWindow();
        await drawnAt(...resizeStrip('bottom'));
        await move(...pointAt('bottom', 60), 500);   // straight from the strip onto the window
        win.kill();
        await sleep(1500);
        ok(hot() !== resize, `no resize arrow over the desktop once the window is gone (${hot()})`);
        await drawnAt(...resizeStrip('bottom'));
        settings().set_string('position', 'left');   // the bar moves away from under the still pointer
        await sleep(1000);
        ok(hot() !== resize, `no resize arrow over the old bar spot (${hot()})`);
    });
    // Show Apps sits outside the dash and is as large as the icons: sized by the dash's length alone, they flipped between two sizes
    // forever at one in every (items + 1) lengths. So every one of that many lengths is tried, whatever else is on this machine's bar.
    await test('icons limited by the bar\'s length keep their size and textures at every length, and fit', async () => {
        defer(() => setFavorites());
        for (const [pos, t, n] of [['left', 128, 4], ['right', 128, 4], ['left', 96, 8], ['right', 96, 8], ['left', 48, 18],
            ['top', 128, 8], ['bottom', 128, 8], ['top', 96, 14], ['bottom', 96, 14], ['top', 48, 40]]) {
            setFavorites(n);
            const E = await fresh({position: pos, thickness: t}), filler = new St.Widget(), lengths = n + 2;
            Main.panel._rightBox.add_child(filler);
            try {
                for (let px = 0; px < lengths; px++) {
                    filler.set_size(isVertical(pos) ? 1 : px, isVertical(pos) ? px : 1);
                    await sleep(200);
                    const items = [...dashIcons(), E._dash.showAppsButton], state = () => items.map(i => i._delegate.icon.icon);
                    const msg = `${pos} ${t} px, ${n} favourites, ${px} px less`, size = E._dash.iconSize, textures = state();
                    let changes = 0;
                    const id = E._dash.connect('icon-size-changed', () => changes++);
                    await sleep(Math.max(150, 2000 / lengths));   // (2 s or more for each bar)
                    E._dash.disconnect(id);
                    eq([changes, E._dash.iconSize], [0, size], `the icon size stays ${msg}`);
                    ok(state().every((icon, i) => icon && icon === textures[i]), `no icon texture is made anew ${msg}`);
                    ok(size < t - 12, `the length limits the icons (${size}) ${msg}`);
                    ok(span(pos, E._dash._box.get_last_child())[1] <= span(pos, E._dash)[1] + 0.5, `the icons fit the dash ${msg}`);
                    eq(size, geometry(pos, E, t).size, `the size is the largest that fits (items, Show Apps, one spare icon) ${msg}`);
                }
            } finally {
                filler.destroy();
            }
        }
    });
    // The same at scale factor 2 (sizes are logical px, the geometry physical).
    await test('icons limited by the bar\'s length are the largest that fit at scale factor 2, and keep their size', async () => {
        const context = St.ThemeContext.get_for_stage(global.stage);
        defer(async () => (context.scale_factor = 1, setFavorites(), await sleep(300)));
        context.scale_factor = 2;
        for (const [pos, t, n] of [['left', 64, 6], ['right', 48, 10], ['top', 64, 20], ['bottom', 48, 30]]) {
            setFavorites(n);
            const E = await fresh({position: pos, thickness: t});
            eq(uiScale(), 2, 'scale');
            for (let i = 0; i < 2; i++) {
                const msg = `${pos} ${t}, ${n} favourites, scale 2, round ${i}`, size = E._dash.iconSize, g = geometry(pos, E, t);
                let changes = 0;
                const id = E._dash.connect('icon-size-changed', () => changes++);
                await sleep(400);
                E._dash.disconnect(id);
                ok(g.limited, `the length limits the icons ${msg} (${JSON.stringify(g)})`);
                eq([changes, E._dash.iconSize, size], [0, g.size, g.size], `size stays, the largest that fits ${msg}`);
                const filler = new St.Widget({width: isVertical(pos) ? 1 : 3, height: isVertical(pos) ? 3 : 1});
                Main.panel._rightBox.add_child(filler);   // a different length for the second round
                defer(() => filler.destroy());
                await sleep(600);
            }
        }
    });
    // The size must also follow, then stay still, when the length changes by other means: the favourites, the thickness,
    // the position, an indicator, a bar hidden under a fullscreen window (its dash gets no new texture meanwhile).
    await test('the icon size follows the bar\'s length after favourites, thickness, position, indicators and fullscreen, and stays still', async () => {
        defer(() => setFavorites());
        setFavorites(12);
        const E = await fresh({position: 'left', thickness: 96});
        let limited = 0, pos = 'left';
        const settle = async what => {
            await sleep(900);
            const size = E._dash.iconSize;
            let changes = 0;
            const id = E._dash.connect('icon-size-changed', () => changes++);
            await sleep(500);
            E._dash.disconnect(id);
            const g = geometry(pos, E, E._settings.get_int('thickness'));
            limited += g.limited;
            eq([changes, E._dash.iconSize, E._dash.iconSize], [0, size, g.size], `${what}: still, and the largest that fits (${JSON.stringify(g)})`);
            ok(dashIcons().every(i => i._delegate.icon.icon), `${what}: every icon has its texture`);
        };
        await settle('start');
        for (const n of [13, 11, 14, 12]) {
            setFavorites(n);
            await settle(`${n} favourites`);
        }
        for (const t of [80, 110, 96]) {
            settings().set_int('thickness', t);
            await settle(`thickness ${t}`);
        }
        const fake = addFake();
        await settle('an indicator appeared');
        fake.destroy();
        await settle('and gone');
        for (const p of ['bottom', 'right']) {
            settings().set_string('position', pos = p);
            await settle(`position ${p}`);
        }
        const w = await clientWindow('len');
        await fullscreen(w, true);
        eq(E._bar.visible, false, 'hidden under the fullscreen window');
        setFavorites(14);
        await sleep(400);
        setFavorites(10);
        await sleep(400);
        setFavorites(13);
        await sleep(400);
        await fullscreen(w, false);
        await settle('13 favourites changed under a fullscreen window');
        ok(limited >= 8, `the length was what limited the icons in most steps (${limited})`);
    });
});
