import type { Span } from "../../ast/types.js";
import { concatMappedText, createGeneratedMappedText, sliceMappedText, type MappedText } from "../../text/source-map.js";
import type { TexListLayoutProfile } from "../../text/tex/layout-options.js";
import type { BeamerBlockEnvironment } from "../content-types.js";
import { fragFromSource } from "./template-lexer.js";
import {
  TemplateMachine,
  TemplateUnsupported,
  type TemplateBox,
  type TemplateDefinitionsSnapshot,
  type TemplateEnvironment,
  type TemplatePaint,
  type TemplateParagraphMeasure,
  type TemplateParagraphRequest,
  type TemplateSlotContext,
} from "./template-machine.js";
import type { BeamerInterpretedTemplate, ResolvedBeamerTheme } from "./types.js";

const definitions = new WeakMap<ResolvedBeamerTheme, TemplateDefinitionsSnapshot | null>();

const ROLES: Readonly<Record<BeamerBlockEnvironment, readonly [string, string]>> = {
  block: ["block begin", "block end"],
  alertblock: ["block alerted begin", "block alerted end"],
  exampleblock: ["block example begin", "block example end"],
};

export type InterpretedBlockInput = {
  theme: ResolvedBeamerTheme;
  environment: BeamerBlockEnvironment;
  metadata: TemplateEnvironment["metadata"];
  owner: Span;
  width: number;
  paperWidth: number;
  paperHeight: number;
  registers: ReadonlyMap<string, number> | undefined;
  title: { value: string; from: number };
  idPrefix: string;
  measure: (request: TemplateParagraphRequest) => TemplateParagraphMeasure | null;
};

export type InterpretedBlockBody = {
  extent: number;
  endingDepth: number;
  firstHeight: number;
  baselineSkip: number;
  /** The body starts with columns or a block, not a paragraph: no `\parskip` before it. */
  startsInVerticalMode?: boolean;
  /** The body starts with text, which continues a paragraph the template left open (see `TemplateSlotContext.leadingSkip`). */
  startsWithText?: boolean;
};

export type InterpretedBlockLayout = {
  /** The text paints (the block title) and fills, relative to the block's top left. */
  paint: TemplatePaint[];
  slot: { x: number; y: number; width: number };
  height: number;
  firstHeight: number;
  endingDepth: number;
  trailingGlue?: number;
};

export type InterpretedBlockPlan = {
  /** Where the body goes and in what typographic state, known before the body is laid out. */
  slot: TemplateSlotContext;
  layout(body: InterpretedBlockBody): InterpretedBlockLayout;
};

function machineFor(input: InterpretedBlockInput): TemplateMachine | null {
  const theme = input.theme;
  const env: TemplateEnvironment = {
    theme, metadata: input.metadata, owner: input.owner, paperWidth: input.paperWidth, paperHeight: input.paperHeight,
    width: input.width, leftMargin: theme.dimensions.textMarginLeftPt, rightMargin: theme.dimensions.textMarginRightPt,
    registers: input.registers ?? new Map(), frameNumber: 1, totalFrames: 1, idPrefix: input.idPrefix,
    font: theme.fonts["block-body"], measure: input.measure,
    blockTitle: { text: input.title.value, origin: Array.from({ length: input.title.value.length }, (_, index) => input.title.from + index) },
  };
  const machine = new TemplateMachine(env);
  try {
    const known = definitions.get(theme);
    if (known) machine.loadDefinitions(known);
    else if (known === undefined) {
      for (const unit of theme.interpreted?.units ?? []) machine.runProgram(fragFromSource(unit.text, unit.offset));
      definitions.set(theme, machine.snapshotDefinitions());
    } else return null;
  } catch (error) {
    if (error instanceof TemplateUnsupported) { definitions.set(theme, null); return null; }
    throw error;
  }
  return machine;
}

/**
 * The environment's own begin/end pair (`block alerted begin` and `end` for
 * an alertblock), when the theme interprets both halves and both are within
 * the vocabulary; null means the stock block template draws it.
 */
export function interpretedBlockPair(theme: ResolvedBeamerTheme, environment: BeamerBlockEnvironment): { begin: BeamerInterpretedTemplate; end: BeamerInterpretedTemplate } | null {
  const [beginRole, endRole] = ROLES[environment];
  const templates = theme.interpreted?.templates;
  const begin = templates?.[beginRole];
  const end = templates?.[endRole];
  return begin && end && begin.unsupported === undefined && end.unsupported === undefined ? { begin, end } : null;
}

/**
 * Interpret a theme's `block begin` and `block end` (or the alerted or
 * example pair) as one stream around the body. Returns null when either
 * half is missing or outside the vocabulary, so the caller draws the stock
 * block (the body is never discarded).
 */
export function interpretBlockTemplate(input: InterpretedBlockInput): InterpretedBlockPlan | null {
  const pair = interpretedBlockPair(input.theme, input.environment);
  if (!pair) return null;
  const { begin, end } = pair;
  const run = (body: InterpretedBlockBody | null): { box: TemplateBox; slot: TemplateSlotContext } | null => {
    const machine = machineFor(input);
    if (!machine) return null;
    // The two halves are one stream: begin, the body, end.
    const frag = fragFromSource(`${begin.body}\\tikzeditorbodyslot ${end.body}`, null);
    try {
      const box = machine.runTemplate(frag, {
        font: input.theme.fonts["block-body"], normalBaselines: true,
        slot: context => ({
          w: context.width, h: body ? body.extent - body.endingDepth : 0, d: body?.endingDepth ?? 0,
          firstH: body?.firstHeight ?? 0, paint: [], ...(body ? { baselineSkip: body.baselineSkip } : {}),
          ...(body?.startsInVerticalMode ? { noLeadingParskip: true } : {}),
          ...(body?.startsWithText ? { continuesParagraph: true } : {}),
        }),
      });
      return machine.slotContext ? { box, slot: machine.slotContext } : null;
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
      if (!result) throw new TemplateUnsupported("block template");
      const slot = result.box.paint.find((paint): paint is Extract<TemplatePaint, { kind: "slot" }> => paint.kind === "slot");
      if (!slot) throw new TemplateUnsupported("block body");
      return {
        paint: result.box.paint.filter(paint => paint.kind !== "slot"),
        slot: { x: slot.x, y: slot.y, width: slot.w },
        height: result.box.h + result.box.d,
        firstHeight: result.box.firstH,
        endingDepth: result.box.lastDepth ?? 0,
        trailingGlue: result.box.trailingGlue ?? 0,
      };
    },
  };
}

/**
 * A template's `\parskip` between the paragraphs of a body: each blank line
 * outside environments and groups becomes `\par\vspace{...}`, which the text
 * engine lays out (it does not read `\parskip` itself). A list or trivlist
 * environment (center, figure, itemize, ...) that text runs into, and text
 * that follows one, start paragraphs as well: LaTeX's \@trivlist adds
 * \parskip to \@topsep, and the paragraph after it takes its own (LuaLaTeX,
 * artifacts/poster-fixes/offsets/case9).
 */
const TRIVLIST_ENVIRONMENTS = new Set(["center", "flushleft", "flushright", "figure", "table", "itemize", "enumerate", "description",
  "quote", "quotation", "verse", "trivlist", "list"]);
// These trivlists preserve the enclosing paragraph skip between their lines.
// A real list uses its own parsep and a nested box has its own paragraph setup.
const ALIGNMENTS = new Set(["center", "flushleft", "flushright"]);
/** Environments that start in vertical mode (`\par` first) without a trivlist. */
const VERTICAL_ENVIRONMENTS = new Set(["columns", "block", "alertblock", "exampleblock", "beamercolorbox", "equation", "equation*", "align", "align*", "gather", "gather*", "multline", "multline*"]);
/** Commands that do not start a paragraph. */
const NON_PARAGRAPH_COMMANDS = new Set(["centering", "raggedright", "raggedleft", "vspace", "vskip", "smallskip", "medskip", "bigskip", "setlength",
  "addtolength", "color", "usebeamercolor", "usebeamerfont", "tiny", "scriptsize", "footnotesize", "small", "normalsize", "large", "Large", "LARGE",
  "huge", "Huge", "bfseries", "itshape", "rmfamily", "sffamily", "ttfamily", "mdseries", "upshape", "label", "pause", "relax", "def", "let"]);

/** Whether a new paragraph (horizontal material) follows `from`, past spaces, one line end and closing braces. */
function startsParagraphAfter(text: string, from: number): boolean {
  const rest = text.slice(from).replace(/^(?:[ \t]|\}|\n(?![ \t]*\n))*/u, "");
  // A blank line next inserts its own skip.
  if (rest.length === 0 || /^\s/u.test(rest) || rest.startsWith("%")) return false;
  const begin = /^\\begin\s*\{\s*([^}\s]*)\s*\}/u.exec(rest);
  if (begin) return !TRIVLIST_ENVIRONMENTS.has(begin[1] ?? "") && !VERTICAL_ENVIRONMENTS.has(begin[1] ?? "");
  return !/^\\(?:end|par|vspace|vskip|smallskip|medskip|bigskip)(?![A-Za-z@])|^\\\[/u.test(rest);
}

export function withParagraphSkip(mapped: MappedText, parskipPt: number, owner: Span): MappedText {
  if (parskipPt === 0) return mapped;
  const text = mapped.text;
  const pieces: MappedText[] = [];
  let last = 0;
  // Where the last inserted skip ends, so that one break gets one skip.
  let skipEnd = -1;
  const insert = (at: number, resume: number, par: boolean) => {
    pieces.push(sliceMappedText(mapped, last, at), createGeneratedMappedText(par ? `\\par\\vspace{${parskipPt}pt}` : `\\vspace{${parskipPt}pt}`, "Beamer template paragraph skip", owner));
    last = resume;
    skipEnd = resume;
  };
  let depth = 0;
  let localParagraphDepth = 0;
  // Whether horizontal material precedes since the last paragraph break, and whether anything precedes.
  let inParagraph = false;
  let hasContent = false;
  const pattern = /\\(begin|end)\s*\{([^}]*)\}|\\(?:[A-Za-z@]+|.)|[{}]|%[^\n]*(?:\n|$)|\n[ \t]*\n\s*|\S/gu;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const token = match[0];
    const name = match[2]?.trim();
    const trivlist = name !== undefined && TRIVLIST_ENVIRONMENTS.has(name);
    if (match[1] === "begin") {
      if (depth === 0 && trivlist) {
        if (inParagraph) insert(match.index, match.index, true);
        else if (hasContent && (skipEnd < 0 || !/^\s*$/u.test(text.slice(skipEnd, match.index)))) insert(match.index, match.index, false);
      }
      inParagraph = !trivlist && !VERTICAL_ENVIRONMENTS.has(name ?? "");
      hasContent = true;
      depth += 1;
      if (!ALIGNMENTS.has(name ?? "")) localParagraphDepth += 1;
    } else if (match[1] === "end") {
      depth -= 1;
      if (!ALIGNMENTS.has(name ?? "")) localParagraphDepth -= 1;
      if (depth === 0 && trivlist) {
        inParagraph = false;
        const after = match.index + token.length;
        // Text in the same paragraph after the environment starts a new one.
        if (startsParagraphAfter(text, after)) insert(after, after, true);
      }
    } else if (token === "{") depth += 1;
    else if (token === "}") depth -= 1;
    else if (token.startsWith("%")) continue;
    else if (token.startsWith("\n")) {
      if (depth !== 0) continue;
      insert(match.index, match.index + token.length, true);
      inParagraph = false;
    } else if (token === "\\par") {
      inParagraph = false;
      // An explicit \par also starts a new paragraph inside an alignment.
      const after = match.index + token.length;
      if (localParagraphDepth === 0 && startsParagraphAfter(text, after)) insert(after, after, false);
    } else if (/^\\[A-Za-z@]/u.test(token)) {
      if (!NON_PARAGRAPH_COMMANDS.has(token.slice(1))) { inParagraph = true; hasContent = true; }
    } else { inParagraph = true; hasContent = true; }
  }
  if (last === 0) return mapped;
  pieces.push(sliceMappedText(mapped, last, text.length));
  return concatMappedText(pieces);
}

/**
 * The list registers a list takes when it is `depth` levels deeper than the
 * profile's levels: `\@listdepth` counts every `\list`, so an itemize inside
 * changepage's adjustwidth uses `\@listii`. The font and margin tables follow
 * the itemize depth and stay.
 */
export function withListDepthOffset(profile: TexListLayoutProfile, depth: number): TexListLayoutProfile {
  if (depth <= 0) return profile;
  const shift = (values: readonly number[]): readonly number[] => values.map((_, index) => values[Math.min(index + depth, values.length - 1)] ?? 0);
  return {
    ...profile,
    sizeOverrides: [],
    topsepPtByDepth: shift(profile.topsepPtByDepth),
    partopsepPtByDepth: shift(profile.partopsepPtByDepth),
    itemsepPtByDepth: shift(profile.itemsepPtByDepth),
    parsepPtByDepth: shift(profile.parsepPtByDepth),
    ...(profile.topsepStretchPtByDepth ? { topsepStretchPtByDepth: shift(profile.topsepStretchPtByDepth) } : {}),
    ...(profile.topsepShrinkPtByDepth ? { topsepShrinkPtByDepth: shift(profile.topsepShrinkPtByDepth) } : {}),
    ...(profile.itemsepStretchPtByDepth ? { itemsepStretchPtByDepth: shift(profile.itemsepStretchPtByDepth) } : {}),
    ...(profile.itemsepShrinkPtByDepth ? { itemsepShrinkPtByDepth: shift(profile.itemsepShrinkPtByDepth) } : {}),
    ...(profile.parsepStretchPtByDepth ? { parsepStretchPtByDepth: shift(profile.parsepStretchPtByDepth) } : {}),
    ...(profile.parsepShrinkPtByDepth ? { parsepShrinkPtByDepth: shift(profile.parsepShrinkPtByDepth) } : {}),
  };
}
