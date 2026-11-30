import { describe, expect, it } from "vitest";
import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { createBeamerProjectFiles } from "../packages/core/src/beamer/project-files.js";
import type { BeamerParagraphLayout } from "../packages/core/src/beamer/types.js";

// A poster's block titles and headline are drawn by its theme's templates.
// Their text is still the source it shows: the block title, and the title and
// authors from the preamble, open for editing where they are clicked.

const THEME = String.raw`\newcommand{\samelineand}{\qquad}
\newcommand{\footercontent}[1]{\newcommand{\insertfootercontent}{#1}}
\setbeamertemplate{headline}{
  \begin{beamercolorbox}{headline}
    \centering
    {\usebeamerfont{headline title}\inserttitle\\[0.5ex]}
    {\usebeamerfont{headline author}\insertauthor\\[1ex]}
    {\usebeamerfont{headline institute}\insertinstitute\\[1ex]}
  \end{beamercolorbox}}
\setbeamertemplate{footline}{
  \begin{beamercolorbox}[wd=\paperwidth]{footline}
    \centering\insertfootercontent
  \end{beamercolorbox}}
\setbeamertemplate{block begin}{
  \begin{beamercolorbox}[colsep*=0ex,dp=2ex,center]{block title}
    \usebeamerfont{block title}\insertblocktitle
  \end{beamercolorbox}
  \usebeamerfont{block body}}
\setbeamertemplate{block end}{\vspace{1ex}}`;

const poster = (preamble: string) => String.raw`\documentclass[final]{beamer}
\usepackage[size=a1]{beamerposter}
${preamble}
\title{Some fancy title}
\author{Ann Author \inst{1} \and Bob Builder \inst{2}}
\institute{\inst{1} First Place \samelineand \inst{2} Second Place}
\footercontent{ABC Conference 2025, New York}
\begin{document}
\begin{frame}[t]
\begin{block}{A block title}Body text.\end{block}
\end{frame}
\end{document}`;

async function render(source: string, files = new Map<string, string>()) {
  const page = await prepareBeamerDocument(source, { projectFiles: createBeamerProjectFiles(files, "k") }).renderFrame({ frameIndex: 0, step: 1 });
  const span = (needle: string) => ({ from: source.indexOf(needle), to: source.indexOf(needle) + needle.length });
  const paragraph = (role: BeamerParagraphLayout["role"]) => page.layout.paragraphs.find(entry => entry.role === role);
  return { page, span, paragraph };
}

describe("editing a poster's template-drawn text", () => {
  for (const [name, source, files] of [
    ["a theme file", poster(String.raw`\usetheme{mine}`), new Map([["beamerthememine.sty", THEME]])],
    ["a theme in the preamble", poster(String.raw`\makeatletter` + "\n" + THEME + "\n" + String.raw`\makeatother`), new Map<string, string>()],
  ] as const) {
    it(`maps the block title, title and authors onto their source (${name})`, async () => {
      const { page, span, paragraph } = await render(source, files);
      // The block title's lines carry its own span, so a click lands in it.
      const blockTitle = paragraph("block-title");
      expect(blockTitle?.sourceSpan).toEqual(span("A block title"));
      expect(blockTitle?.vlistLayout.paragraphPlacements[0]?.sourceSpan).toEqual({ start: span("A block title").from, end: span("A block title").to });

      // The headline's title and authors are the preamble fields, in their scopes.
      const title = paragraph("title");
      const author = paragraph("author");
      expect(title?.sourceSpan).toEqual(span("Some fancy title"));
      expect(title?.editableTextSpans.length).toBeGreaterThan(0);
      expect(author?.sourceSpan).toEqual(span(String.raw`Ann Author \inst{1} \and Bob Builder \inst{2}`));
      expect(page.layout.editScopes.filter(scope => scope.kind === "preamble-field").map(scope => scope.span))
        .toEqual(expect.arrayContaining([span("Some fancy title")]));

      // \inst{1} is set as a superscript and \and as a \quad: each maps to its command.
      const segments = author?.report.lines.flatMap(line => line.segments) ?? [];
      const inst = span(String.raw`\inst{1}`);
      expect(segments.find(segment => segment.kind === "math")).toMatchObject({ sourceStartRaw: inst.from, sourceEndRaw: inst.to });
      const and = span(String.raw`\and`);
      expect(segments.find(segment => segment.sourceRangePolicy === "generated")).toMatchObject({ sourceStartRaw: and.from, sourceEndRaw: and.to });

      // The institutes span their whole field, \inst{1} included.
      expect(paragraph("institute")?.sourceSpan).toEqual(span(String.raw`\inst{1} First Place \samelineand \inst{2} Second Place`));
      // The footer is \footercontent's argument, edited there.
      const footer = paragraph("preamble-text");
      expect(footer?.sourceSpan).toEqual(span("ABC Conference 2025, New York"));
      expect(footer?.editableTextSpans.length).toBeGreaterThan(0);
      expect(page.layout.editScopes.some(scope => scope.kind === "preamble-field" && source.slice(scope.span.from, scope.span.to) === "ABC Conference 2025, New York")).toBe(true);
    });
  }

  it("leaves a deck's footline title to the footline", async () => {
    const source = String.raw`\documentclass{beamer}
\usetheme{Madrid}
\title{Deck title}
\begin{document}\begin{frame}{F}x\end{frame}\end{document}`;
    const { page } = await render(source);
    expect(page.layout.paragraphs.some(entry => entry.role === "title")).toBe(false);
    expect(page.layout.editScopes.some(scope => scope.kind === "preamble-field")).toBe(false);
  });
});
