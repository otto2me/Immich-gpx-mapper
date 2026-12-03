#!/bin/sh
set -eu
PATH=/usr/bin:/bin
export PATH
umask 077

label=mapper-readonly-6ad52af7
fail() { printf '%s\n' "$1" >&2; exit 1; }
[ "$(id -u)" -ne 0 ] || fail 'Run as the existing NAS user, not as root or via sudo.'
[ "$#" -eq 1 ] || fail 'Usage: sh install.sh BUNDLE_DIRECTORY'
[ -n "${HOME-}" ] && [ -d "$HOME" ] || fail 'Home directory unavailable.'
home=$(cd "$HOME" && pwd -P)
case "$home" in
  /*) ;;
  *) fail 'Absolute home directory required.' ;;
esac
case "$home" in *[!A-Za-z0-9_./-]*) fail 'Unsupported home directory characters.' ;; esac
bundle=$(cd "$1" && pwd -P)
for file in readonly.sh client.pub; do
  [ -f "$bundle/$file" ] && [ ! -L "$bundle/$file" ] || fail 'Invalid setup bundle.'
done
key=$(tr -d '\r' < "$bundle/client.pub")
printf '%s\n' "$key" | grep -Eq "^ssh-ed25519 [A-Za-z0-9+/]+={0,2} $label\$" || fail 'Unexpected public key.'
ssh-keygen -lf "$bundle/client.pub" >/dev/null || fail 'Invalid public key.'
sshdir=$home/.ssh
[ ! -L "$sshdir" ] || fail 'Symlinked .ssh directory refused.'
if [ ! -e "$sshdir" ]; then
  mkdir "$sshdir"
  chmod 700 "$sshdir"
fi
[ -d "$sshdir" ] && [ "$(stat -c %u "$sshdir")" = "$(id -u)" ] || fail 'SSH directory ownership mismatch.'
case "$(stat -c %a "$sshdir")" in 700) ;; *) fail 'Existing .ssh must have mode 700; no automatic change.' ;; esac
access=$sshdir/$label
keys=$sshdir/authorized_keys
[ ! -L "$keys" ] || fail 'Symlinked authorized_keys refused.'
if [ -e "$keys" ]; then
  [ -f "$keys" ] && [ "$(stat -c %u "$keys")" = "$(id -u)" ] || fail 'authorized_keys ownership mismatch.'
  case "$(stat -c %a "$keys")" in 600) ;; *) fail 'Existing authorized_keys must have mode 600; no automatic change.' ;; esac
  [ "$(stat -c %h "$keys")" = 1 ] || fail 'Hardlinked authorized_keys refused.'
  [ "$(stat -c %s "$keys")" -le 1048576 ] || fail 'Oversized authorized_keys refused.'
  grep -F "$label" "$keys" >/dev/null && fail 'This test key is already installed; inspect before reinstalling.'
fi
[ ! -e "$access" ] && [ ! -L "$access" ] || fail 'Test access directory already exists; refusing overwrite.'
line="no-agent-forwarding,no-port-forwarding,no-pty,no-user-rc,no-X11-forwarding,command=\"/bin/sh $access/readonly.sh\" $key"
mkdir "$access"
chmod 700 "$access"
cp "$bundle/readonly.sh" "$access/readonly.sh"
printf '%s\n' "$key" > "$access/client.pub"
printf '%s\n' "$line" > "$access/authorized-line"
chmod 400 "$access/readonly.sh" "$access/client.pub" "$access/authorized-line"
if [ ! -e "$keys" ]; then
  (set -C; : > "$keys") || fail 'Could not exclusively create authorized_keys.'
fi
# Append rather than replacing existing keys, permissions or ACLs.
printf '\n%s\n' "$line" >> "$keys"
printf '%s\n' 'MAPPER_READONLY_KEY_INSTALLED' 'Allowed SSH commands: capabilities, inspect' \
  'No test directory created. No media or NAS service configuration changed.'
ssh-keygen -lf "$access/client.pub" -E sha256
