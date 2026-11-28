import { vi } from "vitest";

import * as glyphOutlines from "../../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { graphicsFuzzPlatform, graphicsFuzzPdfRasterizer } from "./graphics-platform.js";

export type ComputeModule = typeof import("../../packages/app/src/compute.js");

const GLYPH_OUTLINES = "../../packages/core/src/text/tex/fonts/glyph-outlines.js";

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
 * Glyph outlines are immutable font data, so the instances share the copy the
 * test setup loaded rather than loading and installing it again. `mocks`
 * replace modules in this instance only.
 */
export async function freshComputeModule(mocks: readonly ModuleMock[] = []): Promise<ComputeModule> {
  vi.resetModules();
  vi.doMock(GLYPH_OUTLINES, () => glyphOutlines);
  for (const mock of mocks) vi.doMock(mock.path, mock.factory as never);
  try {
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
    vi.doUnmock(GLYPH_OUTLINES);
    for (const mock of mocks) vi.doUnmock(mock.path);
  }
}
