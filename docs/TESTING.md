# Testing

The suite lives in `tests/`. Two scripts drive it: `tests/run.sh` runs it on the host, and `tests/vm.sh` runs it in
GNOME 51 virtual machines. The suite never touches the live session: no `gnome-extensions`, `gsettings` or `dconf`
there, and nothing in `~/.local/share/gnome-shell`.

## tests/run.sh

```
bash tests/run.sh [-v] [filter]
bash tests/run.sh --self-test
```

It runs against the GNOME Shell installed on the host (50 on the development machine). The total line prints the
Shell's version.

- Each `tests/*.test.js` runs in its own isolated headless gnome-shell, with a private runtime directory, a private
  D-Bus session and in-memory GSettings.
- `filter` is a part of a file name or of a test name. `a|b` means either.
- `-v` also prints every PASS line.
- `ONEBAR_JOBS=n` caps the shells run at once (default 8; use 2 to 4 on a small machine).
- `ONEBAR_TIMEOUT` is the limit per file in seconds (default 420).
- `ONEBAR_TMP` sets the directory for logs and screenshots.
- A run fails on any FAIL, crash or timeout, and on any gnome-shell error that is not on the short list of known Shell
  noise in `run.sh`. An error whose innermost stack frame is in any `.js` file of the extension always fails it. It also
  fails when a GLib source is removed twice from those files.
- `tests/run.sh --self-test` checks that log filter alone. Every run does this first.
- If the GNOME major of the Shell under test is not in the `shell-version` of `metadata.json` (a rolling VM reaching
  52), `run.sh` prints a note first: the extension will not load there.

### What the test files cover

- `login.test.js` starts the shell in the ubuntu session mode (the user mode where there is none) with One Bar already
  enabled (`login.keyfile`), like a real login.
- `multimon.test.js` adds a second monitor.
- `package.test.js` checks what extensions.gnome.org checks in an upload: the metadata, the licence, the contents of
  the zip that `pack.sh` makes, and what `disable()` leaves behind.
- `tests/run.sh screenshots` also writes screenshots of every layout.
- The other files group by topic, and the first comment lines of each say what it covers: `lifecycle` (enable and
  disable, rollback after a throw), `autohide`, `resize`, `colors`, `look`, `scale`, `slider`, `keyboard`,
  `notifications`, `dot`, `flows`, `integration`, `internals` (the Shell APIs the extension relies on), `regressions`
  and `unit` (the settings schema and the two optional widgets on their own).
- `lib.js` is the harness: settings presets, fake indicators, state snapshots and leak tracking. It also holds the
  helpers that reach the running extension's parts (`bar()`, `barActor()`, `ourDash()`, `barMenu()`, `overflowTray()`,
  ...): it is the only place that knows how the Bar holds its parts, so a part that moves is changed there. The unit
  tests of the two widgets read the fields of the widget they build themselves.

Tests that need something the machine lacks print `SKIP` with the reason. Without the Yaru icon theme (Fedora) the
Yaru battery-glyph test is skipped, and without Ubuntu Dock (no ubuntu session mode) the Ubuntu Dock tests of
`login.test.js` are. On a host with the ubuntu session mode such a skip is a FAIL instead, so a skip there cannot
hide a regression.

### Startup stalls

The Shell listens for its `startup-complete` only after importing the test script, and on GNOME 51 startup often
completes first, so the script would never run. The harness in `lib.js` then emits the signal again. Should a startup
never complete, a watchdog in `run.sh` stops that shell after 90 s without a started script and restarts the file (at
most twice; the stalled log is kept as `log.tryN`), and says so. `login.test.js` is restarted only once: One Bar is
enabled during that startup, so a stall caused by it would come back, and two stalls in a row fail the run.

## tests/vm.sh: GNOME 51 in virtual machines

GNOME 51 is tested with the same suite in five headless VMs (KVM/QEMU, no libvirt). Choose one with `ONEBAR_VM`.
Each lives in `~/VMs/one-bar-<name>/` (`ONEBAR_VM_DIR` changes that), with SSH on 127.0.0.1 only. The GNOME versions
are as of setup, and `update` moves them.

| `ONEBAR_VM` | Distro | GNOME | Port | Image (in the VM directory's `dl/`) and how it was verified |
|---|---|---|---|---|
| `fedora` (default) | Fedora 45 | 51.1, stock (Adwaita) | 2251 | `Fedora-Cloud-Base-Generic-45-1.4.x86_64.qcow2`: signed CHECKSUM, https://fedoraproject.org/fedora.gpg |
| `ubuntu` | Ubuntu 26.10 | 51.0, Ubuntu's (Yaru, Ubuntu Dock, ubuntu session mode) | 2252 | `stonking-server-cloudimg-amd64.img`: signed SHA256SUMS, `/usr/share/keyrings/ubuntu-cloudimage-keyring.gpg` |
| `debian` | Debian 14 "forky" (testing) | 51.0 | 2253 | `debian-14-generic-amd64-daily.qcow2`: SHA512SUMS (Debian does not sign its daily cloud images) |
| `opensuse` | openSUSE Tumbleweed | 51.1 | 2254 | `openSUSE-Tumbleweed-Minimal-VM.x86_64-Cloud.qcow2`: `.sha256` signed by the openSUSE Project Signing Key |
| `arch` | Arch Linux | 51.1 | 2255 | `Arch-Linux-x86_64-cloudimg-<date>.qcow2`: `.SHA256` signed by the arch-boxes key |

Debian stable (13) and openSUSE Leap (16) ship GNOME 48, which One Bar does not support.

Commands:

- `tests/vm.sh create` sets a VM up once: overlay disk, SSH key, cloud-init, the GNOME packages, and the snapshot
  `ready`.
- `tests/vm.sh run [-v] [filter]` resets the VM to that snapshot, boots it, syncs the tree in and runs `tests/run.sh`
  there (3 shells at once). Logs and screenshots come back to `results/`. Then it shuts the VM down.
- `ONEBAR_VM=all tests/vm.sh run|stop|update` does that for every VM in turn.
- `tests/vm.sh update ['command']` upgrades a VM's packages (or runs the command) on its clean snapshot and makes the
  result the new snapshot. The old one is kept once as `ready-prev`.
- `tests/vm.sh stop` shuts down a VM started otherwise. `start`, `reset`, `sync` and `ssh` are there too, and
  `tests/vm.sh` alone prints the usage.

Only one VM runs at a time on the host (a lock in `~/VMs`; each takes 6 GB). Each VM has network access (QEMU user
networking: guests reach the Internet, the LAN and the host's loopback services through NAT; only SSH is forwarded in)
and an output-only Intel HDA sound card: silent in test runs, played through the host's PipeWire in `desktop` (no
capture device).

### Trying One Bar by hand on GNOME 51

`ONEBAR_VM=<vm> tests/vm.sh desktop` resets the VM, installs this tree's One Bar for the user `onebar` (enabled; Ubuntu
Dock disabled), and opens the VM in a QEMU window where GDM logs `onebar` in automatically (the account has no
password; the lock screen is off). `tests/vm.sh stop`, or closing the window, ends it. `run`, `update` and `desktop`
refuse to start while any VM's desktop is open. Use `tests/vm.sh ssh` to get a shell in it.
