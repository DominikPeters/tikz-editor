import type { BeamerBlockBodyNode } from "./content-types.js";
import { fragFromSource, fragGenerated, splitTemplateOptions } from "./theme/template-lexer.js";
import {
  TemplateMachine,
  TemplateUnsupported,
  type TemplateBox,
  type TemplateDefinitionsSnapshot,
  type TemplateEnvironment,
  type TemplatePaint,
  type TemplateSlotContext,
} from "./theme/template-machine.js";
import type { InterpretedBlockBody, InterpretedBlockInput, InterpretedBlockLayout, InterpretedBlockPlan } from "./theme/template-block.js";
import type { ResolvedBeamerTheme } from "./theme/types.js";
import { rectMarkup } from "./theme/svg-markup.js";
import { formatSvgNumber as fmt } from "../svg/format.js";

const BP = 72.27 / 72;
const definitions = new WeakMap<ResolvedBeamerTheme, TemplateDefinitionsSnapshot | null>();

/** A `beamercolorbox` in frame content. */
export function isBodyColorBox(node: { kind: string; packageBox?: string }): boolean {
  return node.kind === "block" && node.packageBox === "beamercolorbox";
}

export type BodyColorBoxInput = InterpretedBlockInput & { node: BeamerBlockBodyNode; source: string };

/** A machine with the theme's own definitions (lengths and macros an option may use), when they load. */
function machineFor(input: InterpretedBlockInput, font: TemplateEnvironment["font"]): TemplateMachine {
  const theme = input.theme;
  const env: TemplateEnvironment = {
    theme, metadata: input.metadata, owner: input.owner, paperWidth: input.paperWidth, paperHeight: input.paperHeight,
    width: input.width, leftMargin: theme.dimensions.textMarginLeftPt, rightMargin: theme.dimensions.textMarginRightPt,
    registers: input.registers ?? new Map(), frameNumber: 1, totalFrames: 1, idPrefix: input.idPrefix, font, measure: input.measure,
  };
  let known = definitions.get(theme);
  if (known === undefined) {
    const loader = new TemplateMachine(env);
    try {
      for (const unit of theme.interpreted?.units ?? []) loader.runProgram(fragFromSource(unit.text, unit.offset));
      known = loader.snapshotDefinitions();
    } catch (error) {
      if (!(error instanceof TemplateUnsupported)) throw error;
      known = null;
    }
    definitions.set(theme, known);
  }
  const machine = new TemplateMachine(env);
  if (known) machine.loadDefinitions(known);
  return machine;
}

/**
 * A `beamercolorbox` in frame content, laid out by the template interpreter
 * that lays out the ones in templates: the environment runs around a slot
 * that holds the body's own flow. The interpreter implements the box's
 * vbox (`wd`, `sep`, `colsep`, `colsep*`, the skips, `vmode`, `ht`, `dp`
 * and the colour role); this adds what `\endbeamercolorbox` does with the
 * finished box (beamerbasecolor.sty): a `rounded` box goes into
 * `beamerboxesrounded` (beamerbaseboxes.sty).
 *
 * Returns null when the options are outside the interpreter's vocabulary.
 */
export function interpretBodyColorBox(input: BodyColorBoxInput): InterpretedBlockPlan | null {
  const { node, source } = input;
  const font = input.theme.fonts["normal-text"];
  const role = node.colorRole?.value.trim() ?? "";
  const optionText = node.options?.value ?? "";
  const options = new Map(splitTemplateOptions(optionText));
  const flag = (key: string) => options.has(key) && options.get(key)?.trim() !== "false";
  const rounded = flag("rounded");
  const shadow = flag("shadow");
  // `\beamer@vmode` is `\leavevmode` unless `vmode` is given. A body that
  // begins with paragraph material continues that paragraph; one that
  // begins with vertical material (`\par` first) leaves an empty line.
  // A colour box there is an hbox in that paragraph.
  const first = node.children.find(child => child.kind !== "paragraph" || source.slice(child.span.from, child.span.to).replace(/%[^\n]*/gu, "").trim() !== "");
  const startsWithParagraph = first === undefined || first.kind === "paragraph" || first.kind === "tikzpicture" || (first.kind === "block" && isBodyColorBox(first));
  const vmode = options.has("vmode") || startsWithParagraph;
  const begin = `\\begin{beamercolorbox}[${optionText}${vmode && !options.has("vmode") ? `${optionText.trim() ? "," : ""}vmode` : ""}]{${role}}`;
  const run = (body: InterpretedBlockBody | null): { box: TemplateBox; slot: TemplateSlotContext; width: number } | null => {
    const machine = machineFor(input, font);
    try {
      const box = machine.runTemplate(fragFromSource(`${begin}\\tikzeditorbodyslot \\end{beamercolorbox}`, null), {
        font, normalBaselines: true,
        slot: context => ({
          w: context.width, h: body ? body.extent - body.endingDepth : 0, d: body?.endingDepth ?? 0,
          firstH: body?.firstHeight ?? 0, paint: [], ...(body ? { baselineSkip: body.baselineSkip } : {}),
          ...(body?.startsInVerticalMode ? { noLeadingParskip: true } : {}),
        }),
      });
      // `wd`, as the box evaluated it (default \textwidth).
      const wd = options.get("wd");
      const width = wd ? machine.evaluateLength(machine.expandFrag(fragGenerated(wd)).text) : input.width;
      return machine.slotContext && width !== null ? { box, slot: machine.slotContext, width } : null;
    } catch (error) {
      if (error instanceof TemplateUnsupported) return null;
      throw error;
    }
  };
  const probe = run(null);
  if (!probe) return null;
  return {
    slot: probe.slot,
    layout: body => {
      const result = run(body);
      if (!result) throw new TemplateUnsupported("beamercolorbox");
      const { box, width } = result;
      const painted = box.paint[0]?.kind === "fill";
      const finish = (paint: TemplatePaint[], height: number, firstHeight: number, endingDepth: number): InterpretedBlockLayout => {
        const slot = paint.find((entry): entry is Extract<TemplatePaint, { kind: "slot" }> => entry.kind === "slot");
        if (!slot) throw new TemplateUnsupported("beamercolorbox body");
        return { paint: paint.filter(entry => entry.kind !== "slot"), slot: { x: slot.x, y: slot.y, width: slot.w }, height, firstHeight, endingDepth };
      };
      const shifted = (paint: readonly TemplatePaint[], dx: number, dy: number): TemplatePaint[] =>
        paint.map(entry => ({ ...entry, x: entry.x + dx, y: entry.y + dy }));
      if (rounded && painted) {
        // beamerboxesrounded with an empty head: \vskip4bp, a 1.5pt head box,
        // \vskip-1pt, the box raised in a [b] minipage after \vskip2pt, then
        // \vskip2bp (4bp with a shadow). The fill runs 3bp past both ends.
        const content = box.h + box.d;
        const headBaseline = 4 * BP + 1.5;
        const contentTop = headBaseline - 1 + 2;
        const bodyBaseline = contentTop + content + .5;
        const height = bodyBaseline + (shadow ? 4 : 2) * BP;
        const fill = box.paint[0];
        const radius = 4 * BP;
        const paint: TemplatePaint[] = [
          ...(fill?.kind === "fill" ? [{ kind: "fill" as const, x: -4 * BP, y: headBaseline - 3 * BP, w: width + 8 * BP, h: bodyBaseline - headBaseline + 6 * BP, color: fill.color, radius }] : []),
          ...shifted(box.paint.slice(1), 0, contentTop),
        ];
        return finish(paint, height, height, 0);
      }
      // The interpreter moves a box wider than \textwidth into the margins.
      return finish(box.paint, box.h + box.d, box.firstH, box.lastDepth ?? box.d);
    },
  };
}

/** An interpreted block's fill at the block's origin; a rounded colour box has corner radii. */
export function interpretedFillMarkup(fill: { x: number; y: number; width: number; height: number; color: string; radius?: number }, x: number, y: number): string {
  const bounds = { x: x + fill.x, y: y + fill.y, width: fill.width, height: fill.height };
  if (!fill.radius) return rectMarkup(bounds, fill.color);
  return `<rect x="${fmt(bounds.x)}" y="${fmt(bounds.y)}" width="${fmt(bounds.width)}" height="${fmt(bounds.height)}" rx="${fmt(fill.radius)}" ry="${fmt(fill.radius)}" fill="${fill.color}" />`;
}
