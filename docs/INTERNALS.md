# What One Bar touches

For auditors and extensions.gnome.org reviewers. It says what the extension changes in the Shell, what it writes, and
which private GNOME Shell internals it relies on. Private internals are the reason `shell-version` in `metadata.json`
lists only `"50"` and `"51"`. There is one codebase for both versions, and it feature-detects instead of comparing
versions. The lifecycle rules behind the undo are in [SPEC.md](../SPEC.md).

## Reach

- One Bar's own code writes only its own GSettings (`org.gnome.shell.extensions.one-bar`). It uses no network and no
  files, and it does not touch the clipboard. The stock parts it uses also write, listed below.
- It runs one subprocess: `gjs -m picker/color-picker.js`, started when a color item is chosen. One runs at a time; a
  second choice and `disable()` kill it, and a result that arrives after either is dropped. Cancelling changes
  nothing. The arguments are a fixed list (no shell): the script's path in the extension directory, the dialog title,
  `alpha` or empty, and the color to start from. Only its standard output is piped, and the output is used only if it
  parses as a color, and only to set one of the extension's own settings. The helper sets `GSK_RENDERER=cairo` unless
  the environment sets another renderer. It is not otherwise sandboxed. It prints an error to stderr (not stdout)
  unless the dialog was cancelled or closed. GTK's color dialog in it keeps its recent custom colors in its own schema,
  `org.gtk.gtk4.Settings.ColorChooser`.
- The reused stock Dash still writes `org.gnome.shell favorite-apps` when you pin, unpin or reorder icons, and the stock
  app grid then rewrites `org.gnome.shell app-picker-layout`.

## Undo

`disable()` undoes every change in reverse order, and a throw during `enable()` rolls back the same way. How the undo
works, and the module table, are in [SPEC.md](../SPEC.md) (`UndoStack` in `shell/undoStack.js`).

## What it changes, and the private internals it uses

One list, by topic. Each topic names every module concerned. Each entry says what One Bar changes and which private
internal that takes, and that it is put back on disable. Anything not marked as set is only read.

### Panel and status area (`bar.js`, `overflowTray.js`, `statusAreaTweaks.js`, `autoHide.js`, `colors.js`)

- `Main.panel`: taken out of `panelBox` but kept alive. Its `_leftBox`, `_centerBox` and `_rightBox` move into the bar,
  each inside a wrapper of ours that never expands, and go back on disable. `statusArea` and the menu manager keep
  working, because the boxes are the same objects. `overflowTray.js` also moves indicators in and out of `_rightBox`.
- `Main.panel`'s `overview` style pseudo-class (`colors.js`): read once at enable. The bar then follows the overview's
  showing and hiding itself, as the stock panel does, and the theme's `#panel.overview` look applies to it.
- `statusArea[*].container` (`overflowTray.js`): identifies indicators. Null entries are skipped. The tray arrow goes
  before quick settings' container, or first if another extension moved that out of the right box.
- Every `statusArea` button's first child (`statusAreaTweaks.js`): its `x_align` is `FILL` (the stock value) and
  becomes `CENTER` in a vertical bar, so each indicator's glyph is centred, and goes back. Any other value, and the
  clock's and Activities' children, are left alone. The child we centred carries a JS property `_oneBarCentred`
  (deleted when it goes back), so a `CENTER` of its own stays.
- `<indicator>.menu._boxPointer` (`statusAreaTweaks.js`) and `Main.panel.menuManager.activeMenu` (`autoHide.js`): the
  popup arrow side, and open menus (auto-hide holds while one is open).

### Layout, hot corners, fullscreen and monitor (`bar.js`, `edgeResize.js`)

- `Main.layoutManager.panelBox`: emptied, and reserving no space while One Bar is on (hidden under a fullscreen window
  it would keep the stock panel's height). It is tracked again with `affectsStruts: false` and `trackFullscreen: true`,
  so it still hides under a fullscreen window, and tracked as stock again on disable, which puts it last in
  `_trackedActors`.
- `Main.layoutManager.hotCorners`: the stock code takes the barrier size from the emptied `panelBox`, so One Bar sets
  it. Restored on disable.
- `Main.layoutManager.monitors`' `inFullscreen`, `global.window_group.visible` and `global.display`'s
  `in-fullscreen-changed`: the whole bar hides under a fullscreen window on its own monitor, as the stock panel does,
  also when it is enabled or moved onto that monitor and when it is slid out by auto-hide. `trackFullscreen` would look
  the monitor up from the bar's position, which is wrong for a new or slid-out bar.
- `Main.layoutManager.modalDialogGroup`: the edge drag's cover goes below it.
- The bar lives on the monitor chosen in "Show on" (the primary by default, and when the chosen one is unplugged). A
  hidden (auto-hide) bar is clipped to a 1 px sliver, so it never paints over a neighbouring monitor.

### Ctrl+Alt+Tab and focus (`bar.js`, `dash.js`)

- `Main.ctrlAltTabManager._items`: the "Top Bar" entry's `root` and `proxy` are retargeted to our bar and set back on
  disable.
- The stock Dash registering itself as a focus group: One Bar removes that, so Tab moves through the whole bar.

### Clock and notification dot (`clock.js`, `clockBubble.js`, `colors.js`)

- `statusArea.dateMenu`'s `_clock`: its `WallClock`. In a vertical bar the label shows the stock clock text without
  the 12-hour figure-space pad, and the stock text is put back when the bar turns horizontal.
- `_clockDisplay` and `_minHPadding`, and its first child: the wrapped clock in a vertical bar, with its text at most a
  quarter of the bar long and a word too wide for the bar broken. An over-long clock text ends in "…", in a horizontal
  bar too. The label's theme color is what the running dots take when no font color is set. The ellipsize and wrap mode
  of its `clutter_text` are put back on disable. `clockBubble.js` mirrors its text.
- `_indicator` (the unread dot): in a vertical bar the clock's first child, the row of spacer, text and dot, turns
  vertical, and the spacer (the child constrained to the dot's size) is hidden. Both go back. The clock is measured
  again when the dot shows, hides or gets a new icon texture. That only measures: restyling the bar inside the dot's
  texture swap crashes the Shell.

### Activities (`colors.js`, `bar.js`)

- `statusArea.activities`' first child (the workspace dots): its orientation, and each child's `_dot`. The dot's
  background takes the font color as an inline style put in front of its own, remembered in a JS property
  `_oneBarStyle`, deleted when the style is taken out again. It is skipped if another extension removed the dot.

### Quick settings and privacy indicators (`quickSettingsTweaks.js`, `autoHide.js`, `overflowTray.js`)

- `statusArea.quickSettings`' `_indicators`: its orientation is set; our power icon is added to it, and it is
  reordered so that the power glyph always ends the group.
- `_system`: the stock system indicator. With a battery it goes before `_brightness` and leads the group, and our icon,
  shown only while the battery toggle is, ends it. Without one it shows the power glyph itself and ends the group, and
  our icon stays hidden. `disable()` puts the indicator back last. `_brightness` is read only as the sibling to go
  before.
- `_system._systemItem.powerToggle`: the battery toggle. Our icon follows its visibility.
- `_system._indicator`: its `translation_x` is set. In a vertical bar with Yaru, the charging battery glyph is drawn
  3/16 of its width off-centre, and shifted back so the battery itself (not glyph plus bolt) lines up with the other
  icons.
- `_camera`, `_volumeInput`, `_location`, `_remoteAccess`, with `statusArea.screenRecording` and `screenSharing`: the
  privacy indicators. They never auto-hide and never go into the overflow tray, and only these are watched for
  auto-hide. They are looked up on every check, because quick settings creates its indicators asynchronously.

### Dash (`dash.js`, `dashPatches.js`, `colors.js`)

Our own `Dash` instance, except for the patched classes.

- `_dashContainer`, `_box` and `_showAppsIcon`: `_showAppsIcon` moves next to Activities, and the orientation and
  `min_height_set` of the box and container are set.
- `_separator`, `_maxWidth` and `iconSize`: sized to the thickness; `_maxWidth` is read to keep icons from overflowing.
- `DashIcon.popupMenu`, `Dash.handleDragOver` (vertical reordering), `Dash._adjustIconSize` (icons fill the thickness
  instead of the stock 16/22/32/48/64 px) and `DashItemContainer.showLabel`: patched through `InjectionManager`, on
  the shared classes, but any `Dash` but ours gets the stock behaviour. The one exception: `_adjustIconSize` skips a
  foreign dash whose first icon has no texture yet, on which the stock method would throw. `InjectionManager`
  restores the methods as they were at enable, so another extension that patched the same methods after One Bar loses
  that patch when One Bar is disabled, until it is re-enabled itself. `DashIcon` inherits `popupMenu` from `AppIcon`:
  disable deletes the own copy that `inject.clear()` leaves.
- `_showLabelTimeoutId` and `_resetHoverTimeoutId`: cancelled in our undo, because the stock Dash leaks them when it is
  destroyed.
- `_endItemDrag()`: called in our undo, because a Dash destroyed mid-drag would keep its DND drag monitor.
- `_dragPlaceholder`, read by the patched `handleDragOver`.
- `_box`'s children: their `_menu` (destroyed in our undo, since stock icons leave their menus in `uiGroup`), their
  `.child`'s `_dot` (the running dot, colored like the workspace dots or, with no font color, like the clock), and
  `_delegate.icon` (a `BaseIcon`: `.icon` and `.setIconSize`).
- `DashIcon._menu` and `._popupMenuSide`: set by the patched `popupMenu` so menus open away from the bar.

### Overview (`dash.js`, `colors.js`, `overflowTray.js`)

- `Main.overview.dash`: hidden while the extension runs, and again after any extension state change, since Ubuntu
  Dock's `disable()` shows it. Left alone when it is Ubuntu Dock's own dash, that is, not a stock `Dash`.
- `Main.overview.dash.showAppsButton`: our Show Apps checks it while the overview shows, and follows it.
- `Main.overview`'s `showing` and `hiding` (`colors.js`, `overflowTray.js`): the bar takes the overview look, and the
  tray closes.

### Colors and font size (`colors.js`, `settingsMenu.js`)

- The bar's inline `color` and `background-color`, and a style class that makes the buttons inherit the color. The
  chosen colors are not set in the overview, which has the theme's look. Colors are written as `rgba()`, since St drops
  8-digit hex. A value that is no color counts as empty. What CSS cannot reach (the background of the workspace and
  running dots) gets an inline style put in front of the dot's own and taken out again, so nothing else on it is
  touched.
- The bar's font size is set from the thickness (thickness / 2.2 px: the theme's panel is 2.2em tall), also in the
  overview, so the theme's em-sized icons, dots and clock scale with it. AppIndicator icons keep the Ubuntu
  AppIndicators extension's own icon-size setting.

### Edge drag (`edgeResize.js`)

- A transparent actor over the stage, below the modal dialogs, until the button is released (a client window under the
  pointer would otherwise take the events). A dialog or menu that takes the grab mid-drag ends the drag, which keeps
  its value, and the dialog stays clickable. A lost release is harmless too. The resize cursor is set on the bar only,
  never on the whole stage.

### Menus, slider and input (`settingsMenu.js`)

- The menu's switch items: unbound ('state' and, bound by GSettings too, 'sensitive') before the menu is destroyed.
- `PopupMenu._onKeyPress()`: overridden in our menu's subclass, so keys toggle the menu only with the bar itself
  focused.
- `Slider._unsnappedValue` (the Icon size slider): cleared when the thickness changes, so the next step starts from it.
- Our menu's boxpointer: `get_allocation_box()` is called before it is destroyed, because a menu opened in the same
  frame is still queued for relayout.

### Overflow tray and clock bubble (`overflowTray.js`, `clockBubble.js`)

- `Main.panel._rightBox`: indicators are moved in and out of it.
- `statusArea.dateMenu._clockDisplay`: the text the bubble mirrors.
- `BoxPointer` is used as a plain non-modal popup. `setSide()` closes an open one, because the bar moved under it.

### Theme classes (`stylesheet.css`)

It relies on the theme's style classes `.panel-button`, `.clock`, `.system-status-icon`, `.privacy-indicator`,
`.screen-recording-indicator` and `.screen-sharing-indicator` (for the font color).

## Next-port risk

Not an internal: the `key-press-event` and `captured-event` connections on the bar and the stage. GNOME 51's Shell no
longer uses them itself, so they are the likeliest break on GNOME 52. They still work on 50 and 51.
