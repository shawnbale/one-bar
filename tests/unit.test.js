// Unit level: the settings schema, OverflowTray and ClockBubble on their own (extension disabled,
// real top panel), then small pieces of the extension (label placement, wrappers).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {DashItemContainer} from 'resource:///org/gnome/shell/ui/dash.js';

import {
    harness, closeMenu, test, ok, eq, near, fresh, disable, settings, ext, sleep, move, click, centre, widgets, side, addFake,
    liveHandlers, rect, ourDash, overflowTray, clockBubble, edgeDir, setEdgeDir, barSide, placeLabel, setOurDash
} from './lib.js';

const P = () => Main.panel;
const rbox = () => P()._rightBox;
const uiKids = () => Main.uiGroup.get_n_children();
const SIDES = {top: St.Side.TOP, bottom: St.Side.BOTTOM, left: St.Side.LEFT, right: St.Side.RIGHT};
const ARROWS = {top: 'pan-down-symbolic', bottom: 'pan-up-symbolic', left: 'pan-end-symbolic',
    right: 'pan-start-symbolic'};

export const run = harness(async () => {
    const {OverflowTray, ClockBubble} = await widgets();

    // ------------------------------------------------------------------ schema
    const schema = Gio.SettingsSchemaSource.new_from_directory(`${ext().path}/schemas`,
        Gio.SettingsSchemaSource.get_default(), false).lookup('org.gnome.shell.extensions.one-bar', false);
    await test('schema: keys, types and defaults', () => {
        eq(schema.list_keys().sort(), ['auto-hide', 'clock-bubble', 'monitor', 'overflow-tray', 'panel-color', 'position', 'text-color', 'thickness']);
        const dflt = k => schema.get_key(k).get_default_value().deep_unpack();
        eq(['position', 'auto-hide', 'overflow-tray', 'clock-bubble', 'thickness', 'monitor', 'panel-color', 'text-color'].map(dflt),
            ['left', false, true, true, 48, '', '', '']);
        eq(schema.get_key('thickness').get_value_type().dup_string(), 'i');
    });
    await test('schema: thickness range is 32..128 (extension.js clamps to the same)', () => {
        const key = schema.get_key('thickness'), int = n => GLib.Variant.new_int32(n);
        eq(key.get_range().get_child_value(0).get_string()[0], 'range');
        ok(!key.range_check(int(31)) && !key.range_check(int(129)), 'outside rejected');
        ok(key.range_check(int(32)) && key.range_check(int(128)) && key.range_check(int(48)), 'inside accepted');
    });
    await test('schema: position accepts only the four edges', () => {
        const key = schema.get_key('position');
        eq(key.get_range().get_child_value(0).get_string()[0], 'enum');
        for (const p of Object.keys(SIDES))
            ok(key.range_check(GLib.Variant.new_string(p)), p);
        ok(!key.range_check(GLib.Variant.new_string('middle')));
    });

    await test('every icon name One Bar uses exists in the icon theme (a missing one would only log a pixbuf line, which is Shell noise)', () => {
        const theme = new St.IconTheme();
        for (const name of ['system-shutdown-symbolic', 'pan-down-symbolic', 'pan-start-symbolic', 'pan-up-symbolic', 'pan-end-symbolic'])
            ok(theme.has_icon(name), `${name} resolves`);
    });
    // ------------------------------------------------------------------ OverflowTray alone
    await test('OverflowTray: sweeps third-party, keeps built-ins, arrow before quick settings, clean destroy', async () => {
        const a = addFake(), kids0 = rbox().get_n_children(), ui0 = uiKids();
        const handlers0 = liveHandlers(rbox(), Main.overview);
        const tray = new OverflowTray().build(St.Side.BOTTOM);
        ok(a.container.get_parent() !== rbox(), 'third-party indicator left the bar');
        ok(P().statusArea.quickSettings.container.get_parent() === rbox(), 'quickSettings stays');
        ok(P().statusArea.dateMenu.container.get_parent() === P()._centerBox, 'dateMenu stays');
        ok(tray._button.visible && tray._button.get_parent() === rbox(), 'arrow visible in the right box');
        const kids = rbox().get_children();
        eq(kids.indexOf(tray._button), kids.indexOf(P().statusArea.quickSettings.container) - 1, 'arrow just before quick settings');
        ok(!tray.isOpen);
        tray.destroy();
        ok(a.container.get_parent() === rbox(), 'indicator restored into the right box, not destroyed');
        eq(rbox().get_n_children(), kids0, 'right box children restored');
        eq(uiKids(), ui0, 'no leaked chrome');
        eq(liveHandlers(rbox(), Main.overview), handlers0, 'no leaked handlers');
    });
    await test('OverflowTray: destroy restores the original indicator order', async () => {
        const [a, b, c] = [addFake(), addFake(), addFake()];   // each lands at index 0: c, b, a
        const before = rbox().get_children();
        const tray = new OverflowTray().build(St.Side.TOP);
        ok([a, b, c].every(i => i.container.get_parent() !== rbox()), 'all swept');
        tray.destroy();
        eq(rbox().get_children().map(k => before.indexOf(k)), before.map((_, i) => i), 'same order as before');
    });
    await test('OverflowTray: arrow icon and popup side follow setSide()', () => {
        const tray = new OverflowTray().build(St.Side.BOTTOM);
        for (const [pos, s] of Object.entries(SIDES)) {
            tray.setSide(s);
            eq(tray._icon.icon_name, ARROWS[pos], pos);
            eq(tray._popup._arrowSide, s, pos);
        }
        tray.destroy();
    });
    await test('OverflowTray: late indicators are swept after idle, click toggles, overview closes it', async () => {
        const tray = new OverflowTray().build(St.Side.TOP);
        ok(!tray._button.visible, 'hidden while empty');
        const late = addFake();
        ok(late.container.get_parent() === rbox(), 'sweep is deferred, not reentrant');
        await sleep(200);
        ok(late.container.get_parent() !== rbox(), 'swept after idle');
        ok(tray._button.visible, 'arrow shown');
        const later = addFake();
        await sleep(200);
        ok(later.container.get_parent() !== rbox(), 'a second late indicator is swept too');
        await click(...centre(tray._button));
        ok(tray.isOpen && Main.modalCount === 0, 'opens on click and is non-modal');
        await click(...centre(tray._button));
        await sleep(400);
        ok(!tray.isOpen, 'closes on the second click');
        tray._toggle();
        ok(tray.isOpen);
        Main.overview.show();
        await sleep(800);
        ok(!tray.isOpen, 'closed by the overview');
        Main.overview.hide();
        await sleep(800);
        tray.destroy();
    });
    await test('OverflowTray: destroy with a pending sweep does not sweep afterwards', async () => {
        const tray = new OverflowTray().build(St.Side.TOP), x = addFake();
        tray.destroy();
        await sleep(200);
        ok(x.container.get_parent() === rbox(), 'not swept after destroy');
    });
    await test('OverflowTray: destroy while open; emptied tray closes and hides the arrow', async () => {
        const f = addFake(), tray = new OverflowTray().build(St.Side.TOP);
        await sleep(150);
        tray._toggle();
        await sleep(400);
        ok(tray.isOpen);
        f.destroy();
        await sleep(150);
        ok(!tray.isOpen && !tray._button.visible, 'popup closed and arrow hidden when the tray empties');
        const g = addFake();
        await sleep(200);
        tray._toggle();
        await sleep(300);
        tray.destroy();
        ok(g.container.get_parent() === rbox(), 'restored although the popup was open');
    });

    // ------------------------------------------------------------------ ClockBubble alone
    const clock = () => P().statusArea.dateMenu;
    await test('ClockBubble: shows after 1.5 s of hover, live text, hides on unhover and calendar', async () => {
        const ui0 = uiKids(), b = new ClockBubble().build(St.Side.TOP);
        await move(900, 500);
        await move(...centre(clock()), 100);
        ok(clock().hover, 'pointer hovers the clock');
        await sleep(1000);
        ok(!b._popup.visible, 'not shown at 1.1 s');
        await sleep(700);
        ok(b._popup.visible, 'shown at 1.8 s');
        eq(b._label.text, clock()._clockDisplay.text);
        clock()._clockDisplay.text = 'LIVE 12:34';
        eq(b._label.text, 'LIVE 12:34', 'text stays live');
        await move(900, 500, 200);
        ok(!b._popup.visible, 'hidden on unhover');
        await move(...centre(clock()), 100);
        await sleep(1000);
        await move(900, 500, 100);
        await move(...centre(clock()), 100);
        await sleep(1000);
        ok(!b._popup.visible, 'timer restarts from zero after a re-enter');
        clock().menu.open();
        await sleep(500);
        ok(!b._popup.visible, 'hidden when the calendar opens');
        clock().menu.close();
        await sleep(300);
        await move(900, 500, 100);
        await move(...centre(clock()), 100);
        await sleep(2300);
        ok(b._popup.visible);
        b.destroy();
        eq(uiKids(), ui0, 'no leaked chrome');
        await move(900, 500);
    });
    await test('ClockBubble: destroy cancels the pending timer', async () => {
        const n = uiKids(), b = new ClockBubble().build(St.Side.TOP);
        await move(...centre(clock()), 300);
        ok(b._showTimer, 'timer pending');
        b.destroy();
        ok(!b._showTimer, 'timer cleared');
        await sleep(2500);
        eq(uiKids(), n);
        await move(900, 500);
    });
    await test('ClockBubble: popup side follows setSide()', () => {
        const b = new ClockBubble().build(St.Side.TOP);
        for (const s of Object.values(SIDES)) {
            b.setSide(s);
            eq(b._popup._arrowSide, s);
        }
        b.destroy();
    });

    // ------------------------------------------------------------------ pieces of the extension
    await test('position setting drives _side and _edgeDir', async () => {
        await fresh();
        for (const [pos, s] of Object.entries(SIDES)) {
            settings().set_string('position', pos);
            eq(barSide(), s, pos);
            eq(edgeDir().map(Math.abs).reduce((x, y) => x + y), 1, `${pos} unit vector`);
        }
    });
    await test('_placeLabel: label sits on the inside for every edge and is clamped to the stage', async () => {
        await fresh();
        const label = ourDash()._showAppsIcon.label;   // a real, themed dash label
        label.set_text('Tooltip');
        label.show();
        const gap = label.get_theme_node().get_length('-y-offset');
        const item = (x, y, w, h) => ({label, get_transformed_position: () => [x, y], get_transformed_size: () => [w, h]});
        for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
            setEdgeDir([dx, dy]);
            const [x, y, w, h] = [800, 500, 44, 44];
            placeLabel(item(x, y, w, h));
            const [lw, lh] = [label.width, label.height];
            if (dy)
                near(label.y, dy > 0 ? y - lh - gap : y + h + gap, 0.5, `${dx},${dy} offset`);
            if (dx)
                near(label.x, dx > 0 ? x - lw - gap : x + w + gap, 0.5, `${dx},${dy} offset`);
            if (dy)
                near(label.x, x + (w - lw) / 2, 0.5, `${dx},${dy} centred`);
            if (dx)
                near(label.y, y + (h - lh) / 2, 0.5, `${dx},${dy} centred`);
        }
        setEdgeDir([0, 1]);
        placeLabel(item(-500, 2000, 44, 44));
        ok(label.x >= 0 && label.y <= global.stage.height - label.height, 'clamped low');
        placeLabel(item(5000, -900, 44, 44));
        ok(label.x <= global.stage.width - label.width && label.y >= 0, 'clamped high');
        label.hide();
        // A label shown, moved and hidden by hand is destroyed (by the next disable) only after a frame: destroyed in the
        // same frame, Clutter still lays it out (CLUTTER_IS_TEXT / dash-label criticals in the log).
        await sleep(100);
    });
    await test('an open tray popup or clock bubble does not stay behind when the bar gets thicker', async () => {
        addFake();
        await fresh({position: 'bottom'});
        const btn = overflowTray()._button, clock = P().statusArea.dateMenu;
        await sleep(300);
        // Open, or else just above its source (popup bottom within the gap above the source's top).
        const clear = (popup, source) => {
            const [, py, , ph] = rect(popup), [, sy] = rect(source);
            return !popup.visible || (py + ph <= sy + 2 && py + ph > sy - 40) || `popup bottom ${py + ph}, source top ${sy}`;
        };
        await click(...centre(btn));
        await sleep(500);
        ok(overflowTray().isOpen, 'tray open');
        settings().set_int('thickness', 96);
        await sleep(500);
        eq(clear(overflowTray()._popup, btn), true, 'tray popup');
        await move(...centre(clock), 2500);   // the bubble shows after 1.5 s of hover
        ok(clockBubble()._popup.visible, 'bubble open');
        settings().set_int('thickness', 48);
        await sleep(500);
        eq(clear(clockBubble()._popup, clock), true, 'clock bubble');
    });
    await test('injected wrappers survive _dash being null', async () => {
        await fresh();
        const dash = ourDash();
        const container = new DashItemContainer();   // not ours: the wrapper must just call through
        container.setChild(new St.Button({label: 'x'}));
        container.setLabelText('x');
        Main.uiGroup.add_child(container);
        container.show(false);
        await sleep(100);   // allocated before showLabel() places the label from its position (else a NaN allocation)
        setOurDash(null);
        try {
            container.showLabel();
            container.hideLabel();
            const icon = Main.overview.dash._box.get_children().map(c => c.child).find(c => c?.app);
            ok(icon, 'the overview dash has an app icon to call popupMenu() on');
            icon.popupMenu();
            closeMenu(icon._menu);
            await sleep(300);   // the label's hide animation ends before the container (and its label) is destroyed
        } finally {
            setOurDash(dash);
            container.destroy();
        }
        await disable();
    });
});
