# one-bar — specification

What one-bar is required to do and the design decisions behind it, for GNOME Shell 50 and 51. `docs/INTERNALS.md`
lists every private Shell internal used and what the extension touches; `docs/INSTALL.md` covers installing from source,
`docs/USAGE.md` how each feature behaves, `docs/TESTING.md` the tests, and `README.md` the overview. If this file
disagrees with the code or those documents, they win.

one-bar merges the top panel and the dock into a single bar that can sit on any screen edge (top, bottom, left,
right). Nothing else.

**Prime directive: readable and auditable first, then short.** A reviewer reads every module in one sitting: one
statement per line (a `const` may declare several names only for a destructuring pair or plain values, a call per name
gets its own line), good names, short functions, modules under about 250 lines (about 300 for `bar.js`, which owns the
order of everything), lines under 120 characters. Every line must earn its place. Reuse GNOME Shell's own widgets (`Main.panel`'s boxes and indicators, `Dash`, `PopupMenu`, `Slider`,
`BoxPointer`, symbolic icons) and the theme. No preferences window and no `prefs.js`: settings live in the bar's
right-click menu.

**One codebase for 50 and 51.** Feature-detect; never compare versions.

## Files

| File | Purpose |
|---|---|
| `metadata.json` | uuid `one-bar@shawnbale.github.io`, `shell-version: ["50", "51"]`, `settings-schema: "org.gnome.shell.extensions.one-bar"` |
| `schemas/org.gnome.shell.extensions.one-bar.gschema.xml` | the keys below; compile with `glib-compile-schemas schemas/`, again after every update |
| `extension.js` | the entry point: `enable()` makes the `Bar`, `disable()` destroys it |
| `shell/bar.js` | `Bar`: the bar actor, the order of construction and undo, `apply()` of the settings |
| `shell/undoStack.js` | `UndoStack`: every change with its undo, run in reverse |
| `shell/placement.js` | `Placement` and `Thickness`: the state the other modules read |
| `shell/dash.js`, `shell/dashPatches.js` | our Dash with Show Apps and labels, the overview dash hider, the patches of the stock dash classes |
| `shell/settingsMenu.js`, `shell/edgeResize.js` | the right-click menu; the thickness drag |
| `shell/autoHide.js` | sliding out and in, holds, privacy indicators |
| `shell/colors.js`, `shell/clock.js` | colors and font size; the clock in a vertical bar |
| `shell/statusAreaTweaks.js`, `shell/quickSettingsTweaks.js` | popup sides, centred indicators; the power icon, the battery |
| `shell/overflowTray.js`, `shell/clockBubble.js` | the two optional widgets |
| `shell/colorPicker.js`, `picker/color-picker.js` | the color dialog: the helper process's owner, and the script it runs |
| `shell/actors.js` | `reparent`, `makePopup`, `uiScale` |
| `stylesheet.css` | only what the theme does not already do |
| `tests/` | the suite, its runner (`run.sh`) and the GNOME 51 VMs (`vm.sh`); see docs/TESTING.md |
| `pack.sh` | builds the zip for extensions.gnome.org (`pack.sh [OUT_DIR]`); see docs/INSTALL.md |
| `docs/` | `INSTALL.md` (from source), `USAGE.md` (feature behaviour), `TESTING.md`, `INTERNALS.md` (what it touches) |
| `README.md` | what it is, how to install it from extensions.gnome.org, how it is built, the tests in brief |

### Settings schema keys

| key | type | default |
|---|---|---|
| `position` | `s` (`top`, `bottom`, `left`, `right`) | `'left'` |
| `auto-hide` | `b` | `false` |
| `overflow-tray` | `b` | `true` |
| `clock-bubble` | `b` | `true` |
| `monitor` | `s` (a connector; empty means the primary monitor) | `''` |
| `thickness` | `i` (logical px, 32 to 128) | `48` |
| `panel-color` | `s` (a color; empty means the theme's) | `''` |
| `text-color` | `s` (a color; empty means the theme's) | `''` |

Every setting applies live. (`thickness` is the "Icon size" in the menu, `monitor` is "Show on".)

## The bar

* **Contents**, along the bar: `[Activities][Show Apps][app icons] … [clock][tray arrow][quick settings]`. The power
  glyph always ends the quick-settings group, closest to the far corner.
* **How it is built**: an `St.BoxLayout` named `panel` (so the theme's `#panel` rules apply), added with
  `Main.layoutManager.addChrome()`. `Main.panel` is taken out of `panelBox` but kept alive; its left, center and
  right boxes are reparented into the bar around a new stock `Dash`, whose Show Apps item is moved out next to
  Activities. Each box sits in a wrapper of one-bar's own that never expands, so the boxes take only the room their
  indicators need, whatever an indicator does (the unread dot and some third-party indicators expand).
  `Main.panel.statusArea`, the menu manager, the calendar and quick-settings shortcuts and other extensions'
  `addToStatusArea()` keep working because the boxes are the same objects.
* **Monitor**: the one named by `monitor`, else (also when that one is unplugged) the primary. The bar spans the
  monitor's full width or height, flush on its edge, so LayoutManager derives the struts. The emptied `panelBox` reserves
  nothing (hidden under a fullscreen window, it would keep the stock panel's height) but still follows fullscreen.
* **Thickness**: `thickness` × the theme context's scale factor. The bar's font size follows it (thickness / 2.2 px:
  the theme's panel is 2.2em tall), so the em-sized icons, Activities dots and clock scale with it. App icons fill
  the thickness and shrink only when they would overflow the room along the bar: the dash's length plus Show Apps',
  a sum that does not depend on the icon size (so the size cannot flip between two values). One icon's length stays free.
* **Look**: theme and fonts follow the stock panel live, including its look in the overview, and so do the colors
  unless the user chose one (see "Colors").
* **Orientation**: on the left and right edges the bar, the panel's boxes, the dash and the quick-settings
  indicators run vertically, and each indicator's content is centred.
* **Clock**: wraps in a vertical bar (at words, and inside a word too wide for the bar); its text takes at most a
  quarter of the bar's length, and a longer one ends in "…". The 12-hour clock's figure-space pad is left out there. In
  a horizontal bar an over-long text ends in "…".
  A vertical bar's clock is measured again when the bar shows after being hidden (under a fullscreen window).
* **Unread dot**: below the clock's text in a vertical bar, centred, taking its own room on top of the text's quarter
  (the spacer that balances it is hidden there); beside the text in a horizontal bar, as in the stock panel. The clock
  is measured again when the dot shows, hides or gets a new icon texture; that only measures, since restyling the bar
  inside the dot's texture swap crashes the Shell.
* **Popups**: panel menus, app icon menus, the settings menu, the tray and the bubble open away from the bar's edge;
  dash labels sit beside the icon on the inside of the screen.
* **App icons**: the stock ones, with every entry of their stock menu; reordering by drag works in a vertical bar too.
* **App icon look**: a soft `icon-shadow` that follows the icon's shape replaces the theme's opaque gray tile, in CSS only and in
  colors that need no knowledge of the panel color. Hover and checked: a light see-through fill with a thin dark edge. Keyboard
  focus: a 2 px ring in a light tint of the accent color on a dark fill, which gives it a contrast of at least 3:1 on any opaque
  panel color. Pressed: a stronger light fill. Show Apps has the same highlights; its own icon gets no shadow. The same in every theme, high contrast
  included; the overview's own dash stays stock.
* **Show Apps**: opens the app grid (from the window picker too) or closes the overview; its checked state follows
  the overview's own button. The overview's stock dash is hidden while one-bar runs.
* **Hot corners** keep working, and Ctrl+Alt+Tab's "Top Bar" entry focuses the bar.
* **Fullscreen**: the whole bar hides under a fullscreen window on its own monitor, like the stock panel, also when it is
  enabled or moved there at that moment, and slid out; one on another monitor leaves it shown. Not `trackFullscreen`, which looks
  the monitor up from the bar's position (wrong for a bar never allocated or mostly on a neighbour). The bar follows
  `monitor.inFullscreen` itself, on `in-fullscreen-changed` and on the window group's visibility (hidden by the overview and the lock screen).

## Input

* **Resize**: dragging the bar's inner edge (a 4 px strip over its whole length, icons included; a resize cursor shows
  it) or the "Icon size" slider. Both move the bar live and write `thickness` once, when the drag ends; the slider's
  arrow keys and scroll steps write once per step. An edge drag covers the stage with a transparent actor below the modal
  dialogs; a dialog or menu that takes the grab ends the drag, which keeps its value.
* **Settings menu**: right-click on the bar's own background (not on an icon or indicator), or the Menu key while the
  bar has focus (an app icon keeps its own menu for that key). Return, Space and the arrow pointing away from the edge
  open it only with the bar itself focused, never from a button in it, and neither the repeats nor the release of a
  key that chose an item reach the button that had the focus. Items: "Minimize all windows", "Position", "Show on",
  "Icon size", "Auto-hide", "Overflow tray", "Clock bubble on hover", then, after a separator, "Panel color",
  "Font/system icons color" and "Reset colors". Minimizing covers the active workspace's normal windows that can be
  minimized and are not skip-taskbar.
* **Keyboard**: the bar is one focus group, so Tab moves through all of it; Escape returns focus to the window.

## Colors

* **Panel color** is the bar's background and may be transparent. **Font/system icons color** is the color of every
  single-color part: the clock, the quick-settings, tray and third-party symbolic icons, the power glyph, Show Apps, the
  unread dot, and the workspace and running-app dots. App icons, popups and menus keep their own colors. **Reset
  colors** resets both settings.
* An empty setting, or one that is no color, means the theme's color, followed live. In the overview the bar always has
  the theme's look. With no font color the running-app dots (white in every theme) take the clock's theme color, so they
  show on a light bar; the workspace dots are the theme's own then.
* The warnings never take the font color: while one is set, the privacy indicators are orange (`#ff7800`) and the screen
  recording and sharing buttons keep the theme's background, with a light text (`#fafafb`).
* The theme's white hover and focus highlight of the panel buttons is not adapted: it hardly shows on a light panel color,
  nor do the orange privacy indicators on an orange one.
* **How**: `Colors.paint()` writes an inline `color` and `background-color` on the bar, as `rgba()` (St drops 8-digit hex), and
  a style class that makes the buttons inherit the color. The workspace and running dots are backgrounds, so each gets an
  inline style in front of its own, taken out again without touching the rest. With no font color only the running dots get one, the
  clock's theme color, read after the bar's own style is written and again when the theme changes (`_apply()`).
* **Picker**: GTK cannot run inside the Shell, so a color item starts `gjs -m picker/color-picker.js`, which shows
  `Gtk.ColorDialog` and prints the chosen color. It starts from the chosen color, else the theme's (as it is outside the overview). One runs at a time:
  a second choice and `disable()` kill it, and a result that comes after either is dropped. Cancelling changes nothing.
  GTK draws it with the CPU (`GSK_RENDERER=cairo`, unless the environment sets another): loading the GPU drivers took most of the
  time until the dialog showed. It needs `gjs` with GTK 4 and libadwaita; without `gjs` on the PATH the item only logs an error.

## Auto-hide

With `auto-hide` on, the bar reserves no screen space and slides off its edge 600 ms after the pointer leaves (while
something else holds it, it re-checks every 600 ms), leaving a 1 px sliver that still receives the pointer. A hidden
bar is clipped to that sliver so it never paints on a neighbouring monitor. The bar stays shown while the pointer is
on it, a privacy indicator is visible, a panel menu is open, key focus is inside it, `Main.modalCount > 0`, the
overflow tray is open, or an edge drag is running. Privacy indicators must never be hidden by auto-hide.

## The optional widgets (`shell/overflowTray.js`, `shell/clockBubble.js`)

```js
new OverflowTray(side)   // side: St.Side of the screen edge the bar is on; the constructor builds everything
    .setSide(side)       // the bar was re-applied: close, then update the arrow, popup side and stacking
    .isOpen              // true while the popup is shown
    .destroy()           // put every indicator back in order and remove the button; returns undefined
new ClockBubble(side)    // the same without isOpen
```

`shell/bar.js` creates and destroys both as their settings toggle, and stores one only when its constructor has
returned. Both are plain JS classes with their own `UndoStack`, like the other modules: a constructor that throws, also
when the user switches the setting on at run time, undoes what it did and leaves nothing behind.

* **OverflowTray**: an arrow button just before quick settings, hidden while the tray is empty. It toggles a non-modal
  `BoxPointer`, so that a click on an indicator inside opens that indicator's own menu. It holds every indicator of
  the panel's right box that is not the Shell's own: `activities`, `quickSettings`, `dateMenu`, `a11y`, `keyboard`,
  `dwellClick`, `screenRecording` and `screenSharing` stay in the bar. New indicators are swept in from an idle
  callback (`child-added` fires mid-insertion). It closes when the overview shows, when it empties and when the bar is
  re-applied.
* **ClockBubble**: 1.5 s after the pointer comes to rest on the clock, a `BoxPointer` beside it shows the panel clock's text
  enlarged and kept live. It closes at once when hover ends or the calendar opens.

## Lifecycle rules

* Every change in `enable()` is an `UndoStack` `do(change, undo)` or `on(object, signals…)` pair. Each module that
  changes the Shell keeps its own stack and undoes itself in `destroy()`; the `Bar` destroys them in reverse order.
  `ColorPicker` is the only part without a stack: it owns one subprocess and kills it in `destroy()`. The undo is
  registered before its change runs, so every undo copes with a change that never ran or stopped halfway.
* `disable()` is synchronous: it runs the undos in reverse order, logs one that throws and carries on. A throw in
  `enable()` runs the same rollback. Afterwards the shell looks and behaves exactly as before, any number of times
  (GNOME disables extensions on screen lock).
* Stock methods are patched only through `InjectionManager` and act stock on any dash but ours (except that `_adjustIconSize` skips a
  foreign dash whose first icon has no texture yet, on which the stock method throws).
* Signals on Shell objects use `connectObject`; plain `connect` is only for actors one-bar creates and destroys itself.
* Never key a WeakMap or WeakSet by GJS actor wrappers: they can be collected.
* one-bar's own code writes only its own GSettings, uses no network or files, and runs one subprocess, the color picker;
  the stock parts it uses also write (see "Reach" in `docs/INTERNALS.md`).

## Testing rules

* Tests run in isolated headless shells only: `tests/run.sh` on the host and `tests/vm.sh` for GNOME 51. They never
  touch the live session (no `gnome-extensions`, `gsettings` or `dconf` there, nothing in `~/.local/share/gnome-shell`).
* Read the Shell's own sources for 50 and 51 instead of guessing APIs.
