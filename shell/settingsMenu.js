// SPDX-License-Identifier: GPL-3.0-or-later
// The bar's context menu (right-click on the bar, or the Menu key while it has focus): actions and settings.
// Private internals touched: docs/INTERNALS.md.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {DashIcon} from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {cssColor} from './colors.js';
import {EDGES, MAX_PX, MIN_PX} from './placement.js';
import {UndoStack} from './undoStack.js';

const {KEY_PRESS, KEY_RELEASE} = Clutter.EventType;
// The color settings and their menu text, which is also the picker's title.
const COLORS = {'panel-color': 'Panel color', 'text-color': 'Font/system icons color'};

// The stock menu toggles itself on Return, Space and the arrow facing away from the edge pressed on its source actor
// (50: a key-press-event handler, 51: a KeyController). It should do so only with the bar itself focused: a focused
// button under it that did not take the key (Activities acts on the release) lets it bubble up to the bar.
class BarMenu extends PopupMenu.PopupMenu {
    _onKeyPress(...args) {
        return global.stage.key_focus === this.sourceActor ? super._onKeyPress(...args) : Clutter.EVENT_PROPAGATE;
    }
}

export class SettingsMenu {
    // `bar` is the bar actor, `thickness` the bar's Thickness, `colorPicker` the ColorPicker the color items start and
    // `colors` the Colors that know the theme's.
    constructor({settings, bar, thickness, colorPicker, colors}) {
        this._settings = settings;
        this._bar = bar;
        this._thickness = thickness;
        this._colorPicker = colorPicker;
        this._colors = colors;
        this._menuKey = null;   // the last key pressed in the menu, until its release has been dropped
        this._switches = [];
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            this._undo.do(() => this._buildMenu(), () => this._destroyMenu());
            this._undo.on(bar, 'captured-event', (_bar, event) => this._onBarEvent(event));
        });
    }

    destroy() {
        this._undo.run();
    }

    close() {
        this.popup.close({animate: false});   // an object: 51's signature; 50 reads it as NONE
    }

    // Opens or closes the menu below the bar's point `fraction` (0..1) along the bar.
    toggleAt(fraction) {
        this.popup.setSourceAlignment(fraction);
        this.popup.toggle();
    }

    // The arrow side, and the check marks of the position and monitor submenus.
    update({position, connector, side}) {
        this.popup.actor.updateArrowSide(side);
        const monitor = Object.hasOwn(this._monitorItems, connector) ? connector : '';
        for (const [items, current] of [[this._positionItems, position], [this._monitorItems, monitor]]) {
            for (const [name, item] of Object.entries(items))
                item.setOrnament(name === current ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        }
    }

    // (Re)build the "Show on" items: Primary display ('') and one per connected monitor, like Position's.
    fillMonitors() {
        this._monitorSubmenu.menu.removeAll();
        const monitors = global.backend.get_monitor_manager().get_monitors().filter(m => m.is_active());
        this._monitorItems = this._choices(this._monitorSubmenu.menu, 'monitor', [['', 'Primary display'],
            ...monitors.map(m => [m.get_connector(), `${m.get_display_name()} (${m.get_connector()})`])]);
    }

    // Keys of the focused bar. The Menu key opens the menu; St stops it at the focused widget, so it is caught on its
    // way down. An app icon keeps its own app menu. A key that acted in the menu (_menuKey; Return or Space on an item
    // closes it) gets its repeated presses and its release dropped once the focus is back on the bar (Activities would
    // toggle the overview, a button would click again). Only a new press of that key (not a repeat) has its own
    // release.
    _onBarEvent(event) {
        const type = event.type();
        if (type !== KEY_PRESS && type !== KEY_RELEASE)
            return Clutter.EVENT_PROPAGATE;
        const key = event.get_key_symbol();
        if (type === KEY_PRESS && key === Clutter.KEY_Menu && !(global.stage.key_focus instanceof DashIcon)) {
            this.popup.toggle();
            return Clutter.EVENT_STOP;
        }
        if (key !== this._menuKey)
            return Clutter.EVENT_PROPAGATE;
        const flags = event.get_flags();
        const repeat = type === KEY_PRESS && Boolean(flags & Clutter.EventFlags.FLAG_REPEATED);
        if (!repeat)
            this._menuKey = null;
        const dropped = repeat || type === KEY_RELEASE;
        return dropped ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
    }

    _buildMenu() {
        // The initial side is irrelevant; _apply() sets the real one.
        const menu = this.popup = new BarMenu(this._bar, 0.5, St.Side.BOTTOM);
        this._addMinimizeAll(menu);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addPosition(menu);
        this._addMonitors(menu);
        menu.addMenuItem(this._makeSizeItem());
        this._addSwitches(menu);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addColors(menu);
        // Closing the menu mid-drag ends the slider drag.
        menu.connect('open-state-changed', (_menu, open) => {
            if (!open)
                this._thickness.commit();
        });
        new PopupMenu.PopupMenuManager(this._bar).addMenu(menu);
        // The menu actor must be on the stage (uiGroup) to render, but stays hidden until opened.
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        menu.actor.connect('captured-event', (_actor, event) => {
            if (event.type() === KEY_PRESS)
                this._menuKey = event.get_key_symbol();
            return Clutter.EVENT_PROPAGATE;
        });
    }

    // An action first, above the settings; addAction closes the menu. NORMAL windows only, so desktop windows
    // (ding's) and docks are left alone; skip-taskbar and non-minimizable windows are skipped too.
    _addMinimizeAll(menu) {
        menu.addAction('Minimize all windows', () => {
            const windows = global.workspace_manager.get_active_workspace().list_windows();
            windows.filter(w => w.get_window_type() === Meta.WindowType.NORMAL && !w.skip_taskbar && w.can_minimize())
                .forEach(w => w.minimize());
        });
    }

    _addPosition(menu) {
        const item = new PopupMenu.PopupSubMenuMenuItem('Position');
        menu.addMenuItem(item);
        const names = Object.keys(EDGES).map(name => [name, name[0].toUpperCase() + name.slice(1)]);
        this._positionItems = this._choices(item.menu, 'position', names);
    }

    _addMonitors(menu) {
        this._monitorSubmenu = new PopupMenu.PopupSubMenuMenuItem('Show on');
        menu.addMenuItem(this._monitorSubmenu);
        this.fillMonitors();
    }

    // "Icon size" is the bar thickness; the slider runs 0..1 over MIN_PX..MAX_PX.
    _makeSizeItem() {
        const item = new PopupMenu.PopupBaseMenuItem({activate: false});
        const slider = new Slider(0);
        slider.x_expand = true;
        // (.label, like PopupMenuItem.)
        item.label = new St.Label({text: 'Icon size', y_align: Clutter.ActorAlign.CENTER});
        item.add_child(item.label);
        item.add_child(slider);
        // The slider takes the key focus itself and handles Left/Right (as 51's quick sliders do); the row shows it.
        item.can_focus = false;
        slider.connectObject('key-focus-in', () => (item.active = true),
            'key-focus-out', () => (item.active = false), item);
        this._connectSlider(slider);
        return item;
    }

    _connectSlider(slider) {
        // A pointer drag moves the bar live and writes dconf once, at its end; arrow keys write at once.
        slider.connect('drag-begin', () => this._thickness.begin());
        slider.connect('drag-end', () => this._thickness.commit());
        slider.connect('notify::value', () => {
            const thickness = Math.round(MIN_PX + (MAX_PX - MIN_PX) * slider.value);
            if (thickness === this._thickness.logical)
                return;
            if (this._thickness.isLive)
                this._thickness.setLive(thickness);
            else
                this._settings.set_int('thickness', thickness);
        });
        const sync = () => {
            // Stock step() continues from _unsnappedValue, which only drags reset: clear it, or a step after an outside
            // change jumps.
            slider._unsnappedValue = null;
            slider.value = (this._thickness.logical - MIN_PX) / (MAX_PX - MIN_PX);
        };
        this._settings.connectObject('changed::thickness', sync, slider);   // slider owns the handler
        sync();
    }

    _addSwitches(menu) {
        const entries = [['auto-hide', 'Auto-hide'], ['overflow-tray', 'Overflow tray'],
            ['clock-bubble', 'Clock bubble on hover']];
        for (const [key, label] of entries) {
            const item = new PopupMenu.PopupSwitchMenuItem(label, false);
            this._settings.bind(key, item, 'state', Gio.SettingsBindFlags.DEFAULT);
            menu.addMenuItem(item);
            this._switches.push(item);
        }
    }

    _addColors(menu) {
        for (const [key, title] of Object.entries(COLORS))
            menu.addAction(title, () => this._pick(key, title));
        menu.addAction('Reset colors', () => Object.keys(COLORS).forEach(key => this._settings.reset(key)));
    }

    // GTK's color dialog, starting from the chosen color, else the theme's.
    _pick(key, title) {
        const current = cssColor(this._settings.get_string(key));
        this._colorPicker.choose(title, key === 'panel-color', current || this._colors.themeColor(key),
            color => this._settings.set_string(key, color));
    }

    // Menu actions that each set the string `key` to a value; returns {value: item}.
    _choices(menu, key, entries) {
        return Object.fromEntries(entries.map(([value, label]) =>
            [value, menu.addAction(label, () => this._settings.set_string(key, value))]));
    }

    _destroyMenu() {
        // Only switch items are bound: 'state', and by bind() also 'sensitive' (the key's writability).
        // Unbind both, so the destroyed menu isn't written to.
        for (const item of this._switches) {
            Gio.Settings.unbind(item, 'state');
            Gio.Settings.unbind(item, 'sensitive');
        }
        // A menu opened in this frame has queued a relayout and never been allocated: destroyed so, the Shell would go
        // on to measure the dead BoxPointer (a stock menu destroyed in the frame it opens has the same problem).
        // Allocating it first settles that.
        this.popup?.actor.get_allocation_box();
        this.popup?.destroy();
    }
}
