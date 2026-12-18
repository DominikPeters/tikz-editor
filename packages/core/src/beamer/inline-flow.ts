import { texFragmentParser } from "@tikz-editor/lezer-tex";
import { getTexSyntaxIndex, matchTexSyntaxEnvironments } from "../text/tex/syntax-index.js";
import type { Span } from "../ast/types.js";
import { createMappedText, concatMappedText, sliceMappedText, type MappedText } from "../text/source-map.js";
import type { PreparedFrameFlowItem, PreparedColumnFlowItem } from "./render-model.js";

export type BeamerInlineFlow = {
  span: Span;
  width: number;
  labelTargetOffset?: number;
  item: Extract<PreparedFrameFlowItem, { kind: "block" | "columns" }>;
};

/** Preserve the list/group's native TeX scope. The minipage is only an IR
 * boundary; its box is replaced by the measured Beamer material before layout. */
export function projectBeamerInlineFlow(mapped: MappedText, boxes: readonly BeamerInlineFlow[]): MappedText {
  const byStart = new Map(boxes.map(box => [box.span.from, box]));
  const parts: MappedText[] = [];
  let cursor = 0;
  for (let index = 0; index < mapped.text.length; index++) {
    const origin = mapped.sourceMap.charOrigins[index];
    const box = origin?.kind === "direct" ? byStart.get(origin.from) : undefined;
    if (!box) continue;
    let end = index;
    while (end < mapped.text.length) {
      const last = mapped.sourceMap.charOrigins[end];
      if (last?.kind === "direct" && last.to === box.span.to) break;
      end++;
    }
    if (end === mapped.text.length) continue;
    const text = String.raw`\par\begin{minipage}{1pt}X\end{minipage}\par`;
    parts.push(sliceMappedText(mapped, cursor, index), createMappedText(text,
      Array.from({ length: text.length }, () => ({ kind: "direct" as const, from: box.span.from, to: box.span.to })),
      Array.from({ length: text.length + 1 }, (_, i) => ({ kind: "offset" as const, offset: i === text.length ? box.span.to : box.span.from }))));
    cursor = end + 1; index = end;
  }
  if (!cursor) return mapped;
  parts.push(sliceMappedText(mapped, cursor, mapped.text.length));
  return concatMappedText(parts);
}

/** LaTeX list/trivlist everypar and endtrivlist clear @inlabel globally,
 * including when they execute inside a structural minipage. Plain minipage
 * prose does not consume the surrounding deferred item label. */
function clearsPendingItemLabel(item: PreparedFrameFlowItem | PreparedColumnFlowItem): boolean {
  if (item.kind === "paragraph") return item.paragraph.layout.vlistLayout.boxReport.items.some(box => box.role?.kind === "list" || box.role?.kind === "trivlist");
  if (item.kind === "block") return !!item.block.body?.layout.vlistLayout.boxReport.items.some(box => box.role?.kind === "list" || box.role?.kind === "trivlist") || !!item.block.bodyFlow?.items.some(flow => clearsPendingItemLabel(flow.item));
  if (item.kind === "columns") return item.columns.some(column => column.flow.some(clearsPendingItemLabel));
  return false;
}

export function beamerBoxesClearingPendingItemLabels(mapped: MappedText, boxes: readonly BeamerInlineFlow[]): readonly number[] {
  const clearing = new Set(boxes.filter(box => clearsPendingItemLabel(box.item)).map(box => box.span.from));
  return [...mapped.text.matchAll(/\\begin\{minipage\}/gu)].flatMap(match => {
    const origin = mapped.sourceMap.charOrigins[match.index];
    return origin?.kind === "direct" && clearing.has(origin.from) ? [match.index] : [];
  });
}

/** Columns and rounded block minipages share LaTeX's global @mplistdepth counter.
 * Ending a list there resets it to zero, so the next child list of the
 * enclosing column selects @listi, while its marker depth is unchanged. */
export function columnFirstLevelLists(mapped: MappedText, boxes: readonly BeamerInlineFlow[]): ReadonlySet<number> {
  const resets = new Set(boxes.filter(({ item }) => {
    if (item.kind === "block") {
      return item.block.plan.style === "rounded" &&
        item.block.body?.layout.vlistLayout.boxReport.items.some(box => box.role?.kind === "list");
    }
    return item.columns.some(column => column.flow.some(child => child.kind === "paragraph" &&
      child.paragraph.layout.vlistLayout.boxReport.items.some(box => box.role?.kind === "list")));
  }).map(box => box.span.from));
  const starts = new Set<number>();
  if (resets.size === 0) return starts;
  const environments = matchTexSyntaxEnvironments(getTexSyntaxIndex(mapped.text, texFragmentParser));
  const stack: { end: number; reset: boolean }[] = [];
  for (const env of [...environments.values()].sort((a, b) => a.begin.span.from - b.begin.span.from)) {
    const start = env.begin.span.from;
    while ((stack.at(-1)?.end ?? Infinity) <= start) stack.pop();
    const parent = stack.at(-1);
    if (env.name === "minipage" && parent) {
      const origin = mapped.sourceMap.charOrigins[start];
      if (origin?.kind === "direct" && resets.has(origin.from)) parent.reset = true;
    } else if (["enumerate", "itemize", "description"].includes(env.name)) {
      if (parent?.reset) starts.add(start);
      stack.push({ end: env.end.span.to, reset: false });
    }
  }
  return starts;
}
