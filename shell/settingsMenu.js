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
const COLORS = {'panel-color': 'Panel color', 'text-color': 'Font/system icons color'};   // setting -> menu text and picker title

// The stock menu toggles itself on Return, Space and the arrow facing away from the edge pressed on its source actor (50: a
// key-press-event handler, 51: a KeyController). It should do so only with the bar itself focused: a focused button under it that
// did not take the key (Activities acts on the release) lets it bubble up to the bar.
class BarMenu extends PopupMenu.PopupMenu {
    _onKeyPress(...args) {
        return global.stage.key_focus === this.sourceActor ? super._onKeyPress(...args) : Clutter.EVENT_PROPAGATE;
    }
}

export class SettingsMenu {
    // `bar` is the bar actor, `thickness` the bar's Thickness, `colorPicker` the ColorPicker the color items start.
    constructor({settings, bar, thickness, colorPicker}) {
        this._settings = settings;
        this._bar = bar;
        this._thickness = thickness;
        this._colorPicker = colorPicker;
        this._menuKey = null;
        this._undo = new UndoStack(this);
        this._undo.attempt(() => {
            this._undo.do(() => this._buildMenu(), () => this._destroyMenu());
            // The Menu key opens the settings menu from the focused bar; St stops it at the focused widget, so it is caught
            // on its way down. An app icon keeps its own app menu.
            this._undo.on(bar, 'captured-event', (_bar, e) => e.type() === KEY_PRESS &&
                e.get_key_symbol() === Clutter.KEY_Menu && !(global.stage.key_focus instanceof DashIcon)
                ? (this.popup.toggle(), Clutter.EVENT_STOP) : Clutter.EVENT_PROPAGATE);
            // A key that acted in the menu (_buildMenu() records it; Return or Space on an item closes it) gets its repeated presses
            // and its release here once the focus is back on the bar (Activities would toggle the overview, a button would click
            // again): they are dropped. Only a new press of that key (not a repeat) has its own release.
            this._undo.on(bar, 'captured-event', (_bar, e) => {
                const type = e.type(), key = (type === KEY_PRESS || type === KEY_RELEASE) && e.get_key_symbol() === this._menuKey;
                const repeat = key && type === KEY_PRESS && e.get_flags() & Clutter.EventFlags.FLAG_REPEATED;
                key && !repeat && (this._menuKey = null);
                return repeat || key && type === KEY_RELEASE ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
            });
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
        for (const [items, current] of [[this._positionItems, position],
            [this._monitorItems, Object.hasOwn(this._monitorItems, connector) ? connector : '']])
            for (const [name, item] of Object.entries(items))
                item.setOrnament(name === current ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
    }

    _buildMenu() {
        // The initial side is irrelevant; _apply() sets the real one.
        const menu = this.popup = new BarMenu(this._bar, 0.5, St.Side.BOTTOM);
        // An action first, above the settings; addAction closes the menu. NORMAL windows only, so desktop windows
        // (ding's) and docks are left alone; skip-taskbar and non-minimizable windows are skipped too.
        menu.addAction('Minimize all windows', () => global.workspace_manager.get_active_workspace().list_windows()
            .filter(w => w.get_window_type() === Meta.WindowType.NORMAL && !w.skip_taskbar && w.can_minimize())
            .forEach(w => w.minimize()));
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const positionItem = new PopupMenu.PopupSubMenuMenuItem('Position');
        menu.addMenuItem(positionItem);
        this._positionItems = this._choices(positionItem.menu, 'position',
            Object.keys(EDGES).map(name => [name, name[0].toUpperCase() + name.slice(1)]));
        this._monitorSubmenu = new PopupMenu.PopupSubMenuMenuItem('Show on');
        menu.addMenuItem(this._monitorSubmenu);
        this.fillMonitors();
        // "Icon size" is the bar thickness; the slider runs 0..1 over MIN_PX..MAX_PX.
        const sizeItem = new PopupMenu.PopupBaseMenuItem({activate: false}), slider = new Slider(0);
        slider.x_expand = true;
        sizeItem.add_child(sizeItem.label = new St.Label({text: 'Icon size', y_align: Clutter.ActorAlign.CENTER}));   // .label, like PopupMenuItem
        sizeItem.add_child(slider);
        // The slider takes the key focus itself and handles Left/Right (as 51's quick sliders do); the row shows it.
        sizeItem.can_focus = false;
        slider.connectObject('key-focus-in', () => (sizeItem.active = true), 'key-focus-out', () => (sizeItem.active = false), sizeItem);
        // A pointer drag moves the bar live and writes dconf once, at its end; arrow keys write at once.
        slider.connect('drag-begin', () => this._thickness.begin());
        slider.connect('drag-end', () => this._thickness.commit());
        slider.connect('notify::value', () => {
            const t = Math.round(MIN_PX + (MAX_PX - MIN_PX) * slider.value);
            if (t === this._thickness.logical)
                return;
            if (!this._thickness.isLive)
                this._settings.set_int('thickness', t);
            else
                this._thickness.setLive(t);
        });
        // (Stock step() continues from _unsnappedValue, which only drags reset: clear it, or a step after an outside change jumps.)
        const sync = () => (slider._unsnappedValue = null, slider.value = (this._thickness.logical - MIN_PX) / (MAX_PX - MIN_PX));
        this._settings.connectObject('changed::thickness', sync, slider);   // slider owns the handler
        sync();
        menu.addMenuItem(sizeItem);
        for (const [key, label] of [['auto-hide', 'Auto-hide'], ['overflow-tray', 'Overflow tray'],
            ['clock-bubble', 'Clock bubble on hover']]) {
            const item = new PopupMenu.PopupSwitchMenuItem(label, false);
            this._settings.bind(key, item, 'state', Gio.SettingsBindFlags.DEFAULT);
            menu.addMenuItem(item);
        }
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        for (const [key, title] of Object.entries(COLORS))
            menu.addAction(title, () => this._pick(key, title));
        menu.addAction('Reset colors', () => Object.keys(COLORS).forEach(key => this._settings.reset(key)));
        // Closing the menu mid-drag ends the slider drag (`void`: a true return would stop other handlers).
        menu.connect('open-state-changed', (_menu, open) => void (open || this._thickness.commit()));
        new PopupMenu.PopupMenuManager(this._bar).addMenu(menu);
        // The menu actor must be on the stage (uiGroup) to render, but stays hidden until opened.
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        menu.actor.connect('captured-event', (_actor, e) => (e.type() === KEY_PRESS && (this._menuKey = e.get_key_symbol()), Clutter.EVENT_PROPAGATE));
    }

    // GTK's color dialog, starting from the chosen color, else the theme's.
    _pick(key, title) {
        const panel = key === 'panel-color', bar = this._bar, inOverview = bar.has_style_pseudo_class('overview');
        inOverview && bar.remove_style_pseudo_class('overview');   // (the theme's look in the overview is transparent: ask for the one outside it)
        const theme = panel ? bar.get_theme_node().get_background_color()
            : Main.panel.statusArea.dateMenu._clockDisplay.get_theme_node().get_foreground_color();
        inOverview && bar.add_style_pseudo_class('overview');
        this._colorPicker.choose(title, panel, cssColor(this._settings.get_string(key)) || cssColor(theme.to_string()),
            color => this._settings.set_string(key, color));
    }

    // (Re)build the "Show on" items: Primary display ('') and one per connected monitor, like Position's.
    fillMonitors() {
        this._monitorSubmenu.menu.removeAll();
        this._monitorItems = this._choices(this._monitorSubmenu.menu, 'monitor', [['', 'Primary display'],
            ...global.backend.get_monitor_manager().get_monitors().filter(m => m.is_active()).map(m =>
                [m.get_connector(), `${m.get_display_name()} (${m.get_connector()})`])]);
    }

    // Menu actions that each set the string `key` to a value; returns {value: item}.
    _choices(menu, key, entries) {
        return Object.fromEntries(entries.map(([value, label]) =>
            [value, menu.addAction(label, () => this._settings.set_string(key, value))]));
    }

    _destroyMenu() {
        // Only switch items are bound: 'state', and by bind() also 'sensitive' (the key's writability).
        // Unbind both, so the destroyed menu isn't written to.
        this.popup?._getMenuItems().forEach(i => i.state !== undefined && ['state', 'sensitive'].forEach(p => Gio.Settings.unbind(i, p)));
        // A menu opened in this frame has queued a relayout and never been allocated: destroyed so, the Shell would go on to
        // measure the dead BoxPointer (a stock menu destroyed in the frame it opens has the same problem). Allocating it first settles that.
        this.popup?.actor.get_allocation_box();
        this.popup?.destroy();
    }
}
