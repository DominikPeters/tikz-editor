import { Buffer } from "node:buffer";
import { afterEach, describe, expect, it } from "vitest";

import { documentGraphicsWatchPaths, invalidateImageAssetPath, prepareDocumentGraphicsResolver } from "../packages/app/src/image-asset-cache";
import { setPdfAssetRasterizerForTests } from "../packages/app/src/pdf-asset-rasterizer";
import { getActiveEditorPlatform, setActiveEditorPlatform } from "../packages/app/src/platform/current";
import type { DocumentFileRef } from "../packages/app/src/store/types";
import { analyzeSimpleTexResources } from "../packages/core/src/text/tex/index.js";

const previous = getActiveEditorPlatform();
let restoreRasterizer: (() => void) | null = null;
afterEach(() => { setActiveEditorPlatform(previous); restoreRasterizer?.(); restoreRasterizer = null; });

const options = () => {
  const resource = analyzeSimpleTexResources(String.raw`\includegraphics{x}`).graphics[0];
  if (!resource) throw new Error("no graphics resource");
  return resource.options;
};

/**
 * The project as epstopdf leaves it (sc-2018, ismb-2016, penn-econ): an EPS
 * file and the PDF converted from it. LuaLaTeX and pdfLaTeX probes
 * (artifacts/poster-fixes/indirect/p3): `.eps` is the last of
 * \Gin@extensions, epstopdf-base's rule then includes
 * `assets/x-eps-converted-to.pdf`, and without shell escape an existing
 * converted PDF is used as it is; without one the run fails.
 */
function project(directory: string, withConverted: boolean) {
  const pdf = Buffer.from("%PDF-1.5\nlogo").toString("base64");
  const files = new Map<string, string>([[`${directory}/assets/PMI-r.eps`, Buffer.from("%!PS-Adobe-3.0 EPSF-3.0").toString("base64")]]);
  if (withConverted) files.set(`${directory}/assets/PMI-r-eps-converted-to.pdf`, pdf);
  const reads: string[] = [];
  setActiveEditorPlatform({ id: directory, persistence: { load: () => null, save() {} }, files: {
    readLocalAsset: async (path) => {
      reads.push(path);
      const bytes = files.get(path);
      return bytes ? { status: "ok", path, bytesBase64: bytes, size: bytes.length, revision: path } : { status: "missing", path };
    },
  } });
  restoreRasterizer = setPdfAssetRasterizerForTests(async () => ({
    mimeType: "image/png", dataBase64: "png", naturalWidthPt: 118.8, naturalHeightPt: 40, renderScale: 1,
    pixelWidth: 119, pixelHeight: 40, signature: "logo",
  }));
  const documentFileRef: DocumentFileRef = { kind: "file", name: "poster.tex", path: `${directory}/poster.tex`, provider: "desktop-fs" };
  return { reads, documentFileRef };
}

describe("EPS figures through epstopdf's converted PDF", () => {
  for (const filename of ["assets/PMI-r", "assets/PMI-r.eps"]) {
    it(`draws the converted PDF for \\includegraphics{${filename}}`, async () => {
      const directory = `/tmp/eps-converted-${filename.length}`;
      const { documentFileRef } = project(directory, true);
      const source = String.raw`\includegraphics{${filename}}`;
      invalidateImageAssetPath(`${directory}/assets/PMI-r-eps-converted-to.pdf`);
      const resolver = await prepareDocumentGraphicsResolver({ source, documentFileRef });
      const resolution = resolver.resolve({ filename, options: options(), source, sourceStart: 0, sourceEnd: source.length });
      expect(resolution).toMatchObject({ status: "resolved", resolvedPath: `${directory}/assets/PMI-r-eps-converted-to.pdf`, naturalWidthPt: 118.8 });
      expect(documentGraphicsWatchPaths({ source, documentFileRef })).toContain(`${directory}/assets/PMI-r-eps-converted-to.pdf`);
    });
  }

  it("keeps the placeholder when there is no converted PDF", async () => {
    const directory = "/tmp/eps-unconverted";
    const { documentFileRef } = project(directory, false);
    for (const filename of ["assets/PMI-r", "assets/PMI-r.eps"]) {
      const source = String.raw`\includegraphics{${filename}}`;
      const resolver = await prepareDocumentGraphicsResolver({ source, documentFileRef });
      const resolution = resolver.resolve({ filename, options: options(), source, sourceStart: 0, sourceEnd: source.length });
      expect(resolution.status).toBe(filename.endsWith(".eps") ? "unsupported" : "missing");
      // Watched, so that a later conversion is picked up.
      expect(documentGraphicsWatchPaths({ source, documentFileRef })).toContain(`${directory}/assets/PMI-r-eps-converted-to.pdf`);
    }
  });

  it("prefers a PDF of the plain name, which comes first in \\Gin@extensions", async () => {
    const directory = "/tmp/eps-plain-pdf";
    const { reads, documentFileRef } = project(directory, true);
    const source = String.raw`\includegraphics{assets/PMI-r}`;
    await prepareDocumentGraphicsResolver({ source, documentFileRef });
    expect(reads[0]).toBe(`${directory}/assets/PMI-r.pdf`);
    expect(reads.at(-1)).toBe(`${directory}/assets/PMI-r-eps-converted-to.pdf`);
  });
});
