// SPDX-License-Identifier: GPL-3.0-or-later
// What the bar changes in the quick-settings button: a power icon beside the stock system indicator, and the battery
// glyph lined up in a vertical bar. Private internals touched: docs/INTERNALS.md.
import Gio from 'gi://Gio';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {UndoStack} from './undoStack.js';

export class QuickSettingsTweaks {
    // `placement` is the bar's Placement (read live).
    constructor({placement}) {
        this._placement = placement;
        this._quickSettings = Main.panel.statusArea.quickSettings;
        this._powerIcon = null;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            this._undo.on(St.Settings.get(), 'notify::gtk-icon-theme', () => this.alignBattery());
            this._undo.do(() => this._addPowerIcon(), () => this._removePowerIcon());
            this._hookSystem();
            this._syncPowerIcon();
            const indicators = this._quickSettings._indicators;
            this._undo.on(indicators, 'child-added', (_box, child) => this._onIndicatorAdded(child));
        });
    }

    destroy() {
        this._undo.run();
    }

    // Each indicator's own icons stack too (e.g. Wi-Fi + VPN).
    setOrientation(orientation) {
        const indicators = this._quickSettings._indicators;
        indicators.orientation = orientation;
        for (const child of indicators.get_children()) {
            if (child instanceof St.BoxLayout)
                child.orientation = orientation;
        }
    }

    // Yaru draws the battery 3/16 of the icon right of centre in its charging, charged and plugged-in glyphs, to make
    // room for the bolt. In a vertical bar, shift those back so the battery lines up with the icons above and below.
    alignBattery() {
        const icon = this._quickSettings._system?._indicator;
        if (!icon)
            return;
        const names = icon.gicon instanceof Gio.ThemedIcon ? icon.gicon.get_names() : [];
        const yaru = St.Settings.get().gtk_icon_theme.startsWith('Yaru');
        const offCentre = /-(charging|charged|plugged-in)-symbolic$/.test(names[0] ?? '');
        const shifted = this._placement.isVertical && yaru && offCentre;
        icon.translation_x = shifted ? -3 / 16 * icon.width : 0;
    }

    // A power icon, so the quick-settings button is recognisable (the stock one shows the battery on laptops; with no
    // battery it already shows this very icon, so ours is shown only while the battery toggle is).
    _addPowerIcon() {
        this._powerIcon = new St.Icon({icon_name: 'system-shutdown-symbolic', style_class: 'system-status-icon',
            visible: false});
        this._quickSettings._indicators.add_child(this._powerIcon);
    }

    // Disable puts the system indicator back last, where the stock shell adds it.
    _removePowerIcon() {
        this._powerIcon?.destroy();
        const system = this._systemInBox();
        if (system)
            this._quickSettings._indicators.set_child_above_sibling(system, null);
    }

    // (The system indicator is created before it is added.)
    _systemInBox() {
        const {_system: system, _indicators: indicators} = this._quickSettings;
        return system?.get_parent() === indicators ? system : null;
    }

    // The stock system indicator may not exist yet at login: it is hooked when it lands in the box.
    _hookSystem() {
        const system = this._quickSettings._system;
        if (!system)
            return;
        const align = () => this.alignBattery();
        this._undo.on(system._systemItem.powerToggle, 'notify::visible', () => this._syncPowerIcon());
        this._undo.on(system._indicator, 'notify::gicon', align, 'notify::width', align);
        this.alignBattery();
    }

    // With a battery, the system indicator leads the non-privacy icons and the power icon ends the group; without one
    // the system indicator itself shows the power glyph and ends the group.
    _syncPowerIcon() {
        const indicators = this._quickSettings._indicators, system = this._systemInBox();
        const battery = Boolean(this._quickSettings._system?._systemItem.powerToggle.visible);
        this._powerIcon.visible = battery;
        if (battery && system)
            indicators.set_child_below_sibling(system, this._quickSettings._brightness ?? null);
        const last = battery || !system ? this._powerIcon : system;
        indicators.set_child_above_sibling(last, null);
    }

    _onIndicatorAdded(child) {
        if (child === this._quickSettings._system)
            this._hookSystem();
        if (child instanceof St.BoxLayout)
            child.orientation = this._quickSettings._indicators.orientation;   // a late indicator stacks too
        this._syncPowerIcon();   // after _hookSystem(): once per arrival; keeps the power glyph last
    }
}
