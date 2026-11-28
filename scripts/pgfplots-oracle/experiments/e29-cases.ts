/**
 * E29 cases: the predefined scaling styles `normalsize`, `small`,
 * `footnotesize`, `tiny` (manual scaling.tex, "Scaling Descriptions:
 * Predefined Styles", which prints their initial settings), alone, followed by
 * a width, in a group plot's options, with marks and a legend. Set `a`
 * (discovery), `b` (fresh: other sizes, data and combinations).
 *   E29_SET=a|b node --import tsx scripts/pgfplots-oracle/experiments/check-cases.mts ./e29-cases.ts
 */
const set = process.env.E29_SET ?? "a";
export const NAME = `e29-scaling-styles-${set}`;

const axis = (opts: string, body: string) => `\\begin{tikzpicture}\n\\begin{axis}[${opts}]\n${body}\n\\end{axis}\n\\end{tikzpicture}`;
const rich = "\\addplot+[mark=*] coordinates {(0,0.5) (1,2) (2,1.2) (3,2.6)};\n\\addlegendentry{one}\n\\addplot coordinates {(0,1) (3,0.2)};\n\\addlegendentry{two}";
const desc = "title=Title,xlabel=$x$,ylabel=Value,minor tick num=1";

const SETS: Record<string, Array<[string, string]>> = {
  a: [
    ["normalsize", axis(`normalsize,${desc}`, rich)],
    ["small", axis(`small,${desc}`, rich)],
    ["footnotesize", axis(`footnotesize,${desc}`, rich)],
    ["tiny", axis(`tiny,${desc}`, rich)],
    ["footnotesize-width", axis(`footnotesize,width=7cm,${desc}`, rich)],
    ["small-height", axis(`small,height=5cm,${desc}`, rich)],
    ["group-footnotesize", `\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=2 by 1},footnotesize,width=5cm,height=4cm]\n\\nextgroupplot[ylabel=A]\n${rich}\n\\nextgroupplot\n\\addplot coordinates {(0,1) (1,0)};\n\\end{groupplot}\n\\end{tikzpicture}`]
  ],
  b: [
    ["b-tiny-width", axis("tiny,width=5.5cm,title=T,ylabel=Y", "\\addplot+[mark=square*] coordinates {(1,3) (2,1) (4,2)};\n\\addlegendentry{s}")],
    ["b-footnotesize-log", axis("footnotesize,ymode=log,xlabel=Run", "\\addplot coordinates {(1,10) (2,300) (3,7000)};")],
    ["b-small-bars", axis("small,ybar,title=Bars", "\\addplot coordinates {(1,2) (2,5) (3,3)};")],
    ["b-normalsize-after-small", axis("small,normalsize,xlabel=X", "\\addplot coordinates {(0,0) (2,3)};")],
    ["b-group-tiny", `\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=2 by 2, x descriptions at=edge bottom},tiny,xlabel=$t$]\n\\nextgroupplot \\addplot coordinates {(0,1) (1,2)};\n\\nextgroupplot \\addplot coordinates {(0,2) (1,1)};\n\\nextgroupplot \\addplot+[mark=*] coordinates {(0,0) (1,1)};\n\\nextgroupplot[small] \\addplot coordinates {(0,1) (1,0.5)};\n\\end{groupplot}\n\\end{tikzpicture}`]
  ]
};

export const EXTRA_PREAMBLE = "\\usepgfplotslibrary{groupplots}";
export const CASES = (SETS[set] ?? []).map(([id, body]) => ({ id: `e29-${id}`, body }));
