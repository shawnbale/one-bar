// SPDX-License-Identifier: GPL-3.0-or-later
// One Bar: replaces the top panel and the dock with a single bar on any screen edge.
// Settings live in the bar's right-click menu (or the Menu key while the bar has focus); there is no prefs window.
//
// How: the stock Main.panel is taken off the stage, its three boxes (left, center, right) are
// reparented into our own St.BoxLayout around a stock Dash, each box inside a wrapper of ours that never expands (so that wrapper is
// then the box's parent), and disable() puts everything back.
// The extension's own code fetches nothing and writes only its own GSettings (org.gnome.shell.extensions.one-bar), and executes
// only `gjs -m color-picker.js` (GTK's color dialog, which cannot run inside the Shell): when a color is chosen from the menu, one
// at a time, killed on disable(). The stock parts it uses also write: GTK's dialog keeps its recent custom colors in
// org.gtk.gtk4.Settings.ColorChooser; the reused stock Dash writes org.gnome.shell favorite-apps when the user pins, unpins or
// reorders icons (and the stock app grid then rewrites app-picker-layout).
//
// Auto-hide keeps the bar shown while: the pointer is on it, a privacy indicator is visible (it must
// never be hidden), a panel menu is open or key focus is inside the bar, Main.modalCount > 0, the
// overflow tray is open, or a thickness drag is running. Otherwise it slides out after 600 ms.
// The whole bar still hides under a fullscreen window on its own monitor (_hideUnderFullscreen), like the stock panel.
// The bar sits on the chosen monitor (primary by default): a hidden bar is clipped to its 1 px sliver so it
// never spills onto a neighbour.
// A thickness drag (bar edge or Icon size slider) moves the bar live and writes dconf once, at its end
// (the slider's arrow keys and scroll steps write once per step). An edge drag covers the stage below the modal
// dialogs (a dialog that opens mid-drag stays clickable, and its grab ends the drag, as a menu's does); the resize
// cursor is set on the bar, never on the stage.
//
// Layout: [Activities][Show Apps][app icons] ... [clock][tray arrow][quick settings, ending in the power glyph].
//
// Private GNOME Shell internals touched (these may break on other Shell versions):
//   Main.panel._leftBox / _centerBox / _rightBox;
//   Main.ctrlAltTabManager._items (retargets the "Top Bar" entry's root and proxy to our bar);
//   statusArea.dateMenu._clock (its WallClock: the stock clock text, put back when the bar turns horizontal; in a vertical bar the
//     label shows it without the 12-hour figure-space pad);
//   statusArea.dateMenu._clockDisplay / ._minHPadding and its first child (wrapped clock in a vertical bar, its text at most a
//     quarter of the bar long, a word too wide for the bar broken; an over-long clock text ends in "…", also in a horizontal bar;
//     the label's theme color, which the running dots take);
//   statusArea.dateMenu._indicator (the unread dot: in a vertical bar the clock's first child, the row of spacer, text and dot, turns
//     vertical and the spacer, the child constrained to the dot's size, is hidden; both go back; the clock is re-measured when the
//     dot shows, hides or gets a new icon texture);
//   statusArea.activities' first child (the workspace dots: orientation, and each child's _dot, whose background takes the font
//     color as an inline style put in front of its own, remembered in a JS property
//     `_oneBarStyle`, which is deleted when the style is taken out again; skipped if another extension removed it);
//   every statusArea button's first child (x_align: FILL, the stock value, becomes CENTER in a vertical bar so each indicator's
//     glyph is centred, and goes back; any other value, and the clock's and Activities' children, are left alone; the child we
//     centred carries a JS property `_oneBarCentred` (deleted when it goes back), so an own CENTER stays);
//   Main.panel's 'overview' style pseudo-class (read once at enable(): the bar then follows the overview's showing/hiding
//     itself, as the stock panel does, and the theme's #panel.overview look applies to it);
//   statusArea.quickSettings._indicators (orientation; our power icon is added to it, and it is reordered so
//     the power glyph ends the group) / ._system (the stock system indicator: with a battery it goes before ._brightness
//     and our icon, shown only then, ends the group; without one it shows the power glyph itself and ends the group)
//     / ._system._systemItem.powerToggle (the battery toggle: our icon follows its visibility) / ._system._indicator
//     (translation_x: Yaru's charging battery glyph is drawn off-centre) / ._camera / ._volumeInput / ._location /
//     ._remoteAccess (privacy indicators that block auto-hide; only these are watched);
//   <indicator>.menu._boxPointer and Main.panel.menuManager.activeMenu (popup arrow side, open menus);
//   Main.layoutManager.panelBox (tracked again without a strut, and as stock on disable: it ends up last in _trackedActors);
//   Main.layoutManager.hotCorners (barrier size, which the stock code takes from the emptied panelBox);
//   Main.overview.dash (we only hide it, again after any extension state change since Ubuntu Dock's disable()
//     shows it; left alone when it is Ubuntu Dock's own dash, i.e. not a stock Dash) and its showAppsButton (our
//     Show Apps checks it while the overview shows, and follows it);
//   Main.layoutManager.modalDialogGroup (the drag cover goes below it);
//   our Dash's _dashContainer / _box / _showAppsIcon (moved next to Activities; orientation, min_height_set) /
//     _separator / _maxWidth / iconSize / _showLabelTimeoutId / _resetHoverTimeoutId (cancelled in our undo: the stock
//     Dash leaks them when destroyed) / _endItemDrag() (called in our undo: a Dash destroyed mid-drag would keep its
//     DND drag monitor), plus _box's children's _menu, their .child's _dot (the running dot,
//     colored like the workspace dots, or, with no font color, like the clock) and _delegate.icon (BaseIcon: .icon, .setIconSize);
//   the stock Dash registering itself as a focus group (we remove it, so Tab moves through the whole bar);
//   DashIcon._menu / ._popupMenuSide and Dash._dragPlaceholder / ._separator, with the methods patched
//     through InjectionManager (DashIcon.popupMenu, Dash.handleDragOver, Dash._adjustIconSize, DashItemContainer.showLabel); they
//     act stock on any dash but ours, except that _adjustIconSize skips a foreign dash whose first icon has no texture yet (the
//     stock method would throw). DashIcon inherits popupMenu from AppIcon:
//     disable() deletes the own copy inject.clear() leaves. inject.clear() restores the methods saved at enable(), so
//     another extension that patched the same methods after us loses that patch until it re-enables;
//   Slider._unsnappedValue (the Icon size slider: cleared when the thickness changes, so the next step starts from it);
//   the theme's style classes .panel-button, .clock, .system-status-icon, .privacy-indicator, .screen-recording-indicator and
//     .screen-sharing-indicator (stylesheet.css: the font color);
//   PopupMenu._getMenuItems() (unbinding switches: 'state' and, bound by GSettings too, 'sensitive');
//   PopupMenu._onKeyPress() (overridden in our menu's subclass: keys toggle it only with the bar itself focused);
//   Main.layoutManager.monitors' inFullscreen, global.window_group.visible and global.display's 'in-fullscreen-changed' (the bar
//     hides itself under fullscreen: trackFullscreen would look its monitor up from its position, wrong for a new or slid-out bar);
//   our menu's boxpointer (get_allocation_box() before it is destroyed, as a menu opened in the same frame is still queued for relayout).
// Next-port risk, not an internal: the key-press-event / captured-event connections on the bar and the stage. 51's Shell no
// longer uses them itself, so they are the likeliest GNOME 52 break; they still work on 50 and 51.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {Dash, DashIcon, DashItemContainer} from 'resource:///org/gnome/shell/ui/dash.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {ClockBubble, OverflowTray, reparent} from './widgets.js';

// edge name -> (dx, dy), the unit vector from the screen centre toward that edge.
const EDGES = {top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0]};
const {MOTION, BUTTON_PRESS, BUTTON_RELEASE, KEY_PRESS, KEY_RELEASE} = Clutter.EventType;
const HIDE_DELAY_MS = 600;  // pointer must have left the bar this long before auto-hide slides it out
const PANEL_EM = 2.2;   // the theme's panel height in em (Yaru: #panel {height: 2.2em})
const MIN_PX = 32, MAX_PX = 128;   // bar thickness range in logical px (the schema's range)
const GRAB_PX = 4;          // logical px of the bar's inner edge that start a thickness drag
// A color setting as an `rgba()` St takes in an inline style (it drops 8-digit hex); '' if it is no color.
const cssColor = s => {
    const [ok, c] = Cogl.Color.from_string(s);
    return ok ? `rgba(${c.red},${c.green},${c.blue},${c.alpha / 255})` : '';
};
const COLORS = {'panel-color': 'Panel color', 'text-color': 'Font/system icons color'};   // setting -> menu text and picker title
const uiScale = () => St.ThemeContext.get_for_stage(global.stage).scale_factor;

// The stock menu toggles itself on Return, Space and the arrow facing away from the edge pressed on its source actor (50: a
// key-press-event handler, 51: a KeyController). It should do so only with the bar itself focused: a focused button under it that
// did not take the key (Activities acts on the release) lets it bubble up to the bar.
class BarMenu extends PopupMenu.PopupMenu {
    _onKeyPress(...args) {
        return global.stage.key_focus === this.sourceActor ? super._onKeyPress(...args) : Clutter.EVENT_PROPAGATE;
    }
}

export default class OneBar extends Extension {
    // The undo stack: enable() makes each change as `_do(change, undo)`, so an auditor can check the
    // pair locally (the undo sits next to what it reverses). disable() pops and runs the undos in
    // reverse order and carries on past any that throw, so one failed undo cannot leave the panel off.
    // A throw inside enable() runs the same rollback for the changes made so far. The undo is registered
    // before its change runs, so a change that throws halfway is undone too: every undo must cope with a
    // change that did not finish (or did not start).
    _do(change, undo) {
        this._undo.push(undo);
        change();
    }

    _on(obj, ...args) {
        this._do(() => obj.connectObject(...args, this), () => obj.disconnectObject(this));
    }

    enable() {
        this._undo = [];
        // (Also _dash and _menu: an undo of a change that never ran must not hit the objects of an earlier enable().)
        this._dash = this._menu = this._side = this._tray = this._bubble = this._hideTimer = this._slidOut = this._dragCover =
            this._liveThickness = this._monitor = this._picker = this._menuKey = null;
        this._edgeDir = [0, 0], this._thicknessPx = 0, this._vertical = false, this._clockWrites = this._clockSince = 0;   // no edge until _apply() finds a monitor
        try {
            const panel = Main.panel, ctx = St.ThemeContext.get_for_stage(global.stage);
            const settings = this._settings = this.getSettings();
            this._boxes = [panel._leftBox, panel._centerBox, panel._rightBox];
            this._bar = new St.BoxLayout({name: 'panel', reactive: true, track_hover: true});

            // The bar goes first so that its destroy() is the last undo; the panel's boxes are moved in
            // after it and moved back before.
            this._do(() => Main.layoutManager.addChrome(this._bar), () => this._bar.destroy());
            // The stock Dash never cancels its label timers when destroyed: one still pending would hit the dead dash.
            // It is destroyed here too, so a failed enable() (the dash not yet in the bar) leaves no orphan.
            this._do(() => (this._dash = new Dash()), () => {
                // Mid-drag, a destroyed Dash would keep its DND drag monitor (it no longer hears the overview's item-drag-end).
                this._dash?._endItemDrag();   // (?.: null when new Dash() threw)
                ['_showLabelTimeoutId', '_resetHoverTimeoutId'].forEach(k => this._dash?.[k] > 0 && GLib.Source.remove(this._dash[k]));
                this._dash?.destroy();
            });
            // (Too many icons must not paint over the clock. 51's Dash is reactive, so overview clicks don't fall through: here it would cover the bar's empty space.)
            this._dash.set({x_expand: true, y_expand: true, clip_to_allocation: true, reactive: false});
            // Tab moves inside the bar. The stock Dash makes itself a focus group too (dash.js, Ctrl+Alt+Tab): Tab would never leave it.
            this._do(() => (global.focus_manager.add_group(this._bar), global.focus_manager.remove_group(this._dash)),
                () => global.focus_manager.remove_group(this._bar));
            // The emptied panelBox must reserve nothing: while it is hidden (fullscreen) it keeps its old height, and the stock
            // code goes on making a strut of it. It still follows fullscreen (the notification banners follow its visibility).
            // (Untracking an untracked actor does nothing, so the undo also works when the change never ran or stopped halfway.)
            const {layoutManager: lm} = Main, {panelBox} = lm, track = struts => (lm.untrackChrome(panelBox),
                lm.trackChrome(panelBox, {affectsStruts: struts, trackFullscreen: true}));
            this._do(() => track(false), () => track(true));
            this._do(() => panelBox.remove_child(panel), () => {
                reparent(panel, panelBox, 0);   // (also when the removal never ran)
                // After a failed enable() panelBox is not reallocated (same frame), so the stock code would not resize the corners.
                lm.hotCorners.forEach(c => c?.setBarrierSize(panelBox.height));
            });
            // Activities (in the left box), then Show Apps (taken out of the dash; it dies with the bar), then the icons.
            // Each panel box sits in a wrapper of ours that never expands: the stock boxes' expand flags are computed from their
            // children (and change when an indicator's expanding child shows or hides), so a box could take the bar's free room.
            // A flag given to the constructor, even false, is not computed.
            const wraps = this._wraps = this._boxes.map(() => new St.BoxLayout({x_expand: false, y_expand: false}));
            this._do(() => (this._boxes.forEach((b, i) => reparent(b, wraps[i])),
                    [wraps[0], this._dash._showAppsIcon, this._dash, wraps[1], wraps[2]].forEach(a => reparent(a, this._bar))),
                () => this._boxes.forEach(b => reparent(b, panel)));   // (the wrappers die with the bar)
            // The overview has its own stock dash: take it out of the layout. Another extension can bring it
            // back (Ubuntu Dock's disable() shows it again), so every extension state change hides it again.
            // (With Ubuntu Dock enabled, Main.overview.dash is the dock's own dash: leave that one alone.)
            const hidden = new Set();   // every stock Dash we hid (another extension may swap Main.overview.dash meanwhile)
            const hideDash = () => Main.overview.dash instanceof Dash &&
                hidden.add(Main.overview.dash).forEach(d => d.set({visible: false, height: 0}));
            this._do(hideDash, () => hidden.forEach(d => d.set({visible: true, height: -1})));
            this._on(Main.extensionManager, 'extension-state-changed', hideDash);
            // Ctrl+Alt+Tab "Top Bar" should focus our bar, not the off-stage panel.
            const tabItem = Main.ctrlAltTabManager._items.find(i => i.root === panel) ?? {};
            // (popup() lists only items whose proxy is mapped, so the proxy follows too.)
            this._do(() => (tabItem.root = tabItem.proxy = this._bar), () => (tabItem.root = tabItem.proxy = panel));

            // Stock app icon menus, but opening away from the bar; labels beside the bar; icons sized to the thickness.
            // popupMenu is inherited from AppIcon; inject.clear() restores it as DashIcon's own property, which would
            // hide later AppIcon.prototype.popupMenu patches (other extensions) from DashIcons, so it is deleted again.
            const inject = new InjectionManager(), ownPopupMenu = Object.hasOwn(DashIcon.prototype, 'popupMenu');
            this._do(() => this._patchDash(inject), () => {
                // Stock icons leave their menus in uiGroup.
                this._dash._box.get_children().forEach(c => c.child?._menu?.destroy());
                inject.clear();
                ownPopupMenu || delete DashIcon.prototype.popupMenu;
            });

            // Registered before the signal handlers and the _apply undo, so it runs after both: anything they
            // arm (undoing the tray can change key focus) is cleared here.
            this._undo.push(() => (this._hideTimer && GLib.Source.remove(this._hideTimer), this._hideTimer = null));
            this._undo.push(() => (this._picker?.force_exit(), this._picker = null));   // (nothing is written after disable())
            this._undo.push(() => this._paint(false));   // (runs after _setOrientation(false), which paints once more)
            this._do(() => this._buildMenu(), () => {
                // Only switch items are bound: 'state', and by bind() also 'sensitive' (the key's writability).
                // Unbind both, so the destroyed menu isn't written to.
                this._menu?._getMenuItems().forEach(i => i.state !== undefined && ['state', 'sensitive'].forEach(p => Gio.Settings.unbind(i, p)));
                // A menu opened in this frame has queued a relayout and never been allocated: destroyed so, the Shell would go on to
                // measure the dead BoxPointer (a stock menu destroyed in the frame it opens has the same problem). Allocating it first settles that.
                this._menu?.actor.get_allocation_box();
                this._menu?.destroy();
            });
            // A click on Show Apps opens the app grid (from the window picker too, through the overview's own Show Apps
            // button) or closes the overview; the button follows the overview's own (Super+A, Escape back to the windows).
            this._on(this._dash.showAppsButton, 'clicked', b => !b.checked ? Main.overview.hide()
                : Main.overview.visible ? (Main.overview.dash.showAppsButton.checked = true) : Main.overview.showApps());
            this._on(Main.overview.dash.showAppsButton, 'notify::checked', s => (this._dash.showAppsButton.checked = s.checked));
            this._on(Main.overview, 'hiding', () => (this._dash.showAppsButton.checked = false));
            // (The window group is hidden by the overview and the lock screen.)
            this._on(global.display, 'in-fullscreen-changed', () => this._hideUnderFullscreen());
            this._on(global.window_group, 'notify::visible', () => this._hideUnderFullscreen());
            // A drag's cover has the old stage size; an open menu would stay on the old monitor.
            this._on(Main.layoutManager, 'monitors-changed',
                () => (this._endDrag(), this._menu.close({animate: false}), this._fillMonitorMenu(), this._apply()));
            // The stock hot corners size their barriers from panelBox, which is empty now (0 px = dead corner).
            // (_apply() resizes them too.)
            this._on(panelBox, 'notify::allocation', () => this._sizeCorners());
            this._on(Main.layoutManager, 'hot-corners-changed', () => this._sizeCorners());
            // 'changed' (not notify::scale-factor, which comes before the restyle): the clock is measured with the new font.
            this._on(ctx, 'changed', () => this._apply());
            this._boxes.forEach(b => this._on(b, 'child-added', () => (this._setPopupSides(this._side), this._vertical && this._centreIndicators(true))));
            // The stock panel's 'overview' look (transparent in the overview): the bar is #panel too, so the theme does the rest.
            // (Its own _on: the Show Apps 'hiding' handler above is another concern.)
            // The chosen colors are off there: the bar is painted again.
            this._on(Main.overview, 'showing', () => (this._bar.add_style_pseudo_class('overview'), this._paint()),
                'hiding', () => (this._bar.remove_style_pseudo_class('overview'), this._paint()));
            panel.has_style_pseudo_class('overview') && this._bar.add_style_pseudo_class('overview');   // (no undo: the bar is destroyed with its class)
            // Icons must fit the real room along the bar (y in a vertical one): the dash plus Show Apps, a sibling as large as the
            // icons. The dash's length alone depends on the icon size, which could then flip between two values forever.
            // (Show Apps comes before the dash, so its allocation is already the new one here.)
            this._on(this._dash._box, 'child-added', () => (this._sizeSeparator(), this._paint()));   // the stock dash creates it icon-tall
            this._on(this._dash, 'notify::allocation', d => {
                const axis = this._edgeDir[0] ? 'height' : 'width';
                d.setMaxSize(d[axis] + d._showAppsIcon[axis], this._thicknessPx);
            });
            // Auto-hide re-evaluates on: hover, key focus / open panel menu, privacy indicators, the auto-hide setting.
            this._on(this._bar, 'notify::hover', () => this._scheduleAutoHide());
            // A wrapped (vertical) clock changes height when its text does (format settings).
            // (Only measures: restyling the bar from here would restyle the dot inside its own texture swap, which crashes the Shell.)
            const remeasure = () => this._vertical && this._fitClock();
            this._on(panel.statusArea.dateMenu._clockDisplay, 'notify::text', remeasure);
            // So does the unread dot below it. (The stock spacer's binding is connected in dateMenu.js's constructor, so it
            // has run by then. After a scale change the dot has its new size once its texture, a child, is replaced; notify::height
            // would come during allocation, and Clutter warns.)
            this._on(panel.statusArea.dateMenu._indicator, 'notify::visible', remeasure, 'child-added', remeasure);
            // And when the bar shows after being hidden (under a fullscreen window): St restyles only mapped widgets, so the clock
            // was measured with its old font. (The whole bar is mapped and styled by the time this fires.)
            this._on(this._bar, 'notify::visible', remeasure);
            // New workspaces get dots in the text color.
            const workspaces = panel.statusArea.activities?.get_first_child();
            workspaces && this._on(workspaces, 'child-added', () => this._paint());
            this._on(this._bar, 'key-press-event', (_bar, e) => {
                if (e.get_key_symbol() !== Clutter.KEY_Escape)
                    return Clutter.EVENT_PROPAGATE;
                global.display.focus_default_window(e.get_time());   // Escape hands focus back to the window, as the stock panel does
                return Clutter.EVENT_STOP;
            });
            // The Menu key opens the settings menu from the focused bar; St stops it at the focused widget, so it is caught
            // on its way down. An app icon keeps its own app menu.
            this._on(this._bar, 'captured-event', (_bar, e) => e.type() === KEY_PRESS &&
                e.get_key_symbol() === Clutter.KEY_Menu && !(global.stage.key_focus instanceof DashIcon)
                ? (this._menu.toggle(), Clutter.EVENT_STOP) : Clutter.EVENT_PROPAGATE);
            // A key that acted in the menu (_buildMenu() records it; Return or Space on an item closes it) gets its repeated presses
            // and its release here once the focus is back on the bar (Activities would toggle the overview, a button would click
            // again): they are dropped. Only a new press of that key (not a repeat) has its own release.
            this._on(this._bar, 'captured-event', (_bar, e) => {
                const type = e.type(), key = (type === KEY_PRESS || type === KEY_RELEASE) && e.get_key_symbol() === this._menuKey;
                const repeat = key && type === KEY_PRESS && e.get_flags() & Clutter.EventFlags.FLAG_REPEATED;
                key && !repeat && (this._menuKey = null);
                return repeat || key && type === KEY_RELEASE ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
            });
            this._on(global.stage, 'captured-event', (...args) => this._onStageEvent(...args));
            // A grab (modal dialog, menu) opened mid edge-drag takes the release: end the drag then.
            this._on(global.stage, 'notify::key-focus', () => (Main.modalCount > 0 && this._dragCover && this._endDrag(), this._scheduleAutoHide()));
            this._on(settings, 'changed', () => this._apply(),
                'changed::auto-hide', () => this._scheduleAutoHide());
            // Auto-hide must never hide a visible privacy indicator.
            // Quick settings creates its indicators asynchronously, so at login they may not exist yet:
            // look them up on every check and watch whatever lands in its indicator box.
            const areas = panel.statusArea, qs = areas.quickSettings;
            this._privacyIndicators = () => [areas.screenRecording, areas.screenSharing,
                qs._camera, qs._volumeInput, qs._location, qs._remoteAccess];
            const watchVisible = a => a && this._on(a, 'notify::visible', () => this._scheduleAutoHide());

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
            const alignBattery = () => this._alignBattery();
            const hookSystem = () => qs._system && (this._on(qs._system._systemItem.powerToggle, 'notify::visible', syncPowerIcon),
                this._on(qs._system._indicator, 'notify::gicon', alignBattery, 'notify::width', alignBattery), alignBattery());
            this._on(St.Settings.get(), 'notify::gtk-icon-theme', alignBattery);
            this._do(() => qs._indicators.add_child(powerIcon = new St.Icon({icon_name: 'system-shutdown-symbolic',
                style_class: 'system-status-icon', visible: false})),
            () => (powerIcon?.destroy(), systemInBox() && qs._indicators.set_child_above_sibling(qs._system, null)));
            hookSystem();
            syncPowerIcon();
            // Watch the privacy indicators, now and as they land (only those: each watch adds an undo, and other
            // extensions' indicators may come and go many times). Quick settings sets qs._camera etc. before adding them.
            this._privacyIndicators().forEach(watchVisible);
            this._on(qs._indicators, 'child-added', (_box, child) => (this._privacyIndicators().includes(child) && watchVisible(child),
                child === qs._system && hookSystem(),
                child instanceof St.BoxLayout && (child.orientation = qs._indicators.orientation),   // a late indicator stacks too
                syncPowerIcon()));   // after hookSystem(): once per arrival; keeps the power glyph last

            // The undos go first: _apply() may throw halfway, after it created the tray. One undo per step, so one that
            // throws does not skip the others; popped last first: _endDrag, tray, bubble, orientation (_setOrientation(false) also
            // puts back the stock clock text and indicator alignments), popup sides, and the stock clock's ellipsize and wrap
            // mode (_setOrientation(false) leaves a horizontal clock ellipsized).
            // (destroy() returns undefined, so the slot is cleared.)
            const clockText = panel.statusArea.dateMenu._clockDisplay.clutter_text;
            const [ellipsize, wrapMode] = [clockText.ellipsize, clockText.line_wrap_mode];
            // (No closing of the open panel menu before the popup sides are reset: a menu still fading out can be allocated once more
            // at the old edge and keep a flipped _arrowSide, but that is on a closed menu and its next open() recomputes it.)
            this._undo.push(() => clockText.set({ellipsize, line_wrap_mode: wrapMode}), () => this._setPopupSides(St.Side.TOP), () => this._setOrientation(false),
                () => (this._bubble = this._bubble?.destroy()), () => (this._tray = this._tray?.destroy()), () => this._endDrag());
            this._apply();
            this._scheduleAutoHide();
        } catch (e) {
            this.disable();   // GNOME never calls disable() after a failed enable()
            throw e;
        }
    }

    disable() {
        // A failing undo must not keep the stock panel from coming back.
        while (this._undo?.length) {
            try {
                this._undo.pop()();
            } catch (e) {
                logError(e);
            }
        }
        // Nothing that is destroyed or disconnected may stay reachable from the extension object (the EGO guidelines ask for it).
        // The same fields as enable() starts with, and those the menu and the dash set up.
        this._undo = this._settings = this._bar = this._boxes = this._wraps = this._dash = this._menu = this._side = this._tray =
            this._bubble = this._hideTimer = this._dragCover = this._monitor = this._picker = this._privacyIndicators =
            this._positionItems = this._monitorItems = this._monitorSubmenu = this._liveThickness = this._edgeDir = null;
    }

    // Patches of the stock dash classes, all acting on our dash only. `ext` is the extension; inside the
    // wrappers `this` is the patched DashIcon / Dash / DashItemContainer.
    _patchDash(inject) {
        const ext = this;
        inject.overrideMethod(DashIcon.prototype, 'popupMenu', orig => function (...args) {
            if (ext._dash?.contains(this)) {   // never touch the overview's dash
                this._popupMenuSide = ext._side;
                this._menu?.actor.updateArrowSide(ext._side);
            }
            return orig.apply(this, args);
        });
        // Stock reorder-by-drag compares the pointer's x with the box width; a vertical bar needs y.
        inject.overrideMethod(Dash.prototype, 'handleDragOver', orig => function (source, actor, x, y, ...rest) {
            if (ext._dash === this && ext._edgeDir[0]) {
                // The stock code turns x into a slot (an index in the box), leaving the placeholder and the separator out
                // of both the count and the box width. Find the slot under the pointer along y the same way, then hand the
                // stock code the x of that slot's middle.
                const others = [this._dragPlaceholder, this._separator].filter(Boolean);
                const slots = this._box.get_n_children() - others.length;
                const height = this._box.height - others.reduce((sum, a) => sum + a.height, 0);
                const width = this._box.width - others.reduce((sum, a) => sum + a.width, 0);
                const slot = Math.floor(y * slots / height);
                // Under RTL text the stock code reads x mirrored (slot = slots - x's slot); a vertical bar is never mirrored.
                const xSlot = this.text_direction === Clutter.TextDirection.RTL ? slots - slot : slot;
                x = height > 0 && slots > 0 ? (xSlot + 0.5) * width / slots : 0;
            }
            return orig.call(this, source, actor, x, y, ...rest);
        });
        // Stock sizing picks one of the fixed sizes (16 px icons in a 32 px bar): fill the thickness instead
        // (each button keeps its own small padding), and shrink only when the icons would overflow the room along the bar
        // (_maxWidth, in a vertical bar too: the dash's length plus Show Apps').
        inject.overrideMethod(Dash.prototype, '_adjustIconSize', orig => function () {
            const items = [...this._box.get_children(), this._showAppsIcon]
                .filter(a => a.child?._delegate?.icon && !a.animatingOut);
            // Each button's padding around its icon, per axis, measured on an icon that has its texture (a new icon in a
            // dash hidden under a fullscreen window has none yet; without any, keep the current size). The stock method throws
            // on a first icon without one (the overview's dash, hidden by us), which would stop its _redisplay() before the new icons show.
            const probe = items.find(a => a.child._delegate.icon.icon);
            if (ext._dash !== this || this._maxWidth < 0)
                return probe === items[0] ? orig.call(this) : undefined;
            if (!probe)
                return;
            const [buttonW, buttonH, iconW, iconH] = [probe.child, probe.child._delegate.icon.icon]
                .flatMap(a => a.get_preferred_size().slice(2));
            const n = items.length, [padAlong, padCross] = ext._edgeDir[0] ? [buttonH - iconH, buttonW - iconW] : [buttonW - iconW, buttonH - iconH];
            // n + 1 shares: the icons, Show Apps (which has no padding) and one spare icon, whose length stays free.
            const along = (this._maxWidth - n * padAlong - (n - 1) * this.get_theme_node().get_length('spacing')) / (n + 1);
            const size = Math.max(12, Math.floor(Math.min(ext._thicknessPx - padCross, along) / uiScale()));
            if (size === this.iconSize)
                return;
            this.iconSize = size;
            this.emit('icon-size-changed');
            items.forEach(a => a.child._delegate.icon.setIconSize(size));
            ext._sizeSeparator();
        });
        inject.overrideMethod(DashItemContainer.prototype, 'showLabel', orig => function (...args) {
            orig.apply(this, args);
            if (ext._bar?.contains(this))   // the dash's items and Show Apps, not the overview's dash
                ext._placeLabel(this);
        });
    }

    _buildMenu() {
        // The initial side is irrelevant; _apply() sets the real one.
        const menu = this._menu = new BarMenu(this._bar, 0.5, St.Side.BOTTOM);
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
        this._fillMonitorMenu();
        // "Icon size" is the bar thickness; the slider runs 0..1 over MIN_PX..MAX_PX.
        const sizeItem = new PopupMenu.PopupBaseMenuItem({activate: false}), slider = new Slider(0);
        slider.x_expand = true;
        sizeItem.add_child(sizeItem.label = new St.Label({text: 'Icon size', y_align: Clutter.ActorAlign.CENTER}));   // .label, like PopupMenuItem
        sizeItem.add_child(slider);
        // The slider takes the key focus itself and handles Left/Right (as 51's quick sliders do); the row shows it.
        sizeItem.can_focus = false;
        slider.connectObject('key-focus-in', () => (sizeItem.active = true), 'key-focus-out', () => (sizeItem.active = false), sizeItem);
        // A pointer drag moves the bar live and writes dconf once, at its end; arrow keys write at once.
        slider.connect('drag-begin', () => (this._liveThickness = this._thickness()));
        slider.connect('drag-end', () => this._commitThickness());
        slider.connect('notify::value', () => {
            const t = Math.round(MIN_PX + (MAX_PX - MIN_PX) * slider.value);
            if (t === this._thickness())
                return;
            if (this._liveThickness === null) {
                this._settings.set_int('thickness', t);
            } else {
                this._liveThickness = t;
                this._apply();
            }
        });
        // (Stock step() continues from _unsnappedValue, which only drags reset: clear it, or a step after an outside change jumps.)
        const sync = () => (slider._unsnappedValue = null, slider.value = (this._thickness() - MIN_PX) / (MAX_PX - MIN_PX));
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
        menu.connect('open-state-changed', (_menu, open) => void (open || this._commitThickness()));
        new PopupMenu.PopupMenuManager(this._bar).addMenu(menu);
        // The menu actor must be on the stage (uiGroup) to render, but stays hidden until opened.
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        menu.actor.connect('captured-event', (_actor, e) => (e.type() === KEY_PRESS && (this._menuKey = e.get_key_symbol()), Clutter.EVENT_PROPAGATE));
    }

    // GTK's color dialog in a helper process, starting from the chosen color, else the theme's. One at a time. Its result is dropped
    // when it comes after disable() or a newer choice, and when it is no color (cancelled: it prints nothing).
    _pick(key, title) {
        this._picker?.force_exit();
        const panel = key === 'panel-color', bar = this._bar, inOverview = bar.has_style_pseudo_class('overview');
        inOverview && bar.remove_style_pseudo_class('overview');   // (the theme's look in the overview is transparent: ask for the one outside it)
        const theme = panel ? bar.get_theme_node().get_background_color()
            : Main.panel.statusArea.dateMenu._clockDisplay.get_theme_node().get_foreground_color();
        inOverview && bar.add_style_pseudo_class('overview');
        const picker = this._picker = Gio.Subprocess.new(['gjs', '-m', `${this.path}/color-picker.js`, title, panel ? 'alpha' : '',
            cssColor(this._settings.get_string(key)) || cssColor(theme.to_string())], Gio.SubprocessFlags.STDOUT_PIPE);
        picker.communicate_utf8_async(null, null, (_picker, res) => {
            const color = cssColor(picker.communicate_utf8_finish(res)[1].trim());
            this._picker === picker && color && this._settings.set_string(key, color);
        });
    }

    // The bar's thickness in logical px: an edge or slider drag's in-progress value, else the stored one.
    _thickness() {
        return this._liveThickness ?? this._settings.get_int('thickness');
    }

    // End a drag's live thickness: store it (one dconf write per drag) and let the stored value rule again.
    _commitThickness() {
        const t = this._liveThickness;
        this._liveThickness = null;
        if (t !== null)
            this._settings.set_int('thickness', t);
    }

    // (Re)build the "Show on" items: Primary display ('') and one per connected monitor, like Position's.
    _fillMonitorMenu() {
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

    // Everything that depends on settings; idempotent, so it runs on every change.
    _apply() {
        const settings = this._settings, bar = this._bar;
        const position = settings.get_string('position'), [dx, dy] = EDGES[position];
        const side = St.Side[position.toUpperCase()];
        // The monitor the bar lives on: the one whose connector the `monitor` setting names, else the primary.
        const lm = Main.layoutManager, connector = settings.get_string('monitor');
        const monitor = this._monitor = lm.monitors[global.backend.get_monitor_manager().get_monitor_for_connector(connector)] ?? lm.primaryMonitor;
        if (!monitor)
            return;   // monitors-changed with no monitor left
        const thickPx = this._thickness() * uiScale();   // physical px
        this._thicknessPx = thickPx;
        this._sizeCorners();
        const vertical = dx !== 0, [w, h] = vertical ? [thickPx, monitor.height] : [monitor.width, thickPx];
        const sideChanged = side !== this._side;
        if (sideChanged)
            this._menu.close({animate: false});   // the open menu is anchored to the old edge (an object: 51's signature; 50 reads it as NONE)
        this._side = side;
        this._edgeDir = [dx, dy];   // unit vector toward the bar's edge; [0] !== 0 means a vertical bar

        bar.set_position(dx > 0 ? monitor.x + monitor.width - w : monitor.x,
            dy > 0 ? monitor.y + monitor.height - h : monitor.y);
        bar.set_size(w, h);
        // Reserve screen space (struts) only while auto-hide is off.
        Main.layoutManager.untrackChrome(bar);
        Main.layoutManager.trackChrome(bar, {affectsStruts: !settings.get_boolean('auto-hide')});
        this._hideUnderFullscreen();
        this._slide(sideChanged);   // a position change jumps instead of sliding across the screen
        this._setOrientation(vertical);
        this._setPopupSides(side);
        this._menu.actor.updateArrowSide(side);
        for (const [items, current] of [[this._positionItems, position],
            [this._monitorItems, Object.hasOwn(this._monitorItems, connector) ? connector : '']])
            for (const [name, item] of Object.entries(items))
                item.setOrnament(name === current ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);

        // Optional widgets: create or destroy to match their setting, then tell them the current side.
        // (destroy() returns undefined, which clears the slot.)
        for (const [key, prop, Widget] of [
            ['overflow-tray', '_tray', OverflowTray],
            ['clock-bubble', '_bubble', ClockBubble],
        ]) {
            if (settings.get_boolean(key) !== !!this[prop])
                // (Stored before it is built: a build() that throws halfway leaves it to the undo's destroy().)
                this[prop] ? (this[prop] = this[prop].destroy()) : (this[prop] = new Widget()).build(side);
            this[prop]?.setSide(side);
        }
    }

    // Hidden under a fullscreen window on the bar's own monitor, as the stock panel is (not for the overview or the lock screen,
    // which hide the window group). Not by trackChrome(), which looks the monitor up from where the bar lies.
    _hideUnderFullscreen() {
        this._bar.visible = !(global.window_group.visible && this._monitor?.inFullscreen);
    }

    // The stock hot corners size their barriers from panelBox, which is empty: use the bar thickness.
    _sizeCorners() {
        Main.layoutManager.hotCorners.forEach(c => c?.setBarrierSize(this._thicknessPx));
    }

    // The stock separator is a vertical rule as tall as an icon; in a vertical bar it must be a thin horizontal one.
    _sizeSeparator() {
        this._dash._separator?.set_height(this._edgeDir[0] ? 1 : this._dash.iconSize);
    }

    // Yaru draws the battery 3/16 of the icon right of centre in its charging, charged and plugged-in glyphs, to make
    // room for the bolt. In a vertical bar, shift those back so the battery lines up with the icons above and below.
    _alignBattery() {
        const icon = Main.panel.statusArea.quickSettings._system?._indicator;
        if (!icon)
            return;
        const shifted = this._vertical && St.Settings.get().gtk_icon_theme.startsWith('Yaru') &&
            /-(charging|charged|plugged-in)-symbolic$/.test(icon.gicon?.get_names?.()[0] ?? '');
        icon.translation_x = shifted ? -3 / 16 * icon.width : 0;
    }

    _setOrientation(vertical) {
        const o = vertical ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL;
        const {FILL, START} = Clutter.ActorAlign, {_dashContainer: container, _box: box} = this._dash;
        const row = Main.panel.statusArea.dateMenu.get_first_child();
        const indicators = Main.panel.statusArea.quickSettings._indicators;   // each indicator's own icons stack too (e.g. Wi-Fi + VPN)
        for (const a of [this._bar, ...this._boxes, ...this._wraps, container, box.layout_manager, indicators,
            ...indicators.get_children().filter(c => c instanceof St.BoxLayout), Main.panel.statusArea.activities?.get_first_child(), row])
            a && (a.orientation = o);   // another extension may have destroyed or emptied Activities, or emptied the clock
        const wasVertical = this._vertical;
        this._vertical = vertical;   // what is applied now (_edgeDir[0] is what the position setting asks for; _apply() brings them together)
        this._alignBattery();
        this._paint();   // (the font size first: the clock is measured with it)
        this._fitClock();
        (vertical || wasVertical) && this._centreIndicators(vertical);   // (a horizontal bar that never was vertical leaves them alone)
        // The dash (and Show Apps) only grow along the cross axis, so the icons stay packed.
        for (const a of [box, this._dash._showAppsIcon])
            a.set({x_expand: vertical, y_expand: !vertical});
        // Vertically the dash would not shrink below its natural height and push the rest off-screen.
        box.min_height_set = vertical;
        this._sizeSeparator();
        // (Only an expanding container honours START in the dash's BinLayout.)
        container.set({x_expand: true, y_expand: true, x_align: vertical ? FILL : START, y_align: vertical ? START : FILL});
    }

    // The clock's text and size: the text wrapped and shortened, the dot below it, the height. Writes no style, so it can run
    // from the unread dot's texture swap.
    _fitClock() {
        const clock = Main.panel.statusArea.dateMenu, row = clock.get_first_child(), text = clock._clockDisplay.clutter_text;
        // (Another extension may have taken the text out of the clock: it is then off the stage, and a vertical bar has nothing to fit.)
        const vertical = this._vertical && clock.contains(clock._clockDisplay);
        // The clock's dot goes below its text in a vertical bar; the spacer that balances it in a horizontal one is hidden there
        // (and then has the dot's visibility again, as the stock binding sets it).
        const spacer = row?.get_children().find(c => c.get_constraints().some(k => k.source === clock._indicator));
        spacer && (spacer.visible = !vertical && clock._indicator.visible);
        // The stock 12-hour clock pads a one-digit hour with a figure space (a digit wide, invisible): a wrapped line would
        // start with it and look off-centre. A vertical bar shows the clock's text without it, a horizontal one the stock text.
        // The stock binding rewrites the padded text on every tick and format change; that fires notify::text, whose handler
        // (enable()) calls this again and strips it again. Derived from the label's own text: another extension's text is only
        // stripped (which converges, so no ping-pong with one that re-sets its text on notify::text), and the stock text is put
        // back only if the label still holds it, stripped. No write when equal: it would only re-enter that handler.
        const label = clock._clockDisplay, stock = clock._clock?.clock, bare = stock?.replaceAll('\u2007', '');
        const shown = vertical ? label.text.replaceAll('\u2007', '') : label.text === bare ? stock : label.text;
        // (A writer that undoes our write on notify::text would loop for ever, each notify arriving after the last write returned:
        // at most 20 writes a second, then its text stays until the next second.)
        const now = GLib.get_monotonic_time();
        if (now - this._clockSince > GLib.USEC_PER_SEC)
            [this._clockSince, this._clockWrites] = [now, 0];
        if (label.text !== shown && this._clockWrites++ < 20)
            label.text = shown;
        // Wrapped at words, and inside a word too long for the bar's width (no single line spills out sideways).
        text.set({line_wrap: vertical, line_wrap_mode: Pango.WrapMode.WORD_CHAR});
        // Wrapped, the clock is taller; its button ignores the width when sizing its height. Measured unellipsized, its text gets
        // at most a quarter of the bar: a longer one (and one too wide for a horizontal bar) ends in "…" instead of
        // pushing quick settings off the bar. So the clock gets the row's height less what the text has over that quarter: the dot's
        // room comes on top and never costs the text.
        text.ellipsize = Pango.EllipsizeMode.NONE;
        const [need, total] = vertical ? [label, row].map(a => a.get_preferred_height(this._bar.width - 2 * clock._minHPadding)[1]) : [];
        clock.set_height(vertical ? total - Math.max(need - this._bar.height / 4, 0) : -1);
        text.ellipsize = vertical && need <= this._bar.height / 4 ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
    }

    // The bar's style class and inline style (the font size: the theme sizes its panel and icons in em, so thickness/PANEL_EM scales
    // them all; and the chosen colors, none in the overview, which has the theme's look), and the style of what the stylesheet cannot
    // color: the workspace and running dots, whose color is a background. Each is one write of the final value.
    _paint(colored = true) {
        const [panel, text] = ['panel-color', 'text-color'].map(key =>
            colored && !this._bar.has_style_pseudo_class('overview') ? cssColor(this._settings.get_string(key)) : '');
        this._bar.style_class = [this._vertical && 'one-bar-vertical', text && 'one-bar-text'].filter(Boolean).join(' ');
        this._bar.style = `font-size: ${this._thickness() / PANEL_EM}px;${panel && `background-color: ${panel};`}${text && `color: ${text};`}`;
        const fill = color => color && `background-color: ${color};`;
        // The running dots are white in every theme and showed only on the theme's dark tile, which is gone: with no font color they
        // take the clock's, the theme's text color. (A label off the stage, taken away by another extension, has no theme node.)
        const clock = Main.panel.statusArea.dateMenu._clockDisplay;
        const running = text || (colored && clock.get_stage() ? cssColor(clock.get_theme_node().get_foreground_color().to_string()) : '');
        Main.panel.statusArea.activities?.get_first_child()?.get_children().forEach(a => a?._dot && this._stamp(a._dot, fill(text)));
        this._dash?._box.get_children().forEach(c => c.child?._dot && this._stamp(c.child._dot, fill(running)));
    }

    // Inline style `css` ('': none) in front of the actor's own. Only what was put there (the first occurrence:
    // it is in front) is taken out again, so a style another extension gave the actor stays.
    _stamp(a, css) {
        const own = (a.style ?? '').replace(a._oneBarStyle ?? '', '');
        if (css)
            a._oneBarStyle = css;
        else
            delete a._oneBarStyle;   // (no property of ours stays on the Shell's actor)
        a.style = css + own || null;
    }

    // A vertical bar centres each indicator's content (an icon box packed to its natural width: filling the button's width would
    // leave each icon at the start of its box: quick settings' icons, an AppIndicator's box); `false` puts the stock FILL back.
    // The clock and Activities lay themselves out.
    _centreIndicators(vertical) {
        const {statusArea: areas} = Main.panel, {CENTER, FILL} = Clutter.ActorAlign, [from, to] = vertical ? [FILL, CENTER] : [CENTER, FILL];
        for (const a of Object.values(areas)) {
            const content = a !== areas.dateMenu && a !== areas.activities && a?.get_first_child?.();   // (?.(): an extension may keep a non-actor)
            if (!content)
                continue;
            if (content.x_align === from && (vertical || content._oneBarCentred)) {   // (only what we centred goes back: an own CENTER, START or END stays)
                content._oneBarCentred = true;   // (a property of the wrapper, which lives as long as its actor)
                content.set({x_align: to});
            }
            if (!vertical)
                delete content._oneBarCentred;
        }
    }

    // Open popup menus of the panel indicators away from the bar.
    _setPopupSides(side) {
        Object.values(Main.panel.statusArea).forEach(a => a?.menu?._boxPointer?.updateArrowSide(side));   // (an extension may leave a null)
    }

    // Dash tooltip on the inside of the screen, next to the item.
    _placeLabel(item) {
        const [dx, dy] = this._edgeDir, label = item.label;
        const [x, y] = item.get_transformed_position(), [w, h] = item.get_transformed_size();
        const gap = label.get_theme_node().get_length('-y-offset');
        label.set_position(
            Math.clamp(x + (w - label.width) / 2 - dx * ((w + label.width) / 2 + gap),
                0, global.stage.width - label.width),
            Math.clamp(y + (h - label.height) / 2 - dy * ((h + label.height) / 2 + gap),
                0, global.stage.height - label.height));
    }

    // Move the bar off its edge (auto-hide on and hidden) or back, per `_slidOut` (read here, set by the
    // callers). It animates only with auto-hide on and `instant` falsy; with auto-hide off it just snaps
    // to the shown position.
    _slide(instant) {
        const autoHide = this._settings.get_boolean('auto-hide'), [dx, dy] = this._edgeDir;
        // When hidden, 1 px stays on screen so the bar still receives hover.
        const hidden = autoHide && this._slidOut, bar = this._bar;
        const offset = hidden ? this._thicknessPx - 1 : 0;
        // The hidden bar sticks out of the screen edge; with a neighbouring monitor there it would paint over it and
        // catch its pointer, so clip the hidden bar to its sliver.
        const clip = () => hidden && bar.set_clip(dx < 0 ? bar.width - 1 : 0, dy < 0 ? bar.height - 1 : 0,
            dx ? 1 : bar.width, dy ? 1 : bar.height);
        if (!hidden)
            bar.remove_clip();
        // (With duration 0, ease() runs onComplete at once.)
        bar.ease({translation_x: dx * offset, translation_y: dy * offset,
            duration: autoHide && !instant ? 200 : 0, onComplete: clip});
    }

    // A panel menu is open or the keyboard focus is in the bar (Super+V, Ctrl+Alt+Tab, ...).
    _keyboardHeld() {
        return Main.panel.menuManager.activeMenu || this._bar.contains(global.stage.key_focus ?? global.stage);
    }

    // Re-decide the bar's auto-hide state; called whenever one of its inputs changes.
    //  - Hard hold (auto-hide off, pointer on the bar, privacy indicator visible): show now, no timer.
    //  - Soft hold (panel menu open or key focus in the bar): show now, but still arm the timer.
    //  - Timer: after HIDE_DELAY_MS it slides the bar out, unless a modal, the open tray, a drag or a soft
    //    hold is active; then it re-checks every HIDE_DELAY_MS, so the bar hides once the hold ends.
    _scheduleAutoHide() {
        this._hideTimer && GLib.Source.remove(this._hideTimer);
        this._hideTimer = null;
        const held = !this._settings.get_boolean('auto-hide') || this._bar.hover || this._privacyIndicators().some(a => a?.visible);
        if (held || this._keyboardHeld()) {
            this._slidOut = false;   // _slidOut is cleared only here; _slide() then moves the bar to match
            this._slide();
        }
        if (held)
            return;
        this._hideTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HIDE_DELAY_MS, () => {
            if (Main.modalCount > 0 || this._tray?.isOpen || this._dragCover || this._keyboardHeld())
                return GLib.SOURCE_CONTINUE;
            this._hideTimer = null;
            this._slidOut = true;
            this._slide();
            return GLib.SOURCE_REMOVE;
        });
    }

    _endDrag() {
        this._dragCover = this._dragCover?.destroy();   // destroy() returns undefined
        this._commitThickness();
        this._setResizeCursor(false);
    }

    // Resize cursor on or off; the comparison avoids resetting the cursor on every motion event.
    _setResizeCursor(on) {
        const type = Clutter.CursorType;   // vertical bar: the resize runs along x
        const cursor = !on ? type.INHERIT : this._edgeDir[0] ? type.EW_RESIZE : type.NS_RESIZE;
        // On the bar (and the drag cover), not the stage: a stage cursor would be drawn over grabs (dialogs, menus) and
        // would overwrite one that other Shell code set (the dwell-click crosshair).
        if (this._bar.cursor_type !== cursor)
            this._bar.cursor_type = cursor;
    }

    // Stage-wide capture (runs before any actor sees the event): drag-resize via the inner-edge strip
    // (left button), resize cursor on hover, and right-click on bare bar background toggling the menu.
    _onStageEvent(_stage, e) {
        const type = e.type(), bar = this._bar;
        const monitor = this._monitor;
        if (!monitor || ![MOTION, BUTTON_PRESS, BUTTON_RELEASE].includes(type))
            return Clutter.EVENT_PROPAGATE;
        const [dx, dy] = this._edgeDir;
        const [x, y] = e.get_coords(), scale = uiScale();
        // Distance of the pointer from the screen edge the bar sits on (grows toward the screen centre).
        const fromEdge = dx * ((dx > 0 ? monitor.x + monitor.width : monitor.x) - x) +
            dy * ((dy > 0 ? monitor.y + monitor.height : monitor.y) - y);
        // Only pick when the pointer is within the bar's thickness of that edge.
        const target = fromEdge >= 0 && fromEdge <= this._thicknessPx
            ? global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y) : null;
        if (this._dragCover) {
            if (type === MOTION && e.get_state() & Clutter.ModifierType.BUTTON1_MASK) {
                this._liveThickness = Math.clamp(Math.round(fromEdge / scale), MIN_PX, MAX_PX);   // stored when the drag ends
                this._apply();
            } else if (type === MOTION || type === BUTTON_RELEASE && e.get_button() === 1)   // the release, or a motion without the button (a lost release)
                this._endDrag();
            return Clutter.EVENT_STOP;
        }
        // The strip spans the whole inner edge, over icons too: the resize cursor tells the user
        // they are in it.
        const onResizeEdge = target && bar.contains(target) && fromEdge > this._thicknessPx - GRAB_PX * scale;
        if (type === MOTION) {
            this._setResizeCursor(onResizeEdge);
        } else if (type === BUTTON_PRESS && onResizeEdge && e.get_button() === 1) {
            // A client window under the pointer would take the events, so a transparent actor covers the stage
            // for the drag (a Clutter grab alone does not stop the window from getting them). It goes below the modal
            // dialogs: one that opens mid-drag (polkit, end session) must stay clickable.
            Main.uiGroup.insert_child_below(this._dragCover = new St.Widget({reactive: true, cursor_type: this._bar.cursor_type,
                width: global.stage.width, height: global.stage.height}), Main.layoutManager.modalDialogGroup);
            return Clutter.EVENT_STOP;
        } else if (type === BUTTON_PRESS && e.get_button() === 3 && target === bar) {
            // Right-click only counts on the bar background, not on an indicator or app icon.
            this._menu.setSourceAlignment(dx ? (y - bar.y) / bar.height : (x - bar.x) / bar.width);
            this._menu.toggle();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }
}
