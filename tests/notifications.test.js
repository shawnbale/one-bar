// The unread dot beside the clock (a notification whose banner was not shown) must not break the bar's layout, and nor may
// any other expanding child that shows or hides inside an indicator.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {harness, test, ok, eq, near, defer, fresh, disable, inst, sleep, rect, span, isVertical, snapshot, same,
    setPref, showClockText, addFake, panel, POSITIONS, H, W} from './lib.js';

const clock = () => panel().statusArea.dateMenu, label = () => clock()._clockDisplay, dot = () => clock()._indicator;
const boxes = () => [panel()._leftBox, panel()._centerBox, panel()._rightBox];
const pad = () => clock().get_first_child().get_children().find(c => c.get_constraints().some(k => k.source === dot()));
const gap = () => clock().get_first_child().get_theme_node().get_length('spacing');   // the theme's (2 px in Yaru), as stock
const lines = () => label().clutter_text.get_layout().get_line_count();
// Everything whose place along the bar must not depend on the dot.
const layout = () => [...boxes(), inst()._dash, clock()].map(a => rect(a).map(Math.round));

// A real notification that shows no banner (low urgency), as the dot needs; gone when the test ends.
async function unread() {
    const n = new MessageTray.Notification({source: MessageTray.getSystemSource(), title: 'Unread', body: 'text',
        urgency: MessageTray.Urgency.LOW});
    let alive = true;
    n.connect('destroy', () => (alive = false));
    n.clear = async () => {
        alive && n.destroy();
        await sleep(600);
    };
    defer(n.clear);
    n.source.addNotification(n);
    await sleep(600);
    ok(dot().visible, 'the dot is shown');
    return n;
}
// The clock in a vertical bar while the dot shows: its text as wide, wrapped and unellipsized as before, the dot and it inside the bar.
function readable(before, msg) {
    const [bx, , bw] = rect(inst()._bar), [tx, ty, tw, th] = rect(label()), [x, y, w, h] = rect(dot()), [, cy, , ch] = rect(clock());
    near(tw, before.width, 1, `${msg}: text width`);
    eq(lines(), before.lines, `${msg}: text lines`);
    eq(label().clutter_text.get_layout().is_ellipsized(), false, `${msg}: ellipsized`);
    near(th, before.height, 1, `${msg}: text height`);
    ok(w > 0 && x >= bx - 0.5 && x + w <= bx + bw + 0.5, `${msg}: the dot (${x}+${w}) is inside the bar (${bx}+${bw})`);
    near(x + w / 2, bx + bw / 2, 1.5, `${msg}: the dot is centred across the bar`);
    ok(y + h <= ty + 1 || y >= ty + th - 1, `${msg}: the dot (${y}+${h}) is clear of the text (${ty}+${th})`);
    ok(Math.min(ty, y) >= cy - 1 && Math.max(ty + th, y + h) <= cy + ch + 1, `${msg}: text and dot are inside the clock (${cy}+${ch})`);
    near(ch, th + h + gap(), 1, `${msg}: no empty spacer`);
    ok(th <= inst()._bar.height / 4 + 1, `${msg}: text at most a quarter of the bar`);
}
const plain = () => ({width: rect(label())[2], height: rect(label())[3], lines: lines()});

export const run = harness(async () => {
    const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});   // (the shell's own memory backend; one for the whole file, so not put back)
    iface.set_string('clock-format', '24h');
    await sleep(500);   // (a height read before the relayout is the preferred one)
    const base = snapshot(), clean = {};
    // Taken before the shell's first notification: the displaced clock outlives the notification and the extension.
    for (const pos of POSITIONS) {
        await fresh({position: pos, 'clock-bubble': false});
        clean[pos] = layout();
    }

    for (const pos of POSITIONS) {
        await test(`${pos}: a notification that came and went leaves the layout as it was`, async () => {
            await fresh({position: pos, 'clock-bubble': false});
            eq(layout(), clean[pos], 'before');
            await (await unread()).clear();
            ok(!dot().visible, 'the dot is gone');
            eq(layout(), clean[pos], 'after');
            await fresh({position: pos, 'clock-bubble': false});
            eq(layout(), clean[pos], 're-enabled');
        });
        await test(`${pos}: while the dot shows, the clock takes only what it needs and fills the bar's thickness`, async () => {
            await fresh({position: pos, 'clock-bubble': false});
            await unread();
            const now = layout(), v = isVertical(pos), i = v ? 1 : 0;
            eq(now[0], clean[pos][0], 'left box');
            eq(now[2], clean[pos][2], 'right box');
            near(now[1][i] + now[1][i + 2], clean[pos][1][i] + clean[pos][1][i + 2], 1, 'the clock ends where it did');
            near(rect(clock())[v ? 2 : 3], 48, 1, 'across the bar');
            const grew = now[1][i + 2] - clean[pos][1][i + 2], size = rect(dot())[i + 2];
            near(grew, (v ? 1 : 2) * (size + gap()), 1.5, 'grew by the dot (and horizontally the spacer)');
            if (!v) {   // stock: the dot beside the text, balanced by the spacer
                const [x, , w] = rect(label()), [cx, , cw] = rect(clock());
                near(x + w / 2, cx + cw / 2, 1.5, 'the text stays centred');
                near(rect(pad())[2], size, 1, 'the stock spacer is kept');
            }
        });
    }
    for (const pos of ['left', 'right']) {
        for (const thickness of [32, 48, 64, 96, 128]) {
            await test(`${pos} ${thickness}: the clock stays readable with the dot`, async () => {
                for (const format of ['24h', '12h']) {
                    iface.set_string('clock-format', format);
                    await fresh({position: pos, thickness, 'clock-bubble': false});
                    const before = plain(), n = await unread();
                    readable(before, format);
                    await n.clear();
                    eq(plain(), before, `${format}: cleared`);
                }
                iface.set_string('clock-format', '24h');
            });
        }
    }
    await test('left: a new text, a new thickness and a new edge while the dot shows', async () => {
        await fresh({position: 'left', 'clock-bubble': false});
        await unread();
        defer(() => (label().text = clock()._clock.clock));
        await showClockText(label(), 'Wednesday Nov 29 05:48', 'Wednesday Nov 29 05:48');
        eq(label().clutter_text.get_layout().is_ellipsized(), false, 'ellipsized');
        near(rect(clock())[3], rect(label())[3] + rect(dot())[3] + gap(), 1, 'the new text is measured with the dot');
        label().text = clock()._clock.clock;
        setPref('thickness', 64);
        await sleep(500);
        near(rect(clock())[3], rect(label())[3] + rect(dot())[3] + gap(), 1, 'the new thickness');
        setPref('thickness', 48);
        setPref('position', 'bottom');
        await sleep(500);
        ok(pad().visible, 'the spacer is back in a horizontal bar');
        near(rect(dot())[1] + rect(dot())[3] / 2, H - 24, 1.5, 'the dot beside the text');
        ok(rect(dot())[0] >= rect(label())[0] + rect(label())[2] - 1, 'after the text');
        setPref('position', 'right');
        await sleep(500);
        near(rect(dot())[0] + rect(dot())[2] / 2, W - 24, 1.5, 'centred again');
    });
    await test('left: enabled while the dot shows, and Do Not Disturb hides it', async () => {
        await fresh({position: 'left', 'clock-bubble': false});
        const before = plain();
        await unread();
        await fresh({position: 'left', 'clock-bubble': false});
        readable(before, 'enabled');
        dot()._settings.set_boolean('show-banners', false);
        defer(() => dot()._settings.reset('show-banners'));
        await sleep(400);
        ok(!dot().visible, 'the dot is hidden');
        eq(plain(), before, 'Do Not Disturb');
        near(rect(clock())[3], before.height, 1, 'the dot leaves no room behind');   // (its own indicator appears in quick settings)
    });
    await test('a text too long for a quarter of the bar still ellipsizes beside the dot, inside the clock', async () => {
        await fresh({position: 'left', 'clock-bubble': false});
        await unread();
        defer(() => (label().text = clock()._clock.clock));
        label().text = 'word '.repeat(80);
        await sleep(400);
        const [, cy, , ch] = rect(clock()), [, ty, , th] = rect(label()), [, y, , h] = rect(dot());
        near(ch, H / 4 + h + gap(), 1, 'a quarter of the bar and the dot');
        eq(label().clutter_text.ellipsize, Pango.EllipsizeMode.END);
        ok(Math.min(ty, y) >= cy - 1 && Math.max(ty + th, y + h) <= cy + ch + 1, `text ${ty}+${th} and dot ${y}+${h} inside ${cy}+${ch}`);
    });
    // The same displacement through any indicator: its label expands (as many extensions' do) and shows or hides.
    for (const pos of POSITIONS) {
        for (const side of ['left', 'center', 'right']) {
            await test(`${pos}, ${side} box: an indicator's expanding label that hides and shows takes only its own room`, async () => {
                await fresh({position: pos, 'clock-bubble': false, 'overflow-tray': false});
                const b = addFake(side), text = new St.Label({text: 'abc', y_expand: true, y_align: Clutter.ActorAlign.CENTER});
                const row = new St.BoxLayout(), [icon] = b.get_children();
                b.remove_child(icon);
                row.add_child(icon);
                row.add_child(text);
                b.add_child(row);
                await sleep(400);
                for (const shown of [false, true]) {
                    text.visible = shown;
                    await sleep(400);
                    for (const x of boxes()) {
                        const [, , w, h] = rect(x), need = isVertical(pos) ? x.get_preferred_height(w)[1] : x.get_preferred_width(h)[1];
                        near(isVertical(pos) ? h : w, need, 1, `label ${shown ? 'shown' : 'hidden'}, box ${boxes().indexOf(x)}`);
                    }
                    near(rect(b)[isVertical(pos) ? 2 : 3], 48, 1, 'the indicator across the bar');
                }
            });
        }
    }
    await test('a child of the clock box that another extension added keeps its visibility', async () => {
        const mine = new St.Label({text: 'x'}), box = clock().get_first_child();
        box.insert_child_at_index(mine, 0);
        defer(() => mine.destroy());
        for (const pos of ['left', 'bottom']) {
            await fresh({position: pos, 'clock-bubble': false});
            const n = await unread();
            ok(mine.visible, `${pos} with the dot`);
            await n.clear();
            ok(mine.visible, `${pos} without`);
        }
    });
    await test('disable with the dot shown and after it: the stock clock exactly', async () => {
        await disable();
        const stock = () => ({orientation: clock().get_first_child().orientation, kids: clock().get_first_child().get_children().map(c => [c.visible, ...(c.visible ? [rect(c)[1], rect(c)[3]].map(Math.round) : [])]),
            expand: Object.entries(panel().statusArea).map(([k, i]) => [k, i?.x_expand, i?.y_expand])});
        const off = stock(), n = await unread(), on = stock();
        for (const pos of POSITIONS) {
            await fresh({position: pos, 'clock-bubble': false});
            await disable();
            await sleep(400);
            eq(stock(), on, `${pos}: with the dot`);
        }
        await fresh({position: 'left', 'clock-bubble': false});
        await n.clear();
        await disable();
        await sleep(400);
        eq(stock(), off, 'without');
        same(base, 'after the dot');
        // Nothing of ours may stay on the stock boxes: they take part in expanding as they do in a stock shell.
        clock().x_expand = false, clock().x_expand = true;
        ok(panel()._centerBox.needs_expand(Clutter.Orientation.HORIZONTAL), "the stock centre box follows its children's expand flag");
    });
    await disable();
});
