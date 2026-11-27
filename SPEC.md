# One Bar — specification

> **Status: original design document.** The shipped code differs in places: disable() is an undo stack
> (`_do(change, undo)`) instead of a hand-ordered teardown; the thickness is the `thickness` setting; the
> resize strip spans the whole inner edge, over icons too; auto-hide also holds while a panel menu is open
> or key focus is in the bar. Where this file and the code disagree, the code headers (extension.js,
> widgets.js) and README.md win.

A GNOME Shell 50 extension that merges the top panel and the dock into a single
bar that can sit on any screen edge (top, bottom, left, right). Nothing else.

**Prime directive: fewest lines of code (excluding comments) while staying easy
to read.** Every line must earn its place. Reuse GNOME Shell's own widgets
(`Main.panel` boxes and indicators, `Dash`, `PopupMenu`, `BoxPointer`,
`PanelMenu.Button`, symbolic icons). No preferences window (settings live in the
bar's right-click menu). No `prefs.js`.

## Files

| File | Owner | Purpose |
|---|---|---|
| `metadata.json` | coder A | uuid `one-bar@user.local`, `shell-version: ["50"]`, `settings-schema: "org.gnome.shell.extensions.one-bar"` |
| `schemas/org.gnome.shell.extensions.one-bar.gschema.xml` | coder A | keys below; compile with `glib-compile-schemas schemas/` |
| `extension.js` | coder A | lifecycle + the bar itself |
| `widgets.js` | coder B | `OverflowTray` and `ClockBubble` |
| `stylesheet.css` | A and B (A creates; B appends its own section) | minimal |

### Settings schema keys

| key | type | default |
|---|---|---|
| `position` | `s` (one of `top`,`bottom`,`left`,`right`; use `<choices>`) | `'bottom'` |
| `auto-hide` | `b` | `false` |
| `overflow-tray` | `b` | `true` |
| `clock-bubble` | `b` | `true` |
| `thickness` | `i` (logical px, `<range min="32" max="128"/>`) | `48` |

## Added requirements

* **App launcher**: the dash's Show Apps button (the app grid launcher) must be
  visible in the bar (`dash.showAppsButton`'s icon, `_showAppsIcon.show()` if hidden),
  wired to the overview app grid as described below.
* **Adjustable bar thickness**: when the pointer hovers the bar's inner edge
  (the edge facing the screen centre, ~4 px grab zone), show a resize cursor
  (`global.display.set_cursor(Meta.Cursor.*_RESIZE)` or equivalent) and let the user
  drag to change the thickness; store it in `thickness` (clamped to the schema range),
  re-apply geometry live, including the dash icon size via `setMaxSize`. Reset the cursor
  on leave/drag end. Prefer a reused `Clutter.PanGesture`/`DragGesture`-style action or a
  small grab-free press/motion/release handler — whichever is fewer lines and reliable.
* **App icons keep all their stock options**: use the stock `Dash` and its
  `AppIcon`s unchanged so the right-click menu keeps every built-in entry
  (New Window, Pin/Unpin to Dash, Launch using Discrete Graphics Card when
  available, app actions/jump-list, App Details, Quit, …). Do not replace or
  filter that menu. Only fix its direction: app icon menus must open away from
  the bar edge (set the menu's arrow side, e.g. via the same InjectionManager
  approach or `AppIcon` `popupMenu` hook, only for icons in our dash).

## Architecture (decided — do not deviate without a reason)

* The bar is our own `St.BoxLayout` with `name: 'panel'` (so the theme's `#panel`
  styling applies) added with `Main.layoutManager.addChrome(bar, {affectsStruts: !autoHide, trackFullscreen: true})`.
  Struts are derived automatically by LayoutManager from the actor touching a
  monitor edge across its full length, so placing the bar flush on an edge
  reserves work area correctly.
* On enable: remove `Main.panel` from `Main.layoutManager.panelBox` (keep the
  object alive), then reparent `Main.panel._leftBox`, a new `Dash` (from
  `resource:///org/gnome/shell/ui/dash.js`), `Main.panel._centerBox` and
  `Main.panel._rightBox` into the bar, in that order. The dash expands so the
  centre (clock) and right (status) boxes sit at the far end.
  Result: `[Activities][dash icons … ][clock][tray arrow][quick settings]`.
* Because `Main.panel` is off-stage its own `vfunc_allocate` never runs, so
  there is no layout fight. `Main.panel.statusArea`, `Main.panel.menuManager`,
  keyboard shortcuts for calendar/quick settings, and other extensions'
  `Main.panel.addToStatusArea()` keep working since the box objects are the same.
* Primary monitor only. Re-apply geometry on `Main.layoutManager` `'monitors-changed'`.
* Bar thickness: the `thickness` setting (32..128 logical px, default 48) × `St.ThemeContext.get_for_stage(global.stage).scale_factor`.
  Bar length: full monitor width (top/bottom) or height (left/right).
* Orientation: for left/right set `orientation = Clutter.Orientation.VERTICAL` on
  the bar, the three panel boxes, `dash._dashContainer`, `dash._box.layout_manager`,
  and `Main.panel.statusArea.quickSettings._indicators`. For a narrow vertical
  bar let the clock label wrap (`dateMenu._clockDisplay.clutter_text.line_wrap = true`,
  centred). Everything goes back to horizontal / unwrapped on disable.
* Dash icon size: call `dash.setMaxSize(<monitor length>, <bar thickness>)`
  (its own algorithm picks an icon size fitting the thickness).
  Hide the overview-style dash background (CSS or `dash._background.hide()` —
  whichever is fewer lines).
* Dash "Show Apps" button: wire `dash.showAppsButton` `notify::checked` →
  `Main.overview.showApps()` / `Main.overview.hide()`, and uncheck it when the
  overview hides.
* Dash tooltips (`DashItemContainer.showLabel`) place the label on the screen-centre side
  of the bar, next to the icon. Use `InjectionManager` (from
  `resource:///org/gnome/shell/extensions/extension.js`) to override
  `DashItemContainer.prototype.showLabel`: call the original, then if the item
  belongs to our dash, move the label so it sits beside the bar on the inside of
  the screen. Clear the injection on disable.
* Popup direction: for every `PanelMenu.Button` in `Main.panel.statusArea`
  call `indicator.menu._boxPointer?.updateArrowSide(side)` (wrapped in a tiny
  helper) where `side` is the `St.Side` of the edge the bar is on. Re-apply when
  the position changes or a new child is added to `_rightBox`/`_leftBox`; reset
  to `St.Side.TOP` on disable.
* Context menu: right-click (button 3) on the bar background (events bubbling up
  to the bar, i.e. not consumed by an indicator or app icon) opens a
  `PopupMenu.PopupMenu` anchored to the bar, aligned to the pointer via
  `menu.setSourceAlignment()`, managed by its own `PopupMenu.PopupMenuManager`.
  Items:
  * `PopupSubMenuMenuItem` "Position" → `Top`, `Bottom`, `Left`, `Right`
    (`PopupMenuItem`s; current one shows `PopupMenu.Ornament.CHECK`, others `NONE`).
  * `PopupSwitchMenuItem` "Auto-hide" — bind with `settings.bind(key, item, 'state', Gio.SettingsBindFlags.DEFAULT)` (the item has a GObject `state` property).
  * `PopupSwitchMenuItem` "Overflow tray" — same binding.
  * `PopupSwitchMenuItem` "Clock bubble" — same binding.
* Auto-hide: when on, the bar is re-tracked with `affectsStruts: false` and slides
  (ease translation) off its edge leaving a 1 px sliver that still receives
  hover (`track_hover: true`, `reactive: true`). Show when hovered. Hide ~600 ms
  after hover is lost, but never while `Main.modalCount > 0` (any menu/overview
  open) or the overflow tray is open — re-check when those end (a short repeating
  check while blocked is fine).
* Settings changes apply live (`settings.connectObject('changed::<key>', …, this)`).
* Use `connectObject`/`disconnectObject` (owner-based signal tracking) everywhere,
  so `disable()` is short. `disable()` runs the undo stack (each change in `enable()` is recorded with its
  undo and they run in reverse; a throwing undo is logged and the rest still run). It must restore **everything**: `Main.panel`
  back in `panelBox` at index 0, boxes back into `Main.panel` in left/center/right
  order, orientations, clock wrap, arrow sides, dash destroyed, injections cleared,
  timeouts removed, `this._settings = null`. After disable the shell must look and
  behave exactly as before enable. Enable→disable→enable must work repeatedly
  (GNOME disables extensions on screen lock and re-enables on unlock).

## `widgets.js` interface (contract between coder A and coder B)

```js
// side: St.Side of the screen edge the bar is on (TOP, BOTTOM, LEFT, RIGHT).

export class OverflowTray {
    constructor(side)        // uses Main.panel
    setSide(side)            // update arrow icon + popup side
    get isOpen()             // true while the popup is shown
    destroy()                // restore every moved indicator, remove the button
}

export class ClockBubble {
    constructor(side)        // uses Main.panel.statusArea.dateMenu
    setSide(side)
    destroy()
}

// Move `actor` to `parent` at `index` (default: append), detaching it first.
export function reparent(actor, parent, index = -1)
```

Coder A creates/destroys these when their settings toggle and calls `setSide()`
when the position changes. Both classes are plain JS classes (not GObject) unless
GObject is genuinely shorter.

### OverflowTray (Windows-like overflow area)

* Adds a `PanelMenu.Button` (`dontCreateMenu = true`, reuses an `St.Icon` with a
  symbolic arrow: TOP→`pan-down-symbolic`, BOTTOM→`pan-up-symbolic`,
  LEFT→`pan-end-symbolic`, RIGHT→`pan-start-symbolic`) into `panel._rightBox`
  just before the `quickSettings` container. Do **not** register it in
  `statusArea` unless that is clearly shorter and safe.
* Clicking the arrow toggles a **non-modal** popup: a `BoxPointer.BoxPointer`
  (style class `popup-menu-boxpointer`, content styled like a menu, e.g.
  `popup-menu-content`) added with `Main.layoutManager.addChrome()` and positioned
  with `boxPointer.setPosition(arrowButton, 0.5)` and arrow side = bar side. It is
  non-modal on purpose: clicking an indicator inside it must open that indicator's
  own menu normally. It closes on arrow click again, when the overview shows, and
  on destroy.
* Contents: the containers of every `panel.statusArea` entry whose role is NOT a
  GNOME built-in and which lives in `panel._rightBox`. Built-ins stay visible in
  the bar (privacy indicators must stay visible):
  `activities, quickSettings, dateMenu, a11y, keyboard, dwellClick, screenRecording, screenSharing`.
  Re-sweep when `panel._rightBox` gets a new child (other extensions loading later,
  e.g. `ubuntu-appindicators`). Defer the sweep (`GLib.idle_add`) to avoid
  reentrancy in `child-added`; track and remove the source id.
* Hide the arrow button when the tray is empty.
* `destroy()` moves every still-alive moved container back into `panel._rightBox`
  (index 0 is acceptable) and destroys the button and popup.

### ClockBubble

* When the pointer hovers `dateMenu` (it has `track_hover`; watch `notify::hover`)
  for **2 seconds**, show the current time in an enlarged bubble (reuse
  `BoxPointer.BoxPointer` added as chrome, containing an `St.Label` with a large
  font from `stylesheet.css`) beside the clock, arrow side = bar side.
* Text: the same string as the panel clock (`dateMenu._clockDisplay.text`), kept
  live while shown (`notify::text`).
* Hide immediately when hover is lost or the calendar menu opens. Cancel the timer
  on unhover/destroy (`GLib.Source.remove`). `destroy()` removes everything.

## Process rules for all agents

* **Never** touch the live desktop session: no `gnome-extensions enable/disable`,
  no `gsettings set`/`dconf write` on the real session bus, no copying into
  `~/.local/share/gnome-shell/extensions`. Only the orchestrator does live testing.
* Isolated headless shell for testing (verified working; does not touch user
  settings because of the private D-Bus session, temp XDG dirs and memory
  GSettings backend):

  ```bash
  T=$(mktemp -d -p "$SCRATCH"); mkdir -p $T/data/gnome-shell/extensions
  ln -s "$PWD" $T/data/gnome-shell/extensions/one-bar@user.local   # run from the project directory
  # Private runtime dir is MANDATORY: sharing /run/user/1000 leaves stale wayland
  # sockets and the live shell's crash marker behind. Keep the path short (<108-byte socket limit).
  R=$(mktemp -d /tmp/user/1000/obrt.XXXXXX); chmod 700 $R   # rm -rf $R afterwards
  XDG_RUNTIME_DIR=$R XDG_CONFIG_HOME=$T/cfg XDG_DATA_HOME=$T/data XDG_CACHE_HOME=$T/cache GSETTINGS_BACKEND=memory \
    timeout 90 dbus-run-session -- gnome-shell --headless --wayland --no-x11 \
    --virtual-monitor 1920x1080 --automation-script=/abs/path/test.js 2>&1
  ```

  `test.js` is an ES module exporting `async function run()`; it runs inside the
  shell with full access (`import * as Main from 'resource:///org/gnome/shell/ui/main.js'`,
  `Main.extensionManager.enableExtension('one-bar@user.local')`, …). End with
  `Meta.exit(Meta.ExitCode.SUCCESS)` (or `ERROR`). `log()` output appears in
  stderr. Helpers: `import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js'`
  provides `Scripting.sleep(ms)` and `Scripting.waitLeisure()`.
* GNOME Shell 50 JS sources (read-only reference) are extracted at
  `$SCRATCH/shell-src/` (`ui/panel.js`, `ui/dash.js`, `ui/layout.js`,
  `ui/popupMenu.js`, `ui/boxpointer.js`, `ui/dateMenu.js`, `ui/panelMenu.js`,
  `extensions/extension.js`, …). Read them instead of guessing APIs.
