#!/usr/bin/env bash
set -eu
mkdir -p var/demo
nohup node --watch demo/server.js >var/demo/launcher.log 2>&1 </dev/null &
