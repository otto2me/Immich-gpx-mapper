#!/bin/sh
set -eu
PATH=/usr/bin:/bin:/usr/syno/bin
export PATH
umask 077

state=/volume1/.mapper-ssh-recovery-6ad52af7
acl=/usr/syno/bin/synoacltool
fail() { printf '%s\n' "$1" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || fail 'Run via sudo from the existing NAS account.'
case "${SUDO_UID-}" in ''|*[!0-9]*) fail 'Original sudo identity missing.' ;; esac
[ "$SUDO_UID" -ne 0 ] || fail 'Original account must not be root.'
[ "$#" -eq 2 ] || fail 'Usage: sudo sh nas-home-access.sh prepare|apply|rollback HOME'
case "$1" in prepare|apply|rollback) ;; *) fail 'Unknown action.' ;; esac
[ -d "$2" ] || fail 'Home directory missing.'
home=$(cd "$2" && pwd -P)
case "$home" in /volume1/homes/*) ;; *) fail 'Only an existing volume1 NAS user home is supported.' ;; esac
[ "$(dirname "$home")" = /volume1/homes ] || fail 'Nested home path refused.'
[ ! -L "$home" ] && [ "$(stat -c %u "$home")" = "$SUDO_UID" ] || fail 'Home identity mismatch.'
[ -x "$acl" ] || fail 'Native ACL tool unavailable.'
[ ! -L /volume1 ] && [ ! -L "$state" ] || fail 'Symlinked recovery path refused.'

capture() {
  "$acl" -getace "$home" > "$state/$1.ace"
  "$acl" -get-archive "$home" > "$state/$1.archive"
  stat -c '%u:%g:%a:%d:%i' "$home" > "$state/$1.stat"
}
matching() {
  cmp -s "$state/$1.ace" "$state/$2.ace" &&
    cmp -s "$state/$1.archive" "$state/$2.archive" &&
    cmp -s "$state/$1.stat" "$state/$2.stat"
}
snapshot_matches() {
  "$acl" -getace "$state/$1" > "$state/$1.ace"
  "$acl" -get-archive "$state/$1" > "$state/$1.archive"
  [ "$(stat -c '%u:%g:%a' "$state/$1")" = "$(stat -c '%u:%g:%a' "$home")" ] &&
    cmp -s "$state/before.ace" "$state/$1.ace" &&
    cmp -s "$state/before.archive" "$state/$1.archive"
}
case "$1" in
  prepare)
    if [ -e "$state" ]; then
      [ -d "$state" ] && [ "$(stat -c '%u:%g:%a' "$state")" = 0:0:700 ] &&
        [ -z "$(ls -A "$state")" ] || fail 'Nonempty or unsafe recovery directory exists; refusing overwrite. Home unchanged.'
    fi
    current=$("$acl" -get "$home" 2>&1) || fail 'Cannot read home ACL. Home unchanged.'
    case "$current" in *"ACL version:"*"Archive:"*) ;; *) fail 'Expected native Synology home ACL. Home unchanged.' ;; esac
    if [ ! -e "$state" ]; then mkdir -m 700 "$state"; fi
    [ "$(stat -c '%u:%g:%a' "$state")" = 0:0:700 ] || fail 'Recovery directory is not root-private. Home unchanged.'
    status=0
    private=$("$acl" -get "$state" 2>&1) || status=$?
    # DSM reports this explicit mode classification with exit 255, not success.
    case "$private:$status" in
      *")It's Linux mode:255"|"It's Linux mode:0") ;;
      *) fail 'Recovery directory has unverified ACLs or an unrecognized tool result. Home unchanged.' ;;
    esac
    printf '%s\n' "$home" > "$state/home.path"
    capture before
    uid=$(stat -c %u "$home")
    gid=$(stat -c %g "$home")
    mode=$(stat -c %a "$home")
    for snapshot in acl-copy roundtrip; do
      mkdir -m 700 "$state/$snapshot"
      chown "$uid:$gid" "$state/$snapshot"
      chmod "$mode" "$state/$snapshot"
    done
    "$acl" -copy "$home" "$state/acl-copy" >/dev/null || fail 'Native ACL copy failed. Home unchanged.'
    snapshot_matches acl-copy || fail 'Native ACL copy differs from home ACL or flags. Home unchanged.'
    "$acl" -copy "$state/acl-copy" "$state/roundtrip" >/dev/null || fail 'Native ACL roundtrip failed. Home unchanged.'
    snapshot_matches roundtrip || fail 'Native ACL roundtrip differs. Home unchanged.'
    capture recheck
    matching before recheck || fail 'Home metadata changed during preparation. No chmod performed.'
    printf '%s\n' ready > "$state/prepared"
    printf '%s\n' 'MAPPER_HOME_ACL_RECOVERY_PREPARED' 'Home permissions unchanged; native ACL copies and flags matched.'
    ;;
  apply|rollback)
    [ -d "$state" ] && [ "$(stat -c '%u:%g:%a' "$state")" = 0:0:700 ] || fail 'Verified root-private recovery directory required.'
    [ -f "$state/prepared" ] && [ "$(cat "$state/home.path")" = "$home" ] || fail 'Prepared home snapshot missing or mismatched.'
    if [ "$1" = apply ]; then
      [ ! -e "$state/applied" ] || fail 'Home change already applied; inspect before retrying.'
      capture recheck
      matching before recheck || fail 'Home metadata changed since preparation. Refusing chmod.'
      snapshot_matches acl-copy || fail 'Recovery ACL copy changed. Refusing chmod.'
      chmod 700 "$home"
      capture after
      [ "$(stat -c %a "$home")" = 700 ] &&
        [ "$(stat -c '%u:%g:%d:%i' "$home")" = "$(cut -d : -f 1,2,4,5 "$state/before.stat")" ] ||
        fail 'Home verification failed after chmod; inspect recovery records before proceeding.'
      printf '%s\n' applied > "$state/applied"
      printf '%s\n' 'MAPPER_HOME_ACCESS_HARDENED' 'Only the home directory itself was chmodded; no recursive operation.'
    else
      [ -f "$state/applied" ] && [ ! -e "$state/rolled-back" ] || fail 'No applied home change available for rollback.'
      capture recheck
      matching after recheck || fail 'Home metadata changed after hardening. Refusing blind rollback.'
      mode=$(cut -d : -f 3 "$state/before.stat")
      chmod "$mode" "$home"
      "$acl" -copy "$state/acl-copy" "$home" >/dev/null || fail 'Native ACL rollback failed; inspect recovery records.'
      capture restored
      matching before restored || fail 'Home ACL rollback did not exactly match the saved metadata.'
      printf '%s\n' restored > "$state/rolled-back"
      printf '%s\n' 'MAPPER_HOME_ACCESS_RESTORED' 'Original home ACL, flags, owner, mode and identity matched.'
    fi
    ;;
esac
