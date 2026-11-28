/**
 * E33 cases: `ycomb`/`xcomb` plots whose axis range excludes 0 (behaviour
 * AF5). Set `a` (discovery: a sweep of data ranges), `b` (fresh, written after
 * the rule was fixed).
 *   E33_SET=a node --import tsx scripts/pgfplots-oracle/experiments/e33-comb.mts
 *   E33_SET=a node --import tsx scripts/pgfplots-oracle/experiments/check-cases.mts ./e33-comb-cases.ts
 */
const set = process.env.E33_SET ?? "a";
export const NAME = `e33-comb-${set}`;

const axis = (opts: string, body: string) => `\\begin{tikzpicture}\n\\begin{axis}[${opts}]\n${body}\n\\end{axis}\n\\end{tikzpicture}`;
const y = (pts: Array<[number, number]>, opts = "ycomb") => `\\addplot+[${opts}] coordinates {${pts.map(([a, b]) => `(${a},${b})`).join(" ")}};`;

const SETS: Record<string, Array<[string, string]>> = {
  a: [
    ["y-2-5", axis("", y([[1, 2], [2, 5], [3, 3]]))],
    ["y-10-30", axis("", y([[1, 10], [2, 30], [3, 20]]))],
    ["y-100-300", axis("", y([[1, 100], [2, 300], [3, 200]]))],
    ["y-02-05", axis("", y([[1, 0.2], [2, 0.5], [3, 0.3]]))],
    ["y-neg", axis("", y([[1, -2], [2, -5], [3, -3]]))],
    ["y-1000", axis("", y([[1, 1000], [2, 1300], [3, 1100]]))],
    ["y-15-18", axis("", y([[1, 1.5], [2, 1.8], [3, 1.6]]))],
    ["y-ymin1", axis("ymin=1,ymax=4", y([[1, 2], [2, 3.5], [3, 3]]))],
    ["y-ymin1-noclip", axis("ymin=1,ymax=4,clip=false", y([[1, 2], [2, 3.5], [3, 3]]))],
    ["y-x-large", axis("", y([[100, 2], [200, 5], [300, 3]]))],
    ["y-height", axis("height=4cm", y([[1, 2], [2, 5], [3, 3]]))],
    ["y-incl0", axis("", y([[1, -1], [2, 2], [3, 1]]))],
    ["x-2-5", axis("", y([[2, 1], [5, 2], [3, 3]], "xcomb"))],
    ["x-30-70", axis("", y([[30, 1], [70, 2], [50, 3]], "xcomb"))],
    ["x-xmin", axis("xmin=1,xmax=6", y([[2, 1], [5, 2], [3, 3]], "xcomb"))],
    ["y-mixed-line", axis("", `${y([[1, 2], [2, 5], [3, 3]])}\n\\addplot coordinates {(1,8) (3,9)};`)]
  ],
  b: [
    ["y-table", axis("xlabel=t", "\\addplot+[ycomb,thick] table {\n x y\n 0 7\n 1 9\n 2 8.5\n 3 12\n};")],
    ["y-ymax-neg", axis("ymax=-1", y([[0, -3], [1, -6], [2, -2]], "ycomb,red,mark=o"))],
    ["y-legend", axis("legend pos=north west", `${y([[1, 4], [2, 6], [3, 5]])}\n\\addlegendentry{c}`)],
    ["y-ymin-above", axis("ymin=3,ymax=10,clip=false", y([[1, 4], [2, 9], [3, 2.5]]))],
    ["x-neg", axis("", y([[-4, 1], [-2, 2], [-6, 3]], "xcomb"))],
    ["x-xmin-noclip", axis("xmin=2,xmax=8,clip=false", y([[3, 1], [7, 2], [5, 3]], "xcomb,mark=square*"))],
    ["y-enlarge", axis("enlarge y limits=0.3", y([[1, 20], [2, 25], [4, 22]]))],
    ["y-reverse", axis("y dir=reverse", y([[1, 2], [2, 4], [3, 3]]))],
    ["y-axis-lines", axis("axis lines=left", y([[1, 5], [2, 8], [3, 6]]))],
    ["y-two", axis("", `${y([[1, 2], [2, 4]])}\n${y([[1.5, 3], [2.5, 5]])}`)]
  ]
};

export const CASES = (SETS[set] ?? []).map(([id, body]) => ({ id: `e33${set}-${id}`, body }));
