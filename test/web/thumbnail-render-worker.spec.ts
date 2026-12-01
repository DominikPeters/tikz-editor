import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThumbnailRenderRequest, ThumbnailWorkerRequestMessage } from "../../packages/app/src/ui/workers/thumbnail-worker-types";

const mocks = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock("@tikz-editor/core/render/index", () => ({ renderTikzToSvgAsync: mocks.render }));
vi.mock("@tikz-editor/core/text/tex/fonts/glyph-outlines", () => ({
  withTexGlyphOutlines: (render: () => Promise<unknown>) => render(),
  settleTexGlyphOutlineLoads: () => Promise.resolve(),
  // Modules that load fonts and hyphenation patterns on demand register with these.
  registerTexFontDataProvider: () => {},
  trackTexFontDataLoad: (_key: string, load: Promise<unknown>) => load.then(() => {}),
  invalidateTexFontData: () => {}
}));
vi.mock("@tikz-editor/core/beamer/index", () => ({ prepareBeamerDocument: vi.fn(), setRuntimeHarfBuzzLoader: vi.fn() }));

describe("thumbnail render worker lifecycle", () => {
  const worker = {
    onmessage: null as ((event: MessageEvent<ThumbnailWorkerRequestMessage>) => void) | null,
    postMessage: vi.fn()
  };
  const send = (message: ThumbnailWorkerRequestMessage) => {
    worker.onmessage?.({ data: message } as MessageEvent<ThumbnailWorkerRequestMessage>);
  };
  const request = (groupId: string): ThumbnailRenderRequest => ({
    type: "render", requestId: groupId, groupId, source: "", figureId: "figure:0", figureSignature: "signature",
    parseOptions: { activeRootId: "figure:0", includeContextDefinitions: true }
  });
  const flush = async () => {
    for (let index = 0; index < 6; index++) await Promise.resolve();
  };

  beforeEach(async () => {
    vi.resetModules();
    mocks.render.mockReset().mockResolvedValue({ svg: { svg: "<svg/>" } });
    worker.postMessage.mockReset();
    vi.stubGlobal("self", worker);
    await import("../../packages/app/src/ui/workers/thumbnail-render.worker");
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("drops registered image resolvers while an in-progress render keeps its resolver", async () => {
    send({ type: "registerGraphics", bundle: { version: 1, cacheKey: "graphics", entries: [] } });
    send({ ...request("first"), graphicsPreviewBundleKey: "graphics" });
    send({ type: "unregisterGraphics", cacheKey: "graphics" });
    send({ ...request("second"), graphicsPreviewBundleKey: "graphics" });
    await flush();
    expect(mocks.render).toHaveBeenCalledTimes(2);
    expect(mocks.render.mock.calls[0]?.[1].evaluate.graphicsResolver.cacheKey).toBe("graphics");
    expect(mocks.render.mock.calls[1]?.[1].evaluate.graphicsResolver).toBeUndefined();
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
  });

  it("removes queued work and suppresses the result of cancelled running work", async () => {
    let finish!: (value: { svg: { svg: string } }) => void;
    mocks.render.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    send(request("cancelled"));
    send({ ...request("cancelled"), requestId: "queued" });
    send({ type: "cancelGroup", groupId: "cancelled" });
    finish({ svg: { svg: "<svg/>" } });
    await flush();
    expect(mocks.render).toHaveBeenCalledTimes(1);
    expect(worker.postMessage).not.toHaveBeenCalled();
  });

  it("does not retain cancellation marks for groups with no running work", async () => {
    send({ type: "cancelGroup", groupId: "idle" });
    send(request("idle"));
    await flush();
    expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({ groupId: "idle", ok: true }));
  });

  it("reads TeX font files through the main thread once told they are available", async () => {
    const { texFontFileSource } = await import("@tikz-editor/core/text/tex/fonts/tex-files/source");
    expect(texFontFileSource()).toBeNull();
    send({ type: "texFontFiles", available: true });
    const source = texFontFileSource();
    expect(source).not.toBeNull();

    const tfm = source!.read("ptmr8t.tfm");
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
    const ask = worker.postMessage.mock.calls[0]?.[0] as { type: string; readId: number; names: string[] };
    expect(ask).toMatchObject({ type: "readTexFontFiles", names: ["ptmr8t.tfm", "ptmr8t.vf"] });
    send({ type: "texFontFilesRead", readId: ask.readId, files: [new Uint8Array([9]).buffer, null] });
    expect(await tfm).toEqual(new Uint8Array([9]));
    expect(await source!.read("ptmr8t.vf")).toBeNull();
    expect(worker.postMessage).toHaveBeenCalledTimes(1);

    send({ type: "texFontFiles", available: false });
    expect(texFontFileSource()).toBeNull();
  });

  it("fails a TeX font file read the main thread could not make, so it is asked again later", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { texFontFileSource } = await import("@tikz-editor/core/text/tex/fonts/tex-files/source");
    send({ type: "texFontFiles", available: true });
    const tfm = texFontFileSource()!.read("ptmr8t.tfm");
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
    const ask = worker.postMessage.mock.calls[0]?.[0] as { readId: number };
    send({ type: "texFontFilesRead", readId: ask.readId, files: [], failed: true });
    await expect(tfm).rejects.toThrow();
    // Asked again on the next read.
    void texFontFileSource()!.read("ptmr8t.tfm").catch(() => undefined);
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
    warn.mockRestore();
    send({ type: "texFontFiles", available: false });
  });
});
