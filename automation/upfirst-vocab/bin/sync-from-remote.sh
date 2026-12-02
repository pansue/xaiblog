#!/bin/bash
# Pulls the daily pages generated on the remote host into local output/.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REMOTE="${UFV_REMOTE:-root@devsg1acsint01}"
KEY="${UFV_SSH_KEY:-$HOME/.ssh/id_rsa}"
REMOTE_DIR="${UFV_REMOTE_DIR:-/root/upfirst-vocab}"

mkdir -p "$ROOT/output" "$ROOT/logs"

rsync -az \
  -e "ssh -o BatchMode=yes -o ConnectTimeout=20 -i $KEY" \
  "$REMOTE:$REMOTE_DIR/output/" "$ROOT/output/"

echo "synced $(date '+%Y-%m-%d %H:%M:%S') from $REMOTE:$REMOTE_DIR/output"
