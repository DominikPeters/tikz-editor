import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileProbe } from "./beamer-compile.mjs";
import { instrumentBeamerDeckCounters, parseBeamerDeckCounters } from "./beamer-deck-context.mjs";
import { beamerPageTraceLuaSource, beamerProbeInstrumentation, parseBeamerPageTraceTsv, parseBeamerProbeLog, parsePdfInfo } from "./beamer-frame-oracle.mjs";
import { execOracleTool } from "./oracle-tool-process.mjs";

const begin = "\\begin{document}";
const end = "\\end{document}";

// Only these generated themes have no navigation-dependent content beyond
// the frame total. Keep Berlin, remembered positions and cross-references
// on the normal two-pass path, including any commands in local theme files.
export function singlePassCase(c) {
  if (!/^(?:v[24]-|poster-v2-)?seed-/u.test(c.id) ||
      !["default", "Madrid", "Boadilla", "local"].includes(c.fixture.choices.theme ?? "default")) return false;
  return ![c.source, ...Object.values(c.files ?? {})].some(source =>
    /remember\s+picture|\\(?:label|ref|pageref|autoref|eqref|cite|tableofcontents|againframe|insertnavigation|insertsectionnavigation)\b/u.test(source));
}

function batchKey(c) {
  if (c.files || !singlePassCase(c) || ["date", "default-date"].includes(c.fixture.family)) return null;
  const [preamble, body] = c.source.split(begin);
  if (c.fixture.choices.grammar?.version === 4) {
    // Intricate decks share class, theme and packages. Their generated title,
    // colours and macro definitions are scoped to one deck below.
    const title = preamble.indexOf("\\title{");
    return title > 0 ? preamble.slice(0, title) : null;
  }
  return !c.additionalFixtures && body?.trimStart().startsWith("\\begin{frame}") ? preamble : null;
}

function pages(batch) {
  return batch.reduce((sum, c) => sum + c.fixture.pages + (c.additionalFixtures?.length ?? 0), 0);
}

export function* beamerBatches(cases, limit) {
  const groups = new Map();
  for (const c of cases) {
    const key = limit > 1 ? batchKey(c) : null;
    if (key === null) { yield [c]; continue; }
    const group = groups.get(key) ?? [];
    group.push(c);
    if (group.length === limit) {
      groups.delete(key);
      yield group;
    } else groups.set(key, group);
  }
  // Dispatch the most expensive remaining decks first to balance workers.
  yield* [...groups.values()].sort((a, b) => pages(b) - pages(a));
}

function deckSource(batch) {
  if (batch.length === 1) return batch[0].source;
  const preamble = batchKey(batch[0]);
  if (!preamble || batch.some(c => batchKey(c) !== preamble)) throw new Error("Incompatible Beamer batch");
  // Keep the PDF page counter monotone for trace indexing. A Madrid or
  // Boadilla footer must see exactly its standalone frame number and total.
  const bodies = batch.map(c => {
    const body = c.source.slice(preamble.length, c.source.lastIndexOf(end)).replace(begin, "");
    return String.raw`\begingroup
\setcounter{framenumber}{0}
\def\inserttotalframenumber{${1 + (c.additionalFixtures?.length ?? 0)}}
${body}
\endgroup`;
  });
  return [preamble, begin, ...bodies, end].join("\n");
}

/** Compile a complete generated deck, including
 * its macro-redefinition frames. Use independently measured TeX page ranges
 * so errors in one frame cannot shift the comparison of the next. */
export function compileFuzzDeck(core, batch, directory) {
  const source = deckSource(batch);
  const document = core.scanBeamerDocument(source);
  const expected = batch.reduce((sum, c) => sum + 1 + (c.additionalFixtures?.length ?? 0), 0);
  if (document.frames.length !== expected) throw new Error(`Expected ${expected} frames, scanned ${document.frames.length}`);
  const marked = instrumentBeamerDeckCounters(source, document);
  const tex = marked.replace(begin, () => beamerProbeInstrumentation() + "\n" + begin);
  writeFileSync(join(directory, "probe.tex"), tex);
  writeFileSync(join(directory, "beamer-page-trace.lua"), beamerPageTraceLuaSource());
  const singlePass = batch.every(singlePassCase);
  if (singlePass && batch.length === 1) {
    // All generated frames are numbered. Supply the only piece of .nav that
    // these themes display, then verify the counters actually emitted by TeX.
    writeFileSync(join(directory, "probe.nav"), `\\headcommand{\\gdef\\inserttotalframenumber{${expected}}}\n`);
  }
  compileProbe(directory, { sourceDir: directory }, { wholeDeck: true, passes: singlePass ? 1 : 2 });

  const read = name => readFileSync(join(directory, name), "utf8");
  const log = read("probe.log");
  const { frames } = parseBeamerDeckCounters(log, read("probe.nav"), expected);
  let offset = 0;
  for (const c of batch) {
    const count = 1 + (c.additionalFixtures?.length ?? 0);
    for (let i = 0; i < count; i++) {
      const frame = frames[offset++];
      if (frame.beforeFrameNumber !== i || frame.afterFrameNumber !== i + 1) throw new Error("Unexpected TeX frame counter");
    }
  }
  const geometry = parseBeamerProbeLog(log).pages;
  const traces = parseBeamerPageTraceTsv(read("beamer-page-trace.tsv")).pages;
  const pdfPath = join(directory, "probe.pdf");
  const { pageCount } = parsePdfInfo(execOracleTool("pdfinfo", [pdfPath], { encoding: "utf8" }));
  if (pageCount !== geometry.length || pageCount !== traces.length || frames.at(-1).lastPage !== pageCount ||
      traces.some((trace, i) => trace.pageNumber !== i + 1 || geometry[i].pageNumber !== i + 1)) {
    throw new Error("Inconsistent PDF, shipout or frame page counts");
  }
  return frames.map(({ firstPage, lastPage }, index) => {
    if (firstPage !== (index ? frames[index - 1].lastPage + 1 : 1) || lastPage < firstPage) throw new Error("Invalid TeX frame range");
    return { pdfPath, firstPage, pdf: { pageCount: lastPage - firstPage + 1 },
      tex: { pages: geometry.slice(firstPage - 1, lastPage) },
      pageTrace: { pages: traces.slice(firstPage - 1, lastPage) } };
  });
}
