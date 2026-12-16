/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TikzJaxModal } from "../../packages/app/src/ui/TikzJaxModal";
import { compileWithTikzJax, svgContainsScript } from "../../packages/app/src/ui/compiled-picture";

const { openPdfDocument } = vi.hoisted(() => ({ openPdfDocument: vi.fn() }));
vi.mock("../../packages/app/src/pdf-asset-rasterizer", () => ({ openPdfDocument, warmPdfViewer: vi.fn() }));

const source = String.raw`\begin{tikzpicture}\draw (0,0) -- (1,1);\end{tikzpicture}`;
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 12"><text id="compiler-label">α &amp; β</text></svg>';
const encoded = (text: string) => "data:image/svg+xml;base64," + Buffer.from(text).toString("base64");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("compiles the selected picture to PDF, shows logs as text and saves the original bytes", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const pdf = new Uint8Array([37, 80, 68, 70]);
  const compileToPdf = vi.fn(async () => ({ pdf, marks: "", log: "<b>PDF log</b>", hadErrors: false }));
  const exportFile = vi.fn(async () => true);
  const destroy = vi.fn();
  const getPage = vi.fn(async () => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 20 * scale, height: 10 * scale }),
    render: () => ({ promise: Promise.resolve(), cancel() {} }), cleanup() {}
  }));
  openPdfDocument.mockResolvedValueOnce({ loadingTask: { destroy }, numPages: 1, getPage });
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: (entries: { contentRect: { width: number; height: number } }[]) => void) {}
    observe() { this.callback([{ contentRect: { width: 800, height: 600 } }]); }
    disconnect() {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as CanvasRenderingContext2D);
  const click = async (label: string) => act(async () => {
    Array.from(host.querySelectorAll("button")).find(b => b.textContent === label)!.click();
  });
  try {
    await act(async () => {
      root.render(React.createElement(TikzJaxModal, {
        source: source + "\n" + "\\begin{tikzpicture}\\node {\\includegraphics{figure.png}};\\end{tikzpicture}",
        activeRootId: "figure:1", buildKey: "doc", latex: { compileToPdf }, exportFile,
        documentFileRef: { provider: "desktop-fs", kind: "file", name: "a.tex", path: "/my project/a.tex" },
        onClose() {}
      }));
    });
    expect(compileToPdf).toHaveBeenCalledWith(expect.stringContaining("\\documentclass[border=2pt]{standalone}"), {
      sourceDirectory: "/my project", engine: "pdflatex", buildKey: "doc", picture: true
    });
    expect(compileToPdf).toHaveBeenCalledWith(expect.stringContaining("figure.png"), expect.anything());
    expect(compileToPdf).not.toHaveBeenCalledWith(expect.stringContaining("\\draw"), expect.anything());
    expect(openPdfDocument).toHaveBeenCalledWith(pdf);
    expect(getPage).toHaveBeenCalledWith(1);
    expect(host.querySelector("canvas")).not.toBeNull();
    expect(host.textContent).not.toContain("Download SVG");
    await click("Show Log");
    expect(host.querySelector("pre")?.textContent).toBe("<b>PDF log</b>");
    expect(host.querySelector("pre b")).toBeNull();
    await click("Save PDF…");
    expect(exportFile).toHaveBeenCalledWith([pdf], { fileName: "tikz.pdf", mimeType: "application/pdf" });
    await click("Show Image");
    expect(host.querySelector("canvas")).not.toBeNull();
    expect(compileToPdf).toHaveBeenCalledOnce();
    expect(destroy).not.toHaveBeenCalled();
  } finally {
    await act(async () => { root.unmount(); });
  }
  expect(destroy).toHaveBeenCalledOnce();
});

it.each([
  { kind: "ordinary", output: svg, warn: false },
  { kind: "scripted", output: svg.replace("</svg>", "<script>/* example */</script></svg>"), warn: true }
])("keeps $kind web output in image context and warns only for scripting", async ({ output, warn }) => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const { worker, send } = mockCompiler();
  const button = (label: string) => Array.from(host.querySelectorAll("button")).find(b => b.textContent === label)!;
  const click = async (label: string) => act(async () => { button(label).click(); });
  const tab = { document: document.implementation.createHTMLDocument(), opener: window };
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  let href = "";
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    href = this.href;
  });
  try {
    await act(async () => {
      root.render(React.createElement(TikzJaxModal, { source, activeRootId: null, buildKey: "web", onClose() {} }));
    });
    send({ type: "init" });
    send({ type: "result", uid: 1 });
    await act(async () => {
      send({ type: "result", uid: 2, payload: output });
      await vi.waitFor(() => expect(worker.terminate).toHaveBeenCalledOnce());
    });
    const picture = () => host.querySelector<HTMLImageElement>('img[alt="Compiled picture"]');
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
      expect(picture()?.src).toBe(encoded(output));
    });
    expect(host.querySelector("#compiler-label")).toBeNull();
    expect(button("Download SVG").disabled).toBe(true);
    const warning = "This SVG can run scripts when opened.";
    expect(host.textContent).not.toContain(warning);
    await act(async () => { picture()!.dispatchEvent(new Event("load")); });
    expect(host.textContent?.includes(warning)).toBe(warn);
    expect(host.querySelector("script")).toBeNull();
    await click("Download SVG");
    expect(href).toBe(encoded(output));
    expect(picture()?.src).toBe(encoded(output));
    await click("Open in New Tab");
    expect(tab.opener).toBeNull();
    expect(tab.document.querySelector("img")?.src).toBe(encoded(output));
    expect(tab.document.querySelector("svg")).toBeNull();
    await act(async () => { picture()!.dispatchEvent(new Event("error")); });
    expect(host.textContent).toContain("could not be decoded");
    expect(host.textContent).not.toContain(warning);
    expect(button("Download SVG").disabled).toBe(true);
    expect(host.querySelector("#compiler-label")).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
  }
});

it.each([
  ['<g><s:script xmlns:s="http://www.w3.org/2000/svg" href="example.js"/></g>', true],
  ['<g onclick="void 0"/>', true],
  ['<a href="javascript:void(0)"/>', true],
  ['<text>&lt;script&gt;</text><!-- <script/> --><desc><![CDATA[<script/>]]></desc>', false],
  ['<g data-onclick="example"><a href="https://example.com/script"/></g>', false]
] as const)("checks the parsed SVG for scripts in %s", (fragment, warn) => {
  expect(svgContainsScript(svg.replace("</svg>", fragment + "</svg>"))).toBe(warn);
});

function mockCompiler() {
  const terminate = vi.fn();
  const revokeObjectURL = vi.fn();
  const postMessage = vi.fn<(message: { args: [string, object?] }) => void>();
  const worker = { postMessage, terminate, onmessage: (_event: MessageEvent) => {} };
  const send = (data: unknown) => worker.onmessage(new MessageEvent("message", { data }));
  vi.stubGlobal("Worker", class { constructor() { return worker; } });
  vi.stubGlobal("URL", { createObjectURL: () => "blob:worker", revokeObjectURL });
  const fetch = vi.fn(async () => ({
    ok: true, blob: async () => new Blob(), arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer
  }));
  vi.stubGlobal("fetch", fetch);
  return { worker, send, revokeObjectURL, fetch };
}

it.each(["figure:1", null])("sends TikZJax just the picture and its dependencies for selection %s", async (activeRootId) => {
  const root = createRoot(document.createElement("div"));
  const { worker, send } = mockCompiler();
  const first = "\\begin{tikzpicture}\\draw[accent] (0,0) -- (1,1);\\end{tikzpicture}";
  const second = "\\begin{tikzpicture}\\draw[->,accent] (0,0) -- \\endpoint;\\end{tikzpicture}";
  const shared = ["\\colorlet{tone}{blue}", "\\tikzset{accent/.style={draw=tone}}"];
  const documentSource = [
    "\\documentclass{article}", "\\usepackage{tikz}", "\\def\\endpoint{(2,1)}", "\\def\\unused{unused}",
    ...shared, "\\begin{document}", first, "Text between figures.", second, "\\end{document}"
  ].join("\n");
  try {
    await act(async () => {
      root.render(React.createElement(TikzJaxModal, {
        source: documentSource, activeRootId, buildKey: "web", onClose() {}
      }));
    });
    send({ type: "init" });
    send({ type: "result", uid: 1 });
    const preamble = activeRootId === null ? shared : ["\\usetikzlibrary{arrows.meta}", "\\def\\endpoint{(2,1)}", ...shared];
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      type: "run", uid: 2, method: "texify",
      args: [activeRootId === null ? first : second, { addToPreamble: preamble.join("\n") + "\n" }]
    });
  } finally {
    await act(async () => { root.unmount(); });
  }
});

it.each([1, 2])("selects the nested picture on Beamer step %i in the web preview", async (overlayStep) => {
  const root = createRoot(document.createElement("div"));
  const { worker, send } = mockCompiler();
  const deck = [
    "\\documentclass{beamer}", "\\begin{document}",
    "\\begin{frame}", source, "\\end{frame}",
    "\\begin{frame}", source, "\\begin{tikzpicture}",
    "\\draw (0,0) -- (\\linewidth,0);",
    "\\only<1>{\\node {First};}", "\\only<2>{\\node {Second};}",
    "\\end{tikzpicture}", "\\end{frame}", "\\end{document}"
  ].join("\n");
  try {
    await act(async () => {
      root.render(React.createElement(TikzJaxModal, {
        source: deck, activeRootId: "frame:1:tikzpicture:1", overlayStep,
        documentLengths: { textwidth: 150, linewidth: 120 }, buildKey: "web", onClose() {}
      }));
    });
    send({ type: "init" });
    send({ type: "result", uid: 1 });
    const [body, options] = worker.postMessage.mock.lastCall?.[0].args ?? [];
    const label = overlayStep === 1 ? "First" : "Second";
    expect(body?.replace(/\s+/gu, "")).toBe(
      "\\setlength{\\linewidth}{120pt}%\\begin{tikzpicture}\\draw(0,0)--(\\linewidth,0);\\node{" + label + "};\\end{tikzpicture}"
    );
    expect(options).toEqual({ addToPreamble: "\\setlength{\\textwidth}{150pt}\n" });
  } finally {
    await act(async () => { root.unmount(); });
  }
});

it("uses the pinned compiler worker and embeds only the referenced manifest fonts", async () => {
  const { worker, send, revokeObjectURL, fetch } = mockCompiler();
  const result = compileWithTikzJax({ body: source, preamble: [] }, new AbortController().signal);
  await vi.waitFor(() => expect(worker).toHaveProperty("onerror"));
  send({ type: "init" });
  expect(worker.postMessage).toHaveBeenCalledWith(expect.objectContaining({ method: "load", uid: 1 }));
  send({ type: "result", uid: 1 });
  expect(worker.postMessage).toHaveBeenCalledWith({ type: "run", uid: 2, method: "texify", args: [source, {}] });
  const payload = svg.replace("<text", '<g font-family="unknown"/><g font-family="cmr10"/><text font-family="cmr10"');
  send({ type: "result", uid: 2, payload });
  expect(await result).toContain("font-family:cmr10;src:url(data:font/woff2;base64,AQID)");
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/run-tex.js"), expect.objectContaining({ integrity: expect.stringMatching(/^sha384-/u) }));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/fonts/cmr10.woff2"), expect.anything());
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(revokeObjectURL).toHaveBeenCalledWith("blob:worker");
});

it("terminates a cancelled compilation and revokes the worker URL", async () => {
  const { worker, revokeObjectURL } = mockCompiler();
  const controller = new AbortController();
  const result = compileWithTikzJax({ body: source, preamble: [] }, controller.signal);
  await vi.waitFor(() => expect(worker).toHaveProperty("onerror"));
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(revokeObjectURL).toHaveBeenCalledOnce();
});

it("uses the same image-only preview when native compilation fails and the user chooses TikZJax", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const latex = {
    compileToPdf: async (): Promise<never> => { throw new Error("TeX failed"); }
  };
  const { worker, send } = mockCompiler();
  const second = "\\begin{tikzpicture}\\fill (0,0) circle (1);\\end{tikzpicture}";
  try {
    await act(async () => {
      root.render(React.createElement(TikzJaxModal, {
        source: source + "\n" + second, activeRootId: "figure:1", buildKey: "doc", latex, onClose() {}
      }));
    });
    expect(host.textContent).toContain("TeX failed");
    expect(worker.postMessage).not.toHaveBeenCalled();
    const fallback = Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("Continue with TikZJax"));
    await act(async () => { fallback!.click(); });
    send({ type: "init" });
    send({ type: "result", uid: 1 });
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: "run", uid: 2, method: "texify", args: [second, {}] });
    await act(async () => {
      send({ type: "result", uid: 2, payload: svg });
      await vi.waitFor(() => expect(worker.terminate).toHaveBeenCalledOnce());
    });
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
      expect(host.querySelector("img")?.src).toBe(encoded(svg));
    });
    expect(host.querySelector("#compiler-label")).toBeNull();
    expect(document.querySelector('script[type="text/tikz"]')).toBeNull();
  } finally {
    await act(async () => { root.unmount(); });
  }
});

it("projects the selected Beamer overlay and respects a disabled fallback when pdfLaTeX is missing", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const compileToPdf = vi.fn(async () => { throw new Error("Failed to spawn pdfLaTeX"); });
  const deck = [
    "\\documentclass{beamer}", "\\begin{document}", "\\begin{frame}", "\\begin{tikzpicture}",
    "\\only<1>{\\node {First};}", "\\only<2>{\\node {Second};}",
    "\\end{tikzpicture}", "\\end{frame}", "\\end{document}"
  ].join("\n");
  try {
    await act(async () => {
      root.render(React.createElement(TikzJaxModal, {
        source: deck, activeRootId: "frame:0:tikzpicture:0", overlayStep: 2, buildKey: "deck-picture",
        latex: { compileToPdf }, allowFallback: false, onClose() {}
      }));
    });
    expect(compileToPdf).toHaveBeenCalledWith(expect.stringContaining("Second"), expect.anything());
    expect(compileToPdf).not.toHaveBeenCalledWith(expect.stringContaining("First"), expect.anything());
    expect(host.textContent).toContain("pdfLaTeX not found");
    expect(host.textContent).not.toContain("TikZJax");
  } finally {
    await act(async () => { root.unmount(); });
  }
});

it("releases a PDF that finishes opening after the picture dialog closes", async () => {
  const root = createRoot(document.createElement("div"));
  const destroy = vi.fn();
  let finish!: () => void;
  openPdfDocument.mockReturnValueOnce(new Promise(resolve => {
    finish = () => { resolve({ loadingTask: { destroy } }); };
  }));
  const compileToPdf = async () => ({ pdf: new Uint8Array([1]), marks: "", log: "", hadErrors: false });
  await act(async () => {
    root.render(React.createElement(TikzJaxModal, { source, activeRootId: null, buildKey: "doc", latex: { compileToPdf }, onClose() {} }));
  });
  await act(async () => { root.unmount(); });
  await act(async () => { finish(); });
  expect(destroy).toHaveBeenCalledOnce();
});
