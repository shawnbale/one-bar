#!/bin/bash
# The GNOME 51 test VM (Fedora 45, KVM/QEMU, headless): tests/vm.sh create|start|stop|reset|sync|ssh|run [-v] [filter]
#   create: first-time setup from the verified Fedora Cloud Base qcow2 (see README): overlay disk, SSH key,
#           cloud-init NoCloud seed (served once on 127.0.0.1), GNOME packages, then the clean snapshot 'ready'.
#   start / stop: boot headless / shut down cleanly.   reset: (stopped) back to the 'ready' snapshot.
#   sync: copy the working tree (without .git) into the VM.   ssh [cmd]: a shell or command in the VM.
#   run [-v] [filter]: back to the clean snapshot, boot, sync, run tests/run.sh in the VM (ONEBAR_JOBS=3); logs and
#           screenshots come back to $DIR/results/. One run at a time (a lock in $DIR); stop waits for it too.
# Everything lives in $ONEBAR_VM_DIR (~/VMs/one-bar-fedora45); SSH is forwarded on 127.0.0.1:$ONEBAR_VM_PORT (2251) only.
# The guest has no network (QEMU's restrict=on: no Internet, no host loopback services) except during create.
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DIR=${ONEBAR_VM_DIR:-$HOME/VMs/one-bar-fedora45} PORT=${ONEBAR_VM_PORT:-2251}
BASE=${ONEBAR_VM_IMAGE:-$DIR/dl/Fedora-Cloud-Base-Generic-45-1.4.x86_64.qcow2}
SSHOPT=(-q -o BatchMode=yes -o ServerAliveInterval=30 -o StrictHostKeyChecking=accept-new
    -o UserKnownHostsFile="$DIR/known_hosts" -i "$DIR/id_ed25519" -p "$PORT")
vm() { ssh "${SSHOPT[@]}" onebar@127.0.0.1 "$@"; }
running() { [ -f "$DIR/qemu.pid" ] && kill -0 "$(cat "$DIR/qemu.pid")" 2>/dev/null; }
start() {   # start [extra qemu args]
    running && return
    qemu-system-x86_64 -name one-bar-f45 -enable-kvm -cpu host -smp 6 -m 6G -drive file="$DIR/disk.qcow2",if=virtio \
        -nic user,${NET-restrict=on,}model=virtio-net-pci,hostfwd=tcp:127.0.0.1:"$PORT"-:22 -display none -serial file:"$DIR/serial.log" \
        -daemonize -pidfile "$DIR/qemu.pid" "$@" 9>&-   # 9>&-: qemu must not inherit the run lock
    for _ in $(seq 90); do vm true 2>/dev/null && return; sleep 2; done
    echo "VM did not answer on SSH (see $DIR/serial.log)" >&2; exit 1
}
stop() {
    running || return 0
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
    printf 'instance-id: one-bar-fedora45\nlocal-hostname: one-bar-f45\n' >"$DIR/seed/meta-data"
    printf '#cloud-config\nusers:\n  - name: onebar\n    sudo: ALL=(ALL) NOPASSWD:ALL\n    lock_passwd: true\n    ssh_authorized_keys: [%s]\nssh_pwauth: false\n' \
        "$(cat "$DIR/id_ed25519.pub")" >"$DIR/seed/user-data"
    python3 -I -m http.server 8251 --bind 127.0.0.1 --directory "$DIR/seed" >/dev/null 2>&1 & HTTP=$!
    trap 'kill $HTTP 2>/dev/null' EXIT   # also when create fails
    NET= start -smbios 'type=1,serial=ds=nocloud;s=http://10.0.2.2:8251/'; kill $HTTP
    vm 'cloud-init status --wait >/dev/null; sudo dnf -y -q upgrade --refresh && sudo dnf -y -q group install gnome-desktop &&
        sudo dnf -y -q install gjs gtk4 dbus-daemon glib2 rsync gnome-shell-extension-appindicator &&
        sudo systemctl set-default multi-user.target && gnome-shell --version'
    stop; qemu-img snapshot -c ready "$DIR/disk.qcow2" ;;
start) start ;;
stop) lock; stop ;;
reset) running && { echo "stop the VM first" >&2; exit 1; }; qemu-img snapshot -a ready "$DIR/disk.qcow2" ;;
sync) sync_tree ;;
ssh) shift; vm "$@" ;;
run)
    shift; lock; stop; qemu-img snapshot -a ready "$DIR/disk.qcow2"; start; sync_tree
    st=0; vm "rm -rf out; mkdir out; cd one-bar && ONEBAR_TMP=~/out ONEBAR_JOBS=3 bash tests/run.sh $(printf '%q ' "$@")" || st=$?
    mkdir -p "$DIR/results"; rsync -a --safe-links --delete -e "ssh ${SSHOPT[*]}" onebar@127.0.0.1:out/ "$DIR/results/"
    echo "(VM logs and screenshots copied to $DIR/results/)"; exit $st ;;
*) sed -n '2,10p' "$0"; exit 2 ;;
esac
