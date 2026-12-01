import type { TexFontFileSource } from "@tikz-editor/core/text/tex/fonts/tex-files/resolve";
import type { PlatformTexFontFiles } from "./types.js";

type Waiter = { resolve: (bytes: Uint8Array | null) => void };

/**
 * The renderer's TeX font file source over a platform's batched reads.
 * Reads asked for while the renderer is busy go out together after the
 * current task (one font's metric, virtual font and map file, or every font
 * of a document), each file is fetched once per session, and asking for
 * `name.tfm` also asks for `name.vf`, which TeX reads next for every font it
 * sets. A failed read answers null and is asked again next time.
 */
export function createTexFontFileSource(files: PlatformTexFontFiles): TexFontFileSource {
  const known = new Map<string, Promise<Uint8Array | null>>();
  let pending: Map<string, Waiter> | null = null;

  const flush = (): void => {
    const batch = pending;
    pending = null;
    if (!batch) return;
    const names = [...batch.keys()];
    const size = Math.max(1, files.maxNamesPerRead);
    for (let start = 0; start < names.length; start += size) {
      const chunk = names.slice(start, start + size);
      void files.read(chunk).then(
        (results) => {
          chunk.forEach((name, index) => { batch.get(name)?.resolve(results[index] ?? null); });
        },
        (error: unknown) => {
          console.warn("[tikz-editor] Reading TeX font files failed", error);
          for (const name of chunk) {
            known.delete(name);
            batch.get(name)?.resolve(null);
          }
        }
      );
    }
  };

  const request = (name: string): Promise<Uint8Array | null> => {
    const existing = known.get(name);
    if (existing) return existing;
    if (!pending) {
      pending = new Map();
      setTimeout(flush, 0);
    }
    const queue = pending;
    const promise = new Promise<Uint8Array | null>((resolve) => { queue.set(name, { resolve }); });
    known.set(name, promise);
    return promise;
  };

  return {
    ...(files.label !== undefined ? { label: files.label } : {}),
    read(file) {
      const bytes = request(file);
      const companion = /^(.+)\.tfm$/iu.exec(file);
      if (companion) void request(`${companion[1]}.vf`);
      return bytes;
    }
  };
}
