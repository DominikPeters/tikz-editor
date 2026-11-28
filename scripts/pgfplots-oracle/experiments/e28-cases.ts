/**
 * E28 cases (behaviour AE, the `fillbetween` library): `name path` on plots
 * and TikZ paths in an axis, `\addplot fill between[of=A and B, ...]` (the
 * region, its paint, layer and legend), `split` and the segment styles,
 * `soft clip`. Sets: `a` (discovery: what is filled, painted where),
 * `s` (discovery: split and soft clip), `b` (fresh validation, new values and
 * combinations). `CASES`/`NAME`/`PREAMBLE` are what check-cases.mts reads
 * (E28_SET=a|s|b|...).
 */

export const NAME = "e28-fillbetween";
export const PREAMBLE = "\\usepgfplotslibrary{fillbetween}";

function ax(opts: string, body: string, pic = ""): string {
  return `\\begin{tikzpicture}${pic}\n\\begin{axis}[${opts}]\n${body}\n\\end{axis}\n\\end{tikzpicture}`;
}

const LIM = "xmin=0,xmax=4,ymin=-1,ymax=4,width=6cm,height=5cm";
const A = "\\addplot[blue,name path=A] coordinates {(0,1) (1,2) (2,1.5) (3,3) (4,2.5)};";
const B = "\\addplot[red,name path=B] coordinates {(0,0) (1,0.5) (2,0) (3,1) (4,0.5)};";

export const a: Array<[string, string]> = [
  ["basic", ax(LIM, `${A}\n${B}\n\\addplot fill between[of=A and B];`)],
  ["basic-swapped", ax(LIM, `${A}\n${B}\n\\addplot fill between[of=B and A];`)],
  ["basic-plus", ax(LIM, `${A}\n${B}\n\\addplot+ fill between[of=A and B];`)],
  ["basic-gray", ax(LIM, `${A}\n${B}\n\\addplot[gray] fill between[of=A and B];`)],
  ["cycle-default", ax(LIM, "\\addplot+[name path=A] coordinates {(0,1) (1,2) (4,2.5)};\n\\addplot+[name path=B] coordinates {(0,0) (2,0) (4,0.5)};\n\\addplot fill between[of=A and B];\n\\addplot+ coordinates {(0,3) (4,3.5)};")],
  ["cycle-plus-after", ax(LIM, "\\addplot+[name path=A] coordinates {(0,1) (1,2) (4,2.5)};\n\\addplot+[name path=B] coordinates {(0,0) (2,0) (4,0.5)};\n\\addplot+[draw=black] fill between[of=A and B];\n\\addplot+ coordinates {(0,3) (4,3.5)};")],
  ["draw-fill", ax(LIM, `${A}\n${B}\n\\addplot[draw=green,fill=yellow,thick] fill between[of=A and B];`)],
  ["opacity", ax(LIM, `${A}\n${B}\n\\addplot[blue,fill opacity=0.4] fill between[of=A and B];`)],
  ["baseline", ax(LIM, `${A}\n\\path[name path=axis] (axis cs:0,0) -- (axis cs:4,0);\n\\addplot[gray!40] fill between[of=A and axis];`)],
  ["baseline-short", ax(LIM, `${A}\n\\path[name path=base] (axis cs:1,-0.5) -- (axis cs:3,-0.5);\n\\addplot[gray!40] fill between[of=A and base];`)],
  ["ranges", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\addplot[red,name path=B] coordinates {(1,0) (2,0.5) (3,0)};\n\\addplot[orange] fill between[of=A and B];")],
  ["descending", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\addplot[red,name path=B] coordinates {(4,0) (2,0.5) (0,0)};\n\\addplot[orange] fill between[of=A and B];")],
  ["descending-rev-true", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\addplot[red,name path=B] coordinates {(4,0) (2,0.5) (0,0)};\n\\addplot[orange] fill between[of=A and B,reverse=true];")],
  ["rev-false", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,reverse=false];`)],
  ["rev-true", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,reverse=true];`)],
  ["vertical-first", ax(LIM, "\\addplot[blue,name path=A] coordinates {(1,0) (1,3) (2,3.5)};\n\\addplot[red,name path=B] coordinates {(3,0) (3,3)};\n\\addplot[orange] fill between[of=A and B];")],
  ["smooth", ax(LIM, "\\addplot[blue,smooth,name path=A] coordinates {(0,1) (1,2) (2,1.5) (3,3) (4,2.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["expr", ax("width=6cm,height=5cm", "\\addplot[blue,name path=A,domain=0:2,samples=9] {x^2};\n\\addplot[red,name path=B,domain=0:2,samples=5] {x};\n\\addplot[orange] fill between[of=A and B];")],
  ["marks", ax(LIM, "\\addplot+[name path=A] coordinates {(0,1) (1,2) (2,1.5) (3,3) (4,2.5)};\n\\addplot+[name path=B] coordinates {(0,0) (2,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["order-src", ax(LIM, `\\draw[green] (axis cs:0,3.5) -- (axis cs:4,3.5);\n${A}\n${B}\n\\addplot[orange] fill between[of=A and B];\n\\draw[violet] (axis cs:0,-0.5) -- (axis cs:4,3.8);`)],
  ["order-grid", ax(`${LIM},grid=major`, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B];`)],
  ["order-axis-on-top", ax(`${LIM},grid=major,axis on top`, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B];`)],
  ["order-two-fills", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B];\n\\path[name path=axis] (axis cs:0,-1) -- (axis cs:4,-1);\n\\addplot[gray] fill between[of=B and axis];`)],
  ["no-clip", ax(`${LIM},clip=false`, "\\addplot[blue,name path=A] coordinates {(0,1) (2,5) (4,2.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["clip-default", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,1) (2,5) (4,2.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["auto-limits", ax("width=6cm,height=5cm", "\\addplot[blue,name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\path[name path=B] (axis cs:-2,-3) -- (axis cs:6,-3);\n\\addplot[orange] fill between[of=A and B];")],
  ["legend", ax(`${LIM},legend pos=north west`, `${A}\n\\addlegendentry{A}\n${B}\n\\addlegendentry{B}\n\\addplot[orange] fill between[of=A and B];\n\\addlegendentry{F}`)],
  ["legend-forget", ax(`${LIM},legend pos=north west`, `${A}\n\\addlegendentry{A}\n${B}\n\\addlegendentry{B}\n\\addplot[orange,forget plot] fill between[of=A and B];\n\\addplot[green] coordinates {(0,3.5) (4,3.5)};\n\\addlegendentry{C}`)],
  ["legend-list", ax(`${LIM},legend pos=north west`, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B];\n\\legend{A,B,F}`)],
  ["log", ax("ymode=log,width=6cm,height=5cm", "\\addplot[blue,name path=A] coordinates {(0,10) (1,100) (2,50)};\n\\addplot[red,name path=B] coordinates {(0,1) (2,2)};\n\\addplot[orange] fill between[of=A and B];")],
  ["only-marks-named", ax(LIM, "\\addplot[blue,only marks,name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["const-named", ax(LIM, "\\addplot[blue,const plot,name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["jump-named", ax(LIM, "\\addplot[blue,name path=A,unbounded coords=jump] coordinates {(0,1) (1,2) (2,nan) (3,3) (4,2.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["closedcycle-named", ax(LIM, "\\addplot[blue,fill=blue!10,name path=A] coordinates {(0,1) (2,2) (4,1.5)} \\closedcycle;\n\\addplot[red,name path=B] coordinates {(0,3) (4,3.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["stacked-named", ax(`${LIM},stack plots=y`, "\\addplot[blue,name path=A] coordinates {(0,1) (2,1) (4,1)};\n\\addplot[red,name path=B] coordinates {(0,1) (2,2) (4,0.5)};\n\\addplot[orange,stack plots=false] fill between[of=A and B];")],
  ["bars-named", ax(LIM, "\\addplot[blue,ybar,name path=A] coordinates {(1,1) (2,2) (3,1.5)};\n\\addplot[red,name path=B] coordinates {(0,3) (4,3.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["draw-named", ax(LIM, `${A}\n\\draw[name path=B] (axis cs:0,0) -- (axis cs:4,0.5);\n\\addplot[orange] fill between[of=A and B];`)],
  ["global-named", ax(LIM, `${A}\n{\\path[name path global=B] (axis cs:0,0) -- (axis cs:4,0.5);}\n\\addplot[orange] fill between[of=A and B];`)],
  ["reuse-name", ax(LIM, `\\addplot[blue,name path=A] coordinates {(0,3) (4,3.5)};\n\\addplot[green,name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n${B}\n\\addplot[orange] fill between[of=A and B];`)],
  ["plot-after-name", ax(LIM, `${B}\n\\addplot[orange] fill between[of=A and B];\n${A}`)],
  ["names-space", ax(LIM, "\\addplot[blue,name path=upper curve] coordinates {(0,1) (2,2) (4,1.5)};\n\\addplot[red,name path=lower curve] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=upper curve and lower curve];")],
  ["opts-after", ax(LIM, `${A}\n${B}\n\\addplot fill between[of=A and B] [orange];`)],
];

export const s: Array<[string, string]> = [
  ["split-1", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (4,3)};\n\\addplot[red,name path=B] coordinates {(0,3) (4,0)};\n\\addplot[orange] fill between[of=A and B,split,every even segment/.style={green}];")],
  ["split-3", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (1,3) (2,0) (3,3) (4,0)};\n\\addplot[red,name path=B] coordinates {(0,1.5) (4,1.5)};\n\\addplot[orange] fill between[of=A and B,split,every odd segment/.style={green},every segment no 2/.style={blue}];")],
  ["split-none", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,split,every segment no 0/.style={green}];`)],
  ["split-last", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (1,3) (2,0) (3,3) (4,0)};\n\\addplot[red,name path=B] coordinates {(0,1.5) (4,1.5)};\n\\addplot[orange] fill between[of=A and B,split,every last segment/.style={violet}];")],
  ["split-every", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (4,3)};\n\\addplot[red,name path=B] coordinates {(0,3) (4,0)};\n\\addplot[orange] fill between[of=A and B,split,every segment/.style={draw=black}];")],
  ["nosplit-styles", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (4,3)};\n\\addplot[red,name path=B] coordinates {(0,3) (4,0)};\n\\addplot[orange] fill between[of=A and B,every segment no 0/.style={green},every last segment/.style={draw=black}];")],
  ["split-smooth", ax("width=6cm,height=5cm", "\\addplot[blue,smooth,name path=A,domain=0:1,samples=7] {sin(360*x)};\n\\addplot[red,name path=B,domain=0:1,samples=15] {cos(360*x)};\n\\addplot[orange] fill between[of=A and B,split,every odd segment/.style={yellow}];")],
  ["split-touch", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (2,2) (4,0)};\n\\addplot[red,name path=B] coordinates {(0,2) (4,2)};\n\\addplot[orange] fill between[of=A and B,split,every odd segment/.style={green}];")],
  ["split-vertex", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (2,1) (4,3)};\n\\addplot[red,name path=B] coordinates {(0,2) (2,1) (4,0)};\n\\addplot[orange] fill between[of=A and B,split,every odd segment/.style={green}];")],
  ["softclip-domain", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,soft clip={domain=1.5:3.2}];`)],
  ["softclip-rect", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,soft clip={(axis cs:1.5,0.2) rectangle (axis cs:3.2,2.4)}];`)],
  ["softclip-rect-bare", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,soft clip={(1.5,-1) rectangle (3.2,5)}];`)],
  ["softclip-first", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,soft clip first={domain=1.5:3.2}];`)],
  ["softclip-second", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,soft clip second={domain=1.5:3.2}];`)],
  ["softclip-domain-y", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,soft clip={domain y=0.3:2.2}];`)],
  ["softclip-named", ax(LIM, `\\path[name path=C] (axis cs:1,-1) rectangle (axis cs:3,5);\n${A}\n${B}\n\\addplot[orange] fill between[of=A and B,soft clip=C];`)],
  ["softclip-split", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (1,3) (2,0) (3,3) (4,0)};\n\\addplot[red,name path=B] coordinates {(0,1.5) (4,1.5)};\n\\addplot[orange] fill between[of=A and B,split,soft clip={domain=0.3:3.4},every odd segment/.style={green}];")],
  ["softclip-smooth", ax(LIM, "\\addplot[blue,smooth,name path=A] coordinates {(0,1) (1,2) (2,1.5) (3,3) (4,2.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B,soft clip={domain=1.3:3.4}];")],
  ["innermoveto-keep", ax(LIM, "\\addplot[blue,name path=A,unbounded coords=jump] coordinates {(0,1) (1,2) (2,nan) (3,3) (4,2.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B,inner moveto=keep];")],
  ["onlayer-empty", ax(`${LIM},grid=major`, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,on layer=];`)],
  ["onlayer-main", ax(`${LIM},grid=major`, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,on layer=main];`)],
  ["set-layers", ax(`${LIM},grid=major,set layers`, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B];`)],
  ["split-cross-many", ax("width=6cm,height=5cm", "\\addplot[blue,name path=A,domain=0:4,samples=41] {sin(deg(3*x))};\n\\addplot[red,name path=B,domain=0:4,samples=2] {0.2};\n\\addplot[orange] fill between[of=A and B,split,every even segment/.style={green}];")],
];

const RICH = "\\addplot+[name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\addlegendentry{A}\n\\addplot+[name path=B] coordinates {(0,0) (4,0.5)};\n\\addlegendentry{B}\n\\addplot[orange] fill between[of=A and B];\n\\addlegendentry{F}\n\\node at (axis cs:2,3) {N};";
const RICH_OPTS = `${LIM},grid=major,xlabel=X,ylabel=Y,title=T,legend pos=north west`;

/** Discovery: paint order with marks, labels, legend, layers; styles of the fill plot. */
export const o: Array<[string, string]> = [
  ["rich", ax(RICH_OPTS, RICH)],
  ["rich-aot", ax(`${RICH_OPTS},axis on top`, RICH)],
  ["rich-setlayers", ax(`${RICH_OPTS},set layers`, RICH)],
  ["rich-setlayers-aot", ax(`${RICH_OPTS},set layers,axis on top`, RICH)],
  ["rich-clipfalse", ax(`${RICH_OPTS},clip=false`, RICH)],
  ["background", ax(`${LIM},axis background/.style={fill=yellow!30}`, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B];`)],
  ["bbox-clipfalse", ax(`${LIM},clip=false`, `${A}\n\\path[name path=B] (axis cs:-1,-3) -- (axis cs:5,-3);\n\\addplot[orange] fill between[of=A and B];`)],
  ["stacked-axis", ax(`${LIM},stack plots=y`, "\\addplot[blue,name path=A] coordinates {(0,1) (2,1) (4,1)};\n\\addplot[red,name path=B] coordinates {(0,1) (2,2) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["stacked-sep", ax(`${LIM}`, "\\addplot[blue,name path=A,stack plots=y] coordinates {(0,1) (2,1) (4,1)};\n\\addplot[red,name path=B,stack plots=y] coordinates {(0,1) (2,2) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["closed-b", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,3) (2,3.5) (4,3)};\n\\addplot[red,fill=red!10,name path=B] coordinates {(0,1) (2,2) (4,1.5)} \\closedcycle;\n\\addplot[orange] fill between[of=A and B];")],
  ["draw-black", ax(LIM, `${A}\n${B}\n\\addplot[draw=black] fill between[of=A and B];`)],
  ["plus-red", ax(LIM, `${A}\n${B}\n\\addplot+[red] fill between[of=A and B];`)],
  ["thick-only", ax(LIM, `${A}\n${B}\n\\addplot[thick] fill between[of=A and B];`)],
  ["legend-cycle", ax(`${LIM},legend pos=north west`, "\\addplot+[name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\addplot+[name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot fill between[of=A and B];\n\\legend{A,B,F}")],
  ["legend-draw", ax(`${LIM},legend pos=north west`, `${A}\n${B}\n\\addplot[fill=orange,draw=black,thick] fill between[of=A and B];\n\\legend{A,B,F}`)],
  ["forget-cycle", ax(LIM, "\\addplot+[name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\addplot+[name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[forget plot,orange] fill between[of=A and B];\n\\addplot+ coordinates {(0,3) (4,3.5)};")],
  ["xdir-reverse", ax(`${LIM},x dir=reverse`, "\\addplot[blue,name path=A] coordinates {(0,1) (2,2) (4,1.5)};\n\\addplot[red,name path=B] coordinates {(4,0) (2,0.5) (0,0)};\n\\addplot[orange] fill between[of=A and B];")],
  ["same-end", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,1) (2,2) (4,0)};\n\\addplot[red,name path=B] coordinates {(0,0) (2,0.5) (4,0)};\n\\addplot[orange] fill between[of=A and B];")],
  ["first-equal-x", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,1) (0,2) (4,1.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["first-equal-x-down", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,2) (0,1) (4,1.5)};\n\\addplot[red,name path=B] coordinates {(0,0) (4,0.5)};\n\\addplot[orange] fill between[of=A and B];")],
  ["tikzfillbetween", ax(LIM, `${A}\n${B}\n\\tikzfillbetween[of=A and B]{orange};`)],
  ["plain-tikz", "\\begin{tikzpicture}\n\\draw[name path=first] (0,0) -- (1,1) -- (2,0);\n\\draw[name path=second] (0,0.5) -- (2,0.5);\n\\tikzfillbetween[of=first and second]{orange};\n\\end{tikzpicture}"],
  ["scope-name", ax(LIM, `${A}\n\\begin{scope}\n\\path[name path=B] (axis cs:0,0) -- (axis cs:4,0.5);\n\\end{scope}\n\\addplot[orange] fill between[of=A and B];`)],
  ["group-name", ax(LIM, `${A}\n{\\path[name path=B] (axis cs:0,0) -- (axis cs:4,0.5);}\n\\addplot[orange] fill between[of=A and B];`)],
  ["two-axes", `\\begin{tikzpicture}\n\\begin{axis}[${LIM},name=one]\n${A}\n\\end{axis}\n\\begin{axis}[${LIM},at={(one.south east)},xshift=1cm]\n${B}\n\\addplot[orange] fill between[of=A and B];\n\\end{axis}\n\\end{tikzpicture}`],
  ["every-segment-split", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (4,3)};\n\\addplot[red,name path=B] coordinates {(0,3) (4,0)};\n\\addplot[orange] fill between[of=A and B,split,every even segment/.style={fill=none},every segment no 1/.style={pattern=north east lines}];")],
  ["nosplit-even-odd", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,every even segment/.style={green},every odd segment/.style={red}];`)],
  ["segment-index", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (4,3)};\n\\addplot[red,name path=B] coordinates {(0,3) (4,0)};\n\\addplot[orange] fill between[of=A and B,split,every segment/.style={fill=red!\\tikzsegmentindex0}];")],
  ["result-stream", ax(LIM, `${A}\n${B}\n\\addplot[orange] fill between[of=A and B,result stream name=R];`)],
  ["intersection-segments", ax(LIM, "\\addplot[blue,name path=A] coordinates {(0,0) (4,3)};\n\\addplot[red,name path=B] coordinates {(0,3) (4,0)};\n\\fill[green,intersection segments={of=A and B,sequence={L1 -- R2}}];")],
  ["shade", ax(LIM, `${A}\n${B}\n\\addplot[top color=red,bottom color=white] fill between[of=A and B];`)],
  ["pattern", ax(LIM, `${A}\n${B}\n\\addplot[pattern=north east lines] fill between[of=A and B];`)],
  ["mark-option", ax(LIM, `${A}\n${B}\n\\addplot[orange,mark=*] fill between[of=A and B];`)],
  ["every-axis-plot", ax(`${LIM},every axis plot/.append style={thick}`, `${A}\n${B}\n\\addplot[orange,draw=black] fill between[of=A and B];`)],
];

const SET = process.env.E28_SET ?? "a";
const SETS: Record<string, Array<[string, string]>> = { a, s, o };
export const CASES: Array<{ id: string; body: string }> = (SETS[SET] ?? []).map(([id, body]) => ({ id: `${SET}-${id}`, body }));
