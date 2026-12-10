#!/usr/bin/env node
// Checks the TeX font file readers (packages/core/src/text/tex/fonts/tex-files) against
// TeX's own tools on the fonts of this TeX installation:
//
//   --tfm     readTfm against tftopl (dimensions, lig/kern program, parameters)
//   --vf      readVirtualFont's placements against vftovp's
//   --type1   Type 1 outlines against dvisvgm's (FreeType), by glyph, at 10pt
//   --resolve whole fonts (map file, encoding vector, VF packets) against dvisvgm
//
//   node scripts/check-tex-font-files.mjs [--tfm a,b] [--vf a,b] [--type1 a,b] [--resolve a:T1,b]
//
// Needs packages/core/dist (npm run -w @tikz-editor/core build), tftopl, vftovp,
// tex and dvisvgm. Two dvisvgm quirks are allowed for: its coordinates are big
// points, and it draws a virtual font's glyphs and packet moves 72/72.27 too
// small (pdfTeX draws the raw font at its size). Characters a virtual font
// composes from several glyphs are reported separately: dvisvgm rounds their
// moves (pdfTeX places them where vftovp says; --vf checks that).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parsePl } from "./lib/tex-pl.mjs";

const core = (module) => import(pathToFileURL(join(process.cwd(), "packages/core/dist/text/tex/fonts/tex-files", module)).href);
const { readTfm } = await core("tfm.js");
const { readVirtualFont, placeVirtualFontPacket } = await core("vf.js");
const { readType1, type1Glyph, type1PathToSvg } = await core("type1.js");
const { loadTexFontFromFiles } = await core("resolve.js");
const { texEncodingSlotCodes } = await core("encodings.js");

const DEFAULTS = {
  tfm: "cmr10,cmmi10,cmsy10,cmex10,ecrm1000,lass1095,ptmr8t,ptmr8r,phvr8t,pcrr8t,psyr,ec-lmr10",
  vf: "ptmr8t,ptmr7t,ptmrc8t,phvr8t,pcrr8t,pcrr8tn",
  type1: "cmr10,cmmi10,cmsy10,ecrm1000,lass1095,ptmr8r,phvr8r,pcrr8r,psyr,bchr8r,t1xtt",
  resolve: "cmr10,ptmr8t:T1,ptmr7t:OT1,ptmro8t:T1,phvr8t:T1,lass1095:T2A",
};
const option = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  if (process.argv.length > 2 && index < 0) return [];
  return (index >= 0 ? process.argv[index + 1] : DEFAULTS[name]).split(",").filter(Boolean);
};
const kpse = (file) => { try { return execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim(); } catch { return ""; } };
const BP = 72.27 / 72;
let failures = 0;
const report = (ok, line) => { if (!ok) failures++; console.log(`${ok ? "ok  " : "FAIL"} ${line}`); };


for (const name of option("tfm")) {
  const path = kpse(`${name}.tfm`);
  if (!path) { console.log(`${name}: not found`); continue; }
  const pl = execFileSync("tftopl", [path], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const expected = parsePl(pl, v => v);
  const tfm = readTfm(readFileSync(path));
  const problems = [];
  if (Math.abs(tfm.designSize - expected.designSize) > 1e-6) problems.push(`design ${tfm.designSize} ${expected.designSize}`);
  for (const [code, c] of Object.entries(expected.chars)) {
    const a = tfm.chars.get(Number(code));
    if (!a) { problems.push(`missing char ${code}`); continue; }
    for (const [k, e] of [["width", c.width], ["height", c.height], ["depth", c.depth], ["italicCorrection", c.italicCorrection]]) {
      if (Math.abs((a[k] ?? 0) - (e ?? 0)) > 1e-6) problems.push(`${code} ${k} ${a[k]} ${e}`);
    }
    if ((c.nextLarger ?? null) !== (a.nextLarger ?? null)) problems.push(`${code} nextlarger`);
  }
  if (tfm.chars.size !== Object.keys(expected.chars).length) problems.push(`char count ${tfm.chars.size} ${Object.keys(expected.chars).length}`);
  const pmap = new Map(); for (const r of expected.ligKerns) { const k = r[1] + ":" + r[2]; if (!pmap.has(k)) pmap.set(k, r); }
  const tmap = new Map(); for (const r of tfm.ligKerns) { const k = r.left + ":" + r.right; if (!tmap.has(k)) tmap.set(k, r); }
  let lk = 0;
  for (const [k, r] of pmap) { const t = tmap.get(k); if (!t) { lk++; continue; }
    if (r[0] === "kern" ? (t.kind !== "kern" || Math.abs(t.kern - r[3]) > 1e-6) : (t.kind !== "lig" || t.ligature !== r[3])) lk++; }
  const extra = [...tmap.keys()].filter(k => !pmap.has(k) && !(tmap.get(k).kind === "lig" && tmap.get(k).op !== 0)).length;
  if (lk || extra) problems.push(`ligkern mismatches ${lk}, extra ${extra} (of ${pmap.size})`);
  const fd = expected.fontdimen; const keys = ["slant","space","stretch","shrink","xheight","quad","extraspace"];
  keys.forEach((k, i) => { if (fd[k] !== undefined && Math.abs(tfm.params[i] - fd[k]) > 1e-6) problems.push(`param ${k}`); });
  report(problems.length === 0, `tfm ${name}: ${problems.length ? problems.slice(0, 6).join("; ") : `${tfm.chars.size} chars, ${tfm.ligKerns.length} lig/kern, ${tfm.params.length} params`}`);
}

const atom = (kind, v) => kind === "C" ? v.codePointAt(0) : kind === "O" ? parseInt(v, 8) : kind === "H" ? parseInt(v, 16) : Number(v);
for (const name of option("vf")) {
  const vfPath = kpse(`${name}.vf`);
  const vf = readVirtualFont(readFileSync(vfPath));
  const vp = execFileSync("vftovp", [vfPath, kpse(`${name}.tfm`)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  // vftovp's (MAP ...) lists, as commands.
  const expected = new Map();
  let code = null, inMap = false, list = [];
  for (const line of vp.split("\n")) {
    let m;
    if ((m = /^\(CHARACTER ([CODH]) (\S+)/.exec(line))) { code = atom(m[1], m[2]); continue; }
    if (/^\s+\(MAP\s*$/.test(line)) { inMap = true; list = []; continue; }
    if (!inMap) continue;
    if (/^\s+\)\s*$/.test(line)) { expected.set(code, list); inMap = false; continue; }
    if ((m = /\(SELECTFONT D (\d+)\)/.exec(line))) list.push({ op: "font", font: +m[1] });
    else if ((m = /\(SETCHAR ([CODH]) (\S+?)\)/.exec(line))) list.push({ op: "set", code: atom(m[1], m[2]) });
    else if ((m = /\(SETRULE R (\S+) R (\S+?)\)/.exec(line))) list.push({ op: "setrule", height: +m[1], width: +m[2] });
    else if ((m = /\(MOVE(RIGHT|LEFT|UP|DOWN) R (\S+?)\)/.exec(line))) {
      const v = +m[2]; list.push(m[1] === "RIGHT" ? { op: "right", amount: v } : m[1] === "LEFT" ? { op: "right", amount: -v } : m[1] === "DOWN" ? { op: "down", amount: v } : { op: "down", amount: -v });
    } else if (/\(PUSH\)/.test(line)) list.push({ op: "push" });
    else if (/\(POP\)/.test(line)) list.push({ op: "pop" });
    else if (/\(SPECIAL/.test(line)) list.push({ op: "special", text: "" });
    else {}
  }
  const raw = new Map([...vf.fonts].map(([k, f]) => [k, { tfm: readTfm(readFileSync(kpse(`${f.name}.tfm`))), scale: f.scale }]));
  const widthOf = (font, c) => { const r = raw.get(font); return (r?.tfm.chars.get(c)?.width ?? 0) * (r?.scale ?? 1); };
  let bad = 0, composite = 0;
  for (const [c, cmds] of vf.chars) {
    const a = placeVirtualFontPacket(vf, cmds, widthOf);
    const b = placeVirtualFontPacket(vf, expected.get(c) ?? [], widthOf);
    if (a.length > 1) composite++;
    const same = a.length === b.length && a.every((p, i) => p.kind === b[i].kind && p.font === b[i].font && p.code === b[i].code &&
      Math.abs(p.x - b[i].x) < 2e-6 && Math.abs(p.y - b[i].y) < 2e-6 && Math.abs(p.width - b[i].width) < 2e-6 && Math.abs(p.height - b[i].height) < 2e-6);
    if (!same) { bad++; if (bad < 3) console.log(name, c, JSON.stringify(a), JSON.stringify(b)); }
  }
  if (expected.size !== vf.chars.size) bad++;
  report(bad === 0, `vf ${name}: ${bad ? `${bad} mismatches` : `${vf.chars.size} chars, ${composite} composite`}, fonts ${[...vf.fonts.values()].map(f => f.name + "@" + f.scale).join(",")}`);
}

// Sample an SVG path (absolute or relative commands) into points and segments.
function samples(d) {
  const t = [...d.matchAll(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?/gi)].map(m => m[0]);
  const pts = []; let i = 0, c = "", x = 0, y = 0, sx = 0, sy = 0, lc = null, lq = null;
  const num = () => Number(t[i++]); const isC = s => /^[a-zA-Z]$/.test(s);
  while (i < t.length) {
    if (isC(t[i])) c = t[i++];
    const r = c === c.toLowerCase(), C = c.toUpperCase();
    if (C !== "C" && C !== "S") lc = null; if (C !== "Q" && C !== "T") lq = null;
    if (C === "S") { const v = [num(), num(), num(), num()]; const [x2, y2, x3, y3] = r ? [x + v[0], y + v[1], x + v[2], y + v[3]] : v; const [x1, y1] = lc ? [2*x - lc[0], 2*y - lc[1]] : [x, y];
      for (let k = 1; k <= 16; k++) { const s = k / 16, u = 1 - s; pts.push([u*u*u*x + 3*u*u*s*x1 + 3*u*s*s*x2 + s*s*s*x3, u*u*u*y + 3*u*u*s*y1 + 3*u*s*s*y2 + s*s*s*y3]); } lc = [x2, y2]; x = x3; y = y3; continue; }
    if (C === "T") { const v = [num(), num()]; const [x2, y2] = r ? [x + v[0], y + v[1]] : v; const [x1, y1] = lq ? [2*x - lq[0], 2*y - lq[1]] : [x, y];
      for (let k = 1; k <= 16; k++) { const s = k / 16, u = 1 - s; pts.push([u*u*x + 2*u*s*x1 + s*s*x2, u*u*y + 2*u*s*y1 + s*s*y2]); } lq = [x1, y1]; x = x2; y = y2; continue; }
    if (C === "Z") { pts.push([sx, sy]); x = sx; y = sy; continue; }
    if (C === "M") { const a = num(), b = num(); x = r ? x + a : a; y = r ? y + b : b; sx = x; sy = y; pts.push([x, y]); c = r ? "l" : "L"; continue; }
    if (C === "L") { const a = num(), b = num(); const nx = r ? x + a : a, ny = r ? y + b : b; for (let k = 1; k <= 8; k++) pts.push([x + (nx - x) * k / 8, y + (ny - y) * k / 8]); x = nx; y = ny; continue; }
    if (C === "H") { const a = num(); const nx = r ? x + a : a; for (let k = 1; k <= 8; k++) pts.push([x + (nx - x) * k / 8, y]); x = nx; continue; }
    if (C === "V") { const a = num(); const ny = r ? y + a : a; for (let k = 1; k <= 8; k++) pts.push([x, y + (ny - y) * k / 8]); y = ny; continue; }
    if (C === "C") { const v = [num(), num(), num(), num(), num(), num()]; const [x1, y1, x2, y2, x3, y3] = r ? [x + v[0], y + v[1], x + v[2], y + v[3], x + v[4], y + v[5]] : v;
      for (let k = 1; k <= 16; k++) { const s = k / 16, u = 1 - s; pts.push([u*u*u*x + 3*u*u*s*x1 + 3*u*s*s*x2 + s*s*s*x3, u*u*u*y + 3*u*u*s*y1 + 3*u*s*s*y2 + s*s*s*y3]); } lc = [x2, y2]; x = x3; y = y3; continue; }
    if (C === "Q") { const v = [num(), num(), num(), num()]; const [x1, y1, x2, y2] = r ? [x + v[0], y + v[1], x + v[2], y + v[3]] : v;
      for (let k = 1; k <= 16; k++) { const s = k / 16, u = 1 - s; pts.push([u*u*x + 2*u*s*x1 + s*s*x2, u*u*y + 2*u*s*y1 + s*s*y2]); } lq = [x1, y1]; x = x2; y = y2; continue; }
    throw new Error("cmd " + c);
  }
  return pts;
}

const map = readFileSync(kpse("pdftex.map"), "utf8");
function mapEntry(tfm) {
  const line = map.split("\n").find(l => l.startsWith(tfm + " "));
  if (!line) return null;
  return { pfb: /<\[?([^\s<]+\.pf[ab])/.exec(line)?.[1], enc: /<\[?([^\s<]+\.enc)/.exec(line)?.[1] };
}
function encVector(file) {
  const s = readFileSync(kpse(file), "utf8").replace(/%[^\n]*/g, "");
  return [...s.slice(s.indexOf("[") + 1, s.indexOf("]")).matchAll(/\/([^\s/]+)/g)].map(m => m[1]);
}
function dvisvgmPaths(tfm) {
  const dir = mkdtempSync(join(tmpdir(), "t1chk-"));
  try {
    writeFileSync(join(dir, "g.tex"), `\\nopagenumbers\\font\\f=${tfm} at 10pt\\f ${Array.from({ length: 256 }, (_, i) => `\\char${i}`).join("")}\\bye\n`);
    execFileSync("tex", ["-interaction=nonstopmode", "g.tex"], { cwd: dir, stdio: "ignore" });
    const svg = execFileSync("dvisvgm", ["--no-fonts", "--exact-bbox", "--stdout", "g.dvi"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return new Map([...svg.matchAll(/<path\s+id='g0-(\d+)'\s+d='([^']*)'\/>/g)].map(m => [Number(m[1]), m[2]]));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

for (const tfm of option("type1")) {
  const entry = mapEntry(tfm);
  const pfbPath = kpse(entry?.pfb ?? `${tfm}.pfb`);
  const font = readType1(readFileSync(pfbPath));
  const names = entry?.enc ? encVector(entry.enc) : null;
  const oracle = dvisvgmPaths(tfm);
  let worst = 0, worstSlot = -1, missing = 0, compared = 0;
  for (const [slot, d] of oracle) {
    const name = names ? names[slot] : font.encoding === "standard" ? null : font.encoding.get(slot);
    const glyph = name ? type1Glyph(font, name) : null;
    if (!glyph) { missing++; continue; }
    const ours = type1PathToSvg(font, glyph.path, 10);
    const dev = deviation(ours, [{ d, dx: 0, dy: 0 }]); compared++;
    if (dev > worst) { worst = dev; worstSlot = slot; }
    if (dev > 0.005 && process.env.VERBOSE) console.log(`  slot ${slot} ${name} ${dev.toFixed(4)}`);
  }
  report(worst < 0.001 && missing === 0, `type1 ${tfm} (${entry?.pfb ?? tfm + ".pfb"}): ${compared} glyphs, max deviation ${worst.toFixed(5)}pt (slot ${worstSlot}), missing ${missing}`);
}

// Each slot on a line of its own, after a 1pt rule and a 5pt kern: the glyphs dvisvgm places
// on that line (raw fonts' glyphs for a virtual font), relative to the line's origin, in bp.
function dvisvgmLines(tfm) {
  const virtual = (() => { try { return Boolean(kpse(`${tfm}.vf`)); } catch { return false; } })();
  const dir = mkdtempSync(join(tmpdir(), "vfchk-"));
  try {
    const lines = Array.from({ length: 256 }, (_, i) => `\\hbox{\\vrule width 1pt height 1pt depth 0pt\\kern5pt\\f\\char${i}}`).join("\n");
    writeFileSync(join(dir, "g.tex"), `\\nopagenumbers\\vsize=16000pt\\hsize=200pt\\parindent=0pt\\baselineskip=40pt\\lineskiplimit=-1000pt\\font\\f=${tfm} at 10pt\n${lines}\n\\bye\n`);
    execFileSync("tex", ["-interaction=nonstopmode", "g.tex"], { cwd: dir, stdio: "ignore" });
    const svg = execFileSync("dvisvgm", ["--no-fonts", "--stdout", "g.dvi"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 });
    const defs = new Map([...svg.matchAll(/<path\s+id='(g\d+-\d+)'\s+d='([^']*)'\/>/g)].map(m => [m[1], m[2]]));
    const rects = [...svg.matchAll(/<rect x='([-\d.]+)' y='([-\d.]+)' height='([-\d.]+)' width='([-\d.]+)'\/>/g)].map(m => ({ x: +m[1], y: +m[2], h: +m[3], w: +m[4] }));
    const uses = [...svg.matchAll(/<use x='([-\d.]+)' y='([-\d.]+)' xlink:href='#(g\d+-\d+)'\/>/g)].map(m => ({ x: +m[1], y: +m[2], id: m[3] }));
    const result = new Map();
    const references = rects.filter(r => Math.abs(r.x) < 1e-6 && Math.abs(r.w - 72 / 72.27) < 1e-5);
    const others = rects.filter(r => !references.includes(r));
    references.forEach((rect, slot) => {
      const ox = rect.x + rect.w + 5 * 72 / 72.27, oy = rect.y + rect.h;
      // dvisvgm draws a virtual font's glyphs, and the moves in its packets, 72/72.27 smaller
      // than pdfTeX does (which uses the raw font at its size): scale them back.
      const k = virtual ? 72.27 / 72 : 1;
      const glyphs = uses.filter(u => Math.abs(u.y - oy) < 15 && defs.has(u.id)).map(u => ({ d: defs.get(u.id), dx: (u.x - ox) * k, dy: (u.y - oy) * k, shape: k }))
        .concat(others.filter(r => Math.abs(r.y + r.h - oy) < 15).map(r => ({ d: `M${r.x} ${r.y + r.h}h${r.w}v${-r.h}h${-r.w}Z`, dx: -ox, dy: -oy })));
      if (glyphs.length) result.set(slot, glyphs);
    });
    return result;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function deviation(a, glyphs) {
  const pa = samples(a);
  const pb = glyphs.flatMap(g => samples(g.d).map(([x, y]) => [(x * (g.shape ?? 1) + g.dx) * BP, (y * (g.shape ?? 1) + g.dy) * BP]).concat([[NaN, NaN]]));
  const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1]; const l = dx*dx + dy*dy; const t = l ? Math.max(0, Math.min(1, ((p[0]-a[0])*dx + (p[1]-a[1])*dy) / l)) : 0; return Math.hypot(p[0] - a[0] - t*dx, p[1] - a[1] - t*dy); };
  const near = (p, q) => { let best = Infinity; for (let k = 1; k < q.length; k++) { if (Number.isNaN(q[k][0]) || Number.isNaN(q[k-1][0])) continue; best = Math.min(best, segDist(p, q[k-1], q[k])); } return best; };
  let worst = 0; for (const p of pa) worst = Math.max(worst, near(p, pb)); for (const p of pb) if (!Number.isNaN(p[0])) worst = Math.max(worst, near(p, pa));
  return worst;
}

const files = { read: async (file) => { try { const p = kpse(file); return p ? readFileSync(p) : null; } catch { return null; } } };

for (const spec of option("resolve")) {
  const [tfm, encoding] = spec.split(":");
  const codes = encoding ? await texEncodingSlotCodes(encoding) : undefined;
  const loaded = await loadTexFontFromFiles(tfm, files, codes);
  const oracle = dvisvgmLines(tfm);
  let worst = 0, worstSlot = -1, missing = 0, compared = 0, compositeWorst = 0, compositeOff = 0;
  for (const [slot, d] of oracle) {
    const code = codes ? codes(slot)[0] : slot;
    const ours = loaded.outline(code);
    // T1's compound word mark (slot 23) has no outline in cm-super; dvisvgm draws .notdef.
    if (!ours) { if (!(slot === 23 && !encoding?.startsWith("OT"))) { missing++; if (process.env.VERBOSE) console.log("  missing", slot); } continue; }
    const dev = deviation(ours, d); compared++;
    if (d.length > 1 || d.some(g => g.d.startsWith("M") && g.d.includes("h") && g.dx === -0)) { compositeWorst = Math.max(compositeWorst, dev); if (dev > 0.005) compositeOff++; continue; }
    if (dev > worst) { worst = dev; worstSlot = slot; }
    if (dev > 0.005 && process.env.VERBOSE) console.log(`  slot ${slot} ${dev.toFixed(4)}`);
  }
  report(worst < 0.01 && missing === 0, `resolve ${spec}: ${compared} glyphs, single-glyph max deviation ${worst.toFixed(5)}pt (slot ${worstSlot}), composites max ${compositeWorst.toFixed(4)}pt, missing ${missing}`);
}
process.exitCode = failures ? 1 : 0;
