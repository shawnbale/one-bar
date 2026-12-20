#!/bin/bash
# Usage: tests/run.sh [-v] [filter]   |   tests/run.sh --self-test
#   filter: a test-file name part (e.g. "unit", "lifecycle": runs just those files) or a part of a
#           test name (runs every file, skipping tests that do not match; "a|b" means a or b).
#   -v:     also print every PASS line.
#   --self-test: only check the log filter below on built-in sample logs (no shell; every run does this first).
# Each tests/*.test.js runs in its own isolated headless gnome-shell (private XDG_RUNTIME_DIR, private
# D-Bus session, memory GSettings, temp XDG dirs), up to ONEBAR_JOBS (default 8) at a time, each limited to ONEBAR_TIMEOUT seconds (420); the live session is never touched.
# login.test.js starts in ubuntu mode (where it exists) with One Bar enabled by the shell during startup, as at a real login (see run_one).
# multimon.test.js runs with a second 1280x720 monitor to the right of the primary; the others have one.
# A shell whose script never starts (its startup stalled) is restarted, at most twice, and says so.
# Exit status 1 on: a FAIL line, a missing SUMMARY (crash/timeout), a GLib source removed twice from our files
# (lib.js logs BAD-REMOVE), or any gnome-shell JS ERROR/WARNING/CRITICAL record that is not known Shell noise (NOISE).
# A record is its first line plus its stack ('#N' lines, or a JS ERROR's 'fn@file:line' lines); it is never noise when
# its innermost frame is in a .js file of the extension outside tests/. Exit status 2: setup failed, or the filter's self-test did.
ROOT=$(cd "$(dirname "$0")/.." && pwd)
VERBOSE=; [ "$1" = -v ] && { VERBOSE=1; shift; }
FILTER=${1:-}
BASE=${ONEBAR_TMP:-${TMPDIR:-/tmp/user/$(id -u)}}
RTBASE=/tmp/user/$(id -u); [ -d "$RTBASE" ] || RTBASE=/tmp   # keep the runtime dir short: socket paths are limited to 107 bytes
mkdir -p "$BASE" && glib-compile-schemas "$ROOT/schemas" || exit 2
OUT=$(mktemp -d -p "$BASE" onebar-tests.XXXXXX)

files=()
for f in "$ROOT"/tests/*${FILTER}*.test.js; do [ -e "$f" ] && files+=("$f"); done
if [ ${#files[@]} -gt 0 ]; then ONLY=; else files=("$ROOT"/tests/*.test.js); ONLY=$FILTER; fi

run_one() {   # run_one file
  local f=$1 n; n=$(basename "$f" .test.js)
  local T=$OUT/$n R try pid
  local MON='--virtual-monitor 1920x1080'; [ "$n" = multimon ] && MON+=' --virtual-monitor 1280x720'
  mkdir -p "$T/data/gnome-shell/extensions" "$T/data/applications" "$T/shots"
  ln -s "$ROOT" "$T/data/gnome-shell/extensions/one-bar@shawnbale.github.io"
  # 70 dummy apps, sorted after the real ones: the 30- and 60-favourites tests need that many apps (Fedora's GNOME has fewer than
  # 30, openSUSE Tumbleweed's minimal GNOME has 34 in all, too few for the 60-favourites overflow test).
  for i in $(seq -w 70); do printf '[Desktop Entry]\nType=Application\nName=Test %s\nExec=true\nIcon=application-x-executable\n' "$i" \
    >"$T/data/applications/zz-onebar-test-$i.desktop"; done
  # login.test.js starts like a real Ubuntu login: --mode=ubuntu (Yaru, Ubuntu Dock enabled by the mode) with One Bar
  # already in org.gnome.shell enabled-extensions and auto-hide on, position right, thickness 32 (a keyfile backend preset before the shell
  # starts), so the shell enables it during startup. The other tests enable it later, in the plain user mode.
  local BACKEND=memory MODE=
  # Without Ubuntu's session mode (Fedora), the login test uses the plain user mode (and skips its Ubuntu Dock tests).
  [ "$n" = login ] && { BACKEND=keyfile; [ -e /usr/share/gnome-shell/modes/ubuntu.json ] && MODE=--mode=ubuntu; }
  # A shell whose script has not started after 90 s (its startup never completed; lib.js's harness deals with one that completed
  # before the script was imported) is stopped and the file started again, twice at most (its log kept as log.tryN). login.test.js only once: One Bar is enabled during that startup, so a stall there could be
  # ours, and one of ours would come back on the second try (two stalls in a row fail the run).
  for try in 1 2 3; do
    R=$(mktemp -d -p "$RTBASE" obrt.XXXXXX); chmod 700 "$R"; echo "$R" >>"$T/runtime-dirs"
    [ "$n" = login ] && { rm -rf "$T/cfg"; mkdir -p "$T/cfg/glib-2.0/settings"; cp "$ROOT/tests/login.keyfile" "$T/cfg/glib-2.0/settings/keyfile"; }
    XDG_RUNTIME_DIR=$R XDG_CONFIG_HOME=$T/cfg XDG_DATA_HOME=$T/data XDG_CACHE_HOME=$T/cache \
      GSETTINGS_BACKEND=$BACKEND ONEBAR_SHOTS=$T/shots ONEBAR_ONLY=$ONLY \
      timeout "${ONEBAR_TIMEOUT:-420}" dbus-run-session -- gnome-shell --headless --wayland --no-x11 $MODE \
      $MON --automation-script="$f" >"$T/log" 2>&1 &
    pid=$!
    for _ in $(seq 90); do { grep -qs 'HARNESS started' "$T/log" || ! kill -0 $pid 2>/dev/null; } && break; sleep 1; done
    # (The last try is waited for whatever it does.)
    if [ $try = 3 ] || { [ "$n" = login ] && [ $try = 2 ]; } || grep -qs 'HARNESS started' "$T/log" || ! kill -0 $pid 2>/dev/null; then wait $pid; break; fi
    echo "try $try: GNOME Shell's startup stalled (the script did not start in 90 s); restarted" >>"$T/stalls"
    # $pid is `timeout`, its child dbus-run-session, whose child is the gnome-shell started just above (only our own tree can match).
    # If pgrep finds no gnome-shell, nothing is killed and the wait below lasts until the timeout.
    kill $(pgrep -x gnome-shell -P "$(pgrep -P $pid)") 2>/dev/null; wait $pid; mv "$T/log" "$T/log.try$try"
  done
  while read -r R; do rm -rf "$R" 2>/dev/null; done <"$T/runtime-dirs"; true   # may fail while the portal fuse mount lingers
}
# Shell-internal noise that is not ours (Shell bugs seen in the logs, each checked to happen without One Bar or
# only from stock code); anything else gnome-shell prints fails the run:
#   FolderIcon / IconGrid / "children" of an undefined page: the stock app grid when the tests change the favourites; firstIcon.icon: the stock overview
#   dash's _adjustIconSize while it is unmapped; Source ID: main.js's deferred-work timeout removed after it ran.
#   AT-SPI / MalcontentTimer1: Fedora's session services (no a11y bus in the private D-Bus session; one usage
#   database per user, opened by every parallel shell).
#   Gvc-WARNING "Failed to connect context": the stock volume control (Gvc) finds no sound server (VMs without PipeWire/PulseAudio
#   running for the private test session, e.g. openSUSE Tumbleweed); CalendarServer "was not provided by any .service files":
#   openSUSE Tumbleweed does not install the Shell's calendar server (evolution-data-server integration), the stock clock asks for it.
#   "Received property Actions with type aa{sv}": Debian testing, about 80 s after the shells start, in every running shell at the same
#   instant; also in three stock shells on a VM without One Bar. No JS stack. Probably power-profiles-daemon (its activation times out first).
#   These are raised by stock code (resource:///org/gnome/shell/ui, Gvc), never from our files (the filter still reports a record
#   whose innermost frame is in extension.js or widgets.js).
NOISE='AT-SPI: Error retrieving accessibility bus address|MalcontentTimer1[.]Child[.]Error[.]Busy|ubuntu-dock|dashtodock|DockDash|Gjs_ui_appDisplay_FolderIcon|is not part of the IconGrid|property "children", (this[.]_pages[[]pageIndex[]]|page) is undefined|firstIcon[.]icon|NM[.]Object::client|transient scope|PipeWire|libmutter|Source ID [0-9]+ was not found|Could not load a pixbuf from icon theme|Gvc-WARNING [*][*]: [0-9:.]+: Failed to connect context: Connection refused|The name org[.]gnome[.]Shell[.]CalendarServer was not provided by any [.]service files|Received property Actions with type aa[{]sv[}] does not match expected type as in the expected interface'
# Ubuntu Dock prints these for its own widgets at an ubuntu-mode startup, with or without One Bar (login.test.js only).
NOISE_LOGIN='st_widget_get_theme_node called on the widget'

# A file of ours: any .js file of the extension directory (modules in sub-directories too), except the tests/.
OURS='one-bar@shawnbale[.]github[.]io/([^/]+/)*[^/]+[.]js'
OURS_TESTS='one-bar@shawnbale[.]github[.]io/tests/'
# problems log noise [pre]: the log's records that are not noise, then the BAD-REMOVEs from our files. Records printed
# before the script started (lib.js logs 'HARNESS started') are the stock shell's own startup, without One Bar, and are
# skipped unless `pre` is set (login.test.js: the shell enables One Bar during that startup).
problems() {
  awk -v noise="$2" -v pre="$3" -v ours="$OURS" -v notours="$OURS_TESTS" '
    function flush() {
      if (rec != "" && (started || pre) && (rec !~ noise || (top ~ ours && top !~ notours)))
        print substr(rec, 1, 400)
      rec = top = ""
    }
    /HARNESS started/ { flush(); started = 1; next }
    /^\(gnome-shell:[0-9]+\): [A-Za-z -]+-(CRITICAL|WARNING) \*\*|JS ERROR/ { flush(); rec = $0; next }
    /^(#[0-9]+ |[^ ]*@(resource|file):)/ && rec != "" && top == "" { top = $0 }
    /^(== Stack trace|#[0-9]+ |[^ ]*@(resource|file):)/ && rec != "" { rec = rec "\n    " substr($0, 1, 200); next }
    { flush() }
    END { flush() }' "$1"
  grep -E "BAD-REMOVE.*$OURS" "$1" | grep -Ev "BAD-REMOVE.*$OURS_TESTS" | cut -c1-300
}

# every_problem log noise [pre]: problems of the log and of the logs of its stalled tries (log.try1, ...: an error from our
# files must not be lost because the restart passed).
every_problem() { local l; for l in "$1" "$1".try*; do [ -e "$l" ] && problems "$l" "${@:2}"; done; }

# The filter's self-test: noise from stock code passes, the same message raised in our files does not.
self_test() {
  local d E=file:///x/one-bar@shawnbale.github.io/extension.js W=file:///x/one-bar@shawnbale.github.io/widgets.js
  local M=file:///x/one-bar@shawnbale.github.io/ui/panel/bar.js T=file:///x/one-bar@shawnbale.github.io/tests/lib.js
  d=$(mktemp -d -p "$BASE" onebar-selftest.XXXXXX)
  local H='(gnome-shell:1): Gjs-CRITICAL **: 12:00:00.000: JS ERROR: TypeError: firstIcon.icon is null'
  local C='(gnome-shell:1): St-CRITICAL **: 12:00:00.000: st_widget_get_theme_node called on the widget [StLabel] which is not in the stage.'
  printf '%s\n' "$H" '_adjustIconSize@resource:///org/gnome/shell/ui/dash.js:602:9' "_patchDash/</<@$E:244:29" '' >"$d/stock"
  printf '%s\n' "$C" '#0   7ffd b   resource:///org/gnome/shell/ui/layout.js:1085 (1 @ 2)' '' >>"$d/stock"
  printf '%s\n' "$H" "_adjustIconSize@$E:281:9" '@resource:///org/gnome/shell/ui/init.js:20:20' '' >"$d/ours1"
  printf '%s\n' "$C" "#0   7ffd b   $W:90 (1 @ 2)" '' >"$d/ours2"
  printf '%s\n' "$C" '' >"$d/notlogin"
  printf '%s\n' "GNOME Shell-Message: BAD-REMOVE 5 _cancelTimer@$W:146:29 <- x" >"$d/remove"
  printf '%s\n' "(gnome-shell:1): GLib-GObject-CRITICAL **: 12:00:00.000: g_object_unref: assertion 'G_IS_OBJECT (object)' failed" '' >"$d/hyphen"
  local G='(gnome-shell:1): Gvc-WARNING **: 12:00:00.000: Failed to connect context: Connection refused'
  local K='(gnome-shell:1): GNOME Shell-CRITICAL **: 12:00:00.000: Gio.DBusError: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name org.gnome.Shell.CalendarServer was not provided by any .service files'
  printf '%s\n' "$G" "$K" '' >"$d/vmnoise"
  printf '%s\n' "$K" "f@$E:10:3" '' >"$d/ourscal"
  printf '%s\n' "$C" "#0   7ffd b   $M:5 (1 @ 2)" '' >"$d/oursmod"
  printf '%s\n' "$C" "#0   7ffd b   $T:5 (1 @ 2)" '' >"$d/testsframe"
  printf '%s\n' "GNOME Shell-Message: BAD-REMOVE 5 f@$M:1:1 <- x" >"$d/removemod"
  local ok=1
  [ -z "$(problems "$d/vmnoise" "$NOISE" 1)" ] || { echo "self-test: the VMs' Gvc/CalendarServer noise was reported"; ok=; }
  [ -n "$(problems "$d/ourscal" "$NOISE" 1)" ] || { echo "self-test: a CalendarServer error raised in our files was not reported"; ok=; }
  [ -n "$(problems "$d/oursmod" "$NOISE|$NOISE_LOGIN" 1)" ] || { echo "self-test: noise raised in a module of a sub-directory was not reported"; ok=; }
  [ -z "$(problems "$d/testsframe" "$NOISE|$NOISE_LOGIN" 1)" ] || { echo "self-test: noise raised in tests/ counted as ours"; ok=; }
  [ -n "$(problems "$d/removemod" "$NOISE" 1)" ] || { echo "self-test: BAD-REMOVE from a module of a sub-directory was not reported"; ok=; }
  [ -z "$(problems "$d/stock" "$NOISE|$NOISE_LOGIN" 1)" ] || { echo "self-test: stock noise was reported"; ok=; }
  for t in ours1 ours2; do
    [ -n "$(problems "$d/$t" "$NOISE|$NOISE_LOGIN" 1)" ] || { echo "self-test: noise raised in our files ($t) was not reported"; ok=; }
  done
  : >"$d/log"; cp "$d/ours1" "$d/log.try1"
  [ -n "$(every_problem "$d/log" "$NOISE" 1)" ] || { echo "self-test: an error from our files in a stalled try was not reported"; ok=; }
  [ -n "$(problems "$d/notlogin" "$NOISE" 1)" ] || { echo "self-test: login-only noise was allowed outside login"; ok=; }
  [ -n "$(problems "$d/remove" "$NOISE" 1)" ] || { echo "self-test: BAD-REMOVE from our files was not reported"; ok=; }
  [ -n "$(problems "$d/hyphen" "$NOISE" 1)" ] || { echo "self-test: a CRITICAL of a hyphenated log domain was not reported"; ok=; }
  printf '%s\n' "$C" "GNOME Shell-Message: HARNESS started" "$C" >"$d/started"
  [ "$(problems "$d/started" "$NOISE" | wc -l)" = 1 ] || { echo "self-test: before/after the script start not told apart"; ok=; }
  [ "$(problems "$d/started" "$NOISE" 1 | wc -l)" = 2 ] || { echo "self-test: pre-start records were skipped at login"; ok=; }
  rm -rf "$d"
  [ -n "$ok" ]
}
self_test || { rmdir "$OUT"; exit 2; }
[ "$FILTER" = --self-test ] && { rmdir "$OUT"; echo "self-test: the log filter is fine"; exit 0; }

v=$(gnome-shell --version | grep -o '[0-9][0-9]*' | head -1)
grep -q "\"$v\"" "$ROOT/metadata.json" || echo "note: metadata.json lists no GNOME $v: the extension will not load (shell-version)" >&2
START=$SECONDS
# At most ONEBAR_JOBS shells at once (default 8): with all of them in parallel the machine overloads and D-Bus activation times out.
for f in "${files[@]}"; do
  while [ "$(jobs -rp | wc -l)" -ge "${ONEBAR_JOBS:-8}" ]; do wait -n; done
  run_one "$f" &
done
wait

sleep 1; for f in "$OUT"/*/runtime-dirs; do while read -r R; do rmdir "$R/doc" 2>/dev/null; rm -rf "$R" 2>/dev/null; done <"$f"; done
status=0; tp=0; tf=0; ts=0
for f in "${files[@]}"; do
  n=$(basename "$f" .test.js); log=$OUT/$n/log
  p=$(grep -c 'PASS ' "$log"); fl=$(grep -c 'FAIL ' "$log"); tp=$((tp + p)); tf=$((tf + fl)); ts=$((ts + $(grep -c 'SKIP ' "$log")))
  sum=$(grep -oE 'SUMMARY .*' "$log" | tail -1)
  printf '%-12s %s\n' "$n" "${sum:-NO SUMMARY (crash/timeout)}"
  [ -f "$OUT/$n/stalls" ] && sed 's/^/    (/; s/$/)/' "$OUT/$n/stalls"
  [ -n "$VERBOSE" ] && grep -oE 'PASS .*' "$log" | sed 's/^/    /'
  grep -E '(FAIL|SKIP) ' "$log" | sed -E 's/^.*((FAIL|SKIP) )/    \1/' | cut -c1-300
  # Distinct problems: every gnome-shell CRITICAL/WARNING/JS ERROR record (with its stack) that is not known
  # Shell noise, plus any GLib source removed twice from our code (lib.js logs those as BAD-REMOVE).
  noise=$NOISE; [ "$n" = login ] && noise="$NOISE|$NOISE_LOGIN"
  bad=$(every_problem "$log" "$noise" "$([ "$n" = login ] && echo 1)")
  [ -n "$bad" ] && { echo "    JS/GLib problems (not known Shell noise):"; echo "$bad" | sed 's/^/      /' | head -12; status=1; }
  [ -z "$sum" ] && { echo "    log tail:"; tail -8 "$log" | cut -c1-200 | sed 's/^/      /'; status=1; }
  [ "$fl" -gt 0 ] && status=1
done
[ "$tp" -eq 0 ] && { echo "no tests ran (bad filter?)"; status=1; }
echo "total: $tp PASS, $tf FAIL, $ts SKIP in $((SECONDS - START)) s with $(gnome-shell --version)   (logs and screenshots: $OUT/<file>/)"
exit $status
