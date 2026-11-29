/**
 * Build one batched TeX document holding N oracle cases, one picture per
 * page. See README.md for the probe techniques and their manual sections.
 *
 * Licence rule (design/pgfplots.md section 2): everything here uses
 * documented pgfplots keys/macros (`\pgfplotsextra`, `\pgfkeysvalueof`,
 * `xticklabel`, `\tick`, `\ticknum`, `\axisdefaultticklabel`, `title style`,
 * `legend style`, `current axis`, `rel axis cs`, `axis cs`) plus PGF/TikZ,
 * which is LPPL and readable. Nothing reads or dumps pgfplots internals.
 */
import { pgfplotsOracleLuaSource } from "./lua-trace.js";

export type OracleEngine = "lualatex" | "pdflatex";

/** Probe kinds. Each modifies (or reads) the document in one specific way. */
export const PROBE_KINDS = ["limits", "map", "axisAnchors", "ticks", "descriptions", "pictureBox"] as const;
export type ProbeKind = (typeof PROBE_KINDS)[number];

export interface CaseVariant {
  /** Probe kinds enabled for this page. */
  probes: readonly ProbeKind[];
  /** LuaTeX page walk for text boxes (LuaLaTeX only). */
  textboxTrace: boolean;
}

export const FULL_VARIANT: CaseVariant = { probes: PROBE_KINDS, textboxTrace: true };
export const BARE_VARIANT: CaseVariant = { probes: [], textboxTrace: false };

export interface BatchCase {
  /** Unique id within the batch; letters, digits and dashes. */
  id: string;
  /** Fixture body: one `tikzpicture` environment (see README). */
  body: string;
  variant: CaseVariant;
}

/** Anchors of the axis node, as listed in the manual's alignment section (pgfplots.reference.alignment.tex). */
export const AXIS_ANCHORS = [
  "center", "north", "south", "east", "west", "north east", "north west", "south east", "south west",
  "outer center", "outer north", "outer south", "outer east", "outer west",
  "outer north east", "outer north west", "outer south east", "outer south west",
  "above north", "above north east", "right of north east", "right of east", "right of south east",
  "below south east", "below south", "below south west", "left of south west", "left of west",
  "left of north west", "above north west",
  "origin", "above origin", "right of origin", "below origin", "left of origin",
] as const;

/** Standard TikZ node anchors read from named description and tick-label nodes. */
export const NODE_ANCHORS = [
  "center", "north", "south", "east", "west", "north east", "north west", "south east", "south west",
  "base", "base west", "base east", "mid",
] as const;

export const DESCRIPTION_KINDS = ["title", "xlabel", "ylabel", "legend"] as const;
export type DescriptionKind = (typeof DESCRIPTION_KINDS)[number];

/** Fixed preamble shared by all oracle documents (README: "Fixture format"). */
export const ORACLE_PREAMBLE = String.raw`\documentclass{article}
\usepackage{pgfplots}
\pgfplotsset{compat=1.18}
\pagestyle{empty}`;

const AXIS_BEGIN = /\\begin\{(axis|semilogxaxis|semilogyaxis|loglogaxis)\}/gu;

function instrumentation(engine: OracleEngine): string {
  const anchorList = (anchors: readonly string[]) => anchors.join(",");
  const lua = engine === "lualatex";
  return String.raw`\makeatletter
% ---- pgfplots oracle instrumentation (scripts/pgfplots-oracle) ----
\newwrite\pgfplotsoracle@out
\immediate\openout\pgfplotsoracle@out=\jobname-probe.tsv
\def\pgfplotsoracle@case{none}
\def\pgfplotsoracle@rec#1{\immediate\write\pgfplotsoracle@out{\pgfplotsoracle@case\string|#1}}
\pgfplotsoracle@rec{VERSION|pgf=\pgfversion|pgfplots=\pgfplotsversion|engine=${engine}}
\newif\ifpgfplotsoracle@limits \newif\ifpgfplotsoracle@map \newif\ifpgfplotsoracle@axisAnchors
\newif\ifpgfplotsoracle@ticks \newif\ifpgfplotsoracle@descriptions \newif\ifpgfplotsoracle@pictureBox
\newif\ifpgfplotsoracle@trace
% Read one anchor of a named node in picture (canvas) coordinates. Silent
% when the node or anchor does not exist.
\def\pgfplotsoracle@anchor#1#2#3{%
  \pgfutil@ifundefined{pgf@sh@ns@#2}{}{%
    \edef\pgfplotsoracle@shape{\csname pgf@sh@ns@#2\endcsname}%
    \pgfutil@ifundefined{pgf@anchor@\pgfplotsoracle@shape @#3}{%
      \pgfutil@ifundefined{pgf@anchor@generic@#3}{\pgfplotsoracle@rec{NOANCHOR|#1|#2|#3}}{\pgfplotsoracle@anchor@{#1}{#2}{#3}}}%
      {\pgfplotsoracle@anchor@{#1}{#2}{#3}}}}
\def\pgfplotsoracle@anchor@#1#2#3{\begingroup\pgftransformreset\pgfpointanchor{#2}{#3}%
  \pgfplotsoracle@rec{A|#1|#2|#3|\the\pgf@x|\the\pgf@y}\endgroup}
\def\pgfplotsoracle@anchors#1#2#3{\pgfutil@for\pgfplotsoracle@a:=#3\do{\pgfplotsoracle@anchor{#1}{#2}{\pgfplotsoracle@a}}}
\def\pgfplotsoracle@nodeanchors{${anchorList(NODE_ANCHORS)}}
\def\pgfplotsoracle@axisanchors{${anchorList(AXIS_ANCHORS)}}
% Tick probe: reports \tick and \ticknum from each tick label node.
% The tick scale label (scaled ticks) is typeset with the tick label style
% but outside the tick loop, where \ticknum is undefined; there it expands
% to "S" (behaviour log, harness notes; painting unchanged, disturbance.mts).
\def\ticknum{S}
\def\pgfplotsoracle@ticklist{}
% Harness version 4: run from the tick label node (TikZ execute at begin
% node in xticklabel style), so the label code itself (xticklabel, the
% log label of an axis with xmode=log) stays the document's. Not for the
% scale label, which shares the style but has no tick (\ticknum = S).
\def\pgfplotsoracle@S{S}
% Extra tick labels get the major tick label style too (styles append), so
% each extra-tick style sets a flag that silences the x (y) probe from then
% on; extra ticks are typeset after the major ones.
\def\pgfplotsoracle@one{1}
\def\pgfplotsoracle@tick#1#2{%
  \edef\pgfplotsoracle@tn{\ticknum}%
  \expandafter\ifx\csname pgfplotsoracle@extra@#2\endcsname\pgfplotsoracle@one\else
  \ifx\pgfplotsoracle@tn\pgfplotsoracle@S\else
  \pgfplotsoracle@rec{TICK|#1|#2|\ticknum|\tick}%
  \xdef\pgfplotsoracle@ticklist{\pgfplotsoracle@ticklist,#2\ticknum}\fi\fi}
\def\pgfplotsoracle@readticks#1{\pgfutil@for\pgfplotsoracle@t:=\pgfplotsoracle@ticklist\do{%
  \ifx\pgfplotsoracle@t\pgfutil@empty\else
    \edef\pgfplotsoracle@tn{pgfplotsoracle-\pgfplotsoracle@case-#1-\pgfplotsoracle@t}%
    \pgfplotsoracle@anchors{tick}{\pgfplotsoracle@tn}{\pgfplotsoracle@nodeanchors}%
  \fi}}
% Injected immediately before \begin{axis}. #2/#3: the documented default
% label macro for x/y (\axisdefaultticklabel or \axisdefaultticklabellog),
% chosen from the environment name.
% #4/#5: the detected scale of x/y (linear or log), recorded for assembly.
% Extra ticks (extra x ticks) reuse \ticknum, so their probe reports under
% the letter xe/ye through the documented every extra x tick style.
\def\pgfplotsoracle@beforeaxis#1#2#3#4#5{%
  \gdef\pgfplotsoracle@ticklist{}%
  % The probe style refers to the current axis through this macro: a second
  % axis appends the same style again, so ids must not be baked into it.
  \gdef\pgfplotsoracle@axisid{#1}%
  \gdef\pgfplotsoracle@extra@x{0}\gdef\pgfplotsoracle@extra@y{0}%
  \pgfplotsoracle@rec{AXIS|#1}%
  \pgfplotsoracle@rec{MODE|#1|#4|#5}%
  \ifpgfplotsoracle@ticks
    \pgfplotsset{every axis/.append style={%
      xticklabel style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-x\ticknum,execute at begin node={\pgfplotsoracle@tick{\pgfplotsoracle@axisid}{x}}},
      yticklabel style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-y\ticknum,execute at begin node={\pgfplotsoracle@tick{\pgfplotsoracle@axisid}{y}}}},
      every extra x tick/.append style={/utils/exec={\gdef\pgfplotsoracle@extra@x{1}},%
      xticklabel style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-xe\ticknum,execute at begin node={\pgfplotsoracle@tick{\pgfplotsoracle@axisid}{xe}}}},
      every extra y tick/.append style={/utils/exec={\gdef\pgfplotsoracle@extra@y{1}},%
      yticklabel style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-ye\ticknum,execute at begin node={\pgfplotsoracle@tick{\pgfplotsoracle@axisid}{ye}}}}}%
  \fi
  \ifpgfplotsoracle@descriptions
    % every axis post (applied after the axis options): axis x line=middle
    % and similar options redefine every axis x label with .style, which
    % dropped a name appended earlier (harness version 4).
    \pgfplotsset{every axis post/.append style={%
      title style={name=pgfplotsoracle-\pgfplotsoracle@case-#1-title},
      xlabel style={name=pgfplotsoracle-\pgfplotsoracle@case-#1-xlabel},
      ylabel style={name=pgfplotsoracle-\pgfplotsoracle@case-#1-ylabel},
      legend style={name=pgfplotsoracle-\pgfplotsoracle@case-#1-legend,
        nodes={name=pgfplotsoracle-\pgfplotsoracle@case-#1-legend-\the\pgfmatrixcurrentrow-\the\pgfmatrixcurrentcolumn}}}}%
  \fi}
% Injected immediately before \end{axis}.
\def\pgfplotsoracle@inaxis#1{%
  \ifpgfplotsoracle@limits
    \pgfplotsextra{\pgfplotsoracle@rec{LIMITS|#1|\pgfkeysvalueof{/pgfplots/xmin}|\pgfkeysvalueof{/pgfplots/xmax}|\pgfkeysvalueof{/pgfplots/ymin}|\pgfkeysvalueof{/pgfplots/ymax}}}%
  \fi
  \ifpgfplotsoracle@map
    \coordinate[overlay] (pgfplotsoracle-\pgfplotsoracle@case-#1-r00) at (rel axis cs:0,0);
    \coordinate[overlay] (pgfplotsoracle-\pgfplotsoracle@case-#1-r10) at (rel axis cs:1,0);
    \coordinate[overlay] (pgfplotsoracle-\pgfplotsoracle@case-#1-r01) at (rel axis cs:0,1);
    \coordinate[overlay] (pgfplotsoracle-\pgfplotsoracle@case-#1-r11) at (rel axis cs:1,1);
    \coordinate[overlay] (pgfplotsoracle-\pgfplotsoracle@case-#1-d00) at (axis cs:\pgfkeysvalueof{/pgfplots/xmin},\pgfkeysvalueof{/pgfplots/ymin});
    \coordinate[overlay] (pgfplotsoracle-\pgfplotsoracle@case-#1-d10) at (axis cs:\pgfkeysvalueof{/pgfplots/xmax},\pgfkeysvalueof{/pgfplots/ymin});
    \coordinate[overlay] (pgfplotsoracle-\pgfplotsoracle@case-#1-d01) at (axis cs:\pgfkeysvalueof{/pgfplots/xmin},\pgfkeysvalueof{/pgfplots/ymax});
    \pgfplotsextra{\pgfplotsoracle@rec{MAPDATA|#1|\pgfkeysvalueof{/pgfplots/xmin}|\pgfkeysvalueof{/pgfplots/xmax}|\pgfkeysvalueof{/pgfplots/ymin}|\pgfkeysvalueof{/pgfplots/ymax}}}%
  \fi}
% Injected immediately after \end{axis}.
\def\pgfplotsoracle@afteraxis#1{%
  \ifpgfplotsoracle@axisAnchors\pgfplotsoracle@anchors{axis}{current axis}{\pgfplotsoracle@axisanchors}\fi
  \ifpgfplotsoracle@map
    \pgfutil@for\pgfplotsoracle@m:={r00,r10,r01,r11,d00,d10,d01}\do{%
      \edef\pgfplotsoracle@n{pgfplotsoracle-\pgfplotsoracle@case-#1-\pgfplotsoracle@m}%
      \pgfplotsoracle@anchor{map}{\pgfplotsoracle@n}{center}}%
  \fi
  \ifpgfplotsoracle@ticks\pgfplotsoracle@readticks{#1}\fi
  \ifpgfplotsoracle@descriptions
    \pgfplotsoracle@anchors{desc}{pgfplotsoracle-\pgfplotsoracle@case-#1-title}{\pgfplotsoracle@nodeanchors}%
    \pgfplotsoracle@anchors{desc}{pgfplotsoracle-\pgfplotsoracle@case-#1-xlabel}{\pgfplotsoracle@nodeanchors}%
    \pgfplotsoracle@anchors{desc}{pgfplotsoracle-\pgfplotsoracle@case-#1-ylabel}{\pgfplotsoracle@nodeanchors}%
    \pgfplotsoracle@anchors{desc}{pgfplotsoracle-\pgfplotsoracle@case-#1-legend}{\pgfplotsoracle@nodeanchors}%
    \pgfplotsoracle@legendcells{#1}%
  \fi}
% Legend entry nodes (harness v3): the legend matrix' text nodes are named
% <legend>-<row>-<column> through the documented legend style's nodes={...}
% (\pgfmatrixcurrentrow/-column are PGF's, LPPL); read rows/columns 1..16.
\def\pgfplotsoracle@legendcells#1{%
  \pgfutil@for\pgfplotsoracle@lr:={1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16}\do{%
    \pgfutil@for\pgfplotsoracle@lc:={1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16}\do{%
      \edef\pgfplotsoracle@ln{pgfplotsoracle-\pgfplotsoracle@case-#1-legend-\pgfplotsoracle@lr-\pgfplotsoracle@lc}%
      \pgfutil@ifundefined{pgf@sh@ns@\pgfplotsoracle@ln}{}{\pgfplotsoracle@anchors{desc}{\pgfplotsoracle@ln}{\pgfplotsoracle@nodeanchors}}}}}
% Injected immediately before \end{tikzpicture}: read-only.
\def\pgfplotsoracle@endpicture{%
  \ifpgfplotsoracle@pictureBox
    \pgfplotsoracle@anchor{bbox}{current bounding box}{south west}%
    \pgfplotsoracle@anchor{bbox}{current bounding box}{north east}%
  \fi}
% One page per case: the page is exactly the picture box.
\newsavebox\pgfplotsoracle@box
\hoffset=-1in \voffset=-1in
\newenvironment{pgfplotsoraclecase}[2]{%
  \gdef\pgfplotsoracle@case{#1}%
  \pgfplotsoracle@limitsfalse\pgfplotsoracle@mapfalse\pgfplotsoracle@axisAnchorsfalse
  \pgfplotsoracle@ticksfalse\pgfplotsoracle@descriptionsfalse\pgfplotsoracle@pictureBoxfalse
  \pgfplotsoracle@tracefalse
  \pgfutil@for\pgfplotsoracle@f:={#2}\do{\ifx\pgfplotsoracle@f\pgfutil@empty\else\csname pgfplotsoracle@\pgfplotsoracle@f true\endcsname\fi}%
  ${lua ? String.raw`\ifpgfplotsoracle@trace\directlua{pgfplotsoracle.enabled=true}\else\directlua{pgfplotsoracle.enabled=false}\fi` : ""}%
  \begin{lrbox}{\pgfplotsoracle@box}}{%
  \end{lrbox}%
  ${lua ? String.raw`\pagewidth` : String.raw`\pdfpagewidth`}=\wd\pgfplotsoracle@box
  ${lua ? String.raw`\pageheight` : String.raw`\pdfpageheight`}=\dimexpr\ht\pgfplotsoracle@box+\dp\pgfplotsoracle@box\relax
  \pgfplotsoracle@rec{PAGE|\the\wd\pgfplotsoracle@box|\the\ht\pgfplotsoracle@box|\the\dp\pgfplotsoracle@box}%
  \shipout\hbox{\box\pgfplotsoracle@box}%
  ${lua ? String.raw`\directlua{pgfplotsoracle.enabled=false}` : ""}}
${lua ? String.raw`\directlua{dofile("pgfplots-oracle-trace.lua")}
% String-backed literal with the identical payload, so the page walk can read
% transforms (see lua-trace.ts).
\let\pgfplotsoracle@invoke\pgfsys@invoke
\def\pgfsys@invoke#1{\ifpgfplotsoracle@trace\directlua{pgfplotsoracle.literal("\luaescapestring{#1}")}\else\pgfplotsoracle@invoke{#1}\fi}
\let\pgfplotsoracle@hbox\pgfsys@hbox
\def\pgfsys@hbox#1{\ifpgfplotsoracle@trace\directlua{pgfplotsoracle.tagbox(\number#1)}\fi\pgfplotsoracle@hbox#1}` : ""}
\makeatother`;
}

/** The `[...]` option text right after `\begin{axis}`, braces respected. */
function axisOptions(body: string, start: number): string {
  let i = start;
  while (i < body.length && /\s/u.test(body[i] ?? "")) i += 1;
  if (body[i] !== "[") return "";
  let depth = 0;
  for (let j = i + 1; j < body.length; j += 1) {
    const c = body[j];
    if (c === "{") depth += 1;
    else if (c === "}") depth -= 1;
    else if (c === "]" && depth === 0) return body.slice(i + 1, j);
  }
  return "";
}

/**
 * Insert the probe hooks into a fixture body. Hooks are no-ops for probe
 * kinds the page does not enable, so every variant shares one injected
 * source and differs only in the page's flag list.
 */
export function injectProbes(body: string): string {
  // Axes and group plot cells share the ids a1, a2, … in document order.
  const groups = findGroupPlots(body);
  const cellsBefore = (offset: number) => groups.filter((group) => group.from < offset).reduce((n, group) => n + group.cells.length, 0);
  let axisIndex = 0;
  const ids: string[] = [];
  const axisBegins: number[] = [];
  // Symbolic axes reject the numeric `axis cs` of the map probe (TeX error): the
  // map/rect probes are switched off there, in a group (Tier 1 loses them).
  const symbolic: boolean[] = [];
  let result = body.replace(AXIS_BEGIN, (match, environment: string, offset: number) => {
    axisIndex += 1;
    const id = `a${axisIndex + cellsBefore(offset)}`;
    ids.push(id);
    axisBegins.push(offset);
    // Log mode from the environment name, a literal `xmode=log` in the
    // environment's own options, or one in an `every axis` style defined in
    // the body before this axis.
    // A mode set through a macro or an outside file is not detected
    // (README: limitations).
    const options = axisOptions(body, offset + match.length);
    const before = body.slice(0, offset);
    symbolic.push(/\bsymbolic [xy] coords\s*=/u.test(options));
    const label = (log: boolean) => (log ? "\\axisdefaultticklabellog" : "\\axisdefaultticklabel");
    const lastMode = (text: string, letter: string): string | undefined => [...text.matchAll(new RegExp(`\\b${letter}mode\\s*=\\s*(log|normal|linear)\\b`, "gu"))].at(-1)?.[1];
    // Every environment sets its modes at its start, so only `every axis`
    // style definitions before it can change them (behaviour Q1).
    const styleText = [...before.matchAll(/every axis\/\.(?:append )?style\s*=\s*\{([^{}]*)\}/gu)].map((m) => m[1] ?? "").join(",");
    const isLog = (letter: string, envLog: boolean): boolean => {
      const own = lastMode(options, letter);
      if (own !== undefined) return own === "log";
      const styled = lastMode(styleText, letter);
      if (styled !== undefined) return styled === "log";
      return envLog;
    };
    const xlog = isLog("x", environment === "semilogxaxis" || environment === "loglogaxis");
    const ylog = isLog("y", environment === "semilogyaxis" || environment === "loglogaxis");
    const mode = (log: boolean) => (log ? "log" : "linear");
    return `\\pgfplotsoraclebeforeaxis{${id}}{${label(xlog)}}{${label(ylog)}}{${mode(xlog)}}{${mode(ylog)}}${match}`;
  });
  let endIndex = 0;
  result = result.replace(/\\end\{(axis|semilogxaxis|semilogyaxis|loglogaxis)\}/gu, (match) => {
    const id = ids[endIndex] ?? `a${endIndex + 1}`;
    const noMap = symbolic[endIndex] === true;
    endIndex += 1;
    return noMap
      ? `{\\csname pgfplotsoracle@mapfalse\\endcsname\\pgfplotsoracleinaxis{${id}}}${match}{\\csname pgfplotsoracle@mapfalse\\endcsname\\pgfplotsoracleafteraxis{${id}}}`
      : `\\pgfplotsoracleinaxis{${id}}${match}\\pgfplotsoracleafteraxis{${id}}`;
  });
  if (endIndex !== axisIndex) throw new Error(`Unbalanced axis environments (${axisIndex} begin, ${endIndex} end).`);
  // Group plots last: their text holds no axis environment, so the axis replacement left it unchanged.
  let groupIndex = 0;
  result = result.replace(GROUP_PLOT, (match: string) => {
    const group = groups[groupIndex];
    groupIndex += 1;
    if (!group) return match;
    const firstId = 1 + axisBegins.filter((from) => from < group.from).length + groups.slice(0, groupIndex - 1).reduce((n, g) => n + g.cells.length, 0);
    return instrumentGroup(match, group, firstId);
  });
  const ends = result.match(/\\end\{tikzpicture\}/gu)?.length ?? 0;
  if (ends !== 1) throw new Error(`A fixture body must contain exactly one tikzpicture (found ${ends}).`);
  return result.replace(/\\end\{tikzpicture\}/u, "\\pgfplotsoracleendpicture\\end{tikzpicture}");
}

const GROUP_PLOT = /\\begin\{groupplot\}[\s\S]*?\\end\{groupplot\}/gu;
const NEXT_GROUP_PLOT = /\\nextgroupplot(?![A-Za-z@])/gu;

/** A `groupplot` of a fixture body: its text range, the text of its options, and its cells (capped at the group size). */
type GroupPlotText = { from: number; to: number; options: string; cells: Array<{ at: number; optionsEnd: number; options: string }>; name: string; columns: number };

function findGroupPlots(body: string): GroupPlotText[] {
  const groups: GroupPlotText[] = [];
  for (const match of body.matchAll(GROUP_PLOT)) {
    const from = match.index;
    const text = match[0];
    const options = axisOptions(text, "\\begin{groupplot}".length);
    const size = /group size\s*=\s*\{?\s*(\d+)\s*by\s*(\d+)/u.exec(options);
    const columns = size ? Number(size[1]) : Number(/\bcolumns\s*=\s*\{?(\d+)/u.exec(options)?.[1] ?? 1);
    const rows = size ? Number(size[2]) : Number(/\brows\s*=\s*\{?(\d+)/u.exec(options)?.[1] ?? 1);
    const name = /group name\s*=\s*\{?([^,}\]]+?)\}?\s*(?:[,}\]]|$)/u.exec(options)?.[1]?.trim() ?? "group";
    const cells: GroupPlotText["cells"] = [];
    for (const next of text.matchAll(NEXT_GROUP_PLOT)) {
      const at = next.index;
      const cellOptions = axisOptions(text, at + next[0].length);
      let optionsEnd = at + next[0].length;
      if (/^\s*\[/u.test(text.slice(optionsEnd))) optionsEnd = text.indexOf("[", optionsEnd) + cellOptions.length + 2;
      cells.push({ at, optionsEnd, options: cellOptions });
    }
    groups.push({ from, to: from + text.length, options, cells: cells.slice(0, Math.max(1, columns * rows)), name, columns: Math.max(1, columns) });
  }
  return groups;
}

/**
 * The probes of a group plot (behaviour AD): the probe styles before the
 * group (node names follow the current cell's id, set at the start of each
 * cell body); the in-axis probes at the end of each cell body (before the
 * next `\nextgroupplot`, or `\end{groupplot}`); after the group, the anchors
 * of each cell's documented node `<group name> c<i>r<j>`. Cells beyond the
 * group size are not axes in TeX (their `\nextgroupplot` is ignored) and
 * get no probe.
 */
function instrumentGroup(text: string, group: GroupPlotText, firstId: number): string {
  let out = "";
  let cursor = 0;
  const lastMode = (options: string, letter: string): string | undefined => [...options.matchAll(new RegExp(`\\b${letter}mode\\s*=\\s*(log|normal|linear)\\b`, "gu"))].at(-1)?.[1];
  const symbolicCells = group.cells.map((cell) => /\bsymbolic [xy] coords\s*=/u.test(`${group.options},${cell.options}`));
  // As for an axis: a symbolic cell rejects the numeric map probe, so it is switched off there, in a group.
  const inaxis = (index: number) => (symbolicCells[index] ? `{\\csname pgfplotsoracle@mapfalse\\endcsname\\pgfplotsoracleinaxis{a${firstId + index}}}` : `\\pgfplotsoracleinaxis{a${firstId + index}}`);
  group.cells.forEach((cell, index) => {
    const id = `a${firstId + index}`;
    const before = text.slice(cursor, cell.at);
    out += index === 0 ? before : `${before}${inaxis(index - 1)}`;
    const mode = (letter: string) => ((lastMode(cell.options, letter) ?? lastMode(group.options, letter)) === "log" ? "log" : "linear");
    const symbolic = symbolicCells[index] === true;
    out += `${text.slice(cell.at, cell.optionsEnd)}\\pgfplotsoraclecell{${id}}{${mode("x")}}{${mode("y")}}{${symbolic ? 1 : 0}}`;
    cursor = cell.optionsEnd;
  });
  const end = text.lastIndexOf("\\end{groupplot}");
  out += `${text.slice(cursor, end)}${group.cells.length > 0 ? inaxis(group.cells.length - 1) : ""}${text.slice(end)}`;
  const after = group.cells.map((_, index) => {
    const column = (index % group.columns) + 1;
    const row = Math.floor(index / group.columns) + 1;
    return `\\pgfplotsoracleaftercell{a${firstId + index}}{${group.name} c${column}r${row}}`;
  }).join("");
  return `\\pgfplotsoraclebeforegroup${out}${after}`;
}

/** Hook names usable without \makeatletter in the document body. */
const BODY_ALIASES = String.raw`\makeatletter
\let\pgfplotsoraclebeforeaxis\pgfplotsoracle@beforeaxis
\let\pgfplotsoracleinaxis\pgfplotsoracle@inaxis
\let\pgfplotsoracleafteraxis\pgfplotsoracle@afteraxis
\let\pgfplotsoracleendpicture\pgfplotsoracle@endpicture
\makeatother`;

/**
 * Group plot probes (groupplots): only in documents with a `groupplot`, so
 * the cache keys of other cases do not change. Ticks are listed per cell (the
 * cells are read after the whole group); description and tick label names
 * follow `\pgfplotsoracle@axisid`, which each cell body sets.
 */
const GROUP_INSTRUMENTATION = String.raw`\makeatletter
\def\pgfplotsoracle@tickgroup#1#2{%
  \edef\pgfplotsoracle@tn{\ticknum}%
  \expandafter\ifx\csname pgfplotsoracle@extra@#2\endcsname\pgfplotsoracle@one\else
  \ifx\pgfplotsoracle@tn\pgfplotsoracle@S\else
  \pgfplotsoracle@rec{TICK|#1|#2|\ticknum|\tick}%
  \expandafter\xdef\csname pgfplotsoracle@ticklist@#1\endcsname{\csname pgfplotsoracle@ticklist@#1\endcsname,#2\ticknum}\fi\fi}
\def\pgfplotsoraclebeforegroup{%
  \let\pgfplotsoracle@tick\pgfplotsoracle@tickgroup
  \ifpgfplotsoracle@ticks
    \pgfplotsset{every axis/.append style={%
      xticklabel style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-x\ticknum,execute at begin node={\pgfplotsoracle@tick{\pgfplotsoracle@axisid}{x}}},
      yticklabel style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-y\ticknum,execute at begin node={\pgfplotsoracle@tick{\pgfplotsoracle@axisid}{y}}}},
      every extra x tick/.append style={/utils/exec={\gdef\pgfplotsoracle@extra@x{1}},%
      xticklabel style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-xe\ticknum,execute at begin node={\pgfplotsoracle@tick{\pgfplotsoracle@axisid}{xe}}}},
      every extra y tick/.append style={/utils/exec={\gdef\pgfplotsoracle@extra@y{1}},%
      yticklabel style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-ye\ticknum,execute at begin node={\pgfplotsoracle@tick{\pgfplotsoracle@axisid}{ye}}}}}%
  \fi
  \ifpgfplotsoracle@descriptions
    \pgfplotsset{every axis post/.append style={%
      title style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-title},
      xlabel style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-xlabel},
      ylabel style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-ylabel},
      legend style={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-legend,
        nodes={name=pgfplotsoracle-\pgfplotsoracle@case-\pgfplotsoracle@axisid-legend-\the\pgfmatrixcurrentrow-\the\pgfmatrixcurrentcolumn}}}}%
  \fi}
% At the start of a cell body: #1 id, #2/#3 the detected x/y scale, #4 1 on a symbolic cell (no map probe).
\def\pgfplotsoraclecell#1#2#3#4{%
  \gdef\pgfplotsoracle@axisid{#1}%
  \gdef\pgfplotsoracle@extra@x{0}\gdef\pgfplotsoracle@extra@y{0}%
  \expandafter\gdef\csname pgfplotsoracle@ticklist@#1\endcsname{}%
  \expandafter\gdef\csname pgfplotsoracle@nomap@#1\endcsname{#4}%
  \pgfplotsoracle@rec{AXIS|#1}%
  \pgfplotsoracle@rec{MODE|#1|#2|#3}}
% After the group: the cell's node in place of current axis.
\def\pgfplotsoracleaftercell#1#2{{%
  \pgfplotsoracle@rec{AXIS|#1}%
  \expandafter\ifx\csname pgfplotsoracle@nomap@#1\endcsname\pgfplotsoracle@one\pgfplotsoracle@mapfalse\fi
  \ifpgfplotsoracle@axisAnchors\pgfplotsoracle@anchors{axis}{#2}{\pgfplotsoracle@axisanchors}\fi
  \ifpgfplotsoracle@map
    \pgfutil@for\pgfplotsoracle@m:={r00,r10,r01,r11,d00,d10,d01}\do{%
      \edef\pgfplotsoracle@n{pgfplotsoracle-\pgfplotsoracle@case-#1-\pgfplotsoracle@m}%
      \pgfplotsoracle@anchor{map}{\pgfplotsoracle@n}{center}}%
  \fi
  \ifpgfplotsoracle@ticks\expandafter\let\expandafter\pgfplotsoracle@ticklist\csname pgfplotsoracle@ticklist@#1\endcsname\pgfplotsoracle@readticks{#1}\fi
  \ifpgfplotsoracle@descriptions
    \pgfplotsoracle@anchors{desc}{pgfplotsoracle-\pgfplotsoracle@case-#1-title}{\pgfplotsoracle@nodeanchors}%
    \pgfplotsoracle@anchors{desc}{pgfplotsoracle-\pgfplotsoracle@case-#1-xlabel}{\pgfplotsoracle@nodeanchors}%
    \pgfplotsoracle@anchors{desc}{pgfplotsoracle-\pgfplotsoracle@case-#1-ylabel}{\pgfplotsoracle@nodeanchors}%
    \pgfplotsoracle@anchors{desc}{pgfplotsoracle-\pgfplotsoracle@case-#1-legend}{\pgfplotsoracle@nodeanchors}%
    \pgfplotsoracle@legendcells{#1}%
  \fi}}
\makeatother`;

function flagList(variant: CaseVariant, engine: OracleEngine): string {
  const flags: string[] = [...variant.probes];
  if (variant.textboxTrace && engine === "lualatex") flags.push("trace");
  return flags.join(",");
}

/**
 * `extraPreamble` goes after the fixed preamble; the noise-floor run uses it
 * to give both engines the same (TFM) text fonts.
 */
export function buildBatchDocument(cases: readonly BatchCase[], engine: OracleEngine, extraPreamble = ""): string {
  for (const entry of cases) {
    if (!/^[A-Za-z0-9-]+$/u.test(entry.id)) throw new Error(`Invalid case id ${entry.id}`);
  }
  const pages = cases.map((entry) => String.raw`\begin{pgfplotsoraclecase}{${entry.id}}{${flagList(entry.variant, engine)}}%
${injectProbes(entry.body.trim())}%
\end{pgfplotsoraclecase}`);
  // A group plot needs the library and its probes; other documents stay as they were (cache keys).
  const groups = cases.some((entry) => /\\begin\{groupplot\}/u.test(entry.body));
  return `${ORACLE_PREAMBLE}${groups ? "\n\\usepgfplotslibrary{groupplots}" : ""}
${extraPreamble}
${instrumentation(engine)}
${BODY_ALIASES}${groups ? `\n${GROUP_INSTRUMENTATION}` : ""}
\\begin{document}
${pages.join("\n")}
\\end{document}
`;
}

/** A plain, uninstrumented document for one fixture (for manual inspection). */
export function buildStandaloneDocument(body: string): string {
  return `${ORACLE_PREAMBLE}
\\begin{document}
${body.trim()}
\\end{document}
`;
}

export { pgfplotsOracleLuaSource };
