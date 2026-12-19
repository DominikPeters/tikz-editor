// One-frame beamerposter documents with generated local themes, `\input`
// files and the template vocabulary (design/beamerposter-fuzzing.md).
// A case is a plan (plain data, saved in the fixture) and the documents
// `materializePosterPlan` writes from it. Metamorphic relations change the
// plan or the materialization options and expect the same rendering.
import { generateBroadBeamerCases } from "./beamer-fuzz-broad.mjs";
import { imageProduction } from "./beamer-fuzz-images.mjs";

export const POSTER_GENERATOR_VERSION = 2;
// Ordered by what the corpus comparison found most: headline fallbacks first.
export const POSTER_FAMILIES = [
  "poster-rejected-headline", "poster-local-theme", "poster-indirect-load", "poster-block-families",
  "poster-mode-noise", "poster-input-block", "poster-headline-logo", "poster-colorbox-body",
  "poster-separator-columns", "poster-nested-color", "poster-stock-theme", "poster-plots",
];
export const POSTER_AXES = {
  size: ["a0", "a1", "a3", "custom"],
  orientation: ["portrait", "landscape"],
  scale: ["1.0", "1.2", "1.4"],
  classSize: [10, 11, 12, 14, 17],
  theme: ["default", "Berlin", "Madrid", "local"],
};
// Template commands outside the interpreter's vocabulary, as the corpus has them.
export const REJECTED_HEADLINE_FORMS = ["hskip", "tikzpicture", "parbox", "vbox", "ifundefined"];
const CUSTOM_SIZES = [[84.1, 118.9], [100, 70], [60, 90]];
// Broad families without overlays: their frame body is a block body here.
const BODY_FAMILIES = ["alignment", "mixed-center", "mixed-alignment", "alignment-environment", "picture-in-list",
  "overlapping-shapes", "picture-transforms", "scoped-alignment", "multi-picture", "math-prose", "column-alignment", "column-picture"];
const TITLES = ["Methods", "Results", "Background", "Outlook", "Data", "Proofs", "Summary", "Contact"];
const NEEDS_LOCAL = new Set(["poster-rejected-headline", "poster-local-theme", "poster-indirect-load", "poster-block-families",
  "poster-mode-noise", "poster-headline-logo", "poster-nested-color"]);

function rng(seed) {
  let state = seed >>> 0;
  return n => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) % n;
  };
}

/** Each value once (in a seeded rotation) before sampling, per axis. */
function cycler(values, random) {
  const start = random(values.length);
  let used = 0;
  return () => used < values.length ? values[(start + used++) % values.length] : values[random(values.length)];
}

/**
 * A pgfplots axis in a block: sized to the column (`\\linewidth`) as posters
 * do, or fixed; an expression (sometimes with a parenthesis pgfmath closes at
 * the end), coordinates or bars; labels, grid, legend; sometimes a captioned
 * figure.
 */
function plotBody(random) {
  const pick = values => values[random(values.length)];
  const options = [`width=${pick(["\\linewidth", ".9\\linewidth", ".7\\linewidth", "12cm"])}`];
  const height = pick(["", ".6\\linewidth", ".75\\linewidth", "9cm"]);
  if (height) options.push(`height=${height}`);
  if (random(2) === 0) options.push("xlabel={$x$}");
  if (random(2) === 0) options.push("ylabel={Value}");
  if (random(3) === 0) options.push(pick(["grid=major", "ymajorgrids"]));
  const kind = pick(["expression", "expression", "coordinates", "bars", "unclosed"]);
  const plots = [];
  if (kind === "bars") {
    options.push("ybar", "symbolic x coords={A,B,C}", "xtick=data");
    plots.push(`\\addplot coordinates {(A,${1 + random(5)}) (B,${1 + random(5)}) (C,${1 + random(5)})};`);
  } else if (kind === "coordinates") {
    plots.push(`\\addplot coordinates {(0,${random(5)}) (1,${random(5)}) (2,${random(5)}) (3,${random(5)})};`);
  } else {
    const expression = kind === "unclosed" ? "abs(x^3 - x" : pick(["x^2", "x^3 - x", "exp(-x^2)", "sin(deg(x))"]);
    plots.push(`\\addplot[${pick(["blue", "red, dashed", "thick"])}, domain=-2:2, samples=${pick([11, 25])}] {${expression}};`);
    if (random(3) === 0) plots.push("\\addlegendentry{Model}");
  }
  const axis = `\\begin{tikzpicture}\\begin{axis}[${options.join(", ")}]${plots.join("")}\\end{axis}\\end{tikzpicture}`;
  const text = random(2) === 0
    ? `Alpha plots it.\\begin{figure}${axis}\\caption{Omega result.}\\end{figure}`
    : `Alpha plots it.\\begin{center}${axis}\\end{center}`;
  return { kind: "plot", text, witnesses: ["Alpha"] };
}

function blockBody(seed, random, plot = false) {
  if (plot) return plotBody(random);
  const roll = random(12);
  if (roll >= 10) return plotBody(random);
  if (roll < 6) {
    const family = BODY_FAMILIES[random(BODY_FAMILIES.length)];
    const [generated] = generateBroadBeamerCases({ seed, cases: 1, families: [family] });
    const body = /\\begin\{frame\}([\s\S]*)\\end\{frame\}/u.exec(generated.source)?.[1];
    if (!body) throw new Error(`No frame body in broad family ${family}`);
    const { shape, width, height, transform } = generated.fixture.choices;
    const scale = transform === "scale=.8" ? .8 : 1;
    const paintSpanCm = scale * (shape === "circle" ? width : Math.min(width, height));
    return { kind: "broad", family, text: body, witnesses: generated.fixture.oracleText, paintSpanCm };
  }
  if (roll < 8) {
    const image = imageProduction(random);
    return { kind: "image", text: `Figure Alpha ${image.source} shows Omega.`, images: image.options.includes("draft") ? 0 : 1, witnesses: ["Figure"] };
  }
  if (roll < 9) return { kind: "math", text: String.raw`Alpha holds for every $n$:\[ \sum_{i=1}^{n} x_i \leq n^2 \]Omega follows.`, witnesses: ["Alpha", "Omega"] };
  return { kind: "list", text: String.raw`\begin{itemize}\item Alpha is listed.\item Omega closes it.\end{itemize}`, witnesses: ["Alpha", "Omega"] };
}

/** A plan per case; `materializePosterPlan` turns it into files. */
export function generatePosterPlans(options) {
  return [...iteratePosterPlans(options)];
}

function* iteratePosterPlans({ seed, cases, offset = 0 }) {
  if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(cases) || cases < 1) throw new Error("Require an integer seed and at least one poster case.");
  const random = rng(seed ^ 0x5eed9057);
  const pick = values => values[random(values.length)];
  const axes = Object.fromEntries(Object.entries(POSTER_AXES).map(([axis, values]) => [axis, cycler(values, random)]));
  const stockTheme = cycler(["default", "Berlin", "Madrid"], random);
  for (let i = 0; i < cases; i++) {
    const index = offset + i;
    const family = POSTER_FAMILIES[i < POSTER_FAMILIES.length ? i : random(POSTER_FAMILIES.length)];
    const size = axes.size(), orientation = axes.orientation(), scale = axes.scale(), classSize = axes.classSize();
    let theme = axes.theme();
    if (NEEDS_LOCAL.has(family)) theme = "local";
    else if (family === "poster-stock-theme") theme = stockTheme();
    const themeName = `fz${seed}x${index}`;
    const local = theme !== "local" ? null : {
      headline: {
        form: pick(["stack", "columns", "bar"]),
        rejected: family === "poster-rejected-headline" ? pick(REJECTED_HEADLINE_FORMS) : random(8) === 0 ? pick(REJECTED_HEADLINE_FORMS) : null,
        logo: family === "poster-headline-logo" || random(5) === 0,
      },
      footline: random(2) === 0,
      nestedColor: family === "poster-nested-color" || random(4) === 0,
      modes: family === "poster-mode-noise" || random(5) === 0,
      switchForm: random(2) === 0,
      indirectLoad: family === "poster-indirect-load" || random(8) === 0,
      blockTemplates: (() => {
        const chosen = {};
        // The family's first case each run has all three, later ones a random mix.
        const roll = family === "poster-block-families" ? (i < POSTER_FAMILIES.length ? 7 : 1 + random(7)) : random(3) === 0 ? 1 : 0;
        if (roll & 1) chosen.block = pick(["rule", "plain"]);
        if (roll & 2) chosen.alerted = pick(["rule", "plain"]);
        if (roll & 4) chosen.example = pick(["rule", "plain"]);
        return chosen;
      })(),
      // \fzbar is also defined in the main preamble before the load (overridden
      // by the theme) and \fzfoot after it (overriding the theme).
      defineBefore: random(2) === 0,
      defineAfter: random(2) === 0,
    };
    const count = 2 + random(3);
    const separators = family === "poster-separator-columns" ? "macro" : pick(["macro", "explicit", "none"]);
    let budget = 3 + random(3);
    const columns = Array.from({ length: count }, (_, column) => {
      const blocks = column === 0 || budget > 0 ? 1 + random(2) : 1;
      budget -= blocks;
      return Array.from({ length: blocks }, (_, b) => ({
        kind: family === "poster-block-families" ? ["block", "alertblock", "exampleblock"][(column + b) % 3] : pick(["block", "block", "alertblock", "exampleblock"]),
        title: TITLES[(column * 2 + b) % TITLES.length],
        body: blockBody((seed + index * 977 + column * 31 + b) >>> 0, random, family === "poster-plots" && b === 0),
      }));
    });
    const blockCount = columns.reduce((n, blocks) => n + blocks.length, 0);
    const inputAt = family === "poster-input-block" || random(6) === 0 ? random(blockCount) : null;
    yield {
      version: POSTER_GENERATOR_VERSION, seed, index, family, themeName,
      size, orientation, scale, classSize, theme, local,
      custom: size === "custom" ? pick(CUSTOM_SIZES) : null,
      mainModeNoise: family === "poster-mode-noise" ? true : random(6) === 0,
      columns, separators, align: pick(["t", "t", "T", "c"]), vfill: random(3) === 0,
      colorbox: family === "poster-colorbox-body" || random(5) === 0 ? { column: random(count), text: "Kappa sits in a colour box." } : null,
      inputBlock: inputAt,
      preambleInput: family === "poster-input-block" ? random(2) === 0 : random(8) === 0,
      logoAddto: family === "poster-headline-logo" && random(2) === 0 ? pick(["preamble", "body"]) : null,
    };
  }
}

const BLOCK_ROLES = { block: "block", alerted: "block alerted", example: "block example" };

function blockTemplates(family, style) {
  const role = BLOCK_ROLES[family];
  const rule = style === "rule" ? String.raw`
    \vskip-1ex
    \begin{beamercolorbox}[colsep=0.05ex]{block separator}\end{beamercolorbox}` : "";
  return String.raw`\setbeamertemplate{${role} begin}{
  \begin{beamercolorbox}[colsep*=0ex,dp=2ex,center]{block title}
    \vskip0pt
    \usebeamerfont{block title}\insertblocktitle${rule}
  \end{beamercolorbox}
  {\parskip0pt\par}
  \usebeamerfont{block body}
  \begin{beamercolorbox}[colsep*=0ex]{block body}
  \raggedright
  \setlength{\parskip}{1ex}
}
\setbeamertemplate{${role} end}{
  \end{beamercolorbox}
  \vskip3ex
}
`;
}

function rejectedPart(form) {
  switch (form) {
    case "hskip": return String.raw`\hskip 2cm`;
    case "tikzpicture": return String.raw`\begin{tikzpicture}\fill[fuzzsecond] (0,0) rectangle (3,1);\end{tikzpicture}`;
    case "parbox": return String.raw`\parbox{0.4\paperwidth}{\centering\insertinstitute}`;
    case "vbox": return String.raw`\vbox{\insertinstitute}`;
    case "ifundefined": return String.raw`\@ifundefined{fz@private}{\insertinstitute}{}`;
    default: throw new Error(`Unknown rejected headline form ${form}`);
  }
}

function headlineTemplate(headline) {
  const logo = headline.logo ? String.raw`\includegraphics[height=2.5cm]{fuzz-images/pattern.png}` : "";
  const rejected = headline.rejected ? `\n    ${rejectedPart(headline.rejected)}` : "";
  if (headline.form === "bar") {
    return String.raw`\setbeamertemplate{headline}{%
  \begin{beamercolorbox}[wd=\paperwidth,ht=5cm,dp=1cm]{headline}
    \hspace{1cm}{\usebeamerfont{headline title}\insertshorttitle}\hfill ${logo}${rejected}\hspace{1cm}
  \end{beamercolorbox}
  \fzbar
}
`;
  }
  if (headline.form === "columns") {
    return String.raw`\setbeamertemplate{headline}{%
  \begin{beamercolorbox}{headline}
    \begin{columns}
      \begin{column}{\paperwidth}
        \fzbar
        \centering
        \ifx \inserttitle \empty \else
        {\usebeamerfont{headline title}\inserttitle\\[0.5ex]}
        \fi
        \ifx \beamer@shortauthor \empty \else
        {\usebeamerfont{headline author}\insertauthor\\[1ex]}
        \fi${rejected}
        ${logo}
      \end{column}
    \end{columns}
    \vspace{2ex}
    \ifbeamercolorempty[bg]{headline rule}{}{
      \begin{beamercolorbox}[wd=\paperwidth,colsep=0.5ex]{headline rule}\end{beamercolorbox}
    }
  \end{beamercolorbox}
}
`;
  }
  return String.raw`\setbeamertemplate{headline}{%
  \begin{beamercolorbox}[wd=\paperwidth]{headline}
    \fzbar
    \centering
    {\usebeamerfont{headline title}\inserttitle\\[1ex]}
    {\usebeamerfont{headline author}\insertauthor\\[0.5ex]}${rejected}
    {\usebeamerfont{headline institute}\insertinstitute\par}
    ${logo}
    \fzbar
  \end{beamercolorbox}
}
`;
}

function posterOptions(plan, { customSize = false } = {}) {
  const custom = plan.custom ?? (customSize ? (plan.orientation === "portrait" ? [84.1, 118.9] : [118.9, 84.1]) : null);
  const size = custom ? `size=custom,width=${custom[0]},height=${custom[1]}` : `size=${plan.size}`;
  return `${size},orientation=${plan.orientation},scale=${plan.scale}`;
}

/**
 * The local theme's files. `modes` false leaves out every `\mode` (the
 * relation's reference); the plan's own value is the default.
 */
function themeFiles(plan, options) {
  const local = plan.local;
  const modes = options.modes ?? local.modes;
  const blocks = options.blockTemplates ?? local.blockTemplates;
  const files = {};
  const colors = String.raw`\definecolor{fzmain}{RGB}{${30 + plan.index % 5 * 30},60,${200 - plan.index % 4 * 25}}
\setbeamercolor{headline}{fg=white,bg=fzmain}
\setbeamercolor{headline rule}{bg=orange}
\setbeamercolor{footline}{fg=white,bg=fzmain}
\setbeamercolor{block title}{fg=fzmain,bg=white}
\setbeamercolor{block separator}{bg=fzmain}
\setbeamercolor{block body}{fg=black,bg=white}
\setbeamercolor{block title alerted}{fg=red!70!black,bg=white}
\setbeamercolor{block title example}{fg=green!40!black,bg=white}
\setbeamercolor{fzbox}{fg=white,bg=fzmain}
`;
  let declarations = "";
  if (local.indirectLoad) declarations += `\\RequirePackage[${posterOptions(plan, options)}]{beamerposter}\n`;
  if (local.nestedColor) {
    files[`beamercolortheme${plan.themeName}c.sty`] = colors;
    declarations += `\\usecolortheme{${plan.themeName}c}\n`;
  } else declarations += colors;
  declarations += String.raw`\setbeamerfont{headline title}{size=\Huge,series=\bfseries}
\setbeamerfont{headline author}{size=\Large}
\setbeamerfont{headline institute}{size=\large}
\setbeamerfont{block title}{size=\large,series=\bfseries}
\def\fzbar{\vskip 3ex}
\def\fzfoot{\vskip 0.5ex}
`;
  declarations += headlineTemplate(local.headline);
  if (local.footline) {
    declarations += String.raw`\setbeamertemplate{footline}{%
  \begin{beamercolorbox}[wd=\paperwidth,ht=2ex,dp=1ex]{footline}
    \fzfoot
    \hspace{1cm}\insertshorttitle\hfill\insertdate\hspace{1cm}
  \end{beamercolorbox}
}
`;
  }
  for (const [family, style] of Object.entries(blocks)) declarations += blockTemplates(family, style);
  let text = declarations;
  if (modes) {
    // Material for article mode only: none of it may take effect.
    const article = String.raw`\setbeamercolor{headline}{bg=green}
\def\fzbar{\vskip 20ex}
\setbeamertemplate{headline}{\vskip 9cm Article headline}
\setbeamerfont{block title}{size=\tiny}
`;
    text = local.switchForm
      ? `\\mode<presentation>\n${declarations}\\mode<article>\n${article}\\common\n`
      : `\\mode<presentation>{\n${declarations}}\n\\mode<article>{\n${article}}\n\\mode<all>\n`;
  }
  files[`beamertheme${plan.themeName}.sty`] = text;
  return files;
}

/**
 * The case's main source and its project files.
 * - `inlineTheme`: the theme file's text at its `\usetheme`, in `\makeatletter…\makeatother`.
 * - `modes`: false drops every `\mode` from the theme and the main preamble.
 * - `splitInput`: false keeps every block in the main file.
 * - `customSize`: an a0 poster as `size=custom` with A0's width and height.
 * - `blockTemplates`, `blockKind`: override the theme's block templates and every block's environment.
 */
export function materializePosterPlan(plan, options = {}) {
  const local = plan.local;
  const files = {};
  const modes = options.modes ?? true;
  // The title is drawn by a local theme's headline and Madrid's footline only.
  const witnesses = new Set(local || plan.theme === "Madrid" ? ["Probe"] : []);
  let images = 0;
  let theme = "";
  if (local) {
    const themed = themeFiles(plan, { ...options, modes: modes ? undefined : false });
    const name = `beamertheme${plan.themeName}.sty`;
    if (options.inlineTheme) {
      theme = `\\makeatletter\n${themed[name]}\\makeatother\n`;
      delete themed[name];
    } else theme = `\\usetheme{${plan.themeName}}\n`;
    Object.assign(files, themed);
    if (local.headline.logo) images += 1;
  } else if (plan.theme !== "default") theme = `\\usetheme{${plan.theme}}\n`;
  const preamble = [];
  preamble.push(`\\documentclass[final,${plan.classSize}pt]{beamer}`);
  preamble.push("\\usepackage{tikz}");
  if (plan.columns.some(blocks => blocks.some(block => block.body.kind === "plot"))) preamble.push("\\usepackage{pgfplots}", "\\pgfplotsset{compat=1.18}");
  // An indirect load stays in the theme's text, inlined or not.
  if (!local?.indirectLoad) preamble.push(`\\usepackage[${posterOptions(plan, options)}]{beamerposter}`);
  preamble.push("\\definecolor{fuzzpaint}{RGB}{255,0,255}", "\\definecolor{fuzzsecond}{RGB}{18,137,67}", "\\definecolor{fzmain}{RGB}{40,60,160}");
  preamble.push("\\setbeamercolor{fzbox}{fg=white,bg=fzmain}");
  preamble.push("\\graphicspath{{fuzz-images/}{fuzz-images/nested/}}");
  if (local?.defineBefore) preamble.push("\\def\\fzbar{\\vskip 8ex}");
  if (theme) preamble.push(theme.trimEnd());
  if (local?.defineAfter) preamble.push("\\def\\fzfoot{\\vskip 2ex}");
  preamble.push("\\setbeamertemplate{navigation symbols}{}");
  const count = plan.columns.length;
  const sep = plan.separators === "none" ? 0 : 0.025;
  const width = Math.floor((1 - (count + 1) * sep - (sep ? 0 : 0.06)) / count * 1000) / 1000;
  preamble.push("\\newlength{\\sepwidth}\\newlength{\\colwidth}");
  preamble.push(`\\setlength{\\sepwidth}{${sep || 0.02}\\paperwidth}\\setlength{\\colwidth}{${width}\\paperwidth}`);
  preamble.push("\\newcommand{\\separatorcolumn}{\\begin{column}{\\sepwidth}\\end{column}}");
  if (plan.mainModeNoise && modes) preamble.push("\\mode<article>{\\setlength{\\colwidth}{0.1\\paperwidth}\\setbeamertemplate{footline}{Article footline}}");
  if (plan.preambleInput) {
    const name = `${plan.themeName}-pre`;
    files[`${name}.tex`] = "\\setbeamerfont{block title}{series=\\bfseries}\n\\setbeamercolor{block title}{fg=fzmain}\n";
    preamble.push(`\\input{${name}}`);
  }
  if (plan.logoAddto === "preamble") preamble.push("\\addtobeamertemplate{headline}{}{\\vskip1ex\\centering\\includegraphics[height=2cm]{fuzz-images/pattern.png}\\par}");
  if (plan.logoAddto) images += 1;
  preamble.push("\\title{Probe Poster on Alpha}", "\\author{Ann Author \\and Bob Builder}", "\\institute{Fuzz Institute}", "\\date{November 2026}");

  const separator = plan.separators === "macro" ? "\\separatorcolumn" : plan.separators === "explicit" ? "\\begin{column}{\\sepwidth}\\end{column}" : "";
  const body = [];
  let blockIndex = 0;
  const kinds = new Set();
  for (const [column, blocks] of plan.columns.entries()) {
    if (separator) body.push(separator);
    body.push("\\begin{column}{\\colwidth}");
    for (const [b, block] of blocks.entries()) {
      if (b > 0 && plan.vfill) body.push("\\vfill");
      const kind = options.blockKind ?? block.kind;
      kinds.add(kind);
      witnesses.add(block.title);
      for (const witness of block.body.witnesses) witnesses.add(witness);
      images += block.body.images ?? 0;
      const text = `\\begin{${kind}}{${block.title}}\n${block.body.text}\n\\end{${kind}}`;
      if (blockIndex === plan.inputBlock && options.splitInput !== false) {
        const name = `${plan.themeName}-block`;
        files[`${name}.tex`] = `${text}\n`;
        body.push(`\\input{${name}}`);
      } else body.push(text);
      blockIndex += 1;
    }
    if (plan.colorbox?.column === column) {
      body.push(`\\begin{beamercolorbox}[wd=\\linewidth,sep=1ex]{fzbox}\n${plan.colorbox.text}\n\\end{beamercolorbox}`);
      witnesses.add("Kappa");
    }
    body.push("\\end{column}");
  }
  if (separator) body.push(separator);
  const addto = plan.logoAddto === "body" ? "\\addtobeamertemplate{headline}{}{\\vskip1ex\\centering\\includegraphics[height=2cm]{fuzz-images/pattern.png}\\par}\n" : "";
  const source = `${preamble.join("\n")}\n\\begin{document}\n${addto}\\begin{frame}[t]\n\\begin{columns}[${plan.align}]\n${body.join("\n")}\n\\end{columns}\n\\end{frame}\n\\end{document}\n`;
  const all = [source, ...Object.values(files)].join("\n");
  const paint = [["fuzzpaint", "#ff00ff"], ["fuzzsecond", "#128943"]]
    .filter(([name]) => new RegExp(`\\[(?:fill=)?${name}\\]|fill=${name}`, "u").test(all)).map(([, color]) => color);
  return { source, files, images, paint, witnesses: [...witnesses], blockKinds: [...kinds] };
}

// A 0.32cm mark on landscape A0 spans only 5 pixels at the usual width.
// Allow at least 11 pixels across the shorter side so even a triangle
// has 20 solid pixels left after antialiasing. Keep the paint contract fixed.
function posterPaintWidth(plan) {
  const landscape = { a0: [118.9, 84.1], a1: [84.1, 59.4], a3: [42, 29.7] };
  const widthCm = plan.custom?.[0] ?? landscape[plan.size][plan.orientation === "portrait" ? 1 : 0];
  const span = Math.min(...plan.columns.flat().map(block => block.body.paintSpanCm ?? Infinity));
  return Math.max(2000, Math.ceil(11 * widthCm / span));
}

export function* iteratePosterBeamerCases({ seed, cases, offset = 0 }) {
  for (const plan of iteratePosterPlans({ seed, cases, offset })) {
    const { source, files, images, paint, witnesses } = materializePosterPlan(plan);
    const id = `poster-v${POSTER_GENERATOR_VERSION}-seed-${seed}-${String(plan.index).padStart(4, "0")}-${plan.family}`;
    yield { id, source, files, fixture: { id, file: `${id}.tex`, frame: 1, family: plan.family, pages: 1, images,
      ...(paint.length ? { width: posterPaintWidth(plan), paintColors: paint.map(color => ({ color, visible: [true] })) } : {}),
      projectFiles: Object.keys(files).sort(),
      choices: { alignment: plan.align, spec: "1", width: 0, height: 0, fontSize: plan.classSize, theme: plan.theme, poster: plan },
      oracleText: witnesses } };
  }
}
