#!/bin/sh
set -eu
PATH=/usr/bin:/bin:/usr/syno/bin
export PATH
umask 077
exec </dev/null

base=/volume1/Daten/Bilder/.mapper-permission-test-6ad52af7
root=$base/parent-policy-v1
acl=/usr/syno/bin/synoacltool
token=mapper-synthetic-permission-v1
fail() { printf '%s\n' "MAPPER_PERMISSION_TEST_FAILED: $1" >&2; exit 1; }
[ "$#" -eq 0 ] || fail 'Arguments are not supported.'
[ "$(id -u)" -eq 0 ] || fail 'Run once via sudo in the existing NAS session.'
for tool in awk id sudo stat sha256sum mkdir rmdir rm chmod chown cat tail; do
  command -v "$tool" >/dev/null 2>&1 || fail "Required tool missing: $tool"
done
[ -x "$acl" ] || fail 'Native Synology ACL tool missing.'
for path in /volume1 /volume1/Daten /volume1/Daten/Bilder "$base"; do
  [ -d "$path" ] && [ ! -L "$path" ] || fail 'Parent path is missing or symlinked.'
done
[ ! -e "$root" ] && [ ! -L "$root" ] || fail 'Test path already exists; no adoption or overwrite.'
[ -f "$base/.mapper-synthetic-test" ] && [ ! -L "$base/.mapper-synthetic-test" ] &&
  [ "$(stat -c '%u:%h' "$base/.mapper-synthetic-test")" = 0:1 ] &&
  [ "$(cat "$base/.mapper-synthetic-test")" = "$token" ] ||
  fail 'Previous synthetic test marker missing or unsafe; no directory created.'
[ "$(awk -F: '$1 == "users" && $3 == 100 { n++ } END { print n+0 }' /etc/group)" = 1 ] ||
  fail 'Expected local users group with GID 100.'

# Resolve effective memberships with id; getent is absent on some DSM systems.
uids=
excluded=
count=0
excluded_count=0
immich=0
seen=
classify_access() {
  sudo -n -u "#$1" -- /bin/sh -c "
    if test -x /volume1 && test -x /volume1/Daten &&
       test -r /volume1/Daten/Bilder && test -x /volume1/Daten/Bilder &&
       test -r '$base' && test -x '$base'; then
      printf '%s' allowed
    else
      printf '%s' excluded
    fi"
}
while IFS=: read -r account ignored uid gid rest; do
  case "$account" in ''|-*|*[!a-zA-Z0-9_.-]*) fail 'Unsupported local account identifier.' ;; esac
  case "$uid:$gid" in *[!0-9:]*|:*|*:) fail 'Invalid local numeric identity.' ;; esac
  effective_uid=$(id -u "$account") || fail 'Cannot resolve a local identity.'
  [ "$effective_uid" = "$uid" ] || fail 'Local and effective identities differ.'
  groups=$(id -G "$account") || fail 'Cannot resolve effective group membership.'
  case " $groups " in *" 100 "*) ;; *) continue ;; esac
  [ "$uid" -ne 0 ] || fail 'Root is a users-group member; refuse privileged access probes.'
  case " $seen " in *" $uid "*) fail 'Duplicate numeric member identity.' ;; esac
  seen="$seen $uid"
  check="test \"\$(id -u)\" = '$uid' && case \" \$(id -G) \" in *' 100 '*) exit 0 ;; *) exit 1 ;; esac"
  sudo -n -u "#$uid" -- /bin/sh -c "$check" >/dev/null 2>&1 ||
    fail "Cannot switch to verified users-group identity uid=$uid; no test directory created."
  access=$(classify_access "$uid") || fail "Cannot classify ancestor access for uid=$uid."
  case "$access" in
    allowed) ;;
    excluded)
      excluded="$excluded $uid"
      excluded_count=$((excluded_count + 1))
      continue ;;
    *) fail 'Unrecognized ancestor access result.' ;;
  esac
  uids="$uids $uid"
  count=$((count + 1))
  if [ "$uid" = 1026 ]; then immich=1; fi
done < /etc/passwd
[ "$immich" = 1 ] && [ "$count" -gt 0 ] ||
  fail 'Immich UID 1026 must resolve as a local users-group member with ancestor read/traverse access.'

read_native() {
  native=$("$acl" "$1" "$2") || return 1
  [ -n "$native" ] || return 1
  printf '%s\n' "$native"
}
parent_ace=$(read_native -getace /volume1/Daten/Bilder) || fail 'Cannot read nonempty parent ACL.'
parent_archive=$(read_native -get-archive /volume1/Daten/Bilder) || fail 'Cannot read parent ACL flags.'
parent_stat=$(stat -c '%u:%g:%a:%d:%i' /volume1/Daten/Bilder)
base_ace=$(read_native -getace "$base") || fail 'Cannot read synthetic parent ACL.'
base_archive=$(read_native -get-archive "$base") || fail 'Cannot read synthetic parent ACL flags.'
base_stat=$(stat -c '%u:%g:%a:%d:%i' "$base")
mkdir -m 700 "$root" || fail 'Exclusive test directory creation failed.'
cd "$root"
[ "$(pwd -P)" = "$root" ] && [ ! -L "$root" ] &&
  [ "$(stat -c %u .)" = 0 ] || fail 'New directory identity is unsafe; inspect manually.'
identity=$(stat -c '%d:%i' .)
set -C
printf '%s\n' "$token" > .mapper-synthetic-test
set +C
# Work on the pinned directory, never recursively or on a parent.
chown 1026:100 .
chmod 2770 .
"$acl" -add . 'group:users:allow:rwxpdDaARWc--:fd' >/dev/null ||
  fail 'Synthetic target ACL setup failed; test directory retained.'
# No privileged filesystem mutations follow the grant to the shared identities.
[ "$(stat -c '%u:%g' .)" = 1026:100 ] || fail 'Target ownership mismatch.'

for uid in $uids; do
  probe="set -eu
    test \"\$(id -u)\" = '$uid'
    cd '$root'
    test \"\$(stat -c '%d:%i' .)\" = '$identity'
    umask 007
    mkdir 'probe-$uid'
    cd 'probe-$uid'
    set -C
    printf '%s\n' '$token' > own
    test \"\$(cat own)\" = '$token'
    printf '%s\n' append >> own
    rm own
    test ! -e own
    cd ..
    set -C
    printf '%s\n' '$token' > 'shared-$uid'"
  sudo -n -u "#$uid" -- /bin/sh -c "$probe" >/dev/null 2>&1 ||
    fail "Create/read/write/delete or parent traversal failed for uid=$uid; synthetic state retained."
done

for uid in $uids; do
  probe="set -eu
    test \"\$(id -u)\" = '$uid'
    cd '$root'
    test \"\$(stat -c '%d:%i' .)\" = '$identity'
    for other in $uids; do
      test -f \"shared-\$other\" && test ! -L \"shared-\$other\"
      test \"\$(stat -c %h \"shared-\$other\")\" = 1
      expected='$token'
      while IFS= read -r line; do
        test \"\$line\" = \"\$expected\"
        expected=write
      done < \"shared-\$other\"
      test \"\$(cat \"shared-\$other\")\" != ''
      printf '%s\n' write >> \"shared-\$other\"
      test \"\$(tail -n 1 \"shared-\$other\")\" = write
    done"
  sudo -n -u "#$uid" -- /bin/sh -c "$probe" >/dev/null 2>&1 ||
    fail "Shared-file read/write failed for uid=$uid; synthetic state retained."
done

# Rotate deletion ownership so each member also deletes another member's file.
set -- $uids
first=$1
for uid in $uids; do
  shift
  next=${1-$first}
  probe="set -eu
    test \"\$(id -u)\" = '$uid'
    cd '$root'
    test \"\$(stat -c '%d:%i' .)\" = '$identity'
    test -f 'shared-$next' && test ! -L 'shared-$next'
    rm 'shared-$next'
    test ! -e 'shared-$next'
    rmdir 'probe-$uid'
    test ! -e 'probe-$uid'"
  sudo -n -u "#$uid" -- /bin/sh -c "$probe" >/dev/null 2>&1 ||
    fail "Shared-file deletion failed for uid=$uid; synthetic state retained."
done

[ ! -L "$root" ] && [ "$(stat -c '%d:%i' "$root")" = "$identity" ] ||
  fail 'Test path changed during probes.'
[ "$(stat -c '%u:%g' .)" = 1026:100 ] || fail 'Target ownership changed during probes.'
after_ace=$(read_native -getace /volume1/Daten/Bilder) || fail 'Cannot recheck parent ACL.'
after_archive=$(read_native -get-archive /volume1/Daten/Bilder) || fail 'Cannot recheck parent ACL flags.'
[ "$parent_ace" = "$after_ace" ] && [ "$parent_archive" = "$after_archive" ] &&
  [ "$parent_stat" = "$(stat -c '%u:%g:%a:%d:%i' /volume1/Daten/Bilder)" ] ||
  fail 'Parent metadata changed during test; investigate externally.'
target_ace=$(read_native -getace .) || fail 'Cannot capture resulting native target ACL.'
after_base_ace=$(read_native -getace "$base") || fail 'Cannot recheck synthetic parent ACL.'
after_base_archive=$(read_native -get-archive "$base") || fail 'Cannot recheck synthetic parent ACL flags.'
[ "$base_ace" = "$after_base_ace" ] &&
  [ "$base_archive" = "$after_base_archive" ] &&
  [ "$base_stat" = "$(stat -c '%u:%g:%a:%d:%i' "$base")" ] ||
  fail 'Synthetic parent metadata changed during test.'
for uid in $excluded; do
  access=$(classify_access "$uid") || fail "Cannot recheck excluded uid=$uid."
  [ "$access" = excluded ] || fail "Ancestor exclusion changed for uid=$uid."
done
printf '%s\n' 'MAPPER_SCOPED_LOCAL_PERMISSION_TEST_PASSED' \
  'permission_policy=target-parent-scoped-users-immich-v1'
printf 'tested_local_identities=%s\n' "$count"
printf 'excluded_local_identities=%s\n' "$excluded_count"
for uid in $excluded; do printf 'excluded_uid=%s reason=ancestor_read_or_traverse_denied\n' "$uid"; done
if [ "$count" -gt 1 ]; then
  printf '%s\n' 'cross_identity_read_write_delete=passed'
else
  printf '%s\n' 'cross_identity_read_write_delete=not_tested_single_identity'
fi
printf 'target_acl_sha256=%s\n' "$(printf '%s\n' "$target_ace" | sha256sum | awk '{print $1}')"
printf '%s\n' 'scope=local-passwd-effective-membership-snapshot' \
  'directory_service_completeness=not_verified' \
  'immich_container_groups=not_tested' \
  'nfs_mapper_transfer=not_tested' 'source_acl_recovery=not_tested' \
  'production_gate=blocked' 'synthetic_directory=retained_no_automatic_cleanup'
