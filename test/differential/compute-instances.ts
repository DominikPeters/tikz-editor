import { vi } from "vitest";

import { TEX_GLYPH_OUTLINE_LOADERS } from "../../packages/core/src/text/tex/fonts/data/outlines/index.generated.js";
import { parseGeneratedTexGlyphOutlines } from "../../packages/core/src/text/tex/fonts/generated-data.js";
import { graphicsFuzzPlatform, graphicsFuzzPdfRasterizer } from "./graphics-platform.js";

export type ComputeModule = typeof import("../../packages/app/src/compute.js");

const bundledOutlines = Promise.all(Object.entries(TEX_GLYPH_OUTLINE_LOADERS).map(async ([fontId, load]) =>
  [fontId, parseGeneratedTexGlyphOutlines((await load()).default)] as const
));

/** A module replaced in one instance, as vi.doMock takes it (paths relative to this file). */
export type ModuleMock = { path: string; factory: (importOriginal: () => Promise<unknown>) => unknown };

const fileChangeHandlers = new WeakMap<ComputeModule, (path: string) => void>();

/**
 * What the app's file-change listener does in `instance`'s module graph when
 * the watcher reports `path` changed (App.tsx: `invalidateImageAssetPath`,
 * then a render with a new asset refresh token).
 */
export function notifyProjectFileChanged(instance: ComputeModule, path: string): void {
  const handler = fileChangeHandlers.get(instance);
  if (!handler) throw new Error("Not a compute module from freshComputeModule.");
  handler(path);
}

/**
 * A compute module with its own copy of every module-level cache (parse and
 * semantic sessions, the deck session and page cache, syntax indexes, scans).
 * Only the parsed bundled glyph data is shared. Each instance owns its font
 * provider registry, which would otherwise retain the discarded module graphs.
 * `mocks` replace modules in this instance only.
 */
export async function freshComputeModule(mocks: readonly ModuleMock[] = []): Promise<ComputeModule> {
  const outlines = await bundledOutlines;
  vi.resetModules();
  for (const mock of mocks) vi.doMock(mock.path, mock.factory as never);
  try {
    const glyphOutlines = await import("../../packages/core/src/text/tex/fonts/glyph-outlines.js");
    for (const [fontId, paths] of outlines) glyphOutlines.installTexGlyphOutlines(fontId, paths);
    const platform = await import("../../packages/app/src/platform/current.js");
    platform.setActiveEditorPlatform(graphicsFuzzPlatform(platform.getActiveEditorPlatform()));
    const pdf = await import("../../packages/app/src/pdf-asset-rasterizer.js");
    pdf.setPdfAssetRasterizerForTests(graphicsFuzzPdfRasterizer);
    const compute = await import("../../packages/app/src/compute.js");
    const assets = await import("../../packages/app/src/image-asset-cache.js");
    fileChangeHandlers.set(compute, assets.invalidateImageAssetPath);
    return compute;
  } finally {
    vi.resetModules();
    for (const mock of mocks) vi.doUnmock(mock.path);
  }
}
