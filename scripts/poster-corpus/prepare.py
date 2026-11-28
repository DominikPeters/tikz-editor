"""Prepared copies of compiled corpus posters that LuaLaTeX can build as the
comparison's reference, changing only the build setup:
- theme/style files elsewhere in the project are copied next to the entry
  point (what the projects' Makefiles do with TEXINPUTS);
- non-UTF-8 sources are converted to UTF-8 and \\usepackage[...]{inputenc}
  with a legacy encoding is dropped (LuaLaTeX only reads UTF-8);
- EPS figures get the -eps-converted-to.pdf that epstopdf would write.

Usage: python3 scripts/poster-corpus/prepare.py CORPUS [WORK]
  CORPUS  the beamerposter corpus (index.json, sources/), e.g. artifacts/beamerposter-corpus
  WORK    output folder (default artifacts/poster-compare)
Writes WORK/prepared/<id>/..., WORK/prepared/changes.json and WORK/list-prepared.txt."""
import json, os, re, shutil, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if len(sys.argv) < 2: sys.exit(__doc__)
C = os.path.abspath(sys.argv[1])
WORK = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "artifacts/poster-compare"))
OUT = f"{WORK}/prepared"
os.makedirs(OUT, exist_ok=True)
index = json.load(open(f"{C}/index.json"))
lines, notes = [], {}
for p in index["posters"]:
    if not p["verification"]["status"].startswith("compiled"): continue
    entry = p["entryPoint"]                      # sources/<project>/.../x.tex
    project = entry.split("/")[1]
    src_root, dst_root = f"{C}/sources/{project}", f"{OUT}/{p['id']}"
    if os.path.exists(dst_root): shutil.rmtree(dst_root)
    shutil.copytree(src_root, dst_root, symlinks=False, ignore=shutil.ignore_patterns(".git", "*.pdf.part"))
    rel = entry.split("/", 2)[2]
    entry_path = f"{dst_root}/{rel}"
    entry_dir = os.path.dirname(entry_path)
    changes = []
    for dirpath, _, files in os.walk(dst_root):
        for f in files:
            full = os.path.join(dirpath, f)
            if f.endswith((".sty", ".cls")) and dirpath != entry_dir and not os.path.exists(os.path.join(entry_dir, f)):
                shutil.copy(full, os.path.join(entry_dir, f)); changes.append(f"copied {f}")
            if f.endswith((".tex", ".sty", ".cls")):
                raw = open(full, "rb").read()
                try: text = raw.decode("utf-8")
                except UnicodeDecodeError:
                    text = raw.decode("latin-1"); changes.append(f"utf8 {f}")
                new = re.sub(r"\\usepackage\[(?:latin1|latin9|ansinew|cp1252|applemac)\]\{inputenc\}", "% inputenc dropped for LuaLaTeX", text)
                if new != text: changes.append(f"inputenc {f}")
                if new != text or changes and changes[-1] == f"utf8 {f}": open(full, "w", encoding="utf-8").write(new)
            if f.lower().endswith(".eps"):
                target = full[:-4] + "-eps-converted-to.pdf"
                if not os.path.exists(target):
                    r = subprocess.run(["epstopdf", f"--outfile={target}", full], capture_output=True)
                    changes.append(f"eps {f}" + ("" if r.returncode == 0 else " FAILED"))
    notes[p["id"]] = changes
    lines.append(f"{p['id']} {entry_path}")
open(f"{WORK}/list-prepared.txt", "w").write("\n".join(lines) + "\n")
json.dump(notes, open(f"{OUT}/changes.json", "w"), indent=1)
for k, v in notes.items():
    if v: print(k, len(v), sorted(set(x.split(" ")[0] for x in v)))
