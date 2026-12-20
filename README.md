## What

A no-frills GNOME Shell extension that merges the top panel and the dash into one Windows-like taskbar on any screen edge. 
Built to be lean and easily audited, with a focus on stability and security.

Disable Ubuntu Dock or Dash to Dock while you use it, or you get a second dock. The two color items in the menu need
`gjs` with GTK 4 and libadwaita installed.

How each feature behaves: [docs/USAGE.md](docs/USAGE.md).

## Install

Open [extensions.gnome.org](https://extensions.gnome.org) and search for "one-bar", or search for it in the
Extension Manager app, and turn it on there.
<!-- EGO: put the direct link to the one-bar page here once it is published -->

To install from source instead, see [docs/INSTALL.md](docs/INSTALL.md).

## How it is built

AI coding agents (Claude) write and review the code. The maintainer directs them and decides what ships. Every change
goes through a preparation step and then four steps, except trivial ones. Those still need a failing test where one is
possible, and then the full suite for a changed constant, or only the tests that cover it for a change to the
documentation, a name or a comment. The security and stability checks are a large part of the process. The agents and
the reviews run outside this repository; what can be checked here are the tests and [docs/TESTING.md](docs/TESTING.md).

The preparation comes first: the full test suite runs, so a change starts from a known state, then a design is written
down, and tests that fail without the change are written before the change.

1. **Implementation.** Coding agents implement the change in separate git worktrees, directed by the maintainer.
2. **Attempts to break it.** Two separate testing agents work on it. One writes behaviour and regression tests, and
   runs mutation checks: it breaks the code on purpose to see that the tests notice. The other takes screenshots and
   measures geometry across GNOME versions.
3. **Review.** Five independent read-only reviews look at length, readability, bugs, architecture, and GNOME idiom
   (including the extensions.gnome.org review guidelines). Alongside them, a security and stability review reads the
   change.
4. **Final checks.** The security review is repeated for what the fixes changed. Then the full suite runs on GNOME 50
   and in five virtual machines with GNOME 51.

### What the security and stability checks look at

- **Undo.** `disable()` undoes every change in reverse order. Each undo is registered before its change runs, so a
  failure halfway through `enable()` is rolled back the same way, and a failing undo is logged without stopping the
  rest. Tests enable and disable the extension many times and compare the Shell before and after.
- **No leaks.** No signal handler, timer or actor stays behind after `disable()`. Tests compare the signal handlers,
  the GLib timers, the Shell's top-level actors and the panel's state before and after. A run also fails if a GLib
  source is removed twice.
- **Reach.** The extension uses no network, reads and writes no files, and does not touch the clipboard. It has no
  telemetry. one-bar's own code writes only its own GSettings. The stock parts it uses also write: GTK's color dialog
  keeps its recent custom colors (`org.gtk.gtk4.Settings.ColorChooser`), the reused Dash writes the favourite apps, and
  the stock app grid then rewrites its layout.
- **One subprocess.** The color picker (`gjs -m picker/color-picker.js`) starts only when you choose a color item. It runs
  with a fixed argument list and no shell, one at a time, and is killed by a second choice or by `disable()`. Its
  output is used only if it parses as a color, and only to set one of the extension's own settings. It is not
  otherwise sandboxed.
- **No privileged process.** Nothing runs as root, and nothing uses polkit or any other way to gain privileges.
- **Privacy indicators.** Auto-hide never hides them, and the overflow tray never takes them.
- **Dialogs.** A modal dialog (polkit, end session) that opens during a resize drag stays clickable, and its grab
  ends the drag.
- **Shell errors.** Any gnome-shell error, warning or critical message during a test run fails it, except a short
  list of known noise raised by stock Shell code. An error whose innermost stack frame is in the extension's own files
  always fails.

What the extension changes in the Shell, and which private Shell internals it uses: [docs/INTERNALS.md](docs/INTERNALS.md).

## Testing

Every test file runs in its own isolated, headless gnome-shell with a private D-Bus session and in-memory settings. The
live session is never touched. The suite runs on the host's GNOME 50 and on GNOME 51 in virtual machines for five
distributions: Fedora, Ubuntu, Debian, openSUSE and Arch.

- `tests/run.sh [-v] [filter]` runs the suite against the GNOME Shell installed on the host.
- `tests/vm.sh` creates, updates and runs the five GNOME 51 virtual machines.

Details: [docs/TESTING.md](docs/TESTING.md).

## Supported distros and GNOME versions

In-scope support is currently provided to the branches with GNOME 50 or GNOME 51 for the following distros: Ubuntu (26.04/26.10), Debian (testing), 
Fedora (45), Arch, and OpenSUSE (Tumbleweed). EPEL support may be added in the future. NO support will be provided for derivatives or other distros.
To keep the maintenance burden manageable, the oldest supported GNOME version going forward will generally be the version used in
either the latest Ubuntu LTS or latest Debian (stable).


## More

- [docs/INSTALL.md](docs/INSTALL.md): install from source, update, uninstall, build the zip.
- [docs/USAGE.md](docs/USAGE.md): how each feature behaves.
- [docs/TESTING.md](docs/TESTING.md): the test scripts and the virtual machines.
- [docs/INTERNALS.md](docs/INTERNALS.md): what the extension touches, for auditors and reviewers.
- [SPEC.md](SPEC.md): the requirements and design decisions.

## License and warranty

one-bar is free software under the GPL-3.0-or-later. It is provided "as is", without warranty of any kind, to the extent
permitted by law. You use it at your own risk: the authors are not liable for any damage or data loss that comes from
using it. See sections 15 and 16 of the [LICENSE](LICENSE) for the full terms.
