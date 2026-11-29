import { describe, expect, it } from "vitest";
import { applyDeckDocumentEditAction, buildDeckDocumentInspector, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { scanBeamerPoster } from "../packages/core/src/beamer/poster.js";
import type { DeckPosterPageKey } from "../packages/core/src/beamer/document-poster-edits.js";

// The document inspector's poster page (design/beamerposter.md, Poster
// editing), written as beamerposter 1.13 reads its options.

const poster = (load: string, preamble = "") => String.raw`\documentclass[final]{beamer}
${load}
\usetheme{Berlin}
${preamble}
\begin{document}\begin{frame}{Poster}x\end{frame}\end{document}`;

function edit(source: string, key: DeckPosterPageKey, value: string | null): string {
  const result = applyDeckDocumentEditAction(source, { kind: "deckSetPosterPage", key, value });
  if (result.kind !== "success") throw new Error(`expected an edit: ${"reason" in result ? result.reason : result.kind}`);
  return result.newSource;
}
const load = (source: string) => /\\usepackage(\[[^\]]*\])?\{beamerposter\}/u.exec(source)?.[0];
const settings = (source: string) => scanBeamerPoster(scanBeamerDocument(source));
const page = (source: string) => buildDeckDocumentInspector(scanBeamerDocument(source)).page;

describe("poster page edits", () => {
  it("rewrites the size in place and keeps the other options", () => {
    const source = poster(String.raw`\usepackage[size=a0, orientation=portrait,scale=1.0]{beamerposter}`);
    const next = edit(source, "size", "a1");
    expect(load(next)).toBe(String.raw`\usepackage[size=a1, orientation=portrait,scale=1.0]{beamerposter}`);
    expect(settings(next)).toMatchObject({ size: "a1", portrait: true });
  });

  it("adds options to a bare load and writes portrait only where it changes the page", () => {
    const source = poster(String.raw`\usepackage{beamerposter}`);
    expect(applyDeckDocumentEditAction(source, { kind: "deckSetPosterPage", key: "orientation", value: "landscape" })).toMatchObject({ kind: "success", newSource: source });
    const next = edit(source, "orientation", "portrait");
    expect(load(next)).toBe(String.raw`\usepackage[orientation=portrait]{beamerposter}`);
    expect(load(edit(next, "orientation", "landscape"))).toBe(String.raw`\usepackage[orientation=landscape]{beamerposter}`);
  });

  it("starts a custom size from the current page and drops width and height on leaving it", () => {
    const source = poster(String.raw`\usepackage[size=a1,orientation=portrait]{beamerposter}`);
    const custom = edit(source, "size", "custom");
    expect(load(custom)).toBe(String.raw`\usepackage[size=custom,orientation=portrait,width=59.4,height=84.1]{beamerposter}`);
    expect(settings(custom)?.geometryPaper.widthPt).toBeCloseTo(settings(source)?.geometryPaper.widthPt ?? 0, 1);
    expect(load(edit(custom, "size", "a2"))).toBe(String.raw`\usepackage[size=a2,orientation=portrait]{beamerposter}`);
  });

  it("turns a custom size by swapping its width and height, which is what orientation means for it", () => {
    // Gemini's load: orientation has no effect on a custom size.
    const source = poster(String.raw`\usepackage[size=custom,width=118.9,height=84.1,scale=1.0]{beamerposter}`);
    expect(page(source).find(field => field.id === "poster-orientation")).toMatchObject({ value: "landscape" });
    const next = edit(source, "orientation", "portrait");
    expect(load(next)).toBe(String.raw`\usepackage[size=custom,width=84.1,height=118.9,scale=1.0]{beamerposter}`);
    expect(page(next).find(field => field.id === "poster-orientation")).toMatchObject({ value: "portrait" });
  });

  it("writes width and height in cm, turning a named size into a custom one", () => {
    const source = poster(String.raw`\usepackage[size=custom,width=118.9,height=84.1]{beamerposter}`);
    expect(load(edit(source, "width", "100"))).toBe(String.raw`\usepackage[size=custom,width=100,height=84.1]{beamerposter}`);
    const named = poster(String.raw`\usepackage[size=a0]{beamerposter}`);
    expect(load(edit(named, "height", "90.5"))).toBe(String.raw`\usepackage[size=custom,width=118.9,height=90.5]{beamerposter}`);
    expect(applyDeckDocumentEditAction(source, { kind: "deckSetPosterPage", key: "width", value: "-3" }).kind).toBe("unsupported");
  });

  it("sets and clears the scale", () => {
    const source = poster(String.raw`\usepackage[size=a1,scale=1.4]{beamerposter}`);
    expect(load(edit(source, "scale", "1.25"))).toBe(String.raw`\usepackage[size=a1,scale=1.25]{beamerposter}`);
    expect(load(edit(source, "scale", null))).toBe(String.raw`\usepackage[size=a1]{beamerposter}`);
    expect(load(edit(poster(String.raw`\usepackage[scale=1.4]{beamerposter}`), "scale", null))).toBe(String.raw`\usepackage{beamerposter}`);
  });

  it("rewrites the last of repeated keys and removes the others", () => {
    const next = edit(poster(String.raw`\usepackage[size=a0,size=a2]{beamerposter}`), "size", "a3");
    expect(load(next)).toBe(String.raw`\usepackage[size=a3]{beamerposter}`);
  });

  it("keeps the page read-only where the options are not the document's own literal ones", () => {
    const passed = poster(String.raw`\PassOptionsToPackage{size=a1}{beamerposter}
\usepackage[scale=1.2]{beamerposter}`);
    expect(page(passed)[0]).toMatchObject({ write: null, readOnly: { reason: expect.stringContaining("passed to beamerposter separately") } });
    expect(applyDeckDocumentEditAction(passed, { kind: "deckSetPosterPage", key: "size", value: "a2" }).kind).toBe("unsupported");
    const macro = poster(String.raw`\usepackage[size=\postersize]{beamerposter}`, String.raw`\newcommand{\postersize}{a1}`);
    expect(page(macro)[0]).toMatchObject({ write: null, readOnly: { reason: expect.stringContaining("macros") } });
    const shared = poster(String.raw`\usepackage[size=a1]{beamerposter,xcolor}`);
    expect(page(shared)[0]).toMatchObject({ write: null });
  });

  it("keeps size and orientation read-only when the preamble sets the paper again, but not the scale", () => {
    // Berkeley: A0 requested, then 48 × 36 in.
    const source = poster(String.raw`\usepackage[size=a0,scale=1.4]{beamerposter}`, String.raw`\setlength{\paperwidth}{48in}
\setlength{\paperheight}{36in}`);
    const fields = page(source);
    expect(fields[0]).toMatchObject({ write: null, readOnly: { reason: expect.stringContaining("set again later") } });
    expect(fields.find(field => field.id === "poster-scale")).toMatchObject({ write: { kind: "setPosterPage", key: "scale" } });
    expect(load(edit(source, "scale", "1.5"))).toBe(String.raw`\usepackage[size=a0,scale=1.5]{beamerposter}`);
  });
});
