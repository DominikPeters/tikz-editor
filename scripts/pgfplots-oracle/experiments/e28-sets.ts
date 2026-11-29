/**
 * E28 case sets: groupplots (behaviour AD), exploration. Reads, after each group, the
 * documented cell nodes (`group c<col>r<row>`, `<group name> c..r..`) and
 * `current axis` through PGF anchors, so the placement rule (which anchor of a
 * cell is attached to which anchor of its neighbour, and how far) can be read
 * off. No probe is injected into the group (the harness probes axes only).
 *   node --import tsx scripts/pgfplots-oracle/experiments/e28-group-explore.mts [set]
 */

const ANCHORS = ["south west", "north east", "outer south west", "outer north east", "center", "north west", "south east"];

export function cellReads(name: string, cols: number, rows: number): string {
  const out: string[] = [];
  for (let r = 1; r <= rows; r += 1) for (let c = 1; c <= cols; c += 1) for (const a of ANCHORS) out.push(`\\xanchor{${name} c${c}r${r}}{${a}}`);
  for (const a of ANCHORS) out.push(`\\xanchor{current axis}{${a}}`);
  return out.join("\n");
}

const plot = "\\addplot coordinates {(0,0) (1,1) (2,0.5)};";

function group(style: string, opts: string, cells: string[], name = "group", cols = 2, rows = 2, after = ""): string {
  return `\\begin{tikzpicture}\n\\begin{groupplot}[group style={${style}}${opts ? `,${opts}` : ""}]\n${cells.join("\n")}\n\\end{groupplot}\n${after}${cellReads(name, cols, rows)}\n\\end{tikzpicture}`;
}

const four = (o: string[] = ["", "", "", ""]) => o.map((x) => `\\nextgroupplot${x ? `[${x}]` : ""}\n${plot}`);

export const SETS: Record<string, Array<[string, string]>> = {
  a: [
    ["default", group("group size=2 by 2", "", four())],
    ["small", group("group size=2 by 2", "width=4cm,height=3cm", four())],
    ["sep0", group("group size=2 by 2,horizontal sep=0pt,vertical sep=0pt", "width=4cm,height=3cm", four())],
    ["sep-em", group("group size=2 by 2,horizontal sep=2em,vertical sep=3em", "width=4cm,height=3cm", four())],
    ["sep-em-font", group("group size=2 by 2,horizontal sep=2em,vertical sep=3em", "width=4cm,height=3cm,font=\\Large", four())],
    ["diff-height", group("group size=2 by 2", "", four(["", "height=4cm", "width=5cm", ""]))],
    ["diff-width-row2", group("group size=2 by 2", "", four(["width=7cm", "", "", "height=9cm"]))],
    ["soa", group("group size=2 by 2", "scale only axis,width=3cm,height=2cm", four())],
    ["wide-ticks", group("group size=2 by 2", "width=5cm,height=4cm", four(["", "ymin=100000,ymax=900000", "", ""]))],
    ["row3", group("group size=3 by 1", "width=4cm,height=3cm", four(["", "", ""]).slice(0, 3), "group", 3, 1)],
    ["col3", group("group size=1 by 3", "width=4cm,height=3cm", four(["", "", ""]).slice(0, 3), "group", 1, 3)],
    ["named", group("group size=2 by 1,group name=my plots", "width=4cm,height=3cm", four(["", ""]).slice(0, 2), "my plots", 2, 1)],
    ["columns-rows", group("columns=2,rows=1", "width=4cm,height=3cm", four(["", ""]).slice(0, 2), "group", 2, 1)],
    ["at-anchor", group("group size=2 by 1", "width=4cm,height=3cm,at={(1cm,2cm)},anchor=north east", four(["", ""]).slice(0, 2), "group", 2, 1)],
    ["labels", group("group size=2 by 2", "width=4cm,height=3cm,xlabel=X,ylabel=Y,title=T", four())],
    ["labels-edge", group("group size=2 by 2,xlabels at=edge bottom,ylabels at=edge left", "width=4cm,height=3cm,xlabel=X,ylabel=Y", four())],
    ["ticklabels-edge", group("group size=2 by 2,xticklabels at=edge bottom,yticklabels at=edge left", "width=4cm,height=3cm", four())],
    ["desc-edge", group("group size=2 by 2,x descriptions at=edge bottom,y descriptions at=edge right", "width=4cm,height=3cm,xlabel=X,ylabel=Y", four())],
    ["fewer", group("group size=2 by 2", "width=4cm,height=3cm", four(["", "", ""]).slice(0, 3))],
    ["empty", group("group size=2 by 2", "width=4cm,height=3cm", ["\\nextgroupplot[group/empty plot]", ...four(["", "", ""]).slice(0, 3)])],
    ["noplots", group("group size=2 by 1", "width=4cm,height=3cm", ["\\nextgroupplot", "\\nextgroupplot", plot], "group", 2, 1)],
    ["shift-cell", group("group size=2 by 1", "width=4cm,height=3cm", four(["", "yshift=1cm"]).slice(0, 2), "group", 2, 1)],
    ["cell-at", group("group size=2 by 1", "width=4cm,height=3cm", four(["", "at={(0,0)}"]).slice(0, 2), "group", 2, 1)],
    ["cell-anchor", group("group size=2 by 1", "width=4cm,height=3cm", four(["", "anchor=north west"]).slice(0, 2), "group", 2, 1)]
  ],
  // Order of options, first-cell placement, label switches in detail, em units, more cells than the grid.
  b: [
    ["first-at", group("group size=2 by 1", "width=4cm,height=3cm", four(["at={(1cm,2cm)}", ""]).slice(0, 2), "group", 2, 1)],
    ["first-anchor", group("group size=2 by 1", "width=4cm,height=3cm", four(["anchor=north east", ""]).slice(0, 2), "group", 2, 1)],
    ["group-at", group("group size=2 by 1", "width=4cm,height=3cm,at={(1cm,2cm)}", four(["", ""]).slice(0, 2), "group", 2, 1)],
    ["group-anchor-center", group("group size=2 by 1", "width=4cm,height=3cm,anchor=center", four(["", ""]).slice(0, 2), "group", 2, 1)],
    ["group-name-key", group("group size=2 by 1", "width=4cm,height=3cm,name=foo", four(["", ""]).slice(0, 2), "group", 2, 1, "\\xanchor{foo}{south west}\n")],
    ["cell-name", group("group size=2 by 1", "width=4cm,height=3cm", four(["name=bar", ""]).slice(0, 2), "group", 2, 1, "\\xanchor{bar}{south west}\n")],
    ["em-picfont", `\\begin{tikzpicture}[font=\\Large]\n\\begin{groupplot}[group style={group size=2 by 2,horizontal sep=2em,vertical sep=3em},width=4cm,height=3cm]\n${four().join("\n")}\n\\end{groupplot}\n${cellReads("group", 2, 2)}\n\\end{tikzpicture}`],
    ["em-tikzfont", group("group size=2 by 2,horizontal sep=2em,vertical sep=3em", "width=4cm,height=3cm,/tikz/font=\\Large", four())],
    ["em-sizecmd", `{\\Large\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=2 by 1,horizontal sep=2em},width=4cm,height=3cm]\n${four(["", ""]).slice(0, 2).join("\n")}\n\\end{groupplot}\n${cellReads("group", 2, 1)}\n\\end{tikzpicture}}`],
    ["more", group("group size=2 by 1", "width=4cm,height=3cm", four(["", "", ""]).slice(0, 3), "group", 2, 2)],
    ["ylabels-right", group("group size=2 by 1,ylabels at=edge right", "width=4cm,height=3cm,ylabel=Y", four(["", ""]).slice(0, 2), "group", 2, 1)],
    ["yticklabels-right", group("group size=2 by 1,yticklabels at=edge right", "width=4cm,height=3cm", four(["", ""]).slice(0, 2), "group", 2, 1)],
    ["xlabels-top", group("group size=1 by 2,xlabels at=edge top", "width=4cm,height=3cm,xlabel=X", four(["", ""]).slice(0, 2), "group", 1, 2)],
    ["xticklabels-top", group("group size=1 by 2,xticklabels at=edge top", "width=4cm,height=3cm", four(["", ""]).slice(0, 2), "group", 1, 2)],
    ["cell-ylabel-edge", group("group size=2 by 1,ylabels at=edge left", "width=4cm,height=3cm,ylabel=Y", four(["", "ylabel=Z"]).slice(0, 2), "group", 2, 1)],
    ["cell-ticklabels-edge", group("group size=2 by 1,yticklabels at=edge left", "width=4cm,height=3cm", four(["", "yticklabels={a,b,c,d,e,f,g}"]).slice(0, 2), "group", 2, 1)],
    ["every-plot", group("group size=2 by 1,every plot/.style={width=5cm,height=3cm}", "", four(["", ""]).slice(0, 2), "group", 2, 1)],
    ["every-plot-vs-opts", group("group size=2 by 1,every plot/.style={width=5cm,height=3cm}", "width=4cm", four(["", ""]).slice(0, 2), "group", 2, 1)],
    ["empty-noplot", group("group size=2 by 1", "width=4cm,height=3cm", ["\\nextgroupplot[group/empty plot]", "\\nextgroupplot", plot], "group", 2, 1)],
    ["empty-redefined", group("group size=2 by 1,empty plot/.style={xticklabels={}}", "width=4cm,height=3cm", ["\\nextgroupplot[group/empty plot]", plot, "\\nextgroupplot", plot], "group", 2, 1)],
    ["sep-cm", group("group size=2 by 2,horizontal sep=2cm,vertical sep=0.5cm", "width=4cm,height=3cm", four())],
    ["wrap-3x2", group("group size=3 by 2", "width=4cm,height=3cm", four(["", "height=4cm", "width=3cm", "width=5cm"]).concat(four(["height=2cm", ""]).slice(0, 2)), "group", 3, 2)]
  ]
};

const exists = (n: string) => `\\ifcsname pgf@sh@ns@${n}\\endcsname\\xrec{node ${n}=1}\\else\\xrec{node ${n}=0}\\fi\n`;
const two = (a = "", b = "") => four([a, b]).slice(0, 2);
const g2 = (style: string, opts: string, cells: string[], after = "", before = "", pic = "", name = "group") =>
  `${before}\\begin{tikzpicture}${pic ? `[${pic}]` : ""}\n\\begin{groupplot}[group style={group size=2 by 1${style ? `,${style}` : ""}}${opts ? `,${opts}` : ""}]\n${cells.join("\n")}\n\\end{groupplot}\n${after}${cellReads(name, 2, 1)}\n\\end{tikzpicture}`;
SETS.c = [
  ["xmode-group", g2("", "width=4cm,height=3cm,xmode=log", two())],
  ["every-axis-vs-group", g2("", "width=5cm,height=3cm", two(), "", "\\pgfplotsset{every axis/.append style={width=3cm}}%\n")],
  ["set-vs-group", g2("", "width=5cm,height=3cm", two(), "", "\\pgfplotsset{width=3cm}%\n")],
  ["every-plot-vs-every-axis", g2("every plot/.style={width=5cm}", "height=3cm", two(), "", "\\pgfplotsset{every axis/.append style={width=3cm}}%\n")],
  ["excess-opts", g2("", "width=4cm,height=3cm", [...two(), "\\nextgroupplot[title=Z,width=6cm]", plot])],
  ["cell-name", g2("", "width=4cm,height=3cm", two("name=bar,width=5cm"), exists("bar") + exists("group c1r1") + exists("group c2r1"))],
  ["group-name-key", g2("", "width=4cm,height=3cm,name=foo", two(), exists("foo") + exists("group c1r1"))],
  ["fewer-exists", `\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=2 by 2},width=4cm,height=3cm]\n${four().slice(0, 3).join("\n")}\n\\end{groupplot}\n${exists("group c2r2") + exists("group c1r2")}\\end{tikzpicture}`],
  ["pgfplotsset-in-cell", g2("", "width=4cm,height=3cm", ["\\nextgroupplot", plot, "\\pgfplotsset{title=A}", "\\nextgroupplot", plot])],
  ["pgfplotsset-before-first", g2("", "width=4cm,height=3cm", ["\\pgfplotsset{title=Q}", ...two()])],
  ["tikz-before-first", g2("", "width=4cm,height=3cm", ["\\draw (0,0) -- (1,1);", ...two()])],
  ["scope", g2("", "width=4cm,height=3cm", two(), "", "", "", "group").replace("\\begin{groupplot}", "\\begin{scope}[xshift=1cm,yshift=-1cm]\n\\begin{groupplot}").replace("\\end{groupplot}", "\\end{groupplot}\n\\end{scope}")],
  ["pic-scale", g2("", "width=4cm,height=3cm", two(), "", "", "scale=0.8")],
  ["two-groups", `\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=2 by 1},width=4cm,height=3cm]\n${two().join("\n")}\n\\end{groupplot}\n\\begin{scope}[yshift=-3cm]\\begin{groupplot}[group style={group size=2 by 1,group name=g2},width=4cm,height=2cm]\n${two().join("\n")}\n\\end{groupplot}\\end{scope}\n${cellReads("group", 2, 1)}\n${cellReads("g2", 2, 1)}\n\\end{tikzpicture}`],
  ["axis-then-group", `\\begin{tikzpicture}\n\\begin{axis}[width=4cm,height=3cm,name=ax,at={(0,3cm)}]\n${plot}\n\\end{axis}\n\\begin{groupplot}[group style={group size=2 by 1},width=4cm,height=3cm]\n${two().join("\n")}\n\\end{groupplot}\n\\xanchor{ax}{south west}\n${cellReads("group", 2, 1)}\n\\end{tikzpicture}`],
  ["group-then-axis", g2("", "width=4cm,height=3cm", two(), `\\begin{axis}[width=4cm,height=3cm,name=ax,at={(group c2r1.east)},anchor=west]\n${plot}\n\\end{axis}\n\\xanchor{ax}{south west}\n`)],
  ["cycle", g2("", "width=4cm,height=3cm", ["\\nextgroupplot", plot, plot, "\\nextgroupplot", plot, plot])],
  ["legend-cell", g2("", "width=4cm,height=3cm", ["\\nextgroupplot", plot, "\\nextgroupplot[legend style={at={(1.05,1)},anchor=north west},legend columns=-1]", plot, "\\addlegendentry{a}", plot, "\\addlegendentry{b}"])],
  ["foreach-cells", `\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=2 by 1},width=4cm,height=3cm]\n\\foreach \\k in {1,2} {\\nextgroupplot \\addplot coordinates {(0,0) (1,\\k)};}\n\\end{groupplot}\n${cellReads("group", 2, 1)}\n\\end{tikzpicture}`],
  ["limits", g2("", "width=4cm,height=3cm,xmin=-1,xmax=3", two("", "xmax=5"))],
  ["title-cell", g2("", "width=4cm,height=3cm", two("title=A", "title={Long title}"))],
  ["xlabels-bottom-pos", `\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=1 by 2,xlabels at=edge bottom},width=4cm,height=3cm,xlabel=X,xticklabel pos=right]\n${two().join("\n")}\n\\end{groupplot}\n${cellReads("group", 1, 2)}\n\\end{tikzpicture}`]
];

SETS.d = [
  ["invokeforeach", `\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=2 by 1},width=4cm,height=3cm]\n\\pgfplotsinvokeforeach{1,2}{\\nextgroupplot \\addplot coordinates {(0,0) (1,#1)};}\n\\end{groupplot}\n${cellReads("group", 2, 1)}\n\\end{tikzpicture}`],
  ["foreach-plain", `\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=2 by 1},width=4cm,height=3cm]\n\\foreach \\k in {1,2} {\\nextgroupplot \\addplot coordinates {(0,0) (1,1)};}\n\\end{groupplot}\n${cellReads("group", 2, 1)}\n\\end{tikzpicture}`],
  ["incomplete-edge", `\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=2 by 2,xlabels at=edge bottom,xticklabels at=edge bottom},width=4cm,height=3cm,xlabel=X]\n${four().slice(0, 3).join("\n")}\n\\end{groupplot}\n${cellReads("group", 2, 1)}${cellReads("group", 1, 2)}\n\\end{tikzpicture}`],
  ["ylabel-right-only-labels", g2("ylabels at=edge right", "width=4cm,height=3cm,ylabel=Y,yticklabel pos=left", two())],
  ["empty-hidden-limits", g2("", "width=4cm,height=3cm,xmin=2,xmax=5,ymin=2,ymax=5", ["\\nextgroupplot[group/empty plot]", "\\nextgroupplot", plot])]
];

SETS.f = [
  ["cell-name-fresh", `\\begin{tikzpicture}\n\\begin{groupplot}[group style={group size=2 by 1,group name=gqa},width=4cm,height=3cm]\n\\nextgroupplot[name=barq,width=5cm]\n${plot}\n\\nextgroupplot\n${plot}\n\\end{groupplot}\n${exists("gqa c1r1") + exists("barq") + exists("gqa c2r1")}\\xanchor{gqa c2r1}{south west}\n\\xanchor{barq}{south west}\n\\end{tikzpicture}`]
];
const single = (opts: string) => `\\begin{tikzpicture}\n\\begin{axis}[width=4cm,height=3cm,${opts}]\n${plot}\n\\end{axis}\n${["south west", "north east", "outer south west", "outer north east"].map((a) => `\\xanchor{current axis}{${a}}`).join("\n")}\n\\end{tikzpicture}`;
SETS.e = [
  ["xlabel-none", single("")],
  ["xlabel-empty", single("xlabel={}")],
  ["title-empty", single("title={}")],
  ["xticklabels-empty", single("xticklabels={}")],
  ["wide-single", single("width=5cm,height=4cm,ymin=100000,ymax=900000")]
];


// Fresh validation set (written after AD1-AD7 were fixed on sets a-f): new sizes, separations,
// grids, switches and their combinations. No anchor reads: the harness probes every cell (Tier 1).
const pv = (k: number) => `\\addplot coordinates {(0,${k}) (1,${(k * 7) % 5}) (3,${(k * 3) % 4 + 0.5})};`;
const gv = (style: string, opts: string, cells: string[], pic = "", after = "") =>
  `\\begin{tikzpicture}${pic ? `[${pic}]` : ""}\n\\begin{groupplot}[group style={${style}}${opts ? `,${opts}` : ""}]\n${cells.join("\n")}\n\\end{groupplot}\n${after}\\end{tikzpicture}`;
const cellsv = (opts: string[]) => opts.map((o, k) => `\\nextgroupplot${o ? `[${o}]` : ""}\n${pv(k + 1)}`);
SETS.v = [
  ["v-3x2-mixed", gv("group size=3 by 2,horizontal sep=1.7cm,vertical sep=12pt", "width=4.5cm,height=3.2cm", cellsv(["height=5cm", "", "width=3.3cm", "", "height=2.6cm,width=6cm", "title=T"]))],
  ["v-glued", gv("group size=2 by 2,horizontal sep=0pt,vertical sep=0pt,x descriptions at=edge bottom,y descriptions at=edge left", "width=4cm,height=3.5cm,xlabel=Time,ylabel=Value,xmin=0,xmax=3,ymin=0,ymax=5", cellsv(["", "", "", ""]))],
  ["v-edges-other", gv("group size=2 by 3,xticklabels at=edge top,ylabels at=edge right,vertical sep=1.4cm", "width=4.2cm,height=3cm,ylabel=Y", cellsv(["", "", "", "xlabel=X", "", ""]))],
  ["v-soa-sep-em", gv("columns=3,rows=1,horizontal sep=4em", "scale only axis,width=2.5cm,height=2cm", cellsv(["", "height=3cm", ""]))],
  ["v-first-anchor", gv("group size=2 by 2", "width=4cm,height=3cm,anchor=north west", cellsv(["", "xshift=5mm", "", "anchor=north east"]))],
  ["v-name-refs", gv("group size=2 by 1,group name=pair", "width=4.4cm,height=3.1cm", cellsv(["", "ymin=-2"]), "", "\\draw[->] (pair c1r1.north east) -- (pair c2r1.north west);\n\\node[draw] at (pair c2r1.south) {S};\n")],
  ["v-empty-fewer", gv("group size=3 by 2", "width=3.6cm,height=3cm", ["\\nextgroupplot[group/empty plot]", ...cellsv(["", "ymode=log"]), "\\nextgroupplot", ...cellsv([""])])],
  ["v-every-plot-legend", gv("group size=2 by 1,every plot/.style={width=5.2cm,height=3.4cm},horizontal sep=2.2cm", "width=3cm", ["\\nextgroupplot[legend pos=north west]", pv(2), "\\addlegendentry{p}", pv(3), "\\addlegendentry{q}", "\\nextgroupplot[ybar,legend style={at={(1.05,1)},anchor=north west}]", "\\addplot coordinates {(1,2) (2,3) (3,1)};", "\\addlegendentry{bars}"])],
  ["v-scope-scale", gv("group size=2 by 2,vertical sep=2cm", "width=4cm,height=3cm", cellsv(["", "", "", ""]), "scale=0.75")]
];
