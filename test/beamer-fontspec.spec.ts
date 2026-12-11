import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { prepareBeamerDocument, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { beamerFontFileRequests, createBeamerProjectFiles } from "../packages/core/src/beamer/project-files.js";
import { scanBeamerFontspecDeclarations } from "../packages/core/src/beamer/theme/fontspec.js";
import { buildRuntimeTexFont } from "../packages/core/src/text/tex/fonts/runtime-opentype.js";
import { registerRuntimeTexFont, runtimeTexFontId } from "../packages/core/src/text/tex/fonts/runtime-registry.js";

const preamble = (lines: string) => String.raw`\documentclass{beamer}
\usepackage{fontspec}
${lines}
\begin{document}\begin{frame}Office -- AV\end{frame}\end{document}`;

describe("fontspec declarations", () => {
  it("names faces from the face options, with * as the font name", () => {
    const [event] = scanBeamerFontspecDeclarations(scanBeamerDocument(preamble(
      String.raw`\setsansfont{Lato}[UprightFont=*-Light, ItalicFont=*-LightItalic, BoldFont=*-Regular, BoldItalicFont=*-Italic]`)));
    expect(event?.target).toBe("sans");
    expect(event?.byFileName).toBe(false);
    expect(event?.faces.upright).toContain("Lato-Light.ttf");
    expect(event?.faces.bold).toContain("Lato-Regular.otf");
    expect(event?.unsupportedOptions).toEqual([]);
  });

  it("reads a family's Regular, Italic, Bold and BoldItalic files by default", () => {
    const [event] = scanBeamerFontspecDeclarations(scanBeamerDocument(preamble(String.raw`\newfontfamily\Raleway[Ligatures=TeX]{Raleway}`)));
    expect(event?.target).toEqual({ command: "\\Raleway" });
    expect(event?.faces.upright.slice(0, 2)).toEqual(["Raleway-Regular.otf", "Raleway-Regular.ttf"]);
    expect(event?.faces.boldItalic).toContain("Raleway-BoldItalic.otf");
  });

  it("treats a name with an extension as a file, and keeps Path", () => {
    const [event] = scanBeamerFontspecDeclarations(scanBeamerDocument(preamble(String.raw`\setmainfont{Figtree-Regular.ttf}[Path=font/, BoldFont=Figtree-Bold.ttf]`)));
    expect(event?.byFileName).toBe(true);
    expect(event?.faces.upright).toEqual(["Figtree-Regular.ttf"]);
    expect(event?.faces.bold).toEqual(["Figtree-Bold.ttf"]);
    expect(event?.path).toBe("font/");
  });

  it("reports options that change the font beyond its files", () => {
    const [event] = scanBeamerFontspecDeclarations(scanBeamerDocument(preamble(String.raw`\setsansfont{Lato}[Scale=MatchLowercase]`)));
    expect(event?.unsupportedOptions).toEqual(["scale"]);
  });

  it("lists the files a document and its theme files request", () => {
    const requests = beamerFontFileRequests(preamble(String.raw`\usetheme{mine}`),
      new Map([["beamerthememine.sty", String.raw`\newfontfamily\Head{Raleway}`]]));
    expect(requests.map(request => request.names[0])).toContain("Raleway-Regular.otf");
  });

  it("looks up a named face override by its own name, without a family style filter", () => {
    const [upright, italic, bold, boldItalic] = beamerFontFileRequests(preamble(
      String.raw`\setsansfont{Lato}[ItalicFont=*-LightItalic, BoldFont={CMU Serif}, BoldItalicFont=Custom.ttc]`));
    expect(upright).toMatchObject({ family: "Lato", style: "upright", byFileName: false });
    expect(italic).toMatchObject({ family: "Lato-LightItalic", byFileName: false });
    expect(bold).toMatchObject({ family: "CMU Serif", byFileName: false });
    expect(italic?.style).toBeUndefined();
    expect(bold?.style).toBeUndefined();
    expect(boldItalic).toEqual({ names: ["Custom.ttc"], byFileName: true });
  });
});

describe("fontspec families in the theme", () => {
  // Theme resolution accepts only registered fonts; these stand in for loaded files.
  const stub = { font: { family: "stub", codingScheme: "Unicode OpenType", ligKernEncoding: "unicode" as const, checksum: "", designSize: 10,
    source: { kind: "opentype" as const, name: "stub" }, fontdimen: { slant: 0, space: 0.25, stretch: 0.125, shrink: 0.08, xheight: 0.5, quad: 1 },
    chars: Object.fromEntries([...Array.from({ length: 95 }, (_, index) => 32 + index)].map(code => [String(code), { code, width: 0.5, height: 0.7, depth: 0 }])), ligKerns: [] }, bytes: new Uint8Array(), outline: () => "" };
  registerRuntimeTexFont("otf:Lato-Light.ttf", stub);
  registerRuntimeTexFont("otf:Raleway-Regular.otf", stub);
  const ids = new Map([["Lato-Light.ttf", "otf:Lato-Light.ttf"], ["Raleway-Regular.otf", "otf:Raleway-Regular.otf"]] as const);
  const files = { ...createBeamerProjectFiles(new Map(), "fonts"), fontId: (name: string) => ids.get(name as "Lato-Light.ttf") ?? null };

  it("gives sans roles the \\setsansfont family and \\setbeamerfont roles a \\newfontfamily", () => {
    const prepared = prepareBeamerDocument(preamble(String.raw`\setsansfont{Lato}[UprightFont=*-Light]
\newfontfamily\Raleway{Raleway}
\setbeamerfont{block title}{family=\Raleway}`), { projectFiles: files });
    expect(prepared.theme.fonts["normal-text"].typeface).toMatchObject({ kind: "runtime", upright: "otf:Lato-Light.ttf", bold: "otf:Lato-Light.ttf" });
    expect(prepared.theme.fonts["block-title"].typeface).toMatchObject({ kind: "runtime", upright: "otf:Raleway-Regular.otf" });
  });

  it("keeps the current font and reports a family it cannot load", () => {
    const prepared = prepareBeamerDocument(preamble(String.raw`\setsansfont{Nonexistent}`), { projectFiles: files });
    expect(prepared.theme.fonts["normal-text"].typeface).toBeUndefined();
    expect(prepared.theme.diagnostics.map(d => d.code)).toContain("beamer-font-unavailable");
  });

  it("applies \\setmainfont on serif roles, inline \\textrm, and inline \\newfontfamily commands in frame bodies", async () => {
    const serifDeck = String.raw`\documentclass{beamer}
\usepackage{fontspec}
\usefonttheme{serif}
\setmainfont{Lato}[UprightFont=*-Light]
\newfontfamily\Head{Raleway}
\begin{document}
\begin{frame}Serif {\Head Heading} end\end{frame}
\end{document}`;
    const result = await prepareBeamerDocument(serifDeck, { projectFiles: files }).renderFrame({ frameIndex: 0 });
    const segments = result.layout.paragraphs.find(p => p.role === "body")?.report.lines[0]?.segments.filter(s => s.text) ?? [];
    expect(segments.find(s => s.text === "Serif")?.fontId).toBe("otf:Lato-Light.ttf");
    expect(segments.find(s => s.text === "Heading")?.fontId).toBe("otf:Raleway-Regular.otf");
    expect(segments.find(s => s.text === "end")?.fontId).toBe("otf:Lato-Light.ttf");

    const inlineDeck = String.raw`\documentclass{beamer}
\usepackage{fontspec}
\setmainfont{Lato}[UprightFont=*-Light]
\begin{document}
\begin{frame}Sans \textrm{Roman}\end{frame}
\end{document}`;
    const inlineResult = await prepareBeamerDocument(inlineDeck, { projectFiles: files }).renderFrame({ frameIndex: 0 });
    const inlineSegments = inlineResult.layout.paragraphs.find(p => p.role === "body")?.report.lines[0]?.segments.filter(s => s.text) ?? [];
    expect(inlineSegments.find(s => s.text === "Roman")?.fontId).toBe("otf:Lato-Light.ttf");
  });

  it.each([
    String.raw`{\Head First\par Second\par \sffamily Third}`,
    String.raw`\begingroup\Head First\par Second\par \sffamily Third\endgroup`,
  ])("carries a scoped font family through paragraphs in %s", async example => {
    const source = preamble(String.raw`\setsansfont{Lato-Light.ttf}
\newfontfamily\Head{Raleway-Regular.otf}`)
      .replace("Office -- AV", String.raw`Before\par ${example}\par After`);
    const result = await prepareBeamerDocument(source, { projectFiles: files }).renderFrame();
    const runs = result.layout.paragraphs.filter(p => p.role === "body").flatMap(p =>
      p.report.lines.flatMap(line => line.segments.filter(segment => segment.kind === "text")));
    expect(runs.map(run => [run.text, run.fontId])).toEqual([
      ["Before", "otf:Lato-Light.ttf"],
      ["First", "otf:Raleway-Regular.otf"],
      ["Second", "otf:Raleway-Regular.otf"],
      ["Third", "otf:Lato-Light.ttf"],
      ["After", "otf:Lato-Light.ttf"],
    ]);
  });
});

function texLiveFont(file: string): Uint8Array | null {
  try {
    const path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
    return path ? readFileSync(path) : null;
  } catch {
    return null;
  }
}

describe("runtime fonts in a frame", () => {
  const bytes = texLiveFont("Lato-Light.ttf");

  it.skipIf(!bytes)("sets text in the runtime font, with kerns against spaces added to the glue", async () => {
    const hb = await import("harfbuzzjs");
    const id = runtimeTexFontId("Lato-Light.ttf");
    const data = buildRuntimeTexFont(hb, bytes!, "Lato-Light.ttf");
    registerRuntimeTexFont(id, data);
    const files = { ...createBeamerProjectFiles(new Map(), "lato"), fontId: (name: string) => name === "Lato-Light.ttf" ? id : null };
    const source = preamble(String.raw`\setsansfont{Lato-Light.ttf}`).replace("Office -- AV", "Lay A");
    const result = await prepareBeamerDocument(source, { projectFiles: files }).renderFrame({ frameIndex: 0 });
    const line = result.layout.paragraphs.find(paragraph => paragraph.role === "body")?.report.lines[0];
    const segments = line?.segments.filter(segment => segment.text) ?? [];
    expect(segments[0]?.fontId).toBe(id);
    const size = segments[0]?.fontAtPt ?? 0;
    const kern = (left: number, right: number) => data.font.ligKerns.find(rule => rule[0] === "kern" && rule[1] === left && rule[2] === right)?.[3] ?? 0;
    const spaceKern = kern(0x79, 0x20) + kern(0x20, 0x41);
    expect(spaceKern).not.toBe(0);
    const glue = line?.segments.find(segment => segment.kind === "space");
    expect(Number(glue?.width)).toBeCloseTo((data.font.fontdimen.space + spaceKern) * size, 3);
  });

  it.skipIf(!bytes)("uses the Beamer fontspec typeface inside embedded tikzpicture nodes (including Cyrillic)", async () => {
    const hb = await import("harfbuzzjs");
    const id = runtimeTexFontId("Lato-Light.ttf");
    const data = buildRuntimeTexFont(hb, bytes!, "Lato-Light.ttf");
    registerRuntimeTexFont(id, data);
    const files = { ...createBeamerProjectFiles(new Map(), "lato-tikz"), fontId: (name: string) => name === "Lato-Light.ttf" ? id : null };
    const source = String.raw`\documentclass{beamer}
\usepackage{fontspec,tikz}
\setsansfont{Lato-Light.ttf}
\begin{document}
\begin{frame}
  \begin{tikzpicture}\node {Привет};\end{tikzpicture}
\end{frame}
\end{document}`;
    const result = await prepareBeamerDocument(source, { projectFiles: files }).renderFrame({ frameIndex: 0 });
    expect(result.svg.svg).toContain(`data-tex-font="${id}"`);
    expect(result.svg.svg).not.toContain(">Привет</text>");
  });
});
