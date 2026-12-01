import type { PlatformTexFontFiles } from "@tikz-editor/app/platform/types";

/** Names per read: each is one request, sent together. */
export const WEB_TEX_FONT_FILES_PER_READ = 64;

/** How diagnostics name the files the site serves ("… not found in the font files of this web version"). */
export const WEB_TEX_FONT_FILES_LABEL = "the font files of this web version";

type FetchResponse = { ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer>; json(): Promise<unknown> };

export type WebTexFontFilesOptions = {
  /** The URL of the served directory (apps/web/texmf), ending in "/". */
  baseUrl: string;
  fetch?: (url: string) => Promise<FetchResponse>;
};

/**
 * The TeX font files the web app serves (apps/web/texmf, collected by
 * scripts/collect-web-tex-fonts.mjs): its manifest, fetched on the first
 * read, lists them; a name it does not list is not found without a request
 * (as every font's `.vf`, which the source asks for with its `.tfm`), and
 * the others are fetched in parallel. A failed request fails the read, so
 * `createTexFontFileSource` asks for those files again next time; a manifest
 * that could not be fetched is fetched again with the next read.
 */
export function createWebTexFontFiles(options: WebTexFontFilesOptions): PlatformTexFontFiles {
  const fetchFile: (url: string) => Promise<FetchResponse> = options.fetch ?? ((url: string) => globalThis.fetch(url));
  const url = (name: string) => `${options.baseUrl}${encodeURIComponent(name)}`;
  let manifest: Promise<ReadonlySet<string>> | null = null;

  const served = (): Promise<ReadonlySet<string>> => {
    manifest ??= (async () => {
      const response = await fetchFile(url("manifest.json"));
      if (!response.ok) throw new Error(`TeX font manifest: HTTP ${response.status}`);
      const value = await response.json();
      const files = typeof value === "object" && value !== null && "files" in value ? value.files : null;
      if (typeof files !== "object" || files === null) throw new Error("TeX font manifest without files");
      return new Set(Object.keys(files));
    })();
    manifest.catch(() => { manifest = null; });
    return manifest;
  };

  const get = async (name: string): Promise<Uint8Array> => {
    const response = await fetchFile(url(name));
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };

  return {
    maxNamesPerRead: WEB_TEX_FONT_FILES_PER_READ,
    label: WEB_TEX_FONT_FILES_LABEL,
    async read(names) {
      const files = await served();
      return Promise.all(names.map(name => (files.has(name) ? get(name) : Promise.resolve(null))));
    }
  };
}
