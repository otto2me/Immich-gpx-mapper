#!/bin/sh
# Test double inside a disposable container only; never install on a NAS.
set -eu
case "$1" in
  -get)
    if [ "${MAPPER_MOCK_ACL_FAULT-}" = state-unknown ] && [ ! -f "$2/.mock-ace" ]; then
      printf '%s\n' 'Operation not supported' >&2
      exit 255
    fi
    if [ -f "$2/.mock-ace" ]; then
      printf '%s\n' 'ACL version: 1' 'Archive: is_inherit,has_ACL,is_support_ACL'
    else
      printf '%s\n' "(synoacltool.c, 596)It's Linux mode" >&2
      exit 255
    fi
    ;;
  -getace) cat "$2/.mock-ace" ;;
  -get-archive) cat "$2/.mock-archive" ;;
  -copy)
    [ "${MAPPER_MOCK_ACL_FAULT-}" != copy-fails ] || exit 9
    cp "$2/.mock-ace" "$3/.mock-ace"
    cp "$2/.mock-archive" "$3/.mock-archive"
    if [ "${MAPPER_MOCK_ACL_FAULT-}" = copy-differs ]; then
      printf '%s\n' 'unexpected ACL' > "$3/.mock-ace"
    fi
    ;;
  *) exit 126 ;;
esac
