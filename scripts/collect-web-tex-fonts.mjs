#!/usr/bin/env node
// Collects the TeX font files the web app serves (apps/web/texmf), which has
// no TeX installation to read them from (the desktop app reads its own
// through kpsewhich). For every TFM name in scripts/web-tex-fonts.json (the
// generated face table's, and the lists per LaTeX package) it copies, as
// kpsewhich finds them and unmodified, every file the renderer's readers ask
// for (packages/core/src/text/tex/fonts/tex-files/resolve.ts): the .tfm, the
// .vf if the font is virtual, and for each raw font (the font itself, or the
// fonts its VF references) its .tfm and the .pfb and .enc its pdftex.map
// entry names. It writes them flat, with
//
//   pdftex.map     the map entries of those raw fonts only, as pdftex.map has them
//   manifest.json  every served file and its size (the web source asks for no other)
//   LICENSES/      the licence texts, and README.md mapping files to packages and licences
//
//   node scripts/collect-web-tex-fonts.mjs [--out apps/web/texmf]
//
// Needs TeX Live (kpsewhich) and curl, for licence texts from tug.ctan.org.
// Run it again after adding fonts; the output is committed.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = process.cwd();
const CONFIG_PATH = resolve(ROOT, "scripts/web-tex-fonts.json");
const config = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
const outIndex = process.argv.indexOf("--out");
const OUT = resolve(ROOT, outIndex >= 0 ? process.argv[outIndex + 1] : "apps/web/texmf");

const found = new Map();
/** A file's path as kpsewhich finds it, or null. */
function kpse(file) {
  if (!found.has(file)) {
    let path = null;
    try { path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim() || null; } catch { path = null; }
    found.set(file, path);
  }
  return found.get(file);
}

/** The TFM names of the generated face table, by the LaTeX packages whose families they belong to. */
function generatedFaces(path) {
  const text = readFileSync(resolve(ROOT, path), "utf8");
  const packagesBlock = /TEX_FILE_FONT_PACKAGES[^=]*=\s*(\{[\s\S]*?\n\});/u.exec(text)?.[1];
  const shapesBlock = /TEX_FILE_FONT_SHAPES[^=]*=\s*(\{[\s\S]*?\n\});/u.exec(text)?.[1];
  if (!packagesBlock || !shapesBlock) throw new Error(`${path}: no TEX_FILE_FONT_PACKAGES or TEX_FILE_FONT_SHAPES`);
  // The objects are JSON but for trailing commas.
  const json = (block) => JSON.parse(block.replace(/,(\s*[}\]])/gu, "$1"));
  const packages = json(packagesBlock);
  const shapes = json(shapesBlock);
  // The TS1 faces of the packages' families (\textquotesingle and kin), as "TS1/family" entries.
  const companionBlock = /TEX_FILE_FONT_COMPANION:[^=]*=\s*(\{[\s\S]*?\n\});/u.exec(text)?.[1];
  const companion = companionBlock ? json(companionBlock) : {};
  const entries = [...Object.entries(shapes), ...Object.entries(companion).map(([family, { faces }]) => [`TS1/${family}`, [...new Set(faces)].map((face) => [0, face])])];
  const byPackage = new Map();
  for (const [key, value] of entries) {
    const family = key.split("/")[1];
    const tfms = typeof value === "string" ? [value] : value.map(([, face]) => face);
    const users = Object.entries(packages).filter(([, setup]) => [setup.rm, setup.sf, setup.tt].includes(family)).map(([name]) => name);
    for (const user of users.length > 0 ? users : ["(generated faces)"]) {
      if (!byPackage.has(user)) byPackage.set(user, new Set());
      for (const tfm of tfms) byPackage.get(user).add(tfm);
    }
  }
  return byPackage;
}

/** pdftex.map's entries by TFM name, the first line for each as pdfTeX takes it, with the files it names. */
function readPdftexMap() {
  const path = kpse("pdftex.map");
  if (!path) throw new Error("pdftex.map not found");
  const entries = new Map();
  for (const raw of readFileSync(path, "latin1").split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line || /^[%#*;]/u.test(line)) continue;
    const fields = line.replace(/"[^"]*"/gu, " ").split(/\s+/u).filter(Boolean);
    const tfm = fields[0];
    if (!tfm || entries.has(tfm)) continue;
    const files = fields.slice(1).filter(field => field.startsWith("<")).map(field => field.replace(/^<+\[?/u, ""));
    entries.set(tfm, { line, files });
  }
  return entries;
}

/** The names of the fonts a VF's preamble defines (fnt_def1..4). */
function virtualFontReferences(bytes) {
  if (bytes[0] !== 247 || bytes[1] !== 202) throw new Error("not a virtual font");
  let at = 3 + bytes[2] + 8;
  const names = [];
  while (bytes[at] >= 243 && bytes[at] <= 246) {
    at += 1 + (bytes[at] - 242) + 12;
    const length = bytes[at] + bytes[at + 1];
    names.push(Buffer.from(bytes.subarray(at + 2, at + 2 + length)).toString("latin1"));
    at += 2 + length;
  }
  return names;
}

const map = readPdftexMap();
/** Served file name -> its path in the TeX installation. */
const files = new Map();
const mapLines = new Map();
const problems = [];
const add = (name, required = true) => {
  const path = kpse(name);
  if (!path) {
    if (required) problems.push(`${name} not found`);
    return null;
  }
  const known = files.get(name);
  if (known && known !== path) problems.push(`${name}: two files (${known}, ${path})`);
  files.set(name, path);
  return path;
};

/** Each TFM's own files and, recursively, its raw fonts'; the served files per TFM. */
const needed = new Map();
function collect(tfm) {
  if (needed.has(tfm)) return needed.get(tfm);
  const own = new Set();
  needed.set(tfm, own);
  if (add(`${tfm}.tfm`)) own.add(`${tfm}.tfm`);
  const vf = kpse(`${tfm}.vf`);
  if (vf) {
    add(`${tfm}.vf`);
    own.add(`${tfm}.vf`);
    for (const reference of virtualFontReferences(readFileSync(vf))) {
      // resolve.ts draws a VF's fonts as raw fonts; a VF over a VF is not followed there.
      if (kpse(`${reference}.vf`)) problems.push(`${tfm}.vf references the virtual font ${reference}, which the readers do not follow`);
      for (const file of collect(reference)) own.add(file);
    }
    return own;
  }
  const entry = map.get(tfm);
  if (entry) mapLines.set(tfm, entry.line);
  const fontFiles = entry ? entry.files : [`${tfm}.pfb`];
  if (!fontFiles.some(file => /\.pf[ab]$/iu.test(file))) problems.push(`${tfm}: no Type 1 font in its map entry`);
  for (const file of fontFiles) if (add(file)) own.add(file);
  own.add("pdftex.map");
  return own;
}

const byLatexPackage = new Map();
if (config.faces) for (const [name, tfms] of generatedFaces(config.faces)) byLatexPackage.set(name, new Set(tfms));
for (const [name, tfms] of Object.entries(config.fonts ?? {})) {
  if (!byLatexPackage.has(name)) byLatexPackage.set(name, new Set());
  for (const tfm of tfms) byLatexPackage.get(name).add(tfm);
}
// Packages the web version leaves out (their files are large: newtxtext's
// TeX Gyre faces are about 2 MB); their decks keep the stand-in and warn.
for (const name of Object.keys(config.exclude ?? {})) byLatexPackage.delete(name);
const latexPackageFiles = new Map();
for (const [name, tfms] of byLatexPackage) {
  const own = new Set();
  for (const tfm of [...tfms].sort()) for (const file of collect(tfm)) own.add(file);
  latexPackageFiles.set(name, own);
}
if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}

/** The TeX Live package of a file, by its TDS typeface directory. */
function texLivePackage(path) {
  const directory = /\/fonts\/[^/]+\/[^/]+\/([^/]+)\/[^/]+$/u.exec(path)?.[1];
  const name = directory ? config.directories[directory] : undefined;
  if (!name || !config.packages[name]) throw new Error(`${path}: no TeX Live package for its directory in ${CONFIG_PATH}`);
  return name;
}

function licenseText(source) {
  if (source.startsWith("file:")) return readFileSync(source.slice(5), "utf8");
  const section = /^dtx-section:(.+)#(.+)$/u.exec(source);
  const fetch = (url) => execFileSync("curl", ["-sS", "-f", "-L", url], { encoding: "utf8" });
  if (!section) return fetch(source);
  // A section of a .dtx's documentation: its "% " lines up to the next section.
  const lines = fetch(section[1]).split(/\r?\n/u);
  const start = lines.findIndex(line => line.includes(`\\section*{${section[2]}}`));
  if (start < 0) throw new Error(`${source}: section not found`);
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("%")) break;
    const content = line.replace(/^% ?/u, "");
    if (/^\\(begin|end)\{/u.test(content)) continue;
    // The next command (a section, \StopEventually) ends it.
    if (/^\\(?!item\b)/u.test(content)) break;
    body.push(content.replace(/\\copyright~?/gu, "(C) ").replace(/^\\item /u, "* ").replace(/``|''/gu, "\""));
  }
  return `From ${section[1]} ("${section[2]}"):\n\n${body.join("\n").replace(/\n{3,}/gu, "\n\n").trim()}\n`;
}

// Write the output afresh.
if (existsSync(OUT)) rmSync(OUT, { recursive: true });
mkdirSync(join(OUT, "LICENSES"), { recursive: true });
const sorted = [...files.keys()].sort();
const owner = new Map(sorted.map(name => [name, texLivePackage(files.get(name))]));
for (const name of sorted) writeFileSync(join(OUT, name), readFileSync(files.get(name)));
const mapText = [
  "% The pdftex.map entries of the fonts in this directory, copied from the",
  "% pdftex.map of the TeX installation scripts/collect-web-tex-fonts.mjs ran with.",
  ...[...mapLines.keys()].sort().map(tfm => mapLines.get(tfm)),
  "",
].join("\n");
writeFileSync(join(OUT, "pdftex.map"), mapText);
owner.set("pdftex.map", null);
const allFiles = [...sorted, "pdftex.map"].sort();
const size = (name) => statSync(join(OUT, name)).size;
writeFileSync(join(OUT, "manifest.json"), `${JSON.stringify({ files: Object.fromEntries(allFiles.map(name => [name, size(name)])) }, null, 2)}\n`);

// Only the licences of the TeX Live packages whose files are served.
const servedPackages = new Set([...owner.values()].filter(name => name !== null));
const texts = new Set(Object.entries(config.packages).filter(([name]) => servedPackages.has(name)).flatMap(([, entry]) => entry.texts));
for (const text of [...texts].sort()) {
  const source = config.licenseTexts[text];
  if (!source) throw new Error(`No source for the licence text ${text}`);
  writeFileSync(join(OUT, "LICENSES", text), licenseText(source));
}

// README: what is here, and each file's package and licence.
const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`;
const texLiveSizes = new Map();
for (const name of sorted) texLiveSizes.set(owner.get(name), (texLiveSizes.get(owner.get(name)) ?? 0) + size(name));
const texVersion = (() => { try { return execFileSync("pdftex", ["--version"], { encoding: "utf8" }).split("\n")[0]; } catch { return "unknown"; } })();
const total = allFiles.reduce((sum, name) => sum + size(name), 0);
const readme = [
  "# TeX font files served by the web app",
  "",
  "The web app has no TeX installation; for documents that load font packages",
  "such as times or helvet it fetches these files from here, unmodified, as the",
  "desktop app reads them from the local TeX installation. Only the web build",
  "serves this directory (apps/web/vite.config.ts).",
  "",
  "Generated by `node scripts/collect-web-tex-fonts.mjs` from scripts/web-tex-fonts.json;",
  `do not edit by hand. Collected with ${texVersion}.`,
  "`pdftex.map` holds only the entries of these fonts, copied from that",
  "installation's pdftex.map; `manifest.json` lists every file.",
  "",
  `${allFiles.length} files, ${kib(total)}.`,
  "",
  "## Licences",
  "",
  "Each file keeps the licence of the TeX Live package it comes from (TeX Live",
  "catalogue). The texts are in LICENSES/.",
  "",
  "| TeX Live package | Licence | Texts | Size |",
  "| --- | --- | --- | --- |",
  ...[...texLiveSizes.keys()].sort().map(name => `| ${name} | ${config.packages[name].license} | ${config.packages[name].texts.map(text => `LICENSES/${text}`).join(", ")} | ${kib(texLiveSizes.get(name))} |`),
  "",
  "## Fonts by LaTeX package",
  "",
  "The TFM names each package's faces use, and the size of all files they need.",
  "",
  "| LaTeX package | Size | TFMs |",
  "| --- | --- | --- |",
  ...[...byLatexPackage.keys()].sort().map(name => `| ${name} | ${kib([...latexPackageFiles.get(name)].reduce((sum, file) => sum + size(file), 0))} | ${[...byLatexPackage.get(name)].sort().join(", ")} |`),
  "",
  "## Files",
  "",
  "| File | TeX Live package | Size |",
  "| --- | --- | --- |",
  ...allFiles.map(name => `| ${name} | ${owner.get(name) ?? "(generated: entries of the fonts here)"} | ${size(name)} |`),
  "",
].join("\n");
writeFileSync(join(OUT, "README.md"), readme);

console.log(`${allFiles.length} files, ${kib(total)} in ${OUT}`);
for (const [name, bytes] of [...texLiveSizes].sort()) console.log(`  ${name.padEnd(14)} ${kib(bytes)}`);
console.log("By LaTeX package:");
for (const name of [...byLatexPackage.keys()].sort()) {
  console.log(`  ${name.padEnd(14)} ${kib([...latexPackageFiles.get(name)].reduce((sum, file) => sum + size(file), 0))}`);
}
