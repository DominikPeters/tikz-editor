import { describe, expect, it } from "vitest";
import {
  analyzeSimpleTexParagraph,
  parseSimpleTexParagraphIr,
  simpleTexInlineNodesToTokens,
  type SimpleTexInlineNode,
  type SimpleTexLiteralNode,
} from "../packages/core/src/text/tex/ir.js";
import { layoutSimpleTexParagraph } from "../packages/core/src/text/tex/layout-simple.js";
import { createTexDerivedInlineMathBoxProvider } from "../packages/core/src/text/tex/math/inline-provider.js";

function literalNodes(nodes: readonly unknown[]): SimpleTexLiteralNode[] {
  return (nodes as SimpleTexInlineNode[]).filter(
    (node): node is SimpleTexLiteralNode => node.kind === "literal"
  );
}

describe("simple TeX literal runs", () => {
  it("parses an unknown command into a literal node instead of rejecting the paragraph", () => {
    const ir = parseSimpleTexParagraphIr("This is a \\tex");
    const literals = literalNodes(ir.nodes);
    expect(literals).toHaveLength(1);
    expect(literals[0]).toMatchObject({
      kind: "literal",
      reason: "unsupported-command",
      text: "\\tex",
      detail: "\\tex",
      sourceStart: 10,
      sourceEnd: 14,
    });
    expect(ir.unsupportedCommand).toBe(false);
  });

  it("keeps an unknown command's balanced arguments inside the literal span", () => {
    const ir = parseSimpleTexParagraphIr("a \\foo{bar baz}[x] b");
    const literals = literalNodes(ir.nodes);
    expect(literals).toHaveLength(1);
    expect(literals[0].text).toBe("\\foo{bar baz}[x]");
    expect(literals[0].detail).toBe("\\foo");
  });

  it("parses unsupported direct characters as single-char literal nodes", () => {
    const ir = parseSimpleTexParagraphIr("50% comment\n& more_stuff");
    const literals = literalNodes(ir.nodes);
    expect(literals.map((node) => node.text)).toEqual(["&", "_"]);
    expect(literals.every((node) => node.reason === "unsupported-character")).toBe(true);
    expect(ir.nodes).toContainEqual(
      expect.objectContaining({ kind: "comment", text: "% comment\n" })
    );
    expect(ir.unsupportedCommand).toBe(false);
  });

  it("parses stray closers and empty openers as malformed-input literals", () => {
    const ir = parseSimpleTexParagraphIr("a } b {\n\nc $");
    const literals = literalNodes(ir.nodes);
    expect(literals.map((node) => node.text)).toEqual(["}", "{", "$"]);
    expect(literals.every((node) => node.reason === "malformed-input")).toBe(true);
  });

  it("closes an unclosed brace or dollar where its run ends, keeping the rest", () => {
    const ir = parseSimpleTexParagraphIr("a } b { c $ d");
    expect(literalNodes(ir.nodes).map((node) => node.text)).toEqual(["}"]);
    const group = ir.nodes.find((node) => node.kind === "group");
    expect(group).toMatchObject({ sourceStart: 6, sourceEnd: 13, contentStart: 7, contentEnd: 13 });
    expect(group?.kind === "group" && group.children.map((child) => child.kind)).toContain("math");
  });

  it("no longer reports a fallback reason for unknown commands or direct characters", () => {
    expect(analyzeSimpleTexParagraph("This is a \\tex", 200).fallbackReason).toBeNull();
    expect(
      analyzeSimpleTexParagraph("50% comment\n& more_stuff", 200).fallbackReason
    ).toBeNull();
  });

  it("supports catalogued accented prose and falls back honestly for missing scripts", () => {
    expect(analyzeSimpleTexParagraph("café", 200).fallbackReason).toBeNull();
    const missingScript = layoutSimpleTexParagraph("漢", {
      width: 200,
      alignment: "ragged-right",
    });
    expect(missingScript.supported).toBe(false);
    expect(missingScript.fallbackReason).toMatch(/no TFM metric/);
  });

  it("lowers literal nodes to typewriter tokens, splitting embedded spaces", () => {
    const ir = parseSimpleTexParagraphIr("\\foo{bar baz}");
    const tokens = simpleTexInlineNodesToTokens(
      ir.nodes.filter((node): node is SimpleTexInlineNode => node.kind === "literal")
    );
    expect(tokens.map((token) => [token.kind, token.text])).toEqual([
      ["text", "\\foo{bar"],
      ["space", " "],
      ["text", "baz}"],
    ]);
    expect(tokens.every((token) => token.fontState.family === "typewriter")).toBe(true);
    expect(tokens.every((token) => token.literal?.reason === "unsupported-command")).toBe(true);
    expect(tokens[0].sourceStart).toBe(0);
    expect(tokens[0].sourceEnd).toBe(8);
    expect(tokens[2].sourceStart).toBe(9);
    expect(tokens[2].sourceEnd).toBe(13);
  });

  it("lays out a paragraph containing an unknown command through the TeX path", () => {
    const result = layoutSimpleTexParagraph("This is a \\tex", {
      paragraphId: "tex:literal-smoke",
      width: 200,
      hyphenator: { hyphenate: () => [] },
    });
    expect(result.supported).toBe(true);
    const segments = result.report?.lines.flatMap((line) => line.segments) ?? [];
    const literalSegments = segments.filter((segment) => segment.literal);
    expect(literalSegments).toHaveLength(1);
    expect(literalSegments[0]).toMatchObject({
      kind: "text",
      text: "\\tex",
      literal: { reason: "unsupported-command", detail: "\\tex" },
      sourceStartRaw: 10,
      sourceEndRaw: 14,
    });
    expect(literalSegments[0].fontId).toMatch(/mono|tt/);
    expect(literalSegments[0].caretStops?.length).toBe(5);
  });

  it("contains a math span with a parse error as a literal run instead of failing the node", () => {
    const source = String.raw`before $a}b$ after`;
    const result = layoutSimpleTexParagraph(source, {
      paragraphId: "tex:literal-math-error",
      width: 300,
      hyphenator: { hyphenate: () => [] },
      mathBoxProvider: createTexDerivedInlineMathBoxProvider(),
    });
    expect(result.supported).toBe(true);
    const segments = result.report?.lines.flatMap((line) => line.segments) ?? [];
    const literalSegments = segments.filter((segment) => segment.literal);
    expect(literalSegments.length).toBeGreaterThan(0);
    expect(literalSegments.every((segment) => segment.literal?.reason === "math-error")).toBe(true);
    const literalText = literalSegments.map((segment) => segment.text).join("");
    expect(literalText).toBe(String.raw`$a}b$`);
    const plainTexts = segments
      .filter((segment) => segment.kind === "text" && !segment.literal)
      .map((segment) => segment.text);
    expect(plainTexts).toContain("before");
    expect(plainTexts).toContain("after");
  });

  it("shows an unknown command in math as its source, in place, the rest as math (no silent atom drops)", () => {
    for (const source of [
      String.raw`x $\unknowncmd + y$ z`,
      String.raw`x $\frac{\unknowncmd}{b}$ z`,
      String.raw`x $y^{\unknowncmd}$ z`,
      String.raw`x $\sqrt{\unknowncmd}$ z`,
    ]) {
      const result = layoutSimpleTexParagraph(source, {
        paragraphId: `tex:literal-math-unknown-${source.length}`,
        width: 300,
        hyphenator: { hyphenate: () => [] },
        mathBoxProvider: createTexDerivedInlineMathBoxProvider(),
      });
      expect(result.supported).toBe(true);
      const segments = result.report?.lines.flatMap((line) => line.segments) ?? [];
      const math = segments.filter((segment) => segment.kind === "math");
      expect(math, source).toHaveLength(1);
      const command = source.indexOf("\\unknowncmd");
      // Each of its characters is marked, as literal runs in prose are.
      const marked = [...(math[0].mathSvgBody ?? "").matchAll(/data-tex-literal="unsupported-command" data-source-start="(\d+)"/gu)]
        .map((match) => Number(match[1]));
      expect(marked).toEqual(Array.from({ length: "\\unknowncmd".length }, (_, index) => command + index));
    }
  });

  it("marks literal runs with data-tex-literal in rendered engine SVG", async () => {
    const { createTexNodeTextEngine } = await import(
      "../packages/core/src/text/tex-node-text-engine.js"
    );
    const engine = await createTexNodeTextEngine();

    const measured = engine.measure({
      text: "This is a \\tex",
      textWidthPt: null,
      fontStyle: "normal",
      fontWeight: "normal",
      fontFamily: "serif",
      fontSizePt: 10,
    });
    expect(measured).not.toBeNull();
    const payload = engine.renderFromCache(measured!.cacheKey);
    expect(payload).not.toBeNull();
    expect(payload!.body).toContain('data-tex-literal="unsupported-command"');
    expect(payload!.body).toContain('data-source-start="10"');
  });

  it("lays out unsupported direct characters with caret stops and literal metadata", () => {
    const result = layoutSimpleTexParagraph("50& off", {
      paragraphId: "tex:literal-ampersand",
      width: 200,
      hyphenator: { hyphenate: () => [] },
    });
    expect(result.supported).toBe(true);
    const segments = result.report?.lines.flatMap((line) => line.segments) ?? [];
    const literalSegments = segments.filter((segment) => segment.literal);
    expect(literalSegments).toHaveLength(1);
    expect(literalSegments[0].text).toBe("&");
    expect(literalSegments[0].literal?.reason).toBe("unsupported-character");
  });
});

describe("list material before the first \\item", () => {
  const enumerateWith = (body: string): string =>
    `My list:\n\\begin{enumerate}\n${body}\n\\end{enumerate} `;

  it("keeps every half-typed \\item prefix out of whole-node fallback", () => {
    // "\\" alone scans as a control space, and "\\it" is a valid legacy
    // font declaration. Other unfinished spellings retain visible source.
    for (const midEdit of ["\\", "\\i", "\\it", "\\ite", "stray text"]) {
      const analysis = analyzeSimpleTexParagraph(enumerateWith(midEdit), 100);
      expect(analysis.fallbackReason, `body: ${midEdit}`).toBeNull();
      expect(analysis.ir?.unsupportedCommand, `body: ${midEdit}`).toBe(false);
    }
  });

  it("renders pre-item material as literal runs instead of degrading the node", () => {
    for (const midEdit of ["\\i", "\\ite", "stray text"]) {
      const analysis = analyzeSimpleTexParagraph(enumerateWith(midEdit), 100);
      const preItemBlock = analysis.ir?.blocks.find((block) =>
        block.nodes.some((node) => node.kind === "literal")
      );
      expect(preItemBlock, `body: ${midEdit}`).toBeDefined();
      const literals = literalNodes(preItemBlock!.nodes);
      expect(literals.length, `body: ${midEdit}`).toBeGreaterThan(0);
      // Nodes that were already literal keep their own reason; everything
      // else (`\i` sets a dotless i) is wrapped as missing-item malformed input.
      expect(
        literals.every(
          (node) =>
            node.reason === "unsupported-command" ||
            (node.reason === "malformed-input" && node.detail === "missing \\item")
        ),
        `body: ${midEdit}`
      ).toBe(true);
    }
  });

  it("keeps a completed \\item fully supported", () => {
    const analysis = analyzeSimpleTexParagraph(enumerateWith("\\item first"), 100);
    expect(analysis.fallbackReason).toBeNull();
    const literals = analysis.ir?.blocks.flatMap((block) => literalNodes(block.nodes)) ?? [];
    expect(literals).toHaveLength(0);
  });

  it("recognizes a valid legacy font declaration before the first item", () => {
    // article.cls declares \it as \normalfont\itshape; it creates no prose
    // before the item and must retain the authored declaration source.
    const source = enumerateWith(String.raw`\it\item first\item second`) + " after";
    const analysis = analyzeSimpleTexParagraph(source, 100);
    const declarationStart = source.indexOf(String.raw`\it\item`);
    expect(analysis.fallbackReason).toBeNull();
    expect(analysis.ir?.nodes).toContainEqual(expect.objectContaining({
      kind: "font-declaration", command: "it", text: String.raw`\it`,
      sourceStart: declarationStart, sourceEnd: declarationStart + 3,
    }));
    expect(analysis.ir?.blocks.flatMap(block => literalNodes(block.nodes))).toEqual([]);
    expect(analysis.ir?.blocks.some(block => block.text === "first" && block.listContext?.showLabel)).toBe(true);
    const layout = layoutSimpleTexParagraph(source, { width: 200, alignment: "ragged-right" });
    expect(layout.supported).toBe(true);
    const segments = layout.report?.lines.flatMap(line => line.segments) ?? [];
    expect(segments.filter(segment => segment.text === "first" || segment.text === "second").map(segment => segment.fontId))
      .toEqual(["lmroman10-italic", "lmroman10-italic"]);
    expect(segments.find(segment => segment.text === "after")?.fontId).toBe("lmroman10-regular");
    expect(segments.find(segment => segment.text === "first")).toMatchObject({
      sourceStartRaw: source.indexOf("first"), sourceEndRaw: source.indexOf("first") + 5,
    });
    expect(segments.filter(segment => segment.text === "1." || segment.text === "2.").map(segment => segment.fontId))
      .toEqual(["lmroman10-italic", "lmroman10-italic"]);
    expect(analysis.ir?.blocks.every(block => block.nodes.every(node =>
      node.sourceStart >= block.sourceStart && node.sourceEnd <= block.sourceEnd
    ))).toBe(true);
  });

  it("keeps later item and paragraph declarations active until the list ends", () => {
    const source = String.raw`\begin{enumerate}\it\item first\par second\item\normalfont third\par fourth\item fifth\end{enumerate} after`;
    const layout = layoutSimpleTexParagraph(source, { width: 200, alignment: "ragged-right" });
    expect(layout.supported).toBe(true);
    const segments = layout.report?.lines.flatMap(line => line.segments) ?? [];
    for (const text of ["first", "second"]) expect(segments.find(segment => segment.text === text)?.fontId).toBe("lmroman10-italic");
    for (const text of ["third", "fourth", "fifth", "after"]) expect(segments.find(segment => segment.text === text)?.fontId).toBe("lmroman10-regular");
    const control = layoutSimpleTexParagraph(String.raw`\begin{itemize}\it\item a\par\upshape\item b\end{itemize}`, { width: 200 });
    const controlSegments = control.report?.lines.flatMap(line => line.segments) ?? [];
    expect(controlSegments.find(segment => segment.text === "a")?.fontId).toBe("lmroman10-italic");
    expect(controlSegments.find(segment => segment.text === "b")?.fontId).toBe("lmroman10-regular");
  });

  it("restores nested and grouped font scopes without changing inherited point size", () => {
    const source = String.raw`\fontsize{7pt}{8pt}\selectfont\begin{enumerate}\it\item first {\bfseries bold} italic\begin{itemize}\upshape\item inner\end{itemize}\item outer\end{enumerate} after`;
    const layout = layoutSimpleTexParagraph(source, { width: 200, alignment: "ragged-right" });
    expect(layout.supported).toBe(true);
    const segments = layout.report?.lines.flatMap(line => line.segments) ?? [];
    for (const text of ["first", "italic", "outer"]) expect(segments.find(segment => segment.text === text)).toMatchObject({ fontId: "lmroman7-italic", fontAtPt: 7 });
    expect(segments.find(segment => segment.text === "bold")).toMatchObject({ fontId: "lmroman10-bolditalic", fontAtPt: 7 });
    for (const text of ["inner", "after"]) expect(segments.find(segment => segment.text === text)).toMatchObject({ fontId: "lmroman7-regular", fontAtPt: 7 });
  });

  it("keeps an empty list body supported", () => {
    expect(analyzeSimpleTexParagraph(enumerateWith(""), 100).fallbackReason).toBeNull();
  });
});

describe("malformed TeX environments", () => {
  it("contains an unterminated list and its orphan item as literal runs", () => {
    const source = String.raw`\begin{enumerate}
\item Alpha`;
    const analysis = analyzeSimpleTexParagraph(source, 100);
    const literals = analysis.ir?.blocks.flatMap((block) =>
      literalNodes(block.nodes)
    ) ?? [];

    expect(analysis.fallbackReason).toBeNull();
    expect(analysis.ir?.unsupportedCommand).toBe(false);
    expect(literals).toEqual(expect.arrayContaining([
      expect.objectContaining({
        text: String.raw`\begin{enumerate}`,
        reason: "malformed-input",
        detail: String.raw`missing \end{enumerate}`,
      }),
      expect.objectContaining({
        text: String.raw`\item `,
        reason: "malformed-input",
        detail: String.raw`\item outside matched list environment`,
      }),
    ]));
  });

  it("contains mismatched list boundaries without aborting layout", () => {
    const source = String.raw`\begin{enumerate}
\item Alpha
\end{itemize}`;
    const result = layoutSimpleTexParagraph(source, {
      paragraphId: "tex:mismatched-list-environment",
      width: 140,
      alignment: "ragged-right",
      hyphenator: { hyphenate: () => [] },
    });
    const literalText = result.report?.lines.flatMap((line) => line.segments)
      .filter((segment) => segment.literal)
      .map((segment) => segment.text)
      .join("") ?? "";

    expect(result.supported).toBe(true);
    expect(literalText).toContain(String.raw`\begin{enumerate}`);
    expect(literalText).toContain(String.raw`\item`);
    expect(literalText).toContain(String.raw`\end{itemize}`);
  });

  it("keeps a correctly matched inner environment structural", () => {
    const parsed = parseSimpleTexParagraphIr(
      String.raw`\begin{quote}Before \begin{center}Inner\end{center} After\end{quotation}`
    );

    expect(parsed.unsupportedCommand).toBe(false);
    expect(parsed.nodes.filter((node) => node.kind === "environment-boundary"))
      .toEqual([
        expect.objectContaining({ boundary: "begin", name: "center" }),
        expect.objectContaining({ boundary: "end", name: "center" }),
      ]);
    expect(parsed.blocks.find((block) => block.text === "Inner")?.scopePath)
      .toEqual([
        expect.objectContaining({ kind: "trivlist", envName: "center" }),
      ]);
  });

  it("renders an unexpected supported environment end as malformed source", () => {
    const parsed = parseSimpleTexParagraphIr(
      String.raw`Alpha \end{enumerate} Omega`
    );

    expect(literalNodes(parsed.nodes)).toContainEqual(expect.objectContaining({
      text: String.raw`\end{enumerate}`,
      reason: "malformed-input",
      detail: String.raw`unexpected \end{enumerate}`,
    }));
    expect(parsed.unsupportedCommand).toBe(false);
  });

  it.each([
    [String.raw`\begin{enumerate`, String.raw`incomplete \begin{enumerate}`],
    [String.raw`\end{enumerate`, String.raw`incomplete \end{enumerate}`],
    [String.raw`\begin{minipage`, String.raw`incomplete \begin{minipage}`],
  ])("contains an incomplete environment delimiter: %s", (source, detail) => {
    const parsed = parseSimpleTexParagraphIr(source);

    expect(literalNodes(parsed.nodes)).toEqual([
      expect.objectContaining({
        text: source,
        reason: "malformed-input",
        detail,
        sourceStart: 0,
        sourceEnd: source.length,
      }),
    ]);
    expect(parsed.unsupportedCommand).toBe(false);
  });
});

describe("control words at the end of a paragraph", () => {
  it("keeps a symbol or letter command whose trailing spaces end the paragraph", () => {
    // TeX sets `a \ldots` + line end as "a …": the control word takes the
    // spaces after it, and the paragraph end removes no further material.
    for (const [source, text] of [["a \\ldots\n", "\u2026"], ["a \\i\n", "\u0131"], ["a \\ss \n", "\u00df"]] as const) {
      const nodes = analyzeSimpleTexParagraph(source, 100).ir?.blocks.flatMap((block) => block.nodes) ?? [];
      expect(nodes.some((node) => node.kind === "text" && node.text === text), JSON.stringify(source)).toBe(true);
    }
    const listNodes = analyzeSimpleTexParagraph("\\begin{itemize}\\item a \\ss\n\\end{itemize}", 100).ir?.blocks.flatMap((block) => block.nodes) ?? [];
    expect(listNodes.some((node) => node.kind === "text" && node.text === "\u00df")).toBe(true);
  });
});
