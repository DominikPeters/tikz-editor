import { describe, expect, it } from "vitest";

import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { headlineTemplateInserts } from "../packages/core/src/beamer/theme/template-chrome.js";

// Gemini's headline in stock fonts (artifacts/poster-fixes/headline).
const GEMINI_HEADLINE = String.raw`\setbeamertemplate{headline}
{
  \begin{beamercolorbox}{headline}
    \begin{columns}
      \begin{column}{\paperwidth}
        \usebeamerfont{headline}
        \vskip3ex
        \centering
        {\usebeamerfont{headline title}\usebeamercolor[fg]{headline title}\inserttitle\\[0.5ex]}
        {\usebeamerfont{headline author}\usebeamercolor[fg]{headline author}\insertauthor\\[1ex]}
        {\usebeamerfont{headline institute}\usebeamercolor[fg]{headline institute}\insertinstitute\\[1ex]}
      \end{column}
    \end{columns}
    \vspace{5ex}
  \end{beamercolorbox}
}`;

const poster = (headline: string, body = "Body text", extra = "") => String.raw`\documentclass[final]{beamer}
\usepackage[size=custom,width=60,height=40,scale=1.0]{beamerposter}
\setbeamercolor{headline}{fg=white,bg=blue!50!black}
\setbeamercolor{headline title}{fg=yellow}
\setbeamerfont{headline title}{size=\Huge,series=\bfseries}
\setbeamerfont{headline author}{size=\Large}
\setbeamerfont{headline institute}{size=\normalsize}
${headline}
\title{A probe title: with more words}
\author{Ann Author\inst{1} \and Bob Builder\inst{2}}
\institute{\inst{1} First Place \hskip 1cm \inst{2} Second Place}
\begin{document}
${extra}
\begin{frame}[t]
${body}
\end{frame}
\end{document}
`;

async function layoutOf(source: string) {
  const prepared = prepareBeamerDocument(source);
  const rendered = await prepared.renderFrame({});
  const layout = rendered.layout;
  const headline = layout.items.filter(item => item.kind === "background" && item.id.includes(":headline:")).map(item => item.bounds);
  const lines = layout.paragraphs.map(paragraph => {
    const line = paragraph.report.lines[0];
    const placement = paragraph.vlistLayout.linePlacements.find(candidate => candidate.lineIndex === line.lineIndex);
    return { id: paragraph.paragraphId, baseline: paragraph.bounds.y + Number(placement?.y ?? 0) + Number(line.ascent), text: source.slice(paragraph.sourceSpan.from, paragraph.sourceSpan.to) };
  });
  return { headline, lines, diagnostics: [...prepared.theme.diagnostics, ...rendered.diagnostics] };
}

describe("fallback headline", () => {
  it("reads the inserts of a template with the declarations in force at each", () => {
    expect(headlineTemplateInserts(GEMINI_HEADLINE)).toEqual([
      { field: "title", prefix: String.raw`\usebeamerfont{headline}\centering \usebeamerfont{headline title}\usebeamercolor[fg]{headline title}`, uppercase: false },
      { field: "author", prefix: String.raw`\usebeamerfont{headline}\centering \usebeamerfont{headline author}\usebeamercolor[fg]{headline author}`, uppercase: false },
      { field: "institute", prefix: String.raw`\usebeamerfont{headline}\centering \usebeamerfont{headline institute}\usebeamercolor[fg]{headline institute}`, uppercase: false },
    ]);
    // confposter: \usebeamercolor{x}{\color{fg}\Huge{\textbf{\inserttitle}}}; UVT: \MakeUppercase{\inserttitle}.
    expect(headlineTemplateInserts(String.raw`\raggedleft\usebeamercolor{title in headline}{\color{fg}\Huge{\textbf{\inserttitle}}\\}{\usebeamerfont{headline title} \MakeUppercase{\insertshorttitle}}`)).toEqual([
      { field: "title", prefix: String.raw`\raggedleft \usebeamercolor[fg]{title in headline}\Huge \bfseries `, uppercase: false },
    ]);
    expect(headlineTemplateInserts(String.raw`\begin{tikzpicture}\node{\begin{minipage}{1cm}\raggedleft{\usebeamerfont{headline author}\MakeUppercase{\insertauthor}}\end{minipage}};\end{tikzpicture}\insertinstitute`)).toEqual([
      { field: "author", prefix: String.raw`\raggedleft \usebeamerfont{headline author}`, uppercase: true },
      { field: "institute", prefix: "", uppercase: false },
    ]);
  });

  it("draws the title, author and institute of a headline outside the vocabulary, near the template's height", async () => {
    const interpreted = await layoutOf(poster(GEMINI_HEADLINE));
    const broken = GEMINI_HEADLINE.replace("\\vskip3ex", "\\vskip3ex\\mysteryrule");
    const fallback = await layoutOf(poster(broken));
    expect(fallback.diagnostics.find(item => item.code === "beamer-template-unsupported")?.message).toContain("\\mysteryrule");
    for (const prefix of ["A probe title", "Ann Author", "\\inst{1} First Place"]) {
      expect(fallback.lines.some(line => line.text.startsWith(prefix))).toBe(true);
    }
    const height = (bounds: { height: number }[]) => Math.max(...bounds.map(bound => bound.height));
    expect(height(fallback.headline)).toBeGreaterThan(0);
    // Spaced as Gemini's template: LuaLaTeX puts the body 4pt higher than the fallback does (gemini-probe-broken).
    expect(Math.abs(height(fallback.headline) - height(interpreted.headline))).toBeLessThan(6);
    const body = (layout: Awaited<ReturnType<typeof layoutOf>>) => layout.lines.find(line => line.text.startsWith("Body"))!.baseline;
    expect(Math.abs(body(fallback) - body(interpreted))).toBeLessThan(6);
  });

  it("draws a headline whose institute holds material the template vocabulary does not read", async () => {
    const { lines } = await layoutOf(poster(GEMINI_HEADLINE.replace("\\vskip3ex", "\\vskip3ex\\mysteryrule"), "Body", "").replace("\\hskip 1cm", "\\hskip 1cm \\mysteryinline"));
    expect(lines.some(line => line.text.startsWith("A probe title"))).toBe(true);
  });
});

// artifacts/poster-fixes/headline/{base,add,addskip,preskip}.tex: LuaLaTeX moves the body
// down by exactly the added skip, also when \addtobeamertemplate follows \begin{document},
// and an overlay picture added to the headline does not move it.
const ADD_BASE = (preamble: string, body: string) => String.raw`\documentclass[final]{beamer}
\usepackage[size=custom,width=60,height=40,scale=1.0]{beamerposter}
\usepackage{tikz}
\setbeamercolor{headline}{fg=white,bg=blue!50!black}
\setbeamertemplate{navigation symbols}{}
\setbeamertemplate{headline}{%
  \begin{beamercolorbox}[wd=\paperwidth,sep=1ex]{headline}
    \usebeamerfont{title}\inserttitle\par
  \end{beamercolorbox}%
}
${preamble}
\title{A probe title}
\begin{document}
${body}
\begin{frame}[t]
Body text here.
\end{frame}
\end{document}
`;

describe("fallback headline text", () => {
  it("capitalises a field the template uppercases, line by line, and draws Romanian letters", async () => {
    const source = String.raw`\documentclass[final]{beamer}
\usepackage[size=custom,width=60,height=40,scale=1.0]{beamerposter}
\usepackage{tikz}
\setbeamertemplate{headline}{\begin{tikzpicture}\node{\begin{minipage}{1cm}{\usebeamerfont{title}\MakeUppercase{\inserttitle}}\end{minipage}};\end{tikzpicture}}
\title{West University of Timișoara: \\ a poster $x$}
\begin{document}
\begin{frame}[t]
Body
\end{frame}
\end{document}
`;
    const rendered = await prepareBeamerDocument(source).renderFrame({});
    const title = rendered.layout.paragraphs.find(paragraph => paragraph.paragraphId.includes(":headline:"))!;
    const lines = title.report.lines.map(line => line.segments.map(segment => segment.text ?? "").join(""));
    expect(lines).toEqual(["WEST UNIVERSITY OF TIMI\u0218OARA:", "A POSTER x"]);
  });
});

describe("\\addtobeamertemplate on the headline", () => {
  const baseline = async (source: string, prefix: string) => (await layoutOf(source)).lines.find(line => line.text.startsWith(prefix))?.baseline ?? NaN;

  it("appends and prepends material to the template in force, in the preamble and after \\begin{document}", async () => {
    const base = await baseline(ADD_BASE("", ""), "Body");
    const title = await baseline(ADD_BASE("", ""), "A probe");
    expect(await baseline(ADD_BASE("", String.raw`\addtobeamertemplate{headline}{}{\vskip 100pt}`), "Body")).toBeCloseTo(base + 100, 3);
    expect(await baseline(ADD_BASE(String.raw`\addtobeamertemplate{headline}{}{\vskip 100pt}`, ""), "Body")).toBeCloseTo(base + 100, 3);
    const before = ADD_BASE("", String.raw`\addtobeamertemplate{headline}{\vskip 50pt}{}`);
    expect(await baseline(before, "A probe")).toBeCloseTo(title + 50, 3);
    expect(await baseline(before, "Body")).toBeCloseTo(base + 50, 3);
    // Two additions nest: the second's material goes around the first's.
    expect(await baseline(ADD_BASE(String.raw`\addtobeamertemplate{headline}{}{\vskip 10pt}`, String.raw`\addtobeamertemplate{headline}{\vskip 5pt}{\vskip 20pt}`), "Body")).toBeCloseTo(base + 35, 3);
    // A later \setbeamertemplate replaces the template with its additions.
    expect(await baseline(ADD_BASE(String.raw`\addtobeamertemplate{headline}{}{\vskip 100pt}\setbeamertemplate{headline}{}`, ""), "Body")).toBeLessThan(base);
  });

  it("keeps the headline when the added material cannot be drawn", async () => {
    const source = ADD_BASE("", String.raw`\addtobeamertemplate{headline}{}{\begin{tikzpicture}[remember picture,overlay]\node at (current page.north west) {X};\end{tikzpicture}}`);
    const { lines, diagnostics } = await layoutOf(source);
    expect(lines.some(line => line.text.startsWith("A probe"))).toBe(true);
    expect(lines.find(line => line.text.startsWith("Body"))?.baseline).toBeCloseTo(await baseline(ADD_BASE("", ""), "Body"), 3);
    expect(diagnostics.find(item => item.code === "beamer-template-addition-unsupported")?.message).toContain("\\begin{tikzpicture}");
    expect(diagnostics.some(item => item.code === "beamer-template-unsupported")).toBe(false);
  });

  it("adds to the empty stock headline and footline", async () => {
    const empty = (extra: string) => ADD_BASE("", extra).replace(/\\setbeamertemplate\{headline\}\{%[\s\S]*?\n\}\n/u, "");
    const base = await baseline(empty(""), "Body");
    expect(await baseline(empty(String.raw`\addtobeamertemplate{headline}{\vskip 50pt}{}`), "Body")).toBeCloseTo(base + 50, 3);
    const footer = await layoutOf(empty(String.raw`\addtobeamertemplate{footline}{}{\begin{beamercolorbox}[wd=\paperwidth,ht=20pt]{headline}\end{beamercolorbox}}`));
    expect(footer.diagnostics.filter(item => item.code?.startsWith("beamer-template"))).toEqual([]);
  });

  it("reports a headline changed between frames and material added to a stock template drawn natively", async () => {
    const between = ADD_BASE("", "") .replace("\\end{document}", "\\addtobeamertemplate{headline}{}{\\vskip 10pt}\n\\begin{frame}Two\\end{frame}\n\\end{document}");
    expect((await layoutOf(between)).diagnostics.some(item => item.code === "beamer-template-between-frames")).toBe(true);
    const stock = String.raw`\documentclass{beamer}
\useoutertheme{infolines}
\addtobeamertemplate{headline}{}{\vskip 10pt}
\begin{document}
\begin{frame}Body\end{frame}
\end{document}
`;
    expect((await layoutOf(stock)).diagnostics.some(item => item.code === "beamer-template-addition-unsupported")).toBe(true);
  });
});
