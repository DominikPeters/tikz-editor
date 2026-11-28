import sys, json
name, log, code, secs = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
text = open(log, errors="replace").read()
line = next((l for l in text.splitlines() if "structural " in l and "{" in l), None)
if not line:
    err = next((l.strip() for l in text.splitlines() if any(k in l for k in ("Error", "error", "failed", "!"))), text.strip().splitlines()[-1] if text.strip() else "")
    print(f"{name:24} FAILED code {code} {secs}s :: {err[:160]}")
    sys.exit()
d = json.loads(line.split("structural ", 1)[1])
print(f'{name:24} lines {d["matchedTextLines"]:4} unN {d["unmatchedNativeTextLines"]:4} unO {d["unmatchedOracleTextLines"]:4} '
      f'dx {d["maxAbsoluteGlyphDxPt"]:9.3f} dy {d["maxAbsoluteGlyphDyPt"]:9.3f} rect {d["maxRectangleEdgeDeltaPt"]:9.3f} font {d["fontMatch"]} {secs}s')
