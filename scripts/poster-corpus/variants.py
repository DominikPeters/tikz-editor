"""Simplified variants of the prepared posters, written next to each entry
point (so relative paths, themes and images still resolve):
  lite    the poster without pgfplots axes and bibliography commands
  header  the frame without its columns environments (theme, headline, footline)
  colN    only column N of the first columns environment
  blkN    only block N, alone in its column

Usage: python3 scripts/poster-corpus/variants.py [WORK]
  WORK  the folder prepare.py wrote (default artifacts/poster-compare)
Reads WORK/list-prepared.txt; writes WORK/list-variants.txt ("<name> <path>")
and WORK/variants.json."""
import json, os, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PC = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "artifacts/poster-compare"))
BLOCKS = ("block", "alertblock", "exampleblock")


def mask_comments(text):
    out = []
    for line in text.split("\n"):
        m = re.search(r"(?<!\\)%", line)
        out.append(line if not m else line[:m.start()] + " " * (len(line) - m.start()))
    return "\n".join(out)


def env_spans(masked, name, start=0, end=None):
    """Top-level (non-nested within the same name) spans of \\begin{name}...\\end{name}."""
    end = len(masked) if end is None else end
    tok = re.compile(r"\\(begin|end)\s*\{" + re.escape(name) + r"\}")
    spans, depth, open_at = [], 0, None
    for m in tok.finditer(masked, start, end):
        if m.group(1) == "begin":
            if depth == 0: open_at = m.start()
            depth += 1
        elif depth > 0:
            depth -= 1
            if depth == 0: spans.append((open_at, m.end()))
    return spans


def any_env_spans(masked, names, start, end):
    spans = []
    for n in names: spans += env_spans(masked, n, start, end)
    return sorted(spans)


def blank(text, spans):
    for a, b in sorted(spans, reverse=True): text = text[:a] + text[b:]
    return text


def begin_header_end(masked, a, name):
    """End offset of \\begin{name}{arg}... header: the begin token plus its brace/bracket args."""
    m = re.compile(r"\\begin\s*\{" + name + r"\}").match(masked, a)
    i = m.end()
    while True:
        j = i
        while j < len(masked) and masked[j] in " \t": j += 1
        if j < len(masked) and masked[j] in "[{<":
            close = {"[": "]", "{": "}", "<": ">"}[masked[j]]
            depth, k = 0, j
            while k < len(masked):
                if masked[k] == masked[j]: depth += 1
                elif masked[k] == close:
                    depth -= 1
                    if depth == 0: break
                k += 1
            i = k + 1
            if name == "frame" or masked[j] != "<": continue
        return i


def variants_for(src):
    masked = mask_comments(src)
    doc = masked.find("\\begin{document}")
    if doc < 0: return {}
    frames = env_spans(masked, "frame", doc)
    if not frames: return {}
    fa, fb = frames[0]
    out = {}
    lite_spans = [s for s in env_spans(masked, "tikzpicture", doc) if "\\begin{axis}" in masked[s[0]:s[1]] or "\\addplot" in masked[s[0]:s[1]]]
    lite_spans += [(m.start() + doc, m.end() + doc) for m in re.finditer(r"\\(?:printbibliography|bibliography(?!style))(?:\[[^\]]*\])?(?:\{[^}]*\})?", masked[doc:])]
    if lite_spans: out["lite"] = blank(src, lite_spans)
    cols_envs = env_spans(masked, "columns", fa, fb)
    if not cols_envs: return out
    out["header"] = blank(src, cols_envs)
    ca, cb = cols_envs[0]
    columns = env_spans(masked, "column", ca, cb)
    inner_a = begin_header_end(masked, ca, "columns")
    inner_b = cb - len("\\end{columns}")
    for k, (a, b) in enumerate(columns):
        out[f"col{k + 1}"] = src[:inner_a] + "\n" + src[a:b] + "\n" + src[inner_b:]
    n = 0
    for (a, b) in columns:
        head_end = begin_header_end(masked, a, "column")
        for (ba, bb) in any_env_spans(masked, BLOCKS, a, b):
            n += 1
            column = src[a:head_end] + "\n" + src[ba:bb] + "\n\\end{column}"
            out[f"blk{n}"] = src[:inner_a] + "\n" + column + "\n" + src[inner_b:]
    return out


lines, summary = [], {}
for line in open(f"{PC}/list-prepared.txt"):
    if not line.strip(): continue
    pid, path = line.split()
    src = open(path, encoding="utf-8").read()
    vs = variants_for(src)
    summary[pid] = sorted(vs)
    base, ext = os.path.splitext(path)
    for tag, text in vs.items():
        vpath = f"{base}--{tag}{ext}"
        open(vpath, "w", encoding="utf-8").write(text)
        lines.append(f"{pid}--{tag} {vpath}")
open(f"{PC}/list-variants.txt", "w").write("\n".join(lines) + "\n")
json.dump(summary, open(f"{PC}/variants.json", "w"), indent=1)
for k, v in summary.items(): print(f"{k:24} {' '.join(v)}")
print(len(lines), "variants")
