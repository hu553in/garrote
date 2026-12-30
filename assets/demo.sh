#!/usr/bin/env bash
set -euo pipefail

binary=$PWD/garrote
if [[ $OSTYPE == darwin* ]]; then
  binary=$PWD/dist/garrote-linux-x64
fi
binary=${GARROTE_BIN:-$binary}
if [[ $binary != /* || ! -f $binary || ! -x $binary ]]; then
  echo "error: expected an executable at '$binary'. Set GARROTE_BIN to the absolute path of a Linux x86-64 build." >&2
  exit 1
fi

vhs validate assets/demo.tape

# Run Node natively so the process table on Apple Silicon omits Rosetta's extra arguments.
demo=$(docker run --rm --init -d --network none -w /tmp node:20-alpine sleep 180)
trap 'docker rm -f "$demo" >/dev/null' EXIT

docker exec -i "$demo" sh -e <<'JS'
echo "require('net').createServer().listen(3000)" >web.js
echo "require('net').createServer().listen(8080)
require('child_process').spawn('node', ['worker.js'])" >api.js
echo "require('net').createServer().listen(9090)
process.on('SIGINT', () => {})" >worker.js
JS
docker exec -d "$demo" node web.js
docker exec -d "$demo" node api.js

GARROTE_DEMO=$(docker create -it --platform linux/amd64 --pid "container:$demo" --network "container:$demo" \
  --mount "type=bind,src=$binary,dst=/usr/local/bin/garrote,readonly" \
  -e LANG=C.UTF-8 -e TERM=xterm-256color -e PS1='\[\e[1;31m\]❯\[\e[97m\] \[\e[1m\]' \
  debian:trixie-slim bash --norc -ei)
export GARROTE_DEMO
trap 'docker rm -f "$GARROTE_DEMO" "$demo" >/dev/null' EXIT

vhs assets/demo.tape
