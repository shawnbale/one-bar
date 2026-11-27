#!/bin/bash
# The GNOME 51 test VMs (KVM/QEMU): [ONEBAR_VM=fedora|ubuntu] tests/vm.sh create|start|stop|reset|sync|ssh|run|desktop
#   fedora (default): Fedora 45 (stock GNOME 51, Adwaita); ubuntu: Ubuntu 26.10 (Ubuntu's GNOME 51, Yaru, Ubuntu Dock).
#   create: first-time setup from the verified cloud image in $DIR/dl (see README): overlay disk, SSH key,
#           cloud-init NoCloud seed (served once on 127.0.0.1), GNOME packages, then the clean snapshot 'ready'.
#   start / stop: boot headless / shut down cleanly.   reset: (stopped) back to the 'ready' snapshot.
#   sync: copy the working tree (without .git) into the VM.   ssh [cmd]: a shell or command in the VM.
#   run [-v] [filter]: back to the clean snapshot, boot, sync, run tests/run.sh in the VM (ONEBAR_JOBS=3), shut down;
#           logs and screenshots come back to $DIR/results/. One run at a time (a lock in $DIR); stop waits for it too.
#   desktop: back to the clean snapshot, install this tree's One Bar for the 'onebar' user (enabled; Ubuntu Dock off),
#           GDM logs it in automatically (no password exists; no lock screen), and the VM opens in a QEMU window.
#           run refuses to reset a VM whose desktop window is open; stop (or closing the window) ends it.
# Everything lives in $ONEBAR_VM_DIR (~/VMs/one-bar-fedora45, ~/VMs/one-bar-ubuntu2610); SSH is forwarded on
# 127.0.0.1:$ONEBAR_VM_PORT (2251, 2252) only.
# The guest has no network (QEMU's restrict=on: no Internet, no host loopback services) except during create.
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
case ${ONEBAR_VM:-fedora} in
fedora) NAME=one-bar-fedora45 P=2251 IMG=Fedora-Cloud-Base-Generic-45-1.4.x86_64.qcow2
    INSTALL='sudo dnf -y -q upgrade --refresh && sudo dnf -y -q group install gnome-desktop &&
        sudo dnf -y -q install gjs gtk4 dbus-daemon glib2 rsync gnome-shell-extension-appindicator' ;;
ubuntu) NAME=one-bar-ubuntu2610 P=2252 IMG=stonking-server-cloudimg-amd64.img   # (firefox- : no Firefox snap download)
    INSTALL='export DEBIAN_FRONTEND=noninteractive; sudo -E apt-get -q update && sudo -E apt-get -y -q full-upgrade &&
        sudo -E apt-get -y -q install ubuntu-desktop-minimal gir1.2-gtk-4.0 libglib2.0-bin dbus-daemon rsync firefox-' ;;
*) echo "ONEBAR_VM is fedora or ubuntu" >&2; exit 2 ;;
esac
DIR=${ONEBAR_VM_DIR:-$HOME/VMs/$NAME} PORT=${ONEBAR_VM_PORT:-$P}
BASE=${ONEBAR_VM_IMAGE:-$DIR/dl/$IMG}
SSHOPT=(-q -o BatchMode=yes -o ServerAliveInterval=30 -o StrictHostKeyChecking=accept-new
    -o UserKnownHostsFile="$DIR/known_hosts" -i "$DIR/id_ed25519" -p "$PORT")
vm() { ssh "${SSHOPT[@]}" onebar@127.0.0.1 "$@"; }
running() { [ -f "$DIR/qemu.pid" ] && kill -0 "$(cat "$DIR/qemu.pid")" 2>/dev/null; }
qemu() {   # qemu [extra qemu args]; 9>&-: qemu must not inherit the run lock
    qemu-system-x86_64 -name "$NAME" -enable-kvm -cpu host -smp 6 -m 6G -drive file="$DIR/disk.qcow2",if=virtio \
        -nic user,${NET-restrict=on,}model=virtio-net-pci,hostfwd=tcp:127.0.0.1:"$PORT"-:22 -pidfile "$DIR/qemu.pid" "$@" 9>&-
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
lock() { exec 9>"$DIR/lock"; flock 9; }
sync_tree() { rsync -a --delete --exclude .git -e "ssh ${SSHOPT[*]}" "$ROOT/" onebar@127.0.0.1:one-bar/; }

case $1 in
create)
    [ -e "$DIR/disk.qcow2" ] && { echo "$DIR/disk.qcow2 exists" >&2; exit 1; }
    qemu-img create -q -f qcow2 -b "$BASE" -F qcow2 "$DIR/disk.qcow2" 20G
    [ -f "$DIR/id_ed25519" ] || ssh-keygen -q -t ed25519 -N '' -C onebar-vm -f "$DIR/id_ed25519"
    mkdir -p "$DIR/seed"; : >"$DIR/seed/vendor-data"
    printf 'instance-id: %s\nlocal-hostname: %s\n' "$NAME" "$NAME" >"$DIR/seed/meta-data"
    printf '#cloud-config\nusers:\n  - name: onebar\n    sudo: ALL=(ALL) NOPASSWD:ALL\n    lock_passwd: true\n    ssh_authorized_keys: [%s]\nssh_pwauth: false\n' \
        "$(cat "$DIR/id_ed25519.pub")" >"$DIR/seed/user-data"
    python3 -I -m http.server 8251 --bind 127.0.0.1 --directory "$DIR/seed" >/dev/null 2>&1 & HTTP=$!
    trap 'kill $HTTP 2>/dev/null' EXIT   # also when create fails
    NET= start -smbios 'type=1,serial=ds=nocloud;s=http://10.0.2.2:8251/'; kill $HTTP
    vm "cloud-init status --wait >/dev/null; $INSTALL && sudo systemctl set-default multi-user.target && gnome-shell --version"
    stop; qemu-img snapshot -c ready "$DIR/disk.qcow2" ;;
start) start ;;
stop) lock; stop ;;
reset) running && { echo "stop the VM first" >&2; exit 1; }; qemu-img snapshot -a ready "$DIR/disk.qcow2" ;;
sync) sync_tree ;;
ssh) shift; vm "$@" ;;
run)
    shift; lock; running && [ -e "$DIR/desktop" ] && { echo "the desktop window is open: stop it first" >&2; exit 1; }
    stop; qemu-img snapshot -a ready "$DIR/disk.qcow2"; start; sync_tree
    st=0; vm "rm -rf out; mkdir out; cd one-bar && ONEBAR_TMP=~/out ONEBAR_JOBS=3 bash tests/run.sh $(printf '%q ' "$@")" || st=$?
    mkdir -p "$DIR/results"; rsync -a --safe-links --delete -e "ssh ${SSHOPT[*]}" onebar@127.0.0.1:out/ "$DIR/results/"
    stop; echo "(VM logs and screenshots copied to $DIR/results/; the VM is shut down)"; exit $st ;;
desktop)
    lock; stop; qemu-img snapshot -a ready "$DIR/disk.qcow2"; start; sync_tree
    vm 'bash -s' <<'EOF'
set -e
ext=~/.local/share/gnome-shell/extensions/one-bar@user.local
rm -rf "$ext"; mkdir -p "$ext"; cp -r ~/one-bar/{metadata.json,extension.js,widgets.js,stylesheet.css,schemas} "$ext"
glib-compile-schemas "$ext/schemas"
dbus-run-session sh -c "gsettings set org.gnome.shell enabled-extensions \"['one-bar@user.local']\" &&
    gsettings set org.gnome.shell disabled-extensions \"['ubuntu-dock@ubuntu.com']\" &&
    gsettings set org.gnome.desktop.screensaver lock-enabled false && gsettings set org.gnome.desktop.session idle-delay 0"
conf=/etc/gdm3/custom.conf; [ -d /etc/gdm3 ] || conf=/etc/gdm/custom.conf
printf '[daemon]\nAutomaticLoginEnable=True\nAutomaticLogin=onebar\n' | sudo tee "$conf" >/dev/null
sudo systemctl set-default graphical.target
EOF
    stop; : >"$DIR/desktop"
    qemu -vga virtio -display gtk,zoom-to-fit=on -daemonize && wait_ssh && echo "GNOME is starting in the QEMU window (logged in as onebar)" ;;
*) sed -n '2,16p' "$0"; exit 2 ;;
esac
