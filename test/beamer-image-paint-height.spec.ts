import { describe, expect, it } from "vitest";

import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/fonts/computer-modern.js";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";

// \includegraphics[height=2.5cm] of a 24x16 px PNG (16.05995pt tall at 72 dpi):
// the box is 71.13188pt tall, but luatex.def scales the image by \Gscale@div's
// factor 4.43059 on both axes, so the PDF paints it 71.155pt tall from the
// baseline up (PDF cm `4.43059 0 0 4.43059`, LuaLaTeX,
// artifacts/poster-fixes/offsets/img; poster fuzz plots-12 cases 0 and 6).
const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

describe("an image scaled to a height", () => {
  it("paints at the uniform scale factor, past the box's top", async () => {
    const source = String.raw`\documentclass{beamer}\setbeamertemplate{navigation symbols}{}\begin{document}\begin{frame}[t]Alpha \includegraphics[height=2.5cm]{pattern.png} Omega.\end{frame}\end{document}`;
    const result = await prepareBeamerDocument(source).renderFrame({ graphicsResolver: {
      cacheKey: "image-paint-height", resolve: () => ({ status: "resolved", dataBase64: PNG_1X1, mimeType: "image/png", naturalWidthPt: 24.08992, naturalHeightPt: 16.05995, revision: "pattern" }),
    } });
    const trace = buildNativeBeamerPageTrace(result, computerModernTexMetricProvider);
    const image = trace.rectangles.find(rect => rect.role === "image")!;
    expect(image.height).toBeCloseTo(71.1553, 3);
    expect(image.width).toBeCloseTo(106.7329, 3);
    const line = trace.lines.find(entry => entry.text.startsWith("Alpha"))!;
    // The box keeps graphicx's requested height: the baseline sits 71.13188pt below the box top.
    expect(image.y + image.height).toBeCloseTo(line.baselineY, 3);
  });
});
