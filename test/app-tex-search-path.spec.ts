import { Buffer } from "node:buffer";
import { afterEach, describe, expect, it } from "vitest";

import { documentGraphicsWatchPaths, prepareDocumentGraphicsContext } from "../packages/app/src/image-asset-cache";
import { getActiveEditorPlatform, setActiveEditorPlatform } from "../packages/app/src/platform/current";
import { latexmkTexInputs, texSearchFolders } from "../packages/core/src/beamer/project-files.js";

// Gemini's .latexmkrc (artifacts/beamerposter-corpus/sources/gemini).
const GEMINI_RC = String.raw`$bibtex_use = 2;
$clean_ext = "nav snm";

# Add colorthemes directory to TeX search path
$ENV{'TEXINPUTS'} = './colorthemes//:' . ($ENV{'TEXINPUTS'} || '');
`;

describe("TEXINPUTS from a latexmk rc file", () => {
  it("reads string assignments and concatenations, starting from an unset variable", () => {
    expect(latexmkTexInputs(GEMINI_RC)).toEqual(["./colorthemes//", ""]);
    expect(latexmkTexInputs(String.raw`$ENV{TEXINPUTS} = "./a:" . $ENV{TEXINPUTS};`)).toEqual(["./a", ""]);
    expect(latexmkTexInputs(String.raw`$ENV{'TEXINPUTS'} = './a:'; $ENV{'TEXINPUTS'} .= './b//:';`)).toEqual(["./a", "./b//", ""]);
  });

  it("follows latexmk's ensure_path, which prepends each missing folder", () => {
    // latexmk.pl's ensure_path: an unset variable becomes "a:", then "b:a:".
    expect(latexmkTexInputs(String.raw`ensure_path('TEXINPUTS', './a', './b//');`)).toEqual(["./b//", "./a", ""]);
  });

  it("ignores what is not a plain string assignment", () => {
    expect(latexmkTexInputs(String.raw`$ENV{'TEXINPUTS'} = join(':', @dirs);`)).toBeNull();
    expect(latexmkTexInputs(String.raw`$ENV{'TEXINPUTS'} = "$root/themes:";`)).toBeNull();
    expect(latexmkTexInputs(String.raw`$pdf_mode = 1; # $ENV{'TEXINPUTS'} = './x:';`)).toBeNull();
  });

  it("searches the folders in kpathsea's order, the default path where it is empty", () => {
    // kpsewhich with TEXINPUTS='./sub//:' finds ./sub/... before ./...; with
    // ':./sub//' the other way round (artifacts/poster-fixes/indirect/p2).
    expect(texSearchFolders(["./colorthemes//", ""])).toEqual([{ path: "colorthemes/", recursive: true }, { path: "", recursive: false }]);
    expect(texSearchFolders(["", "./sub//"])).toEqual([{ path: "", recursive: false }, { path: "sub/", recursive: true }]);
    expect(texSearchFolders(["$HOME/texmf//", "themes"])).toEqual([{ path: "themes/", recursive: false }, { path: "", recursive: false }]);
    expect(texSearchFolders(null)).toEqual([{ path: "", recursive: false }]);
  });
});

const previous = getActiveEditorPlatform();
afterEach(() => setActiveEditorPlatform(previous));

describe("TEXINPUTS in the document graphics context", () => {
  it("finds Gemini's colour theme in colorthemes/, as latexmk does", async () => {
    const directory = "/tmp/tex-search-gemini";
    const files = new Map([
      [`${directory}/.latexmkrc`, GEMINI_RC],
      [`${directory}/beamerthemegemini.sty`, String.raw`\setbeamertemplate{navigation symbols}{}`],
      [`${directory}/colorthemes/beamercolorthemegemini.sty`, String.raw`\setbeamercolor{block title}{fg=red}`],
    ]);
    // A 1×1 PNG.
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const binary = new Map([[`${directory}/colorthemes/logos/logo.png`, png]]);
    const reads: string[] = [];
    setActiveEditorPlatform({ id: directory, persistence: { load: () => null, save() {} }, files: {
      readLocalAsset: async (path) => {
        reads.push(path);
        const bytes = binary.get(path) ?? (files.has(path) ? Buffer.from(files.get(path) ?? "", "utf8") : undefined);
        return bytes === undefined ? { status: "missing", path }
          : { status: "ok", path, revision: String(bytes.length), size: bytes.length, bytesBase64: bytes.toString("base64") };
      },
      listGraphicsFiles: async (folder) => ({ files: [], directories: folder === `${directory}/colorthemes` ? ["logos"] : [] }),
    } });
    const source = String.raw`\documentclass[final]{beamer}
\usepackage[size=a0]{beamerposter}
\usetheme{gemini}
\usecolortheme{gemini}
\begin{document}\begin{frame}\includegraphics{logo}\end{frame}\end{document}`;
    const documentFileRef = { kind: "file" as const, name: "poster.tex", provider: "desktop-fs" as const, path: `${directory}/poster.tex` };
    const context = await prepareDocumentGraphicsContext({ source, documentFileRef });
    expect(context.projectFiles?.readText("beamercolorthemegemini.sty")).toContain("block title");
    expect(context.projectFiles?.readText("beamerthemegemini.sty")).toContain("navigation symbols");
    // colorthemes/ (and its subfolders) come before the document's folder.
    expect(reads.indexOf(`${directory}/colorthemes/beamerthemegemini.sty`)).toBeLessThan(reads.indexOf(`${directory}/beamerthemegemini.sty`));
    // Graphics are found through TEXINPUTS too (LuaLaTeX probe p2).
    const logo = context.resolver.resolve({ filename: "logo", options: { raw: "" }, source, sourceStart: 0, sourceEnd: 0 });
    expect(logo.status).toBe("resolved");
    expect(logo.status === "resolved" ? logo.resolvedPath : null).toBe(`${directory}/colorthemes/logos/logo.png`);
    const watched = documentGraphicsWatchPaths({ source, documentFileRef });
    expect(watched).toContain(`${directory}/.latexmkrc`);
    expect(watched).toContain(`${directory}/colorthemes/beamercolorthemegemini.sty`);
  });
  it("finds pgfplots table files through TEXINPUTS, and reads them as data", async () => {
    // Merge of the poster and pgfplots strands: table files go through the
    // same search folders as themes and inputs (\openin uses kpathsea).
    const directory = "/tmp/tex-search-tables";
    const files = new Map([
      [`${directory}/.latexmkrc`, String.raw`$ENV{'TEXINPUTS'} = './data//:' . ($ENV{'TEXINPUTS'} || '');`],
      [`${directory}/data/points.dat`, "x y\n0 0\n1 2\n% \\usetheme{nothing}\n"],
    ]);
    const reads: string[] = [];
    setActiveEditorPlatform({ id: directory, persistence: { load: () => null, save() {} }, files: {
      readLocalAsset: async (path) => {
        reads.push(path);
        const text = files.get(path);
        return text === undefined ? { status: "missing", path }
          : { status: "ok", path, revision: String(text.length), size: text.length, bytesBase64: Buffer.from(text, "utf8").toString("base64") };
      },
      listGraphicsFiles: async () => ({ files: [], directories: [] }),
    } });
    const source = String.raw`\documentclass{beamer}
\usepackage{pgfplots}
\begin{document}\begin{frame}\begin{tikzpicture}\begin{axis}\addplot table {points.dat};\end{axis}\end{tikzpicture}\end{frame}\end{document}`;
    const documentFileRef = { kind: "file" as const, name: "plot.tex", provider: "desktop-fs" as const, path: `${directory}/plot.tex` };
    const context = await prepareDocumentGraphicsContext({ source, documentFileRef });
    expect(context.projectFiles?.readText("points.dat")).toContain("1 2");
    expect(reads).toContain(`${directory}/data/points.dat`);
    // A table is data: nothing in it is followed as a theme.
    expect(reads.some(path => path.endsWith("beamerthemenothing.sty"))).toBe(false);
    expect(documentGraphicsWatchPaths({ source, documentFileRef })).toContain(`${directory}/data/points.dat`);
  });
});
