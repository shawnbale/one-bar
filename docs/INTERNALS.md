# What One Bar touches

For auditors and extensions.gnome.org reviewers. It says what the extension changes in the Shell, what it writes, and
which private GNOME Shell internals it relies on. Private internals are the reason `shell-version` in `metadata.json`
lists only `"50"` and `"51"`. There is one codebase for both versions, and it feature-detects instead of comparing
versions. The lifecycle rules behind the undo are in [SPEC.md](../SPEC.md).

## Reach

- One Bar's own code writes only its own GSettings (`org.gnome.shell.extensions.one-bar`). It uses no network and no
  files, and it does not touch the clipboard. The stock parts it uses also write, listed below.
- It runs one subprocess: `gjs -m picker/color-picker.js`, started when a color item is chosen. One runs at a time; a second
  choice and `disable()` kill it, and a result that arrives after either is dropped. Cancelling changes nothing. The
  arguments are a fixed list (no shell): the script's path in the extension directory, the dialog title, `alpha` or
  empty, and the color to start from. Only its standard output is piped, and the output is used only if it parses as a
  color, and only to set one of the extension's own settings. The helper sets `GSK_RENDERER=cairo` unless the
  environment sets another renderer. It is not otherwise sandboxed. It prints an error to stderr (not stdout) unless
  the dialog was cancelled or closed. GTK's color dialog in it keeps its recent custom
  colors in its own schema, `org.gtk.gtk4.Settings.ColorChooser`.
- The reused stock Dash still writes `org.gnome.shell favorite-apps` when you pin, unpin or reorder icons, and the stock
  app grid then rewrites `org.gnome.shell app-picker-layout`.

## Undo

`disable()` undoes every change in reverse order (`UndoStack` in `shell/undoStack.js`; each module that changes the Shell
keeps its own stack and undoes itself in `destroy()`). A failing undo is logged and the rest
still run. A throw during `enable()` rolls back the same way. Each undo is registered before its change runs, so a
change that throws halfway is undone too. Signals on Shell objects use `connectObject` and are disconnected by owner.

## Where in the code

| Module | Cares for |
| --- | --- |
| `extension.js` | the entry point: makes and destroys the `Bar` |
| `shell/bar.js` | the bar actor, the order of everything, `apply()` of the settings |
| `shell/undoStack.js` | the undo list every other module uses |
| `shell/placement.js` | `Placement` and `Thickness`: where the bar is and how thick |
| `shell/dash.js` | `OwnDash` (our Dash, Show Apps, labels), `OverviewDashHider` |
| `shell/dashPatches.js` | the patches of the stock dash classes |
| `shell/settingsMenu.js` | the right-click menu and its keyboard rules |
| `shell/edgeResize.js` | the thickness drag on the inner edge |
| `shell/autoHide.js` | sliding out, holds, privacy indicators |
| `shell/colors.js` | colors, font size, the dots, the overview look |
| `shell/clock.js` | fitting the stock clock to a vertical bar |
| `shell/statusAreaTweaks.js` | popup sides, centred indicators |
| `shell/quickSettingsTweaks.js` | the power icon, the battery alignment |
| `shell/overflowTray.js`, `shell/clockBubble.js` | the two optional widgets |
| `shell/colorPicker.js`, `picker/color-picker.js` | the color dialog helper process |
| `shell/actors.js` | `reparent`, `makePopup`, `uiScale` |

## What it changes in the Shell

- **Panel.** The stock `Main.panel` is taken out of `panelBox` but kept alive. Its left, center and right boxes move
  into the bar, each inside a wrapper of ours that never expands. They go back on disable. `statusArea` and the menu
  manager keep working, because the boxes are the same objects.
- **panelBox.** It is emptied and reserves no space while One Bar is on (hidden under a fullscreen window it would keep
  the stock panel's height). It is tracked again with `affectsStruts: false` and `trackFullscreen: true`, so it still
  hides under a fullscreen window, and tracked as stock again on disable.
- **Hot corners.** The stock hot corners take their barrier size from `panelBox`, which is empty, so One Bar sets it.
  Restored on disable.
- **Ctrl+Alt+Tab.** The "Top Bar" entry is retargeted to the bar and set back on disable.
- **Overview dash.** The overview's own dash is hidden while the extension runs, and again if another extension shows it
  (on every extension state change). Ubuntu Dock's own dash is left alone.
- **Dash patches.** `InjectionManager` patches `DashIcon.popupMenu`, `Dash.handleDragOver` (vertical reordering),
  `Dash._adjustIconSize` (icons fill the thickness instead of the stock 16/22/32/48/64 px) and
  `DashItemContainer.showLabel`. They are installed on the shared classes, but any `Dash` but ours gets the stock
  behaviour. The one exception: `_adjustIconSize` skips a foreign dash whose first icon has no texture yet, on which the
  stock method would throw. On disable the patches are removed, the stock Dash's two label timers are cancelled, and a
  drag in progress is ended. `InjectionManager` restores the methods as they were at enable, so another extension that
  patched the same methods after One Bar loses that patch when One Bar is disabled, until it is re-enabled itself.
  `DashIcon` inherits `popupMenu` from `AppIcon`: disable deletes the own copy that `inject.clear()` leaves.
- **Colors.** An inline `color` and `background-color` on the bar, and a style class that makes the buttons inherit it.
  Nothing is set in the overview. What CSS cannot reach (the background of the workspace and running dots) gets an
  inline style put in front of the dot's own and taken out again, so nothing else on it is touched. Colors are written
  as `rgba()`, since St drops 8-digit hex. A value that is no color counts as empty.
- **Font size.** The bar's font size is set from the thickness (thickness / 2.2 px: the theme's panel is 2.2em tall), so
  the theme's em-sized icons, dots and clock scale with it. AppIndicator icons keep the Ubuntu AppIndicators
  extension's own icon-size setting.
- **Power glyph.** It always ends the quick-settings group. With a battery, the stock system indicator leads the group
  and an added power icon (shown only while the battery toggle is) ends it. Without one, the stock system indicator
  shows the power glyph itself and ends the group, and our icon stays hidden. `disable()` puts the indicator back last.
  In a vertical bar with Yaru, the charging battery glyph is shifted left by 3/16 of its width, so the battery itself
  (not glyph plus bolt) lines up with the other icons.
- **Monitor.** The bar lives on the monitor chosen in "Show on" (the primary by default, and when the chosen one is
  unplugged). A hidden (auto-hide) bar is clipped to a 1 px sliver, so it never paints over a neighbouring monitor.
- **Edge drag.** It puts a transparent actor over the stage, below the modal dialogs, until the button is released (a
  client window under the pointer would otherwise take the events). A dialog or menu that takes the grab mid-drag ends
  the drag, which keeps its value, and the dialog stays clickable. A lost release is harmless too. The resize cursor is
  set on the bar only, never on the whole stage.
- **Privacy indicators.** They never auto-hide and never go into the overflow tray.
- **Fullscreen.** The whole bar hides under a fullscreen window on its own monitor, as the stock panel does: also when it
  is enabled or moved onto that monitor, and when it is slid out by auto-hide. It follows its own monitor, not the
  neighbour it overlaps.
- **Focus.** The stock Dash registers itself as a focus group. One Bar removes that, so Tab moves through the whole bar.

## Private internals, by topic

Each topic names the module that uses it. Each entry says what One Bar does with it. Anything not marked as set is
only read.

### Panel and status area (`bar.js`, `overflowTray.js`, `statusAreaTweaks.js`)

- `Main.panel._leftBox`, `_centerBox`, `_rightBox`: reparented into the bar and back (`bar.js`). `overflowTray.js` also
  moves indicators in and out of `_rightBox`.
- `Main.panel`'s `overview` style pseudo-class (`colors.js`): read once at enable. The bar then follows the overview's showing and
  hiding itself, as the stock panel does, and the theme's `#panel.overview` look applies to it.
- `statusArea[*].container` (`overflowTray.js`): identifies indicators. Null entries are skipped. The tray arrow goes before
  quick settings' container, or first if another extension moved that out of the right box.
- Every `statusArea` button's first child (`statusAreaTweaks.js`): its `x_align` is `FILL` (the stock value) and becomes `CENTER` in a vertical
  bar, so each indicator's glyph is centred, and goes back. Any other value, and the clock's and Activities' children,
  are left alone. The child we centred carries a JS property `_oneBarCentred` (deleted when it goes back), so a `CENTER` of its own stays.
- `<indicator>.menu._boxPointer` (`statusAreaTweaks.js`) and `Main.panel.menuManager.activeMenu` (`autoHide.js`): the popup
  arrow side, and open menus (auto-hide holds while one is open).

### Clock and notification dot (`statusArea.dateMenu`; `clock.js`, `clockBubble.js`, `colors.js`)

- `_clock`: its `WallClock`. In a vertical bar the label shows the stock clock text without the 12-hour figure-space
  pad, and the stock text is put back when the bar turns horizontal.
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

### Quick settings (`statusArea.quickSettings`; `quickSettingsTweaks.js`, `autoHide.js`)

- `_indicators`: its orientation is set; our power icon is added to it, and it is reordered so that the power glyph ends
  the group.
- `_system`: the stock system indicator. With a battery it goes before `_brightness` and our icon, shown only then,
  ends the group. Without one it shows the power glyph itself and ends the group. `_brightness` is read only as the
  sibling to go before.
- `_system._systemItem.powerToggle`: the battery toggle. Our icon follows its visibility.
- `_system._indicator`: its `translation_x` is set, because Yaru's charging battery glyph is drawn off-centre.
- `_camera`, `_volumeInput`, `_location`, `_remoteAccess`, with `statusArea.screenRecording` and `screenSharing`: the
  privacy indicators that block auto-hide. Only these are watched. They are looked up on every check, because quick
  settings creates its indicators asynchronously.

### Dash (our own `Dash` instance; `dash.js`, `dashPatches.js`, `colors.js`)

- `_dashContainer`, `_box` and `_showAppsIcon`: `_showAppsIcon` moves next to Activities, and the orientation and
  `min_height_set` of the box and container are set.
- `_separator`, `_maxWidth` and `iconSize`: sized to the thickness; `_maxWidth` is read to keep icons from overflowing.
- `_showLabelTimeoutId` and `_resetHoverTimeoutId`: cancelled in our undo, because the stock Dash leaks them when it is
  destroyed.
- `_endItemDrag()`: called in our undo, because a Dash destroyed mid-drag would keep its DND drag monitor.
- `_dragPlaceholder`, read by the patched `handleDragOver`.
- `_box`'s children: their `_menu` (destroyed in our undo, since stock icons leave their menus in `uiGroup`), their
  `.child`'s `_dot` (the running dot, colored like the workspace dots or, with no font color, like the clock), and
  `_delegate.icon` (a `BaseIcon`: `.icon` and `.setIconSize`).
- `DashIcon._menu` and `._popupMenuSide`: set by the patched `popupMenu` so menus open away from the bar.
- The stock Dash registering itself as a focus group (see "Focus" above).

### Overview (`dash.js`, `colors.js`)

- `Main.overview.dash`: only hidden, again after any extension state change, since Ubuntu Dock's `disable()` shows it.
  Left alone when it is Ubuntu Dock's own dash, that is, not a stock `Dash`.
- `Main.overview.dash.showAppsButton`: our Show Apps checks it while the overview shows, and follows it.

### Layout and fullscreen (`bar.js`, `edgeResize.js`)

- `Main.layoutManager.panelBox`: tracked again without a strut. On disable it is tracked as stock, which puts it last in
  `_trackedActors`.
- `Main.layoutManager.hotCorners`: the barrier size, which the stock code takes from the emptied `panelBox`.
- `Main.layoutManager.modalDialogGroup`: the drag cover goes below it.
- `Main.layoutManager.monitors`' `inFullscreen`, `global.window_group.visible` and `global.display`'s
  `in-fullscreen-changed`: the bar hides itself under fullscreen. `trackFullscreen` would look the monitor up from the
  bar's position, which is wrong for a new or slid-out bar.
- `Main.ctrlAltTabManager._items`: the "Top Bar" entry's `root` and `proxy` are retargeted to our bar.

### Menus, slider and input (`settingsMenu.js`)

- The menu's switch items: unbound ('state' and, bound by GSettings too, 'sensitive') before the menu is destroyed.
- `PopupMenu._onKeyPress()`: overridden in our menu's subclass, so keys toggle the menu only with the bar itself focused.
- `Slider._unsnappedValue` (the Icon size slider): cleared when the thickness changes, so the next step starts from it.
- Our menu's boxpointer: `get_allocation_box()` is called before it is destroyed, because a menu opened in the same
  frame is still queued for relayout.

### Theme classes

`stylesheet.css` relies on the theme's style classes `.panel-button`, `.clock`, `.system-status-icon`,
`.privacy-indicator`, `.screen-recording-indicator` and `.screen-sharing-indicator` (for the font color).

### Overflow tray and clock bubble (`overflowTray.js`, `clockBubble.js`)

- `Main.panel._rightBox`: indicators are moved in and out of it.
- `statusArea.dateMenu._clockDisplay`: the text the bubble mirrors.
- `BoxPointer` is used as a plain non-modal popup. `setSide()` closes an open one, because the bar moved under it.

## Next-port risk

Not an internal: the `key-press-event` and `captured-event` connections on the bar and the stage. GNOME 51's Shell no
longer uses them itself, so they are the likeliest break on GNOME 52. They still work on 50 and 51.
