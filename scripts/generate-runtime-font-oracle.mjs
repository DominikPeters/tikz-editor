#!/usr/bin/env node
// LuaLaTeX (luaotfload, fontspec defaults) metrics for OpenType fonts that
// the editor loads at runtime. The runtime builder
// (packages/core/src/text/tex/fonts/runtime-opentype.ts) is checked against
// this oracle by test/runtime-opentype-fonts.spec.ts.
//
//   node scripts/generate-runtime-font-oracle.mjs [Font-File.otf ...]
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(repoRoot, "test", "fixtures", "fonts", "runtime-opentype-oracle.json");
const DEFAULT_FONTS = ["Lato-Light.ttf", "Lato-Regular.ttf", "Lato-LightItalic.ttf", "Raleway-Regular.otf", "Raleway-Bold.otf"];
const PAIR_CODES = [
  ...Array.from({ length: 0x7e - 0x21 + 1 }, (_, index) => 0x21 + index),
  0x2018, 0x2019, 0x201c, 0x201d, 0x2013, 0x2014,
];
const METRIC_CODES = [0x20, ...PAIR_CODES, 0xe9, 0xfc, 0xdf, 0xc5, 0x2026, 0xfb01, 0xfb02];
const LIGATURES = ["ff", "fi", "fl", "ffi", "ffl", "fj"];
// Every pair of ASCII letters is probed too, and each ligature found is
// extended one letter at a time (Lato forms "ti" and "tt" with liga). Only
// probes that form a single glyph are kept, apart from the fixed list above.
const LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const LETTER_PAIRS = LETTERS.flatMap(first => LETTERS.map(second => first + second));
const MAX_LIGATURE_COMPONENTS = 4;

function probe(fontPath, ligatureTexts = [...LIGATURES, ...LETTER_PAIRS], ligaturesOnly = false) {
  const dir = mkdtempSync(join(tmpdir(), "runtime-font-oracle-"));
  try {
    const hex = code => `\\char"${code.toString(16).toUpperCase()}`;
    const pairs = PAIR_CODES.flatMap(left => PAIR_CODES.map(right =>
      `\\setbox\\probe=\\hbox{${hex(left)}${hex(right)}}\\directlua{pair(${left},${right})}`));
    // Interword glue next to each character: luaotfload adds kerns against
    // the space glyph to it (spacekern).
    const spaces = PAIR_CODES.flatMap(code => [
      `\\setbox\\probe=\\hbox{${hex(code)}\\ }\\directlua{space(${code},32)}`,
      `\\setbox\\probe=\\hbox{\\ ${hex(code)}}\\directlua{space(32,${code})}`,
    ]);
    const ligatures = ligatureTexts.map(text => `\\setbox\\probe=\\hbox{${text}}\\directlua{lig("${text}")}`);
    // Lua lives in its own file: inside \directlua, TeX would read `%` as a comment.
    const lua = `local f = font.getfont(font.current())
local size = f.size
local p = f.parameters
texio.write_nl(string.format("ORACLE param space %.9f stretch %.9f shrink %.9f xheight %.9f quad %.9f", p.space/size, p.space_stretch/size, p.space_shrink/size, p.x_height/size, p.quad/size))
for _, code in ipairs({${METRIC_CODES.join(",")}}) do
  local c = f.characters[code]
  if c then texio.write_nl(string.format("ORACLE char %d %.9f %.9f %.9f", code, (c.width or 0)/size, (c.height or 0)/size, (c.depth or 0)/size)) end
end
function pair(left, right)
  local kern = 0
  for n in node.traverse(tex.box.probe.list) do
    if n.id == node.id("kern") then kern = kern + n.kern end
  end
  if kern ~= 0 then texio.write_nl(string.format("ORACLE kern %d %d %.9f", left, right, kern/size)) end
end
function space(left, right)
  local width = 0
  for n in node.traverse(tex.box.probe.list) do
    if n.id == node.id("glue") then width = width + n.width end
  end
  local kern = width - p.space
  if kern ~= 0 then texio.write_nl(string.format("ORACLE spacekern %d %d %.9f", left, right, kern/size)) end
end
function lig(text)
  local codes = {}
  for n in node.traverse(tex.box.probe.list) do
    if n.id == node.id("glyph") then codes[#codes+1] = tostring(n.char) end
  end
  texio.write_nl("ORACLE lig " .. text .. " " .. table.concat(codes, ","))
end
`;
    writeFileSync(join(dir, "oracle.lua"), lua);
    const source = String.raw`\documentclass{article}
\usepackage{fontspec}
\setmainfont{${basename(fontPath)}}[Path=${dirname(fontPath)}/]
\newbox\probe
\begin{document}
\directlua{dofile("oracle.lua")}
${ligatures.join("\n")}
${ligaturesOnly ? "" : spaces.join("%\n")}
${ligaturesOnly ? "" : pairs.join("%\n")}
\end{document}
`;
    writeFileSync(join(dir, "oracle.tex"), source);
    execFileSync("lualatex", ["--interaction=nonstopmode", "--halt-on-error", "oracle.tex"], { cwd: dir, stdio: "pipe", maxBuffer: 64 * 1024 * 1024 });
    const log = readFileSync(join(dir, "oracle.log"), "utf8").replace(/\n(?!ORACLE|\(|\)|!|l\.)/gu, "");
    const result = { file: basename(fontPath), params: {}, chars: {}, kerns: [], spaceKerns: [], ligatures: {} };
    for (const line of log.split("\n")) {
      const fields = line.trim().split(/\s+/u);
      if (fields[0] !== "ORACLE") continue;
      if (fields[1] === "param") for (let index = 2; index + 1 < fields.length; index += 2) result.params[fields[index]] = Number(fields[index + 1]);
      if (fields[1] === "char") result.chars[fields[2]] = { width: Number(fields[3]), height: Number(fields[4]), depth: Number(fields[5]) };
      if (fields[1] === "kern") result.kerns.push([Number(fields[2]), Number(fields[3]), Number(fields[4])]);
      if (fields[1] === "spacekern") result.spaceKerns.push([Number(fields[2]), Number(fields[3]), Number(fields[4])]);
      if (fields[1] === "lig") {
        const codes = (fields[3] ?? "").split(",").filter(Boolean).map(Number);
        // A probe is kept when it forms one glyph (a ligature of all its letters).
        if (LIGATURES.includes(fields[2]) || codes.length === 1) result.ligatures[fields[2]] = codes;
      }
    }
    return result;
  } finally {
    if (!process.env.KEEP_ORACLE_DIR) rmSync(dir, { recursive: true, force: true }); else process.stderr.write(`kept ${dir}\n`);
  }
}

const names = process.argv.slice(2).length > 0 ? process.argv.slice(2) : DEFAULT_FONTS;
const fonts = names.map(name => {
  const path = execFileSync("kpsewhich", [name], { encoding: "utf8" }).trim();
  if (!path) throw new Error(`kpsewhich could not find ${name}`);
  process.stderr.write(`[runtime-font-oracle] ${name}\n`);
  const result = probe(path);
  // Extend the ligatures found by one letter at a time.
  let frontier = Object.keys(result.ligatures).filter(text => result.ligatures[text].length === 1);
  for (let length = 3; length <= MAX_LIGATURE_COMPONENTS && frontier.length > 0; length += 1) {
    const texts = frontier.flatMap(base => LETTERS.map(letter => base + letter)).filter(text => !(text in result.ligatures));
    const extended = probe(path, texts, true).ligatures;
    for (const [text, codes] of Object.entries(extended)) if (!LIGATURES.includes(text) || !(text in result.ligatures)) result.ligatures[text] = codes;
    frontier = Object.keys(extended).filter(text => extended[text].length === 1);
  }
  return result;
});
mkdirSync(dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, `${JSON.stringify({ generatedBy: "scripts/generate-runtime-font-oracle.mjs", fonts }, null, 1)}\n`);
process.stderr.write(`[runtime-font-oracle] wrote ${OUTPUT}\n`);
