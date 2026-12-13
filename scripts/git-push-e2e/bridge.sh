#!/bin/sh
# Forward signed operations to the compiled CLI. Only storage-upload is a fixture.
set -eu
port=${PERMAHUB_API_URL#http://127.0.0.1:}
case "$port" in ''|*[!0-9]*) exit 2 ;; esac
case "$1" in
  git-auth) exec "$HOME/permahub" git-auth ;;
  storage-upload)
    exec curl --disable --silent --show-error --fail --max-time 10 --noproxy '*' \
      --data-binary @- "http://127.0.0.1:$port/fixture/upload" ;;
  *) exit 2 ;;
esac
