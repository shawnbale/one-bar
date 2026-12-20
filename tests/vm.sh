#!/bin/bash
# The GNOME 51 test VMs (KVM/QEMU): [ONEBAR_VM=<vm>] tests/vm.sh create|start|stop|reset|update|sync|ssh|run|desktop
#   fedora (default): Fedora 45 (stock GNOME 51, Adwaita); ubuntu: Ubuntu 26.10 (Ubuntu's GNOME 51, Yaru, Ubuntu Dock);
#   debian: Debian 14 "forky" (testing); opensuse: openSUSE Tumbleweed; arch: Arch Linux. ONEBAR_VM=all: run, stop or update each in turn.
#   create: first-time setup from the verified cloud image in $DIR/dl (see docs/TESTING.md): overlay disk, SSH key,
#           cloud-init NoCloud seed (served once on 127.0.0.1), GNOME packages, cloud-init disabled afterwards (its datasource
#           timeouts would hold sshd back), then the clean snapshot 'ready'. Takes the host lock like run and update.
#   start / stop: boot headless / shut down cleanly.   reset: (stopped) back to the 'ready' snapshot.
#   update ['command']: run a command (default: the distro's upgrade) on the clean snapshot, reboot, and make the result the new 'ready' snapshot
#           (the old one stays as 'ready-prev': `qemu-img snapshot -a ready-prev disk.qcow2` on the stopped VM undoes a bad update).
#   sync: copy the working tree (without .git) into the VM.   ssh [cmd]: a shell or command in the VM.
#   run [-v] [filter]: back to the clean snapshot, boot, sync, run tests/run.sh in the VM (ONEBAR_JOBS=3), shut down;
#           logs and screenshots come back to $DIR/results/. One VM at a time on the host (a lock in ~/VMs; 6 GB each).
#   desktop: back to the clean snapshot, install this tree's One Bar (pack.sh's zip) for the 'onebar' user (enabled; Ubuntu Dock off),
#           GDM logs it in automatically (no password exists; no lock screen), and the VM opens in a QEMU window.
#           run and desktop refuse to start while any VM's desktop window is open; stop (or closing the window) ends it.
# Everything lives in $ONEBAR_VM_DIR (~/VMs/one-bar-<name>); SSH is forwarded on 127.0.0.1:$ONEBAR_VM_PORT (2251-2255) only.
# The guest has network access (QEMU user networking) and an Intel HDA sound card, silent except in desktop (host PipeWire).
set -e
VMS='fedora ubuntu debian opensuse arch'
ROOT=$(cd "$(dirname "$0")/.." && pwd)
if [ "${ONEBAR_VM:-}" = all ]; then   # run, stop or update every VM, one after another
    case $1 in run|stop|update) ;; *) echo "ONEBAR_VM=all: run, stop or update only" >&2; exit 2 ;; esac
    st=0; for v in $VMS; do echo "== $v"; ONEBAR_VM=$v bash "$0" "$@" || st=1; done; exit $st
fi
case ${ONEBAR_VM:-fedora} in
fedora) NAME=one-bar-fedora45 P=2251 IMG=Fedora-Cloud-Base-Generic-45-1.4.x86_64.qcow2
    UPGRADE='sudo dnf -y -q upgrade --refresh'
    INSTALL="$UPGRADE && "'sudo dnf -y -q group install gnome-desktop &&
        sudo dnf -y -q install gjs gtk4 dbus-daemon glib2 rsync gnome-shell-extension-appindicator kernel-modules' ;;
ubuntu) NAME=one-bar-ubuntu2610 P=2252 IMG=stonking-server-cloudimg-amd64.img   # (firefox- : no Firefox snap download)
    UPGRADE='export DEBIAN_FRONTEND=noninteractive; sudo -E apt-get -q update && sudo -E apt-get -y -q full-upgrade'
    INSTALL="$UPGRADE && "'sudo -E apt-get -y -q install ubuntu-desktop-minimal gir1.2-gtk-4.0 libglib2.0-bin dbus-daemon rsync linux-generic firefox-' ;;
debian) NAME=one-bar-debian14 P=2253 IMG=debian-14-generic-amd64-daily.qcow2
    UPGRADE='export DEBIAN_FRONTEND=noninteractive; sudo -E apt-get -q update && sudo -E apt-get -y -q full-upgrade'
    INSTALL="$UPGRADE && "'sudo -E apt-get -y -q install gnome-core gir1.2-gtk-4.0 libglib2.0-bin dbus-daemon rsync gnome-shell-extension-appindicator linux-image-amd64 &&
        sudo -E apt-get -y -q purge "linux-image-*-cloud-amd64" linux-image-cloud-amd64' ;;   # (the cloud kernel has no sound drivers)
opensuse) NAME=one-bar-tumbleweed P=2254 IMG=openSUSE-Tumbleweed-Minimal-VM.x86_64-Cloud.qcow2
    UPGRADE='sudo zypper -n -q dup'
    INSTALL="$UPGRADE && "'sudo zypper -n -q install -t pattern gnome_basic &&
        sudo zypper -n -q install gjs typelib-1_0-Gtk-4_0 glib2-tools dbus-1-daemon rsync gnome-text-editor nautilus &&
        sudo zypper -n -q install --force-resolution kernel-default' ;;   # (kernel-default-base has no sound drivers; no AppIndicator extension in Oss)
arch) NAME=one-bar-arch P=2255 IMG=Arch-Linux-x86_64-cloudimg-20261115.625457.qcow2
    UPGRADE='sudo pacman -Syu --noconfirm'
    INSTALL="$UPGRADE && "'sudo pacman -S --noconfirm --needed gnome gjs gtk4 rsync gnome-shell-extension-appindicator &&
        sudo systemctl enable sshd && sudo systemctl disable systemd-time-wait-sync' ;;   # (cloud-init only started sshd;
    # with no network, time-sync.target never comes, and pacman-init, ordered after it, holds sshd back on every boot)
*) echo "ONEBAR_VM is one of: $VMS all" >&2; exit 2 ;;
esac
DIR=${ONEBAR_VM_DIR:-$HOME/VMs/$NAME} PORT=${ONEBAR_VM_PORT:-$P}
BASE=${ONEBAR_VM_IMAGE:-$DIR/dl/$IMG}
SSHOPT=(-q -o BatchMode=yes -o ServerAliveInterval=30 -o StrictHostKeyChecking=accept-new
    -o UserKnownHostsFile="$DIR/known_hosts" -i "$DIR/id_ed25519" -p "$PORT")
vm() { ssh "${SSHOPT[@]}" onebar@127.0.0.1 "$@"; }
running() { [ -f "$DIR/qemu.pid" ] && kill -0 "$(cat "$DIR/qemu.pid")" 2>/dev/null; }
qemu() {   # qemu [extra qemu args]; 9>&-: qemu must not inherit the run lock
    qemu-system-x86_64 -name "$NAME" -enable-kvm -cpu host -smp 6 -m 6G -drive file="$DIR/disk.qcow2",if=virtio \
        -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:"$PORT"-:22 -pidfile "$DIR/qemu.pid" \
        -audiodev "${ONEBAR_AUDIO:-none},id=snd" -device intel-hda -device hda-output,audiodev=snd "$@" 9>&-   # a sound card (silent unless ONEBAR_AUDIO)
}
wait_ssh() { for _ in $(seq 90); do vm true 2>/dev/null && return; sleep 2; done; false; }
start() {   # start [extra qemu args]
    running && return
    qemu -display none -serial file:"$DIR/serial.log" -daemonize "$@"
    wait_ssh && return
    echo "VM did not answer on SSH (see $DIR/serial.log)" >&2; exit 1
}
stop() {
    rm -f "$DIR/desktop"; running || return 0
    vm sudo systemctl poweroff || true
    for _ in $(seq 60); do running || return 0; sleep 1; done
    echo "VM did not shut down" >&2; exit 1
}
lock() { exec 9>"$(dirname "$DIR")/.one-bar-vm.lock"; flock 9; }   # host-wide: one VM at a time
desktop_open() { for d in "$(dirname "$DIR")"/one-bar-*; do [ -e "$d/desktop" ] && [ -f "$d/qemu.pid" ] && kill -0 "$(<"$d/qemu.pid")" 2>/dev/null && return; done; false; }
lock_idle() { lock; ! desktop_open || { echo "a VM desktop window is open: stop it first" >&2; exit 1; }; }
sync_tree() { rsync -a --delete --exclude .git -e "ssh ${SSHOPT[*]}" "$ROOT/" onebar@127.0.0.1:one-bar/; }

case $1 in
create)
    [ -e "$DIR/disk.qcow2" ] && { echo "$DIR/disk.qcow2 exists" >&2; exit 1; }
    lock
    qemu-img create -q -f qcow2 -b "$BASE" -F qcow2 "$DIR/disk.qcow2" 20G
    [ -f "$DIR/id_ed25519" ] || ssh-keygen -q -t ed25519 -N '' -C onebar-vm -f "$DIR/id_ed25519"
    mkdir -p "$DIR/seed"; : >"$DIR/seed/vendor-data"
    printf 'instance-id: %s\nlocal-hostname: %s\n' "$NAME" "$NAME" >"$DIR/seed/meta-data"
    printf '#cloud-config\nusers:\n  - name: onebar\n    sudo: ALL=(ALL) NOPASSWD:ALL\n    lock_passwd: true\n    ssh_authorized_keys: [%s]\nssh_pwauth: false\n' \
        "$(cat "$DIR/id_ed25519.pub")" >"$DIR/seed/user-data"
    python3 -I -m http.server 8251 --bind 127.0.0.1 --directory "$DIR/seed" >/dev/null 2>&1 9>&- & HTTP=$!
    trap 'kill $HTTP 2>/dev/null; stop || true' EXIT   # also when create fails: no seed server, no VM left running
    start -smbios 'type=1,serial=ds=nocloud;s=http://10.0.2.2:8251/'; kill $HTTP
    vm "cloud-init status --wait >/dev/null; $INSTALL && sudo systemctl set-default multi-user.target &&
        sudo touch /etc/cloud/cloud-init.disabled && gnome-shell --version"   # (its datasource timeouts would hold sshd back)
    stop; qemu-img snapshot -c ready "$DIR/disk.qcow2" ;;
update)   # update ['command']: on the clean snapshot, run the command (default: the distro's upgrade), reboot, retake the snapshot
    lock_idle; trap 'stop || true' EXIT   # (also when the command fails: no VM left running)
    stop; qemu-img snapshot -a ready "$DIR/disk.qcow2"
    qemu-img snapshot -d ready-prev "$DIR/disk.qcow2" 2>/dev/null || true; qemu-img snapshot -c ready-prev "$DIR/disk.qcow2"   # (the one generation back)
    start; vm "${2:-$UPGRADE}"; stop; start; stop
    qemu-img snapshot -d ready "$DIR/disk.qcow2"; qemu-img snapshot -c ready "$DIR/disk.qcow2" ;;
start) start ;;
stop) lock; stop ;;
reset) running && { echo "stop the VM first" >&2; exit 1; }; qemu-img snapshot -a ready "$DIR/disk.qcow2" ;;
sync) sync_tree ;;
ssh) shift; vm "$@" ;;
run)
    shift; lock_idle; trap 'stop || true' EXIT   # (also when a step fails: no VM left running)
    stop; qemu-img snapshot -a ready "$DIR/disk.qcow2"; start; sync_tree
    st=0; vm "rm -rf out; mkdir out; cd one-bar && ONEBAR_TMP=~/out ONEBAR_JOBS=3 bash tests/run.sh $(printf '%q ' "$@")" || st=$?
    mkdir -p "$DIR/results"; rsync -a --safe-links --delete -e "ssh ${SSHOPT[*]}" onebar@127.0.0.1:out/ "$DIR/results/"
    stop; echo "(VM logs and screenshots copied to $DIR/results/; the VM is shut down)"; exit $st ;;
desktop)
    lock_idle; trap 'stop || true' EXIT   # (until the window is up)
    stop; qemu-img snapshot -a ready "$DIR/disk.qcow2"; start; sync_tree
    vm 'bash -s' <<'EOF'
set -e
rm -rf ~/pack ~/.local/share/gnome-shell/extensions/one-bar@shawnbale.github.io; mkdir -p ~/.local/share/gnome-shell/extensions
bash ~/one-bar/pack.sh ~/pack >/dev/null   # the zip a user gets from the website (install compiles the schemas; no shell needed)
gnome-extensions install --force ~/pack/one-bar@shawnbale.github.io.shell-extension.zip
dbus-run-session sh -c "gsettings set org.gnome.shell enabled-extensions \"['one-bar@shawnbale.github.io']\" &&
    gsettings set org.gnome.shell disabled-extensions \"['ubuntu-dock@ubuntu.com']\" &&
    gsettings set org.gnome.desktop.screensaver lock-enabled false && gsettings set org.gnome.desktop.session idle-delay 0"
for conf in /etc/gdm3/custom.conf /etc/gdm3/daemon.conf /etc/gdm/custom.conf; do [ -e "$conf" ] && break; done   # (Debian: daemon.conf)
printf '[daemon]\nAutomaticLoginEnable=True\nAutomaticLogin=onebar\n' | sudo tee "$conf" >/dev/null
sudo systemctl enable gdm 2>/dev/null || true   # (Arch installs it disabled)
sudo systemctl set-default graphical.target
EOF
    stop; : >"$DIR/desktop"; trap - EXIT
    ONEBAR_AUDIO=pipewire qemu -vga virtio -display gtk,zoom-to-fit=on -daemonize && wait_ssh && echo "GNOME is starting in the QEMU window (logged in as onebar)" ;;
*) sed -n '2,/^set -e/{/^set -e/!p}' "$0"; exit 2 ;;   # (the usage is the header comment)
esac
