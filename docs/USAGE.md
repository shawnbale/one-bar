# Using One Bar

How each feature behaves. The requirements behind them are in [SPEC.md](../SPEC.md).

The bar sits on any screen edge (top, bottom, left or right; left by default):
`[Activities][Show Apps][app icons ...] ... [clock][tray arrow][quick settings, ending in the power glyph]`.
The top-left hot corner keeps working.

## Settings menu

There is no preferences window. Right-click the empty bar, or press the Menu key while the bar has focus. The menu has:

- "Minimize all windows": every normal window of the active workspace that can be minimized, fullscreen ones too.
- Position, and "Show on" (the primary display or a chosen active monitor).
- Icon size, Auto-hide, Overflow tray, and Clock bubble on hover.
- After a separator: "Panel color", "Font/system icons color" and "Reset colors".

## Resize

Drag the bar's inner edge, or use the "Icon size" slider (the same setting, 32 to 128 px). Either way the bar follows
live, and the setting is written to dconf once, when the drag ends. The slider's arrow keys and scroll steps write
once per step. App icons, the panel's own icons, the clock and the Activities dots all scale with the thickness. The
accessibility text-scaling factor is not followed.

## Clock

- In a vertical bar the clock wraps between words, and inside a word that is too wide for the bar. With seconds shown,
  the time breaks after its last colon, for example `21:41:` and `09`. Its text takes at most a quarter of the bar's
  length.
- A clock text that is too long for the bar (for example from a clock extension) ends in "…", in a horizontal bar too.
- The unread-notification dot goes below the text, centred, and takes its own room on top of that. In a horizontal bar
  it sits beside the text, as in the stock panel.
- The panel's three boxes take only the room their icons need, whatever an indicator does.
- Hover the clock for 1.5 s to see it enlarged in a bubble (the "Clock bubble on hover" setting). The bubble closes
  when the pointer leaves or the calendar opens.

## Colors

- "Panel color" and "Font/system icons color" open GTK's own color picker. It is a small `gjs` helper
  (`picker/color-picker.js`) and needs `gjs` with GTK 4 and libadwaita on the PATH. Panel color offers transparency.
- The panel color is the bar's background. The font/system icons color reaches the clock, the quick-settings, tray and
  third-party symbolic icons, the power glyph, Show Apps, the unread dot, and the workspace and running-app dots.
  App icons, popups and menus keep their own colors.
- While a font color is set, the privacy indicators are orange (`#ff7800`; stock Yaru shows them white), and the
  screen-recording and sharing buttons keep the theme's red and orange with a light text (`#fafafb`).
- The theme's white highlight of a hovered or focused panel button (not of an app icon) is not adapted. It hardly shows
  on a light panel color, and the orange privacy indicators hardly show on an orange one.
- In the overview the bar has the theme's look. The color picker still starts from the theme's color outside it.
- "Reset colors", or an empty setting, gives both colors back to the theme, which the bar then follows live again.
  With no font color the running-app dots (white in every theme) take the clock's color.

## App icons

- They have a soft shadow instead of the theme's opaque gray tile, so they suit any panel color.
- They and Show Apps have highlights that show on light and dark colors alike: a light fill with a thin dark edge under
  the pointer, and, for keyboard focus, a ring in a light tint of the accent color on a dark fill.
- The overview's own dash keeps the theme's tiles.
- Every entry of the stock app menu is there. In a vertical bar you can still reorder icons by drag.

## Keyboard

- Tab moves focus through the whole bar. Escape returns focus to the window.
- The Menu key opens the settings menu while the bar has focus. An app icon keeps its own menu for that key.
- Return, Space and the arrow pointing away from the edge also open the settings menu, but only with the bar itself
  focused, not from a button in it.

## Auto-hide

With auto-hide on, the bar reserves no screen space and slides off its edge 600 ms after the pointer leaves it. A 1 px
sliver stays at the edge so that the pointer can bring it back. The bar stays shown while the pointer is on it, a
privacy indicator is visible, a panel menu is open, key focus is inside it, a modal dialog is open, the overflow tray is
open, or a resize drag is running.

The bar also hides under a fullscreen window on its own monitor, as the stock panel does. A bar on another monitor stays
shown.

## Overflow tray

The arrow just before the quick settings opens a popup that holds the third-party indicators (for example
AppIndicator icons) that other extensions add to the panel. Indicators that belong to the Shell stay in the bar, and
privacy indicators are never moved into the tray. Turn the tray off with the "Overflow tray" setting.
