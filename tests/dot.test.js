// The unread dot beside the clock (its layout: notifications.test.js): other notification kinds, clicks, auto-hide, rapid toggling, the overflow tray,
// the keyboard, enable/disable cycles, a failing enable() and other extensions' changes.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {
    harness, test, ok, eq, near, defer, fresh, disable, enable, ext, sleep, rect, centre, isVertical, snapshot, same, setPref,
    addFake, panel, click, move, parkPointer, pressKey, closeMenu, liveHandlers, liveSources, visiblePx, sliver, clock, label,
    dot, boxes, row, gap, pad, lines, plain, layout, natural, notify, addExpanding, relaidOut, side, POSITIONS, H, W, barActor,
    overflowTray, barSide, boxWrappers, undoSize
} from './lib.js';

const mkSource = title => {
    const s = new MessageTray.Source({title, iconName: 'dialog-information-symbolic'});
    Main.messageTray.add(s);
    let gone = false;
    s.connect('destroy', () => (gone = true));
    defer(() => gone || s.destroy());
    return s;
};
// Boxes take only their natural size along the bar; the clock and its dot are inside the bar, text unchanged.
function sane(pos, before, msg) {
    const v = isVertical(pos);
    natural(v, msg);
    if (v) {
        const [bx, , bw] = rect(barActor()), [x, y, w, h] = rect(dot()), [, ty, , th] = rect(label());
        near(rect(label())[2], before.width, 1, `${msg}: text width`);
        eq(lines(), before.lines, `${msg}: lines`);
        if (dot().visible) {
            ok(w > 0 && x >= bx - .5 && x + w <= bx + bw + .5, `${msg}: dot inside the bar`);
            ok(y + h <= ty + 1 || y >= ty + th - 1, `${msg}: dot clear of the text`);
            ok(!pad().visible, `${msg}: spacer hidden`);
        }
    }
}

// Errors logged from now on, until the test ends.
function logged() {
    const errors = [], real = globalThis.logError;
    globalThis.logError = e => errors.push(String(e));
    defer(() => (globalThis.logError = real));
    return errors;
}

export const run = harness(async () => {
    const clean = {}, before = {};
    for (const pos of POSITIONS) {
        await fresh({position: pos, 'clock-bubble': false});
        clean[pos] = layout();
        before[pos] = await plain();
    }

    // ---- 0. the dot's very first showing in a vertical bar (never styled before: this must be the first dot of the shell)
    await test('left: the first dot ever shown is measured at once with its styled size', async () => {
        await fresh({position: 'left', 'clock-bubble': false});
        ok(!dot().visible, 'not shown yet');
        const s = mkSource('First');
        notify(s);
        await sleep(60);
        await relaidOut(clock());
        ok(dot().visible, 'dot shown');
        const [, , , ch] = rect(clock()), [, , , th] = rect(label()), [, , , h] = rect(dot());
        near(ch, th + h + gap(), 1, 'clock = text + dot + gap, at once');
        ok(h > 8, `the dot has its styled size (${h})`);
        sane('left', before.left, 'first dot');
    });
    await test('the wrappers hold the boxes with expand flags false on both axes, and stay so while an expanding child shows', async () => {
        await fresh({position: 'left', 'clock-bubble': false, 'overflow-tray': false});
        const flags = () => boxWrappers().map(w => [w.x_expand, w.y_expand, w.get_children().length]);
        eq(flags(), [[false, false, 1], [false, false, 1], [false, false, 1]], 'wrapper flags');
        const [, t] = addExpanding('right');
        await sleep(400);
        for (const shown of [false, true]) {
            t.visible = shown;
            await sleep(400);
        }
        eq(flags(), [[false, false, 1], [false, false, 1], [false, false, 1]], 'wrapper flags after an expanding child showed');
    });
    for (const pos of POSITIONS) {
        await test(`${pos}: a box holding only plain actors that do not expand is still as thick as the bar`, async () => {
            await fresh({position: pos, 'clock-bubble': false, 'overflow-tray': false});
            const mid = panel()._centerBox, kids = mid.get_children(), icon = new St.Icon({icon_name: 'dialog-information-symbolic', icon_size: 16});
            kids.forEach(k => mid.remove_child(k));
            mid.add_child(icon);
            defer(() => (icon.destroy(), kids.forEach(k => mid.add_child(k))));
            await sleep(400);
            const v = isVertical(pos), [a, b] = [mid, icon].map(x => rect(x)), t = rect(barActor());
            near(a[v ? 2 : 3], 48, 1, 'the box across the bar');
            near(b[v ? 0 : 1] + b[v ? 2 : 3] / 2, t[v ? 0 : 1] + 24, 1.5, 'the icon centred across the bar');
        });
    }
    await test('the dot shown after a thickness change while hidden is measured at once with the new size', async () => {
        await fresh({position: 'left', 'clock-bubble': false});
        notify(mkSource('Thick0')).destroy();
        await sleep(600);
        ok(!dot().visible, 'hidden');
        for (const thickness of [96, 32, 128]) {
            setPref('thickness', thickness);
            await sleep(500);
            const n2 = notify(mkSource(`Thick${thickness}`));
            await sleep(80);
            await relaidOut(clock());
            ok(dot().visible, 'dot shown');
            const [, , , ch] = rect(clock()), [, , , th] = rect(label()), [, , , h] = rect(dot());
            near(ch, th + h + gap(), 1, `${thickness}: clock = text + dot + gap, at once`);
            n2.destroy();
            await sleep(400);
        }
    });

    // ---- 1. kinds of notification that show the dot
    for (const pos of ['left', 'bottom']) {
        const kinds = {
            'one low': () => { notify(mkSource('A')); },
            'three sources low': () => { for (const t of 'ABC') notify(mkSource(t)); },
            'ten in one source': () => { const s = mkSource('S'); for (let i = 0; i < 12; i++) notify(s); },
            'normal (banner then unread)': () => { notify(mkSource('N'), MessageTray.Urgency.NORMAL); },
            'five normal at once (queue full)': () => { for (let i = 0; i < 5; i++) notify(mkSource(`Q${i}`), MessageTray.Urgency.NORMAL); },
            'critical': () => { notify(mkSource('C'), MessageTray.Urgency.CRITICAL); },
            'banners off for the source': () => {
                const s = mkSource('B');
                Object.defineProperty(s.policy, 'showBanners', {get: () => false});
                notify(s, MessageTray.Urgency.NORMAL);
            },
        };
        for (const [kind, make] of Object.entries(kinds)) {
            await test(`${pos}: ${kind}`, async () => {
                await fresh({position: pos, 'clock-bubble': false});
                make();
                for (const wait of [300, 1500, ...(pos === 'left' && /normal/.test(kind) ? [9000] : [])]) {   // (banners take a while to go)
                    await sleep(wait);
                    sane(pos, before[pos], `${kind} @${wait}`);
                    if (!dot().visible)
                        eq(layout(), clean[pos], `${kind} @${wait}: dot hidden, layout as clean`);
                }
                Main.messageTray._notificationQueue?.splice?.(0);
            });
        }
    }

    // ---- 2. clicking the clock and an indicator while the dot shows
    for (const pos of POSITIONS) {
        await test(`${pos}: clicking the clock and a third-party indicator with the dot shown opens menus on the right side`, async () => {
            await fresh({position: pos, 'clock-bubble': false, 'overflow-tray': false});
            notify(mkSource('A'));
            await sleep(600);
            ok(dot().visible, 'dot shown');
            const f = addFake('right');
            await sleep(300);
            for (const [name, a] of [['clock', clock()], ['fake', f], ['quick settings', panel().statusArea.quickSettings]]) {
                await click(...centre(a));
                await sleep(500);
                ok(a.menu.isOpen, `${name} menu opens`);
                const [mx, my, mw, mh] = rect(a.menu._boxPointer), [bx, by, bw, bh] = rect(barActor());
                const ok1 = {left: mx >= bx + bw - 1, right: mx + mw <= bx + 1, top: my >= by + bh - 1, bottom: my + mh <= by + 1}[pos];
                ok(ok1, `${name} menu ${[mx, my, mw, mh].map(Math.round)} on the inner side of the bar ${[bx, by, bw, bh].map(Math.round)}`);
                ok(mx >= 0 && my >= 0 && mx + mw <= W + 1 && my + mh <= H + 1, `${name} menu on screen`);
                closeMenu(a.menu);
                await sleep(300);
            }
            await parkPointer();
        });
    }

    // ---- 3. auto-hide, the dot appearing while hidden
    for (const pos of POSITIONS) {
        await test(`${pos}: auto-hide, the dot appears while the bar is hidden`, async () => {
            await fresh({position: pos, 'auto-hide': true, 'clock-bubble': false});
            await sleep(1500);
            eq(visiblePx(pos), 1, 'hidden');
            const n = notify(mkSource('A'));
            await sleep(1500);
            ok(dot().visible, 'dot');
            await move(...sliver(pos), 500);
            await sleep(500);
            sane(pos, before[pos], 'revealed');
            await parkPointer();
            await sleep(1500);
            eq(visiblePx(pos), 1, 'hidden again');
            n.destroy();
            await sleep(500);
            await move(...sliver(pos), 500);
            await sleep(500);
            eq(layout(), clean[pos], 'dot gone, revealed: as clean');
            await parkPointer();
        });
    }

    // ---- 4. rapid toggling
    for (const pos of ['left', 'bottom']) {
        await test(`${pos}: the dot toggling rapidly leaves a sane layout (and the 20-writes guard intact)`, async () => {
            await fresh({position: pos, 'clock-bubble': false});
            const n = notify(mkSource('A'));
            await sleep(500);
            for (let i = 0; i < 200; i++)
                dot().visible = !dot().visible;   // synchronous flips
            for (let i = 0; i < 40; i++) {
                dot()._settings.set_boolean('show-banners', i % 2 === 1);
                await sleep(15);
            }
            dot()._settings.reset('show-banners');
            await sleep(600);
            ok(dot().visible, 'visible at the end');
            sane(pos, before[pos], 'after flips');
            n.destroy();
            await sleep(500);
            eq(layout(), clean[pos], 'as clean');
        });
    }

    // ---- 5. the overflow tray with the wrappers, dot showing
    for (const pos of ['left', 'bottom']) {
        await test(`${pos}: overflow tray opens and sweeps new indicators while the dot shows`, async () => {
            await fresh({position: pos, 'clock-bubble': false});
            const f1 = addFake('right');
            notify(mkSource('A'));
            await sleep(800);
            ok(overflowTray()._content.contains(f1.container), 'first fake swept');
            await click(...centre(overflowTray()._button));
            await sleep(500);
            ok(overflowTray().isOpen, 'tray open');
            const f2 = addFake('right');
            await sleep(600);
            ok(overflowTray()._content.contains(f2.container), 'late fake swept');
            const [x, y] = centre(f2);
            ok(f2.contains(global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y)), 'late fake reachable');
            sane(pos, before[pos], 'tray open');
            overflowTray()._toggle();
            await sleep(400);
            ok(!overflowTray().isOpen, 'closed');
            await disable();
            ok(panel()._rightBox.contains(f1.container) && panel()._rightBox.contains(f2.container), 'disable gives them back');
            await enable();
        });
    }

    // ---- 6. keyboard
    await test('Tab and Ctrl+Alt+Tab with the dot shown reach every stop in the wrapped boxes', async () => {
        for (const pos of ['left', 'bottom']) {
            await fresh({position: pos, 'clock-bubble': false, 'overflow-tray': false});
            notify(mkSource('A'));
            await sleep(600);
            const f = addFake('right');
            await sleep(300);
            Main.ctrlAltTabManager.focusGroup(Main.ctrlAltTabManager._items.find(i => i.name === 'Top Bar'));
            await sleep(300);
            const stops = [];
            for (let i = 0; i < 14; i++) {
                const k = global.stage.key_focus;
                ok(k && barActor().contains(k) && k.mapped, `${pos}: stop ${i} mapped inside the bar: ${k}`);
                stops.push(k);
                await pressKey(Clutter.KEY_Tab);
            }
            const P = panel().statusArea;
            for (const a of [P.activities, P.dateMenu, P.quickSettings, f])
                ok(stops.includes(a), `${pos}: Tab reaches ${a}`);
            global.stage.set_key_focus(null);
        }
    });

    // ---- 7. leaks over 20 cycles with the dot toggling
    await test('20 enable/disable cycles with the dot toggling in between leak nothing', async () => {
        const n = notify(mkSource('A'));
        const count = a => 1 + a.get_children().reduce((s, c) => s + count(c), 0);
        const watched = () => [...boxes(), panel(), clock(), row(), dot(), label(), Main.overview, Main.layoutManager];
        await fresh();
        await disable();
        await sleep(300);
        const base = snapshot(), h0 = liveHandlers(...watched()), s0 = liveSources().length, a0 = count(global.stage);
        let undo0;
        for (let i = 0; i < 20; i++) {
            await fresh({position: POSITIONS[i % 4], 'clock-bubble': i % 3 === 0});
            undo0 ??= undoSize();
            eq(undoSize(), undo0, `undo stack size, cycle ${i}`);
            dot().visible = i % 2 === 0;
            await sleep(100);
            dot().visible = i % 2 === 1;
            await sleep(100);
            await disable();
            await sleep(100);
        }
        await sleep(900);
        dot().visible = true;
        same(base, 'after 20 cycles');
        eq(liveHandlers(...watched()), h0, 'signal handlers');
        eq(liveSources().length, s0, `GLib sources: ${liveSources()}`);
        near(count(global.stage), a0, 3, 'actor count');
        n.destroy();
    });

    // ---- 8. enable() that throws after any step, dot showing, vertical
    await test('a throw after each step of enable() (change ran, then threw) rolls back to stock, the dot showing', async () => {
        notify(mkSource('A'));
        await fresh({position: 'left'});
        await disable();
        await sleep(300);
        const base = snapshot(), proto = Object.getPrototypeOf(ext().stateObj), realDo = proto._do, realLog = globalThis.logError, logged = [];
        globalThis.logError = (e, ...a) => (logged.push(String(e)), realLog(e, ...a));
        defer(() => ((proto._do = realDo), (globalThis.logError = realLog)));
        setPref('position', 'left');
        let step = 1;
        for (; ; step++) {
            let n = 0;
            proto._do = function (change, undo) {
                if (++n !== step)
                    return realDo.call(this, change, undo);
                this._undo.push(undo);
                change();
                throw new Error('injected');
            };
            let thrown = null;
            try {
                ext().stateObj.enable();
            } catch (e) {
                thrown = e.message;
            }
            proto._do = realDo;
            if (thrown === null) {
                ext().stateObj.disable();
                break;
            }
            eq(thrown, 'injected', `step ${step}`);
            await sleep(150);
            same(base, `after a throw after step ${step}`);
            eq(logged, [], `no undo failed after step ${step}`);
        }
        ok(step > 30, `steps tried ${step - 1}`);
    });

    // ---- 9. other extensions
    await test('an indicator destroyed while enabled; one inserted into _rightBox; Activities destroyed: position changes still work', async () => {
        await fresh({position: 'left', 'clock-bubble': false});
        const f = addFake('right', true);
        await sleep(300);
        const g = new St.Label({text: 'x', y_expand: true});
        panel()._rightBox.insert_child_at_index(g, 0);
        await sleep(300);
        natural(true, 'indicators changed');
        f.destroy();
        g.destroy();
        notify(mkSource('A'));
        await sleep(400);
        const errors = logged();
        panel().statusArea.activities.destroy();
        for (const p of ['bottom', 'left', 'top', 'right']) {
            setPref('position', p);
            await sleep(500);
        }
        eq(errors, [], 'no errors');
        await fresh({position: 'left'});   // (the stock panel lost Activities for the rest: keep this test last-ish)
    });
    // Change the clock while one-bar is off, enable it and move it to another edge, put the change back.
    await test("another extension removes or replaces the clock's dot, spacer or text: enable and edge changes do not throw", async () => {
        const r = row(), d = dot(), kids = r.get_children(), remove = a => () => (r.remove_child(a), () => r.insert_child_at_index(a, kids.indexOf(a)));
        const cases = {
            'remove the spacer': remove(pad()),
            'remove the dot': remove(d),
            'replace the dot': () => (clock()._indicator = new St.Icon({icon_name: 'dialog-information-symbolic'}), () => (clock()._indicator = d)),
        };
        for (const [what, change] of Object.entries(cases)) {
            await fresh({position: 'bottom', 'clock-bubble': false});
            await disable();
            const restore = change(), errors = logged();
            try {
                await enable();
                for (const p of ['left', 'bottom']) {
                    setPref('position', p);
                    await sleep(400);
                }
            } finally {
                await disable();
                restore();
            }
            eq(errors, [], what);
        }
    });
    await test('the clock without its row (removed by another extension): no edge, nor disable(), throws', async () => {
        await disable();
        const r = row(), base = snapshot();
        await fresh({position: 'bottom', 'clock-bubble': false});
        const errors = logged();
        clock().remove_child(r);
        try {
            for (const pos of ['left', 'top', 'right', 'bottom', 'left']) {
                setPref('position', pos);
                await sleep(400);
                eq(barSide(), side(pos), `the bar moved ${pos}`);
            }
        } finally {
            await disable();
            clock().add_child(r);
        }
        eq(errors, [], 'logged errors');
        await sleep(400);
        same(base, 'row back', ['clockPrefH']);
    });
    await test('the clock\'s text taken out of its row (the row stays): no edge, nor disable(), throws', async () => {
        await disable();
        const label = clock()._clockDisplay, parent = label.get_parent(), at = parent.get_children().indexOf(label), base = snapshot();
        await fresh({position: 'bottom', 'clock-bubble': false});
        const errors = logged();
        parent.remove_child(label);
        try {
            for (const pos of ['left', 'top', 'right', 'bottom', 'left']) {
                setPref('position', pos);
                await sleep(400);
                eq(barSide(), side(pos), `the bar moved ${pos}`);
            }
        } finally {
            await disable();
            parent.insert_child_at_index(label, at);
        }
        eq(errors, [], 'logged errors');
        await sleep(400);
        same(base, 'text back', ['clockPrefH']);
    });
    await disable();

    // ---- scale factor 2 and 3, the dot showing
    await test('left: a ThemeContext scale factor 1 -> 2 -> 3 -> 1 with the dot showing keeps the clock = text + dot', async () => {
        const ctx = St.ThemeContext.get_for_stage(global.stage);
        defer(async () => (ctx.scale_factor = 1, await sleep(500)));
        await fresh({position: 'left', 'clock-bubble': false});
        notify(mkSource('Scale'));
        await sleep(600);
        ok(dot().visible, 'dot shown');
        for (const s of [2, 3, 1]) {
            ctx.scale_factor = s;
            await sleep(900);
            const [bx, , bw] = rect(barActor()), [x, , w, h] = rect(dot()), [, , , th] = rect(label()), [, , , ch] = rect(clock());
            near(bw, 48 * s, 1, `@${s}: bar thickness`);
            ok(w > 0 && x >= bx - .5 && x + w <= bx + bw + .5, `@${s}: dot inside the bar (${x}+${w} in ${bx}+${bw})`);
            near(ch, th + h + gap(), 1.5, `@${s}: clock = text + dot + gap`);
            natural(true, `@${s}`);
        }
    });

    // (The stock clock keeps the destroyed parts for the rest of the shell: nothing after this.)
    await test("the clock's spacer, then its dot, destroyed while enabled: edge changes and text changes do not throw", async () => {
        for (const part of [pad, dot]) {
            await fresh({position: 'left', 'clock-bubble': false});
            const errors = logged();
            part().destroy();
            for (const p of ['bottom', 'left']) {
                setPref('position', p);
                await sleep(500);
            }
            label().text += ' ';
            await sleep(200);
            await disable();
            eq(errors, [], part.name);
        }
    });
});
