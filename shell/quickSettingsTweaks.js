// SPDX-License-Identifier: GPL-3.0-or-later
// What the bar changes in the quick-settings button: a power icon beside the stock system indicator, and the battery glyph
// lined up in a vertical bar. Private internals touched: docs/INTERNALS.md.
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UndoStack} from './undoStack.js';

export class QuickSettingsTweaks {
    // `placement` is the bar's Placement (read live).
    constructor({placement}) {
        this._placement = placement;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            const qs = Main.panel.statusArea.quickSettings;
            // A power icon, so the quick-settings button is recognisable (the stock one shows the battery on laptops;
            // with no battery it already shows this very icon, so ours is shown only while the battery toggle is).
            // The stock system indicator may not exist yet at login: hook it when it lands in the box.
            // Order: with a battery, the system indicator leads the non-privacy icons and the power icon ends the group;
            // without one the system indicator itself shows the power glyph and ends the group. Disable puts it back
            // last, where the stock shell adds it.
            let powerIcon;
            const systemInBox = () => qs._system?.get_parent() === qs._indicators ? qs._system : null;   // (it is created before it is added)
            const syncPowerIcon = () => {
                const sys = systemInBox(), battery = !!qs._system?._systemItem.powerToggle.visible;
                powerIcon.visible = battery;
                if (battery && sys)
                    qs._indicators.set_child_below_sibling(sys, qs._brightness ?? null);
                qs._indicators.set_child_above_sibling(battery || !sys ? powerIcon : sys, null);   // the group's last
            };
            const alignBattery = () => this.alignBattery();
            const hookSystem = () => qs._system && (this._undo.on(qs._system._systemItem.powerToggle, 'notify::visible', syncPowerIcon),
                this._undo.on(qs._system._indicator, 'notify::gicon', alignBattery, 'notify::width', alignBattery), alignBattery());
            this._undo.on(St.Settings.get(), 'notify::gtk-icon-theme', alignBattery);
            this._undo.do(() => qs._indicators.add_child(powerIcon = new St.Icon({icon_name: 'system-shutdown-symbolic',
                style_class: 'system-status-icon', visible: false})),
            () => (powerIcon?.destroy(), systemInBox() && qs._indicators.set_child_above_sibling(qs._system, null)));
            hookSystem();
            syncPowerIcon();
            this._undo.on(qs._indicators, 'child-added', (_box, child) => (child === qs._system && hookSystem(),
                child instanceof St.BoxLayout && (child.orientation = qs._indicators.orientation),   // a late indicator stacks too
                syncPowerIcon()));   // after hookSystem(): once per arrival; keeps the power glyph last
        });
    }

    destroy() {
        this._undo.run();
    }

    // Each indicator's own icons stack too (e.g. Wi-Fi + VPN).
    setOrientation(orientation) {
        const indicators = Main.panel.statusArea.quickSettings._indicators;
        indicators.orientation = orientation;
        indicators.get_children().filter(c => c instanceof St.BoxLayout).forEach(c => (c.orientation = orientation));
    }

    // Yaru draws the battery 3/16 of the icon right of centre in its charging, charged and plugged-in glyphs, to make
    // room for the bolt. In a vertical bar, shift those back so the battery lines up with the icons above and below.
    alignBattery() {
        const icon = Main.panel.statusArea.quickSettings._system?._indicator;
        if (!icon)
            return;
        const shifted = this._placement.isVertical && St.Settings.get().gtk_icon_theme.startsWith('Yaru') &&
            /-(charging|charged|plugged-in)-symbolic$/.test(icon.gicon?.get_names?.()[0] ?? '');
        icon.translation_x = shifted ? -3 / 16 * icon.width : 0;
    }
}
