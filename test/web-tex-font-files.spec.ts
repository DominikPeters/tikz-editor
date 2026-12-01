import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { TEX_FILE_FONT_COMPANION, TEX_FILE_FONT_PACKAGES, TEX_FILE_FONT_SHAPES } from "../packages/core/src/text/tex/fonts/data/tex-file-faces.generated.js";
import { loadTexFontFromFiles, type TexFontFileSource } from "../packages/core/src/text/tex/fonts/tex-files/resolve.js";
import { setTexFontFileSource, texFontFileSource } from "../packages/core/src/text/tex/fonts/tex-files/source.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { getActiveEditorPlatform, setActiveEditorPlatform } from "../packages/app/src/platform/current.js";
import { createTexFontFileSource } from "../packages/app/src/platform/tex-font-files.js";
import { createBrowserPlatformAdapter } from "../apps/web/src/platform/browser-platform.js";
import { createWebTexFontFiles, WEB_TEX_FONT_FILES_LABEL } from "../apps/web/src/platform/tex-font-files.js";

const TEXMF = path.resolve(__dirname, "../apps/web/texmf");
const BASE = "https://example.test/editor/web/texmf/";
const text = (bytes: Uint8Array | null) => (bytes ? new TextDecoder().decode(bytes) : null);

type Response = { ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer>; json(): Promise<unknown> };
const response = (body: string | Uint8Array | null): Response => {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  return {
    ok: bytes !== null,
    status: bytes ? 200 : 404,
    arrayBuffer: async () => (bytes ?? new Uint8Array()).slice().buffer,
    json: async () => JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as unknown,
  };
};

/** A site serving `files` (and their manifest), noting each request. */
function fakeSite(files: Record<string, string>, base = BASE) {
  const requests: string[] = [];
  const manifest = JSON.stringify({ files: Object.fromEntries(Object.entries(files).map(([name, body]) => [name, body.length])) });
  const fetch = vi.fn(async (url: string) => {
    requests.push(url);
    const name = decodeURIComponent(url.slice(base.length));
    return response(name === "manifest.json" ? manifest : files[name] ?? null);
  });
  return { fetch, requests };
}

describe("the web platform's TeX font files", () => {
  it("fetches the manifest on the first read only, and no file it does not list", async () => {
    const site = fakeSite({ "ptmr8t.tfm": "tfm", "pdftex.map": "map" });
    const files = createWebTexFontFiles({ baseUrl: BASE, fetch: site.fetch });
    expect(site.requests).toEqual([]);
    expect((await files.read(["ptmr8t.tfm", "ptmr8t.vf", "pdftex.map"])).map(text)).toEqual(["tfm", null, "map"]);
    expect(await files.read(["nosuch.enc"])).toEqual([null]);
    expect(site.requests).toEqual([`${BASE}manifest.json`, `${BASE}ptmr8t.tfm`, `${BASE}pdftex.map`]);
    expect(files.label).toBe(WEB_TEX_FONT_FILES_LABEL);
  });

  it("requests a read's files together, under the base URL", async () => {
    const pending: { url: string; resolve: (value: Response) => void }[] = [];
    let manifestServed = false;
    const fetch = (url: string) => {
      if (!manifestServed && url.endsWith("manifest.json")) {
        manifestServed = true;
        return Promise.resolve(response(JSON.stringify({ files: { "a b.enc": 1, "c.pfb": 1, "d.tfm": 1 } })));
      }
      return new Promise<Response>((resolve) => { pending.push({ url, resolve }); });
    };
    const files = createWebTexFontFiles({ baseUrl: "/editor/web/texmf/", fetch });
    const read = files.read(["a b.enc", "c.pfb", "d.tfm"]);
    await vi.waitFor(() => { expect(pending).toHaveLength(3); });
    expect(pending.map(request => request.url)).toEqual(["/editor/web/texmf/a%20b.enc", "/editor/web/texmf/c.pfb", "/editor/web/texmf/d.tfm"]);
    for (const request of pending.reverse()) request.resolve(response(request.url.slice(-5)));
    expect((await read).map(text)).toEqual(["b.enc", "c.pfb", "d.tfm"]);
  });

  it("fails a read whose request failed and asks again next time, through the renderer's source", async () => {
    let failing = true;
    let manifestRequests = 0;
    const fetch = async (url: string) => {
      if (url.endsWith("manifest.json")) {
        manifestRequests++;
        return response(manifestRequests === 1 ? null : JSON.stringify({ files: { "8r.enc": 1, "ptmr8r.tfm": 1 } }));
      }
      if (failing && url.endsWith("8r.enc")) throw new TypeError("network down");
      return response(url.slice(BASE.length));
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const files = createWebTexFontFiles({ baseUrl: BASE, fetch });
    // The manifest could not be fetched: nothing is found, and it is fetched again.
    const first = createTexFontFileSource(files);
    await expect(first.read("8r.enc")).rejects.toThrow();
    const source = createTexFontFileSource(files);
    expect(source.label).toBe(WEB_TEX_FONT_FILES_LABEL);
    // One file failing fails its read: both are asked again.
    const both = [source.read("8r.enc"), source.read("ptmr8r.tfm")];
    await expect(both[0]).rejects.toThrow("network down");
    await expect(both[1]).rejects.toThrow("network down");
    failing = false;
    expect(text(await source.read("8r.enc"))).toBe("8r.enc");
    expect(text(await source.read("ptmr8r.tfm"))).toBe("ptmr8r.tfm");
    expect(manifestRequests).toBe(2);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe("the web platform", () => {
  const original = getActiveEditorPlatform();
  afterEach(() => { setActiveEditorPlatform(original); });

  it("registers the files the site serves as the renderer's source, under the app's base", async () => {
    const site = fakeSite({ "ptmr8t.tfm": "tfm" }, "/texmf/");
    vi.stubGlobal("fetch", site.fetch);
    try {
      setActiveEditorPlatform(createBrowserPlatformAdapter());
      expect(texFontFileSource()?.label).toBe(WEB_TEX_FONT_FILES_LABEL);
      expect(site.requests).toEqual([]);
      expect(text(await texFontFileSource()!.read("ptmr8t.tfm"))).toBe("tfm");
      // Vitest's base URL is "/", as the dev server's.
      expect(site.requests).toEqual(["/texmf/manifest.json", "/texmf/ptmr8t.tfm"]);
    } finally {
      vi.unstubAllGlobals();
    }
    setActiveEditorPlatform(createBrowserPlatformAdapter({ texFontFiles: null }));
    expect(texFontFileSource()).toBeNull();
  });
});

// The files committed in apps/web/texmf (scripts/collect-web-tex-fonts.mjs).
const servedFetch = (requests: string[]) => async (url: string) => {
  const name = decodeURIComponent(url.slice(BASE.length));
  requests.push(name);
  const file = path.join(TEXMF, name);
  return response(existsSync(file) ? new Uint8Array(readFileSync(file)) : null);
};

function kpsewhich(file: string): Uint8Array | null {
  try {
    const found = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
    return found ? readFileSync(found) : null;
  } catch {
    return null;
  }
}
const haveTex = kpsewhich("phvr7t.tfm") !== null;

describe("the files the web app serves", () => {
  afterEach(() => { setTexFontFileSource(null); });

  it("hold every font of the face table and the collector's lists, as the readers load them", async () => {
    const requests: string[] = [];
    const files = createTexFontFileSource(createWebTexFontFiles({ baseUrl: BASE, fetch: servedFetch(requests) }));
    const config = JSON.parse(readFileSync(path.resolve(__dirname, "../scripts/web-tex-fonts.json"), "utf8")) as { fonts: Record<string, string[]>; exclude?: Record<string, string> };
    // The families only an excluded package (newtxtext) sets are not served.
    const familiesOf = (name: string) => { const setup = TEX_FILE_FONT_PACKAGES[name]; return setup ? [setup.rm, setup.sf, setup.tt] : []; };
    const excluded = Object.keys(config.exclude ?? {});
    const served = new Set(Object.keys(TEX_FILE_FONT_PACKAGES).filter(name => !excluded.includes(name)).flatMap(familiesOf));
    const unserved = new Set(excluded.flatMap(familiesOf).filter(family => family !== undefined && !served.has(family)));
    const tfms = new Set([
      ...Object.entries(TEX_FILE_FONT_SHAPES).filter(([key]) => !unserved.has(key.split("/")[1] ?? "")).flatMap(([, value]) => typeof value === "string" ? [value] : value.map(([, face]) => face)),
      ...Object.values(config.fonts).flat(),
      // The TS1 faces of the served families (\textquotesingle and kin).
      ...Object.entries(TEX_FILE_FONT_COMPANION).filter(([family]) => !unserved.has(family)).flatMap(([, { faces }]) => faces),
    ]);
    expect(unserved).toEqual(new Set(["ntxtlf", "qhv", "ntxtt"]));
    expect(await files.read("ntx-Regular-tlf-ot1.tfm")).toBeNull();
    for (const tfm of tfms) {
      const font = await loadTexFontFromFiles(tfm, files);
      expect(Array.from({ length: 256 }, (_, code) => font.outline(code)).some(outline => outline.startsWith("M")), tfm).toBe(true);
    }
    // Only listed files are requested; none is missing.
    const listed = Object.keys((JSON.parse(readFileSync(path.join(TEXMF, "manifest.json"), "utf8")) as { files: Record<string, number> }).files);
    expect(requests.filter(name => !listed.includes(name) && name !== "manifest.json")).toEqual([]);
  });

  const deck = String.raw`\documentclass{beamer}
\usepackage{times}
\begin{document}
\begin{frame}{Frame Title, AVATAR}
Caf\'e na\"ive ` + "``office''" + String.raw` -- Wolf. \textbf{Bold} \textit{italic} \textrm{Roman fi} \texttt{code}.
\begin{itemize}
\item {\large Large} item, \textsc{Caps}.
\end{itemize}
Math $x+1$.
\end{frame}
\end{document}`;
  const render = async (source: TexFontFileSource) => {
    setTexFontFileSource(source);
    const prepared = prepareBeamerDocument(deck);
    const frame = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 0 }));
    const glyphs = buildNativeBeamerPageTrace(frame, computerModernTexMetricProvider).lines.flatMap(line => line.glyphs)
      .map(glyph => ({ font: glyph.fontName, x: glyph.x, y: glyph.y }));
    return { diagnostics: frame.diagnostics, glyphs, svg: frame.svg.svg };
  };

  it("set a deck with times in its fonts", async () => {
    const requests: string[] = [];
    const web = await render(createTexFontFileSource(createWebTexFontFiles({ baseUrl: BASE, fetch: servedFetch(requests) })));
    expect(web.diagnostics).toEqual([]);
    expect([...new Set(web.glyphs.map(glyph => glyph.font))].sort()).toEqual(["cmss10", "msam10", "pcrr7t", "phvb7t", "phvr7t", "phvrc7t", "phvro7t", "ptmr7t"]);
    expect(requests).toContain("uhvr8a.pfb");
  });

  it.skipIf(!haveTex)("set it as the TeX installation's files do", async () => {
    const web = await render(createTexFontFileSource(createWebTexFontFiles({ baseUrl: BASE, fetch: servedFetch([]) })));
    const desktop = await render({ read: (file: string) => Promise.resolve(kpsewhich(file)) });
    expect(desktop.diagnostics).toEqual([]);
    expect(web.glyphs).toEqual(desktop.glyphs);
    expect(web.svg).toBe(desktop.svg);
  });

  it("name themselves when a package's file is not among them", async () => {
    const served = createWebTexFontFiles({ baseUrl: BASE, fetch: servedFetch([]) });
    const web = await render(createTexFontFileSource({ ...served, read: async (names) => (await served.read(names)).map((bytes, index) => (names[index] === "uhvr8a.pfb" ? null : bytes)) }));
    expect(web.diagnostics.map(diagnostic => diagnostic.message)).toEqual(["Package 'times': uhvr8a.pfb not found in the font files of this web version. Latin Modern is used instead."]);
  });
});
