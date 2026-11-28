#!/usr/bin/env bash
# run.sh LIST TAG [WORK]: compare every poster in LIST with LuaLaTeX, two at a time.
#   LIST  lines "<name> <tex>" (WORK/list-prepared.txt or WORK/list-variants.txt;
#         corpus paths relative to the repository work too)
#   TAG   results go to WORK/out/TAG (one log per poster, summary.txt)
#   WORK  default artifacts/poster-compare
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
list="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
work="$(mkdir -p "${3:-$root/artifacts/poster-compare}" && cd "${3:-$root/artifacts/poster-compare}" && pwd)"
out="$work/out/$2"
cd "$root"
mkdir -p "$out"; : > "$out/summary.txt"
# xargs appends each line's name and path after OUTDIR and WORK.
grep -v '^[[:space:]]*$' "$list" | xargs -P 2 -L 1 bash -c 'bash "$0" "$3" "$4" "$1" "$2"' "$here/one.sh" "$out" "$work"
sort -o "$out/summary.txt" "$out/summary.txt"
