/**
 * E32 cases: legend images of bar plots whose bar type is given on the
 * `\addplot` (not the axis), their neighbours (axis `ybar`, `xbar`, `ybar
 * stacked`, `area legend`, an explicit legend image style), and bar charts
 * whose plots draw marks. Set `a` (discovery), `b` (fresh, written after the
 * rule was fixed).
 *   E32_SET=a node --import tsx scripts/pgfplots-oracle/experiments/e32-legend-digest.mts
 *   E32_SET=a node --import tsx scripts/pgfplots-oracle/experiments/check-cases.mts ./e32-cases.ts
 */
const set = process.env.E32_SET ?? "a";
export const NAME = `e32-bar-legend-${set}`;

const axis = (opts: string, body: string) => `\\begin{tikzpicture}\n\\begin{axis}[${opts}]\n${body}\n\\end{axis}\n\\end{tikzpicture}`;
const data = "coordinates {(1,2) (2,3) (3,1.5)}";
const data2 = "coordinates {(1,1) (2,2.5) (3,2)}";

const SETS: Record<string, Array<[string, string]>> = {
  a: [
    ["plot-ybar-plus", axis("", `\\addplot+[ybar] ${data};\n\\addlegendentry{a}`)],
    ["plot-ybar-bare", axis("", `\\addplot[ybar,fill=blue!30] ${data};\n\\addlegendentry{a}`)],
    ["plot-ybar-line-mix", axis("", `\\addplot ${data2};\n\\addlegendentry{line}\n\\addplot+[ybar] ${data};\n\\addlegendentry{bar}`)],
    ["plot-xbar-plus", axis("", `\\addplot+[xbar] coordinates {(2,1) (3,2) (1.5,3)};\n\\addlegendentry{a}`)],
    ["plot-ybar-stacked", axis("", `\\addplot+[ybar stacked] ${data};\n\\addlegendentry{a}`)],
    ["plot-ybar-area", axis("", `\\addplot+[ybar,area legend] ${data};\n\\addlegendentry{a}`)],
    ["plot-ybar-ybarlegend", axis("", `\\addplot+[ybar,ybar legend] ${data};\n\\addlegendentry{a}`)],
    ["plot-ybar-interval", axis("", `\\addplot+[ybar interval] coordinates {(1,2) (2,3) (3,1.5) (4,1.5)};\n\\addlegendentry{a}`)],
    ["axis-ybar", axis("ybar", `\\addplot ${data};\n\\addlegendentry{a}`)],
    ["axis-ybar-marks", axis("ybar", `\\addplot+[mark=*] ${data};\n\\addlegendentry{a}\n\\addplot+[mark=square*] ${data2};\n\\addlegendentry{b}`)],
    ["axis-ybar-marks-one", axis("ybar", `\\addplot+[mark=*] ${data};\n\\addlegendentry{a}`)],
    ["axis-xbar-marks", axis("xbar", `\\addplot+[mark=*] coordinates {(2,1) (3,2) (1.5,3)};\n\\addlegendentry{a}`)],
    ["axis-stacked-marks", axis("ybar stacked", `\\addplot+[mark=*] ${data};\n\\addlegendentry{a}\n\\addplot+[mark=triangle*] ${data2};\n\\addlegendentry{b}`)],
    ["axis-ybar-marks-cycle", axis("ybar,cycle list name=color list", `\\addplot ${data};\n\\addlegendentry{a}\n\\addplot ${data2};\n\\addlegendentry{b}`)],
    ["plot-ybar-width7", axis("", `\\addplot+[ybar,bar width=7pt] ${data};\n\\addlegendentry{a}`)],
    ["plot-ybar-widthunits", axis("", `\\addplot+[ybar,bar width=0.4] ${data};\n\\addlegendentry{a}`)],
    ["plot-ybar-shift", axis("", `\\addplot+[ybar,bar shift=2pt] ${data};\n\\addlegendentry{a}`)],
    ["plot-xbar-stacked", axis("", `\\addplot+[xbar stacked] coordinates {(2,1) (3,2) (1.5,3)};\n\\addlegendentry{a}`)],
    ["plot-ybar-two", axis("", `\\addplot+[ybar] ${data};\n\\addlegendentry{a}\n\\addplot+[ybar] ${data2};\n\\addlegendentry{b}`)],
    ["plot-ybar-interval-w", axis("", `\\addplot+[ybar interval,bar interval width=0.5] coordinates {(1,2) (2,3) (3,1.5) (4,1.5)};\n\\addlegendentry{a}`)],
    ["axis-ybar-width7", axis("ybar,bar width=7pt", `\\addplot ${data};\n\\addlegendentry{a}`)],
    ["plot-ybar-thick", axis("legend style={thick}", `\\addplot+[ybar,no marks] ${data};\n\\addlegendentry{a}`)],
    ["plot-ybar-nomarks", axis("", `\\addplot+[ybar,mark=none] ${data};\n\\addlegendentry{a}`)],
    ["axis-ybar-onlymarks", axis("ybar", `\\addplot+[only marks,mark=*] ${data};\n\\addlegendentry{a}`)]
  ],
  b: [
    ["plot-ybar-red", axis("legend pos=north west", `\\addplot[ybar,red,fill=red!20,mark=triangle*] coordinates {(0,4) (1,2.5) (2,3) (3,1)};\n\\addlegendentry{measured}`)],
    ["plot-xbar-cols", axis("legend columns=2,legend pos=south east", `\\addplot coordinates {(0,0) (4,3)};\n\\addlegendentry{fit}\n\\addplot+[xbar] coordinates {(1,0.5) (3,1.5) (2,2.5)};\n\\addlegendentry{runs}`)],
    ["axis-xbar-marks-two", axis("xbar,xmin=0", `\\addplot+[mark=diamond*] coordinates {(3,1) (5,2) (4,3)};\n\\addlegendentry{p}\n\\addplot+[mark=o] coordinates {(2,1) (1,2) (6,3)};\n\\addlegendentry{q}`)],
    ["axis-ybar-markopts", axis("ybar,ymin=0", `\\addplot+[mark=*,mark options={scale=1.5}] coordinates {(1,5) (2,7) (3,6)};\n\\addlegendentry{$\\alpha$}`)],
    ["plot-stacked-two", axis("", `\\addplot+[ybar stacked] coordinates {(1,1) (2,2) (3,1)};\n\\addlegendentry{lower}\n\\addplot+[ybar stacked] coordinates {(1,2) (2,1) (3,2)};\n\\addlegendentry{upper}`)],
    ["axis-ybar-plotright", axis("ybar,legend plot pos=right", `\\addplot+[only marks,mark=square*] coordinates {(1,2) (2,4)};\n\\addlegendentry{dots}\n\\addplot coordinates {(1,3) (2,1)};\n\\addlegendentry{bars}`)],
    ["plot-interval-reverse", axis("reverse legend", `\\addplot+[ybar interval,mark=*] coordinates {(0,1) (1,3) (2,2) (3,2)};\n\\addlegendentry{hist}\n\\addplot coordinates {(0,2) (3,0.5)};\n\\addlegendentry{line}`)],
    ["axis-single-legend-marks", axis("ybar", `\\addplot+[mark=o,single ybar legend] coordinates {(1,1) (2,3)};\n\\addlegendentry{s}`)],
    ["axis-footnotesize-marks", axis("footnotesize,ybar", `\\addplot+[mark=*] coordinates {(1,1) (2,3) (3,2)};\n\\addlegendentry{a}\n\\addplot+[mark=x] coordinates {(1,2) (2,2) (3,3)};\n\\addlegendentry{b}`)],
    ["plot-xbar-onlymarks", axis("", `\\addplot+[xbar,only marks] coordinates {(2,1) (1,2) (3,3)};\n\\addlegendentry{m}`)],
    ["axis-ybar-thickmarks", axis("ybar,legend style={font=\\small}", `\\addplot+[very thick,mark=*] coordinates {(1,1) (2,3)};\n\\addlegendentry{thick}`)],
    ["plot-ybar-legendimage", axis("", `\\addlegendimage{ybar,fill=green,mark=*}\n\\addlegendentry{img}\n\\addplot coordinates {(1,1) (2,2)};\n\\addlegendentry{line}`)]
  ]
};

// Paint order of stacked plots (found by set b: plot-level `ybar stacked` paints in body order).
SETS.c = [
  ["axis-stackplots-ybar", axis("stack plots=y", `\\addplot+[ybar] coordinates {(1,1) (2,2)};\n\\addplot+[ybar] coordinates {(1,2) (2,1)};`)],
  ["plot-stackplots-area", axis("", `\\addplot+[stack plots=y,fill=blue!20] coordinates {(1,1) (2,2)} \\closedcycle;\n\\addplot+[stack plots=y,fill=red!20] coordinates {(1,2) (2,1)} \\closedcycle;`)],
  ["axis-stackplots-area", axis("stack plots=y", `\\addplot+[fill=blue!20] coordinates {(1,1) (2,2)} \\closedcycle;\n\\addplot+[fill=red!20] coordinates {(1,2) (2,1)} \\closedcycle;`)],
  ["plot-ybarstacked-three", axis("", `\\addplot+[ybar stacked] coordinates {(1,1) (2,2)};\n\\addplot+[ybar stacked] coordinates {(1,2) (2,1)};\n\\addplot+[ybar stacked] coordinates {(1,1) (2,1)};`)],
  ["axis-ybar-onlymarks-last", axis("ybar", `\\addplot coordinates {(1,3) (2,1) (3,2)};\n\\addplot coordinates {(1,2) (2,2) (3,1)};\n\\addplot+[only marks] coordinates {(1,1) (2,3) (3,3)};`)],
  ["axis-xbar-onlymarks-mid", axis("xbar=3pt", `\\addplot coordinates {(3,1) (1,2)};\n\\addplot+[only marks,mark=o] coordinates {(2,1) (2,2)};\n\\addplot coordinates {(1,1) (3,2)};`)],
  ["style-ybarstacked", axis("every axis plot/.append style={ybar stacked}", `\\addplot coordinates {(1,1) (2,2)};\n\\addplot coordinates {(1,2) (2,1)};`)]
];

export const CASES = (SETS[set] ?? []).map(([id, body]) => ({ id: `e32${set}-${id}`, body }));
