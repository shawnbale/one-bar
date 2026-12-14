# one-bar

A GNOME Shell 50 and 51 extension that merges the top panel and the dock into one bar on any screen edge
(top, bottom, left or right; left by default): `[Activities][Show Apps][app icons ...] ... [clock][tray arrow][quick settings, ending in the power glyph]`.
Optional auto-hide, an overflow tray for third-party indicators, and a clock bubble (hover the clock for 1.5 s).
Tab moves focus through the whole bar, the Menu key opens its settings menu, Escape returns focus to the window; the top-left hot corner keeps working.
Return, Space and the arrow pointing away from the edge also open the settings menu, but only with the bar itself focused, not from a button in it.
- **Resize**: drag the bar's inner edge, or use the "Icon size" slider (the same setting, 32..128 px). Either way the bar
  follows live and the setting is written to dconf once, when the drag ends (the slider's arrow keys and scroll steps write once per step). App icons, the panel's own icons, the clock
  and the Activities dots all scale with the thickness (the accessibility text-scaling-factor is not followed).
- **Clock**: in a vertical bar the clock wraps between words, and inside a word too wide for the bar (with seconds shown,
  the time breaks after its last colon, e.g. `21:41:` / `09`), its text taking at most a quarter of the bar's length. A clock text
  too long for the bar (e.g. from a clock extension) ends in "…", horizontally too.
  The unread-notification dot goes below the text, centred, taking its own room on top of that; horizontally it sits beside
  the text as in the stock panel. The panel's three boxes always take only the room their icons need, whatever an indicator does.
- **Settings**: right-click the empty bar, or press the Menu key while the bar has focus (there is no prefs window): "Minimize all windows" (every normal window of the
  active workspace that can be minimized, fullscreen ones too), Position, "Show on" (primary display or a chosen active monitor),
  Icon size, Auto-hide, Overflow tray, Clock bubble on hover, then "Panel color", "Font/system icons color" and "Reset colors". Vertical bars reorder app icons by drag.
- **Colors**: the two color items open GTK's own color picker (a small `gjs` helper, `color-picker.js`, needs `gjs` with GTK 4 and libadwaita on the PATH;
  Panel color offers transparency). The panel color is the bar's background; the font/system icons color reaches the clock, the quick-settings,
  tray and third-party symbolic icons, the power glyph, Show Apps, the unread dot, and the workspace and running-app dots. App icons,
  popups and menus keep their own colors; while a font color is set, the privacy indicators are orange (`#ff7800`; stock Yaru shows them white) and the screen-recording/sharing buttons keep
  the theme's red and orange with a light text (`#fafafb`), whatever the theme's shades are. The theme's white highlight of a hovered or
  focused panel button (not of an app icon: see below) is not adapted: it hardly shows on a light panel color, nor do the orange privacy
  indicators on an orange one. In the overview the bar has the
  theme's look (the color picker still starts from the theme's color outside it); "Reset colors" (or an empty setting) gives both back to the theme, which the bar then follows live again (with no font color the running-app dots, white in every theme, take the clock's color).
- **App icons** have a soft see-through shadow instead of the theme's opaque gray tile, so they suit any panel color. With Show Apps they share
  highlights that show on light and dark colors alike: a light fill with a thin dark edge under the pointer, and for the keyboard focus a ring in a
  light tint of the accent color on a dark fill. The overview's own dash keeps the theme's tiles.

## Install
1. Clone, symlink or copy this directory to `~/.local/share/gnome-shell/extensions/one-bar@user.local`, e.g.
   `git clone https://github.com/shawnbale/one-bar ~/.local/share/gnome-shell/extensions/one-bar@user.local`.
2. `glib-compile-schemas schemas/` inside it, again after every update (the compiled file is not in git; with one that lacks a new setting
   one-bar does not start, and the stock panel stays).
3. Log out and in again on Wayland (new extensions are found at login), then `gnome-extensions enable one-bar@user.local`.

Disable Ubuntu Dock / Dash-to-Dock while using it (a second dock). Package: `gnome-extensions pack --extra-source=widgets.js --extra-source=color-picker.js -f .` (a plain `pack` omits both), then
`gnome-extensions install --force one-bar@user.local.shell-extension.zip` and log in again.
Uninstall: `gnome-extensions disable one-bar@user.local`, remove the directory, optionally
`dconf reset -f /org/gnome/shell/extensions/one-bar/`.

## What it touches
- The extension itself writes only its own GSettings (`org.gnome.shell.extensions.one-bar`); no network, no files, and
  one subprocess: `gjs -m color-picker.js`, started when a color item is chosen (one at a time; killed by a second choice and by `disable()`,
  and a result arriving after either is dropped; cancelling changes nothing). The reused stock Dash still writes `org.gnome.shell favorite-apps` when you
  pin, unpin or reorder icons, and the stock app grid then rewrites `org.gnome.shell app-picker-layout`.
- Private Shell internals, listed in the headers of `extension.js` and `widgets.js` (hence `shell-version: ["50", "51"]`; one codebase, no version checks: it feature-detects).
- `InjectionManager` patches of `DashIcon.popupMenu`, `Dash.handleDragOver` (vertical reordering), `Dash._adjustIconSize`
  (icons fill the thickness instead of the stock 16/22/32/48/64 px) and `DashItemContainer.showLabel`: installed on the shared
  classes, but any `Dash` but ours gets the stock behaviour (except that `_adjustIconSize` skips one whose first icon has no
  texture yet, on which the stock method would throw). They are removed on disable (the stock Dash's two label timers are
  cancelled then too, and a drag in progress is ended). `InjectionManager` restores the methods as they were at enable: another
  extension that patched the same methods after one-bar loses that patch when one-bar is disabled, until it is re-enabled itself.
- The emptied stock `panelBox` reserves no space while one-bar is on (hidden, e.g. under a fullscreen window, it would keep reserving the
  stock panel's height); it still hides under a fullscreen window, and is tracked as stock again on disable.
- The stock hot corners get their barrier size from us (the emptied `panelBox` would make it 0 px); Ctrl+Alt+Tab's
  "Top Bar" entry is retargeted to the bar. Both are restored on disable.
- The colors are an inline `color` and `background-color` on the bar (and a class that makes the buttons inherit it), none in the overview;
  what CSS cannot reach (the workspace and running dots' background) gets an inline style put
  in front of the dot's own and taken out again, so nothing else on it is touched. Colors are written as `rgba()`, since St drops 8-digit hex;
  a value that is no color counts as empty.
- The bar's font size is set from the thickness (thickness / 2.2 px: the theme's panel is 2.2em tall), so the theme's
  em-sized icons, dots and clock scale with it. AppIndicator icons keep the Ubuntu AppIndicators extension's own icon-size setting.
- The power glyph always ends the quick-settings group. With a battery, the stock system indicator leads the group and an
  added power icon (shown only while the battery toggle is) ends it; without one, the stock system indicator itself shows
  the power glyph and ends the group, and our icon stays hidden. disable() puts the indicator back last. In a vertical bar
  with Yaru, the charging/plugged-in battery glyph is shifted left by 3/16 of its width, so the battery itself (not glyph
  plus bolt) lines up with the other icons.
- The bar lives on the monitor chosen in "Show on" (the primary by default, and when the chosen one is unplugged);
  a hidden (auto-hide) bar is clipped to a 1 px sliver so it never paints over a neighbouring monitor.
- The overview's own dash is hidden while the extension runs, and again if another extension shows it (Ubuntu Dock's own dash is left alone).
- An edge drag puts a transparent actor over the stage, below the modal dialogs, until the button is released (a client
  window under the pointer would otherwise take the events), or until a dialog or menu takes the grab mid-drag (the drag
  then ends and keeps its value; the dialog stays clickable); it also makes a lost release harmless. The resize cursor is set on the bar only, never on the whole stage.
- Privacy indicators never auto-hide and never go into the overflow tray. The whole bar hides under a fullscreen window on its own monitor, as the stock panel does: also when it is enabled or moved onto that monitor, and when it is slid out by auto-hide (it follows its own monitor, not the neighbour it overlaps).
- `disable()` undoes every change in reverse order (see `_do` in `extension.js`); a failing undo is logged
  and the rest still run, and a throw during `enable()` rolls back the same way. Each undo is registered before its
  change runs, so a change that throws halfway is undone too.

## Files and tests
- `extension.js`: lifecycle and the bar. `widgets.js`: `OverflowTray`, `ClockBubble`, `reparent`. `stylesheet.css`. `color-picker.js`: the picker helper. `schemas/`: the eight settings. `SPEC.md`: the requirements and design.
- `bash tests/run.sh [-v] [filter]` runs against the GNOME Shell installed on the host (50 on the development machine; the
  total line prints its version). It runs each `tests/*.test.js` in its own isolated headless gnome-shell (private
  runtime dir and D-Bus session, in-memory GSettings; the live session is never touched). `filter` is a file-name
  part or a test-name part (`a|b` = either). `ONEBAR_JOBS=n` caps the shells run at once (default 8; use 2-4 on a
  small machine); `ONEBAR_TIMEOUT` is the per-file limit in seconds (420). A run fails on any FAIL, crash or timeout,
  and on any gnome-shell error not on the short list of known Shell noise in `run.sh`; an error whose innermost stack
  frame is in `extension.js` or `widgets.js` always fails it. `tests/run.sh --self-test` checks that log filter alone.
  If the GNOME major of the Shell under test is not in `metadata.json`'s `shell-version` (a rolling VM reaching 52), `run.sh`
  prints a note first: the extension will not load there.
- `login.test.js` starts the shell in ubuntu mode (the user mode where there is none) with one-bar already enabled (`login.keyfile`), like a real login;
  `multimon.test.js` adds a second monitor; `tests/run.sh screenshots` also writes screenshots of every layout.
  Tests that need something the machine lacks print `SKIP` with the reason: without the Yaru icon theme (Fedora) the Yaru battery-glyph
  test, without Ubuntu Dock (no ubuntu session mode) the Ubuntu Dock tests of `login.test.js`. On a host with the ubuntu
  session mode such a skip is a FAIL instead, so a skip there cannot hide a regression.
- GNOME 51 is tested with the same suite in five headless VMs (KVM/QEMU, no libvirt), driven by `tests/vm.sh` and chosen
  with `ONEBAR_VM` (each in `~/VMs/one-bar-<name>/`, SSH on 127.0.0.1 only; the GNOME versions are as of setup, `update` moves them):

  | `ONEBAR_VM` | Distro | GNOME | Port | Image (in the VM directory's `dl/`) and how it was verified |
  |---|---|---|---|---|
  | `fedora` (default) | Fedora 45 | 51.1, stock (Adwaita) | 2251 | `Fedora-Cloud-Base-Generic-45-1.4.x86_64.qcow2`: signed CHECKSUM, https://fedoraproject.org/fedora.gpg |
  | `ubuntu` | Ubuntu 26.10 | 51.0, Ubuntu's (Yaru, Ubuntu Dock, ubuntu session mode) | 2252 | `stonking-server-cloudimg-amd64.img`: signed SHA256SUMS, `/usr/share/keyrings/ubuntu-cloudimage-keyring.gpg` |
  | `debian` | Debian 14 "forky" (testing) | 51.0 | 2253 | `debian-14-generic-amd64-daily.qcow2`: SHA512SUMS (Debian does not sign its daily cloud images) |
  | `opensuse` | openSUSE Tumbleweed | 51.1 | 2254 | `openSUSE-Tumbleweed-Minimal-VM.x86_64-Cloud.qcow2`: `.sha256` signed by the openSUSE Project Signing Key |
  | `arch` | Arch Linux | 51.1 | 2255 | `Arch-Linux-x86_64-cloudimg-<date>.qcow2`: `.SHA256` signed by the arch-boxes key |

  Debian stable (13) and openSUSE Leap (16) ship GNOME 48, which one-bar does not support. `tests/vm.sh create` sets a VM up once
  (overlay disk, SSH key, cloud-init, the GNOME packages, snapshot `ready`). `tests/vm.sh run [-v] [filter]` resets the VM to
  that snapshot, boots it, syncs the tree in and runs `tests/run.sh` there (3 shells at once; logs and screenshots come back to
  `results/`), then shuts it down; `ONEBAR_VM=all tests/vm.sh run|stop|update` does that for every VM in turn.
  `tests/vm.sh update ['command']` upgrades a VM's packages (or runs the command) on its clean snapshot and makes the result the
  new snapshot (the old one is kept once as `ready-prev`). Only one VM runs at a time on the host (a lock in `~/VMs`; each takes 6 GB). `tests/vm.sh stop` shuts down a VM started otherwise (`start`, `reset`, `sync`
  and `ssh` are there too; `tests/vm.sh` alone prints the usage). Each VM has network access (QEMU user
  networking: guests reach the Internet, the LAN and the host's loopback services through NAT; only SSH is forwarded in) and an
  output-only Intel HDA sound card: silent in test runs, played through the host's PipeWire in `desktop` (no capture device).
- To try one-bar by hand on GNOME 51: `ONEBAR_VM=<vm> tests/vm.sh desktop` resets the VM, installs
  this tree's one-bar for the user `onebar` (enabled; Ubuntu Dock disabled), and opens the VM in a QEMU window where GDM logs
  `onebar` in automatically (the account has no password; the lock screen is off). `tests/vm.sh stop` (or closing the
  window) ends it; `run`, `update` and `desktop` refuse to start while any VM's desktop is open. SSH in with `tests/vm.sh ssh`.
- The Shell listens for its `startup-complete` only after importing the test script, and on GNOME 51 startup often completes
  first, so the script would never run: the harness in `lib.js` then emits the signal again. Should a startup never complete,
  a watchdog in `run.sh` stops that shell after 90 s without a started script and restarts the file (at most twice; the
  stalled log is kept as `log.tryN`), and says so. `login.test.js` is restarted only once: one-bar is enabled during that startup, so a stall caused by it
  would come back, and two stalls in a row fail the run.

## License
GNU General Public License v3.0; see `LICENSE`.
