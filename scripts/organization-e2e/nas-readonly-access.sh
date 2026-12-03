#!/bin/sh
set -eu
PATH=/usr/bin:/bin:/usr/syno/bin
export PATH
umask 077
exec </dev/null

root=/volume1/Daten/Bilder/.mapper-permission-test-6ad52af7
deny() { printf '%s\n' 'MAPPER_READONLY_ACCESS_DENIED' >&2; exit 126; }
[ "$#" -eq 0 ] || deny
[ "$(id -u)" -ne 0 ] || deny

check_path() {
  for path in /volume1 /volume1/Daten /volume1/Daten/Bilder "$root"; do
    [ ! -L "$path" ] || deny
    if [ ! -e "$path" ]; then
      [ "$path" = "$root" ] || deny
      return 1
    fi
    [ -d "$path" ] || deny
  done
}

case "${SSH_ORIGINAL_COMMAND-}" in
  capabilities)
    printf '%s\n' 'protocol=mapper-nas-readonly-v1'
    printf 'uid=%s\n' "$(id -u)"
    printf 'gid=%s\n' "$(id -g)"
    printf 'groups=%s\n' "$(id -G)"
    for tool in stat sha256sum getfattr getfacl synoacltool; do
      if command -v "$tool" >/dev/null 2>&1; then
        printf 'tool.%s=available\n' "$tool"
      else
        printf 'tool.%s=missing\n' "$tool"
      fi
    done
    if check_path; then
      printf '%s\n' 'test_directory=present'
    else
      printf '%s\n' 'test_directory=absent'
    fi
    printf '%s\n' 'writes=disabled' 'privilege_escalation=disabled'
    ;;
  inspect)
    if ! check_path; then
      printf '%s\n' 'MAPPER_TEST_DIRECTORY_NOT_CREATED' >&2
      exit 3
    fi
    stat -c 'directory uid=%u gid=%g mode=%a device=%d inode=%i' "$root"
    # Keep account names and raw ACL data on the NAS, not in diagnostic output.
    acl=$(/usr/syno/bin/synoacltool -get "$root" 2>&1) || {
      printf '%s\n' 'MAPPER_ACL_READ_FAILED' >&2
      exit 4
    }
    case "$acl" in
      *"ACL version:"*"Archive:"*)
        printf '%s\n' 'acl=synology' 'acl_completeness=not_verified'
        ;;
      *"It's Linux mode"*) printf '%s\n' 'acl=linux_mode' ;;
      *) printf '%s\n' 'MAPPER_ACL_FORMAT_UNKNOWN' >&2; exit 4 ;;
    esac
    printf '%s\n' 'access_read_write_delete=not_tested' 'source_recovery=not_tested'
    ;;
  *) deny ;;
esac
