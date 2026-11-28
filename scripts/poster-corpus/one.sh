#!/usr/bin/env bash
# one.sh NAME TEX OUTDIR [WORK]: one LuaLaTeX structural comparison, summarized into OUTDIR/summary.txt.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
name=$1; input=$2; out=$3; work=${4:-$root/artifacts/poster-compare}
cd "$root"
limit=""
if command -v timeout >/dev/null; then limit="timeout 900"; fi
start=$(date +%s)
$limit node scripts/compare-beamer-frame.mjs --input "$input" --name "pc-$name" --out-dir "$work/frames" --structural-only > "$out/$name.log" 2>&1
code=$?
python3 "$here/summarize.py" "$name" "$out/$name.log" "$code" "$(( $(date +%s) - start ))" >> "$out/summary.txt"
