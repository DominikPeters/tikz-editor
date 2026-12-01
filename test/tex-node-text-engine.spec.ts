import { describe, expect, it } from "vitest";

import { createIdentityMappedText } from "../packages/core/src/text/source-map.js";
import { getTextLayoutReportProvider } from "../packages/core/src/text/layout-context.js";
import type { DocumentGraphicsResolver } from "../packages/core/src/graphics/index.js";
import { createTexNodeTextEngine } from "../packages/core/src/text/tex-node-text-engine.js";

function request(text: string, fontSizePt = 10) {
  return {
    text,
    textWidthPt: null,
    fontStyle: "normal" as const,
    fontWeight: "normal" as const,
    fontFamily: "serif" as const,
    fontSizePt,
  };
}

describe("native TeX node text engine", () => {
  it("rebases retained text reports and SVG without changing the previous scene", async () => {
    const engine = await createTexNodeTextEngine();
    const text = String.raw`Alpha $x^2$ and beta`;
    const input = { ...request(text), textWidthPt: 50, sourceMap: createIdentityMappedText(text, 200).sourceMap };
    const firstScope = engine.createRenderScope!();
    const first = firstScope.run(() => engine.measure(input))!;
    firstScope.retain([first.cacheKey]);
    const firstBody = firstScope.run(() => engine.renderFromCache(first.cacheKey))!.body;
    const reportsBefore = JSON.stringify(getTextLayoutReportProvider(firstScope.layoutContext)?.getVListLayout(first.paragraphId!));
    const nextScope = engine.createRenderScope!(firstScope.layoutContext);
    const shifted = nextScope.run(() => engine.rebaseSource!(first.cacheKey, 37))!;
    nextScope.retain([shifted.cacheKey]);
    expect(shifted.renderKey).toBe(first.renderKey);
    expect(shifted.paragraphId).toBe(first.paragraphId);
    const originalLayout = firstScope.run(() => engine.renderLayoutFromCache!(first.cacheKey));
    expect(nextScope.run(() => engine.renderLayoutFromCache!(shifted.cacheKey))).toBe(originalLayout);
    expect(originalLayout?.sourceCoordinateSpace).toBe("layout");
    const canonical = nextScope.run(() => engine.measure({ ...input, sourceMap: createIdentityMappedText(text, 237).sourceMap }))!;
    expect(shifted).toEqual(canonical);
    expect(shifted.width).toBe(first.width);
    expect(shifted.height).toBe(first.height);
    expect(nextScope.run(() => engine.renderFromCache(shifted.cacheKey))!.body).toContain('data-source-start="237"');
    expect(firstScope.run(() => engine.renderFromCache(first.cacheKey))!.body).toBe(firstBody);
    expect(JSON.stringify(getTextLayoutReportProvider(firstScope.layoutContext)?.getVListLayout(first.paragraphId!))).toBe(reportsBefore);
    const restored = nextScope.run(() => engine.rebaseSource!(shifted.cacheKey, -37));
    expect(restored?.cacheKey).toBe(first.cacheKey);
    const unprojected = engine.measure(request("Unprojected"))!;
    expect(engine.rebaseSource!(unprojected.cacheKey, 37)).toBeNull();
  });

  it("measures and renders supported text without an external renderer", async () => {
    const engine = await createTexNodeTextEngine();
    const metrics = engine.measure(request(String.raw`Cost $O(n^2)$`));

    expect(metrics).not.toBeNull();
    expect(metrics?.paragraphId).toMatch(/^tex:/);
    const payload = engine.renderFromCache(metrics?.cacheKey ?? "");
    expect(payload?.body).toContain('data-tex-linebox="true"');
    expect(payload?.body).toContain('data-tex-inline-math="true"');
  });

  it("reports unsupported syntax instead of delegating it to another renderer", async () => {
    const engine = await createTexNodeTextEngine();
    const text = String.raw`Alpha \noindent Beta`;

    expect(engine.validate(text)).toMatchObject({
      code: "unsupported-node-tex",
    });
    const metrics = engine.measure(request(text));
    expect(metrics).toBeNull();
  });

  it("does not create render entries for empty text", async () => {
    const engine = await createTexNodeTextEngine();
    expect(engine.validate("   ")).toBeNull();
    expect(engine.measure(request("   "))).toBeNull();
  });

  it("gives unmatched math delimiters visible malformed-literal geometry", async () => {
    const engine = await createTexNodeTextEngine();
    const metrics = engine.measure(request("$"));
    const payload = engine.renderFromCache(metrics?.cacheKey ?? "");

    expect(metrics?.width).toBeGreaterThan(0);
    expect(metrics?.height).toBeGreaterThan(0);
    expect(payload?.body).toContain('data-tex-literal="malformed-input"');
  });

  it("lays out each requested font size with its TeX-selected face", async () => {
    const engine = await createTexNodeTextEngine();
    const tenPoint = engine.measure(request("native", 10));
    const twentyPoint = engine.measure(request("native", 20));
    const twentyPointPayload = engine.renderFromCache(
      twentyPoint?.cacheKey ?? ""
    );

    expect(twentyPoint?.cacheKey).not.toBe(tenPoint?.cacheKey);
    // tulmr.fd: <15-> lmroman17-regular.
    expect(twentyPointPayload?.body).toContain(
      'data-tex-font="lmroman17-regular"'
    );
    expect(twentyPointPayload?.body).toContain("scale(2)");
  });

  it("treats par as a no-op in natural-width TikZ hbox text", async () => {
    const engine = await createTexNodeTextEngine();
    const restricted = engine.measure(
      request(String.raw`separated\par from`)
    );
    const joined = engine.measure(request("separatedfrom"));

    expect(restricted).not.toBeNull();
    expect(restricted?.width).toBeCloseTo(joined?.width ?? 0, 6);
    expect(restricted?.height).toBeCloseTo(joined?.height ?? 0, 6);
  });

  it("exposes source-backed graphics geometry with the cached render payload", async () => {
    const engine = await createTexNodeTextEngine();
    const text = String.raw`A\includegraphics[width=16pt]{figure.png}Z`;
    const graphicsResolver: DocumentGraphicsResolver = {
      cacheKey: "node-payload-graphics",
      resolve: () => ({
        status: "resolved",
        mimeType: "image/png",
        dataBase64: "aW1hZ2U=",
        naturalWidthPt: 32,
        naturalHeightPt: 16,
        revision: "image-r1",
      }),
    };
    const metrics = engine.measure({
      ...request(text),
      graphicsResolver,
    });
    const payload = engine.renderFromCache(metrics?.cacheKey ?? "");
    const graphic = payload?.graphicsPlacements[0];
    const commandStart = text.indexOf(String.raw`\includegraphics`);
    const filenameStart = text.indexOf("figure.png");

    expect(payload?.graphicsPlacements).toHaveLength(1);
    expect(graphic).toMatchObject({
      sourceCoordinateSpace: "layout",
      asset: {
        filename: "figure.png",
        status: "resolved",
        naturalWidthPt: 32,
        naturalHeightPt: 16,
        revision: "image-r1",
      },
      sourceSpan: {
        start: commandStart,
        end: text.indexOf("}", filenameStart) + 1,
      },
      filenameSpan: {
        start: filenameStart,
        end: filenameStart + "figure.png".length,
      },
      caretPolicy: "filename-linear",
      bounds: {
        width: 16,
        height: 8,
      },
    });
    expect(graphic?.paragraphId).toBe(metrics?.paragraphId);
    expect(graphic?.id.startsWith(`${metrics?.paragraphId}:graphics:`))
      .toBe(true);
  });

  it("resolves contextual graphics dimensions against layout width and active font", async () => {
    const engine = await createTexNodeTextEngine();
    const graphicsResolver: DocumentGraphicsResolver = {
      cacheKey: "node-contextual-graphics",
      resolve: () => ({
        status: "resolved",
        mimeType: "image/png",
        dataBase64: "aW1hZ2U=",
        naturalWidthPt: 40,
        naturalHeightPt: 20,
        revision: "contextual-r1",
      }),
    };
    const metrics = engine.measure({
      ...request(String.raw`\includegraphics[width=.8\linewidth,height=2em]{figure.png}`),
      textWidthPt: 100,
      graphicsResolver,
    });
    const graphic = engine.renderFromCache(metrics?.cacheKey ?? "")
      ?.graphicsPlacements[0];

    expect(graphic?.bounds.width).toBeCloseTo(80, 6);
    expect(graphic?.bounds.height).toBeCloseTo(20, 6);
  });

  it("applies minipage and parbox register scoping to contextual graphics", async () => {
    const engine = await createTexNodeTextEngine();
    const graphicsResolver: DocumentGraphicsResolver = {
      cacheKey: "node-scoped-contextual-graphics",
      resolve: () => ({
        status: "resolved",
        mimeType: "image/png",
        dataBase64: "aW1hZ2U=",
        naturalWidthPt: 40,
        naturalHeightPt: 20,
        revision: "scoped-contextual-r1",
      }),
    };
    const minipage = engine.measure({
      ...request(String.raw`\begin{minipage}{40pt}\includegraphics[width=\textwidth]{minipage.png}\end{minipage}`),
      textWidthPt: 100,
      graphicsResolver,
    });
    const parbox = engine.measure({
      ...request(String.raw`\parbox{40pt}{\includegraphics[width=\textwidth]{parbox.png}}`),
      textWidthPt: 100,
      graphicsResolver,
    });

    expect(engine.renderFromCache(minipage?.cacheKey ?? "")
      ?.graphicsPlacements[0]?.bounds.width).toBeCloseTo(40, 6);
    expect(engine.renderFromCache(parbox?.cacheKey ?? "")
      ?.graphicsPlacements[0]?.bounds.width).toBeCloseTo(100, 6);
  });

  it("resolves linewidth after list margins have reduced the break width", async () => {
    const engine = await createTexNodeTextEngine();
    const graphicsResolver: DocumentGraphicsResolver = {
      cacheKey: "node-list-linewidth-graphics",
      resolve: () => ({
        status: "resolved",
        mimeType: "image/png",
        dataBase64: "aW1hZ2U=",
        naturalWidthPt: 40,
        naturalHeightPt: 20,
        revision: "list-linewidth-r1",
      }),
    };
    const metrics = engine.measure({
      ...request(String.raw`\begin{itemize}\item\includegraphics[width=\linewidth]{list.png}\end{itemize}`),
      textWidthPt: 100,
      graphicsResolver,
    });
    const width = engine.renderFromCache(metrics?.cacheKey ?? "")
      ?.graphicsPlacements[0]?.bounds.width;

    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThan(100);
  });

  it("renders the marker for an empty enumerate item", async () => {
    const engine = await createTexNodeTextEngine();
    const metrics = engine.measure({
      ...request(String.raw`My list:
\begin{enumerate}
\item
\end{enumerate}`),
      textWidthPt: 100,
      alignment: "ragged-right",
    });
    const body = engine.renderFromCache(metrics?.cacheKey ?? "")?.body;

    expect(metrics).not.toBeNull();
    expect(body).toContain(
      'data-tex-hbox-role="list-label" data-tex-list-item-index="1"'
    );
    expect(body).toContain('data-tex-glyph="49"');
    expect(body).toContain('data-tex-glyph="46"');
  });

  it("renders incomplete list environments as malformed literal source", async () => {
    const engine = await createTexNodeTextEngine();
    const metrics = engine.measure({
      ...request(String.raw`\begin{enumerate}
\item Alpha`),
      textWidthPt: 100,
      alignment: "ragged-right",
    });
    const body = engine.renderFromCache(metrics?.cacheKey ?? "")?.body;

    expect(metrics).not.toBeNull();
    expect(body).toContain('data-tex-literal="malformed-input"');
    expect(body).not.toContain('data-tex-hbox-role="list-label"');
  });

  it("spaces a node's lines by the \\baselineskip of the size it is set in", async () => {
    // pdfLaTeX, latex + dvitype: the lines of `text width` nodes in an
    // article are 12pt apart at 10pt, 11pt at \small, 9.5pt at \footnotesize,
    // 14pt at \large (size10.clo); in a Beamer frame 13.6pt at its 11pt
    // \normalsize and 12pt at \small.
    const lineSkip = (engine: Awaited<ReturnType<typeof createTexNodeTextEngine>>, fontSizePt: number) => {
      const measure = (text: string) => engine.measure({ ...request(text, fontSizePt), textWidthPt: 85 })?.height ?? NaN;
      return measure(String.raw`Ax\\Ax\\Ax`) - measure(String.raw`Ax\\Ax`);
    };
    const article = await createTexNodeTextEngine();
    expect([10, 9, 8, 12].map(size => lineSkip(article, size))).toEqual([12, 11, 9.5, 14].map(skip => expect.closeTo(skip, 6)));
    const beamer = await createTexNodeTextEngine({ namedFontSizes: { normalsize: { sizePt: 10.95, baselineSkipPt: 13.6 }, small: { sizePt: 10, baselineSkipPt: 12 } } });
    expect([10.95, 10].map(size => lineSkip(beamer, size))).toEqual([13.6, 12].map(skip => expect.closeTo(skip, 6)));
  });
});
