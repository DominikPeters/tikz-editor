import type { Span } from "../../ast/types.js";
import { beamerTitleInsertFrag } from "./chrome-metadata.js";
import { fragConcat, fragFromSource, fragGenerated, fragMappedText, TemplateReader, type TemplateFrag } from "./template-lexer.js";
import {
  applyElementFont,
  TemplateMachine,
  TemplateUnsupported,
  type TemplateBox,
  type TemplateEnvironment,
  type TemplatePaint,
  type TemplateSlotContext,
  type TemplateSlotResult,
} from "./template-machine.js";
import type {
  BeamerChromeTemplatePlan,
  BeamerFrameTemplateContext,
  BeamerInterpretedTemplate,
  BeamerTemplatePrimitive,
  BeamerThemeFont,
} from "./types.js";

const BEAMER_FOOTLINE_RESERVE_PT = 4;
const programs = new WeakMap<BeamerFrameTemplateContext, TemplateMachine | null>();

/** The preamble's definitions, run once per chrome plan; null when this host cannot lay out paragraphs. */
export function templateMachineFor(context: BeamerFrameTemplateContext, idPrefix: string, overrides: Partial<TemplateEnvironment> = {}): TemplateMachine | null {
  void overrides;
  const measure = context.measureTemplateParagraph;
  if (!measure) return null;
  const theme = context.theme;
  const env: TemplateEnvironment = {
    theme,
    metadata: context.document.preamble.metadata,
    owner: context.frame.span,
    paperWidth: context.page.page.width,
    paperHeight: context.page.page.height,
    width: context.page.page.width,
    leftMargin: theme.dimensions.textMarginLeftPt,
    rightMargin: theme.dimensions.textMarginRightPt,
    registers: context.lengthRegisters ?? new Map(),
    frameNumber: context.frameIndex + 1,
    totalFrames: context.totalFrames,
    idPrefix,
    font: theme.fonts["normal-text"],
    measure,
    ...overrides,
  };
  const machine = new TemplateMachine(env);
  try {
    for (const unit of theme.interpreted?.units ?? []) machine.runProgram(fragFromSource(unit.text, unit.offset));
  } catch (error) {
    if (error instanceof TemplateUnsupported) return null;
    throw error;
  }
  return machine;
}

function sharedMachine(context: BeamerFrameTemplateContext): TemplateMachine | null {
  if (!programs.has(context)) programs.set(context, templateMachineFor(context, `${context.frame.id}:template`));
  return programs.get(context) ?? null;
}

/** Paint a template box's content as chrome primitives placed at `top`. */
export function templatePrimitives(context: BeamerFrameTemplateContext, box: TemplateBox, top: number, name: string): BeamerTemplatePrimitive[] {
  const primitives: BeamerTemplatePrimitive[] = [];
  let index = 0;
  for (const paint of box.paint) {
    if (paint.kind === "slot") continue;
    index += 1;
    primitives.push(paintPrimitive(context, paint, top, `${context.frame.id}:${name}:${index}`));
  }
  return primitives;
}

function paintPrimitive(context: BeamerFrameTemplateContext, paint: Exclude<TemplatePaint, { kind: "slot" }>, top: number, id: string): BeamerTemplatePrimitive {
  if (paint.kind === "fill") {
    return {
      kind: "fill", id, sourceSpan: context.frame.span,
      bounds: { x: paint.x, y: top + paint.y, width: paint.w, height: paint.h },
      colorRole: "normal text", paint: "background", colorHex: paint.color,
      ...(paint.tikzPath ? { tikzPath: true } : {}),
    };
  }
  return {
    kind: "text", id, sourceSpan: paint.sourceSpan,
    bounds: { x: paint.x, y: top + paint.y, width: paint.w, height: paint.height },
    source: { kind: "text", mapped: paint.mapped, sourceSpan: paint.sourceSpan },
    fontRole: "headline", colorRole: "normal text", colorHex: paint.color, font: paint.font,
    alignment: paint.alignment, verticalAlignment: "top", baselineY: top + paint.y + paint.firstBaseline,
    baselineSkipPt: paint.baselineSkipPt, justify: paint.justify,
  };
}

/** Join template text as TeX joins token lists: a control word does not run into the letters after it, a comment does not swallow them. */
function joinTemplateText(parts: readonly TemplateFrag[]): TemplateFrag {
  const joined: TemplateFrag[] = [];
  for (const part of parts) {
    if (part.text === "") continue;
    const previous = joined.at(-1)?.text ?? "";
    if (/(?:^|[^\\])(?:\\\\)*%[^\n]*$/u.test(previous)) joined.push(fragGenerated("\n"));
    else if (/\\[A-Za-z@]+$/u.test(previous) && /^[A-Za-z@]/u.test(part.text)) joined.push(fragGenerated(" "));
    joined.push(part);
  }
  return fragConcat(joined);
}

/** A template's body with its `\addtobeamertemplate` material (unless `additions` is false), as one fragment. */
export function interpretedTemplateFrag(source: BeamerInterpretedTemplate, additions = true): TemplateFrag {
  let frag = fragFromSource(source.body, source.offset);
  if (additions) {
    for (const addition of source.additions ?? []) {
      frag = joinTemplateText([fragFromSource(addition.before, addition.beforeOffset), frag, fragFromSource(addition.after, addition.afterOffset)]);
    }
  }
  return frag;
}

export function interpretedTemplateText(source: BeamerInterpretedTemplate, additions = true): string {
  return interpretedTemplateFrag(source, additions).text;
}

/** An interpreted headline or footline laid out for one frame. */
export type InterpretedEdgeResult = {
  /** Null when the body cannot be laid out (or this host cannot measure), for the caller's fallback. */
  plan: BeamerChromeTemplatePlan | null;
  /** The construct that failed while laying out this frame's template, when the static check passed. */
  failure: string | null;
};

/** Lay out an interpreted headline or footline, saying what failed. */
export function interpretEdge(context: BeamerFrameTemplateContext, source: BeamerInterpretedTemplate, edge: "headline" | "footline"): InterpretedEdgeResult {
  if (source.unsupported !== undefined) return { plan: null, failure: null };
  const machine = sharedMachine(context);
  if (!machine) return { plan: null, failure: null };
  let failure: string | null = null;
  const run = (additions: boolean): TemplateBox | null => {
    try {
      return machine.runTemplate(interpretedTemplateFrag(source, additions), { font: edgeFont(context, edge), colorRole: edge });
    } catch (error) {
      if (!(error instanceof TemplateUnsupported)) throw error;
      failure ??= error.command;
      return null;
    }
  };
  const withAdditions = run(true);
  if (withAdditions) return { plan: edgePlan(context, withAdditions, edge), failure: null };
  // Material added by \addtobeamertemplate that cannot be laid out is left out; the template itself is kept.
  const base = source.additions?.length ? run(false) : null;
  if (!base) return { plan: null, failure };
  const plan = edgePlan(context, base, edge);
  return {
    plan: { ...plan, diagnostics: [{
      severity: "warning", code: "beamer-template-addition-unsupported",
      message: `This preview cannot lay out the ${edge} with the material \\addtobeamertemplate adds to it (${failure}); it draws the ${edge} without it.`,
      span: source.additions?.[0]?.span ?? source.reportAt,
    }] },
    failure: null,
  };
}

/**
 * Lay out an interpreted headline or footline. Returns null when the body is
 * outside the vocabulary (or this host cannot measure), for the caller's
 * fallback.
 */
export function planInterpretedEdge(context: BeamerFrameTemplateContext, source: BeamerInterpretedTemplate, edge: "headline" | "footline"): BeamerChromeTemplatePlan | null {
  return interpretEdge(context, source, edge).plan;
}

/** `\usebeamertemplate***{headline}` sets the element's font over the page font. */
function edgeFont(context: BeamerFrameTemplateContext, edge: "headline" | "footline"): BeamerThemeFont {
  const declared = context.theme.elementFonts?.[edge];
  const base = context.theme.fonts[edge];
  return declared ? applyElementFont(base, declared) : base;
}

function edgePlan(context: BeamerFrameTemplateContext, box: TemplateBox, edge: "headline" | "footline"): BeamerChromeTemplatePlan {
  const extent = box.h + box.d;
  if (edge === "headline") return { inset: extent, primitives: templatePrimitives(context, box, 0, "headline") };
  return {
    inset: extent + BEAMER_FOOTLINE_RESERVE_PT,
    primitives: templatePrimitives(context, box, context.page.page.height - extent, "footline"),
  };
}

/** The metadata a fallback headline draws, with the commands in force where the template inserts it. */
type FallbackField = { field: "title" | "author" | "institute"; prefix: string; uppercase: boolean };

const FALLBACK_INSERTS: Readonly<Record<string, FallbackField["field"]>> = {
  inserttitle: "title", insertshorttitle: "title", insertauthor: "author", insertshortauthor: "author",
  insertinstitute: "institute", insertshortinstitute: "institute",
};
/** Font and alignment declarations copied to the fallback as written. */
const FALLBACK_DECLARATIONS: ReadonlySet<string> = new Set([
  "tiny", "scriptsize", "footnotesize", "small", "normalsize", "large", "Large", "LARGE", "huge", "Huge", "veryHuge", "VeryHuge", "VERYHuge",
  "bfseries", "mdseries", "itshape", "slshape", "scshape", "upshape", "normalfont", "rmfamily", "sffamily", "ttfamily",
  "centering", "Centering", "raggedright", "RaggedRight", "raggedleft", "RaggedLeft",
]);
/** Commands whose braced argument is typeset with a declaration. */
const FALLBACK_ARGUMENT_DECLARATIONS: Readonly<Record<string, string>> = {
  textbf: "\\bfseries", textit: "\\itshape", emph: "\\itshape", textsc: "\\scshape", textsl: "\\slshape",
  textrm: "\\rmfamily", textsf: "\\sffamily", texttt: "\\ttfamily",
};
const FALLBACK_ALIGNMENT_ENVIRONMENTS: Readonly<Record<string, string>> = {
  center: "\\centering", Center: "\\centering", flushleft: "\\raggedright", FlushLeft: "\\raggedright",
  flushright: "\\raggedleft", FlushRight: "\\raggedleft",
};

/**
 * Where a headline template inserts the title, author and institute, in its
 * order, each with the font, colour and alignment declarations in force
 * there (followed through groups, environments and `\textbf{...}`-style
 * arguments). The template's other material is not read: the fallback draws
 * what the template inserts, in the fonts it chose for it.
 */
export function headlineTemplateInserts(body: string): FallbackField[] {
  type State = { prefix: string[]; uppercase: boolean; colorElement: string | null };
  const reader = new TemplateReader(fragFromSource(body, null));
  const stack: State[] = [];
  let state: State = { prefix: [], uppercase: false, colorElement: null };
  let pending: { prefix: string[]; uppercase: boolean } | null = null;
  const found = new Map<FallbackField["field"], FallbackField>();
  const open = () => {
    stack.push(state);
    state = { ...state, prefix: [...state.prefix, ...(pending?.prefix ?? [])], uppercase: state.uppercase || pending?.uppercase === true };
    pending = null;
  };
  const close = () => { state = stack.pop() ?? state; };
  for (let token = reader.next(); token; token = reader.next()) {
    if (token.kind === "space") continue;
    if (token.kind === "char" && token.char === "{") { open(); continue; }
    pending = null;
    if (token.kind === "char" && token.char === "}") { close(); continue; }
    if (token.kind !== "cs") continue;
    const name = token.name;
    const field = FALLBACK_INSERTS[name];
    if (field) {
      if (!found.has(field)) found.set(field, { field, prefix: state.prefix.join(""), uppercase: state.uppercase });
      continue;
    }
    if (FALLBACK_DECLARATIONS.has(name)) { state.prefix = [...state.prefix, `\\${name} `]; continue; }
    const argumentDeclaration = FALLBACK_ARGUMENT_DECLARATIONS[name];
    if (argumentDeclaration) { pending = { prefix: [argumentDeclaration + " "], uppercase: false }; continue; }
    if (name === "MakeUppercase") { pending = { prefix: [], uppercase: true }; continue; }
    if (name === "usebeamerfont") {
      reader.skipBlanks();
      if (reader.peekChar() === "*") reader.position += 1;
      const element = reader.readGroup()?.text.trim();
      if (element) state.prefix = [...state.prefix, `\\usebeamerfont{${element}}`];
      continue;
    }
    if (name === "usebeamercolor") {
      reader.skipBlanks();
      if (reader.peekChar() === "*") reader.position += 1;
      const option = reader.readOptional()?.text.trim();
      const element = reader.readGroup()?.text.trim();
      if (!element) continue;
      // `[fg]` sets the text colour; the plain form sets `fg` for a later `\color{fg}`.
      if (option === "fg" || token.starred) state.prefix = [...state.prefix, `\\usebeamercolor[fg]{${element}}`];
      else state.colorElement = element;
      continue;
    }
    if (name === "color") {
      const color = reader.readGroup()?.text.trim();
      if (color === "fg" && state.colorElement) state.prefix = [...state.prefix, `\\usebeamercolor[fg]{${state.colorElement}}`];
      continue;
    }
    if (name === "begin") {
      const environment = reader.readGroup()?.text.trim() ?? "";
      open();
      const alignment = FALLBACK_ALIGNMENT_ENVIRONMENTS[environment];
      if (alignment) state.prefix = [...state.prefix, alignment + " "];
      continue;
    }
    if (name === "end") { reader.readGroup(); close(); continue; }
  }
  return [...found.values()];
}

/** The metadata field's text, mapped to its source, with `\inst` and `\and` as Beamer typesets them in a title. */
function fallbackFieldFrag(context: BeamerFrameTemplateContext, field: FallbackField): { frag: TemplateFrag; span: Span } | null {
  const value = context.document.preamble.metadata[field.field]?.value;
  if (!value || value.value.trim() === "") return null;
  const frag = fragFromSource(value.value, value.contentSpan.from);
  const text = field.field === "title" ? frag : beamerTitleInsertFrag(frag, field.field);
  return { frag: field.uppercase ? uppercaseLines(text) : text, span: value.contentSpan };
}

/**
 * `\MakeUppercase` (which the text engine does not read) applied to the
 * field's letters: control sequences and math are left alone, and a letter
 * whose capital is longer (ß) keeps its source spelling, so offsets stay mapped.
 */
function uppercaseLines(frag: TemplateFrag): TemplateFrag {
  let text = "";
  let math = false;
  for (let index = 0; index < frag.text.length; index += 1) {
    const char = frag.text.charAt(index);
    if (char === "\\") {
      let end = index + 1;
      if (/[A-Za-z@]/u.test(frag.text.charAt(end))) while (end < frag.text.length && /[A-Za-z@]/u.test(frag.text.charAt(end))) end += 1;
      else end += 1;
      text += frag.text.slice(index, end);
      index = end - 1;
      continue;
    }
    if (char === "$") math = !math;
    const upper = char.toUpperCase();
    text += math || upper.length !== char.length ? char : upper;
  }
  return { text, origin: frag.origin };
}

/**
 * A headline whose template cannot be laid out: the title, author and
 * institute the template inserts, in the fonts, colours and alignment it
 * chose for them, in a full-width box in the headline colours, so that a
 * poster does not lose its title. The metadata is laid out by the text
 * engine directly (a slot per field), so that what the template vocabulary
 * cannot read inside it is still drawn.
 */
export function planFallbackHeadline(context: BeamerFrameTemplateContext, source?: BeamerInterpretedTemplate): BeamerChromeTemplatePlan {
  const inserted = source ? headlineTemplateInserts(interpretedTemplateText(source)) : [];
  const fields = (inserted.length > 0 ? inserted : (["title", "author", "institute"] as const).map(field => ({ field, prefix: `\\usebeamerfont{${field}}`, uppercase: false })))
    .map(field => ({ field, text: fallbackFieldFrag(context, field) }))
    .filter((entry): entry is { field: FallbackField; text: { frag: TemplateFrag; span: Span } } => entry.text !== null);
  if (fields.length === 0) return { inset: 0, primitives: [] };
  const machine = templateMachineFor(context, `${context.frame.id}:fallback-headline`);
  const measure = context.measureTemplateParagraph;
  if (!machine || !measure) return { inset: 0, primitives: [] };
  let index = 0;
  const slot = (slotContext: TemplateSlotContext): TemplateSlotResult => {
    const entry = fields[index++];
    const empty: TemplateSlotResult = { w: slotContext.width, h: 0, d: 0, firstH: 0, paint: [] };
    if (!entry) return empty;
    const id = `${context.frame.id}:headline:fallback-${entry.field.field}`;
    const mapped = fragMappedText(entry.text.frag, context.frame.span);
    const measured = measure({
      mapped, width: slotContext.width, alignment: slotContext.alignment, justify: false, font: slotContext.font,
      baselineSkipPt: slotContext.baselineSkip, owner: entry.text.span, id,
    });
    // A field the text engine cannot lay out is left out; the others are still drawn.
    if (!measured) return empty;
    return {
      w: slotContext.width, h: measured.extent - measured.endingDepth, d: measured.endingDepth, firstH: measured.firstHeight,
      baselineSkip: measured.baselineSkip,
      paint: [{
        kind: "text", id, x: 0, y: 0, w: slotContext.width, firstBaseline: measured.firstBaseline, height: measured.extent,
        mapped, font: slotContext.font, color: slotContext.color, alignment: slotContext.alignment, justify: false,
        baselineSkipPt: measured.baselineSkip, laid: measured.laid, sourceSpan: entry.text.span,
      }],
    };
  };
  // Spaced as Gemini's headline, the most common poster theme: 3ex above, 0.5ex after
  // the title and 1ex after the author in their fonts, 5ex below.
  const body = fields.map(({ field }, position) => `{${field.prefix}\\tikzeditorbodyslot\\par${position === fields.length - 1 ? "" : `\\vskip${field.field === "title" ? "0.5ex" : "1ex"}`}}`).join("");
  try {
    const box = machine.runTemplate(fragFromSource(
      `\\begin{beamercolorbox}[wd=\\paperwidth]{headline}\\centering\\vskip3ex ${body}\\vskip5ex\\end{beamercolorbox}`, null),
    { font: edgeFont(context, "headline"), colorRole: "headline", slot });
    return edgePlan(context, box, "headline");
  } catch (error) {
    if (error instanceof TemplateUnsupported) return { inset: 0, primitives: [] };
    throw error;
  }
}
