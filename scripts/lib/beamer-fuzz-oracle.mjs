import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileProbe } from "./beamer-compile.mjs";
import { instrumentBeamerDeckCounters, parseBeamerDeckCounters } from "./beamer-deck-context.mjs";
import { beamerPageTraceLuaSource, beamerProbeInstrumentation, parseBeamerPageTraceTsv, parseBeamerProbeLog, parsePdfInfo } from "./beamer-frame-oracle.mjs";
import { execOracleTool } from "./oracle-tool-process.mjs";

const begin = "\\begin{document}";
const end = "\\end{document}";

// Only the generated, stateless, default-theme control frames can share a
// preamble. Never combine authored decks, local themes or remembered pictures.
function batchKey(c) {
  if (c.additionalFixtures || c.files || !/^(?:v2-)?seed-/u.test(c.id) ||
      (c.fixture.choices.theme ?? "default") !== "default" ||
      ["date", "default-date", "remembered-overlays"].includes(c.fixture.family)) return null;
  const [preamble, body] = c.source.split(begin);
  return body?.trimStart().startsWith("\\begin{frame}") ? preamble : null;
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
  yield* groups.values();
}

function deckSource(batch) {
  if (batch.length === 1) return batch[0].source;
  const preamble = batchKey(batch[0]);
  if (!preamble || batch.some(c => batchKey(c) !== preamble)) throw new Error("Incompatible Beamer batch");
  return preamble + begin + batch.map(c => c.source.slice(preamble.length + begin.length, c.source.lastIndexOf(end))).join("\n") + end;
}

/** One pair of LuaLaTeX passes for a complete generated deck, including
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
  compileProbe(directory, { sourceDir: directory }, { wholeDeck: true });

  const read = name => readFileSync(join(directory, name), "utf8");
  const log = read("probe.log");
  const { frames } = parseBeamerDeckCounters(log, read("probe.nav"), expected);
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
