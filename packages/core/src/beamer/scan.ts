import type { Span } from "../ast/types.js";
import type { Diagnostic } from "../diagnostics/types.js";
import { formatDocumentRootId } from "../document/root-id.js";
import { parseOptionListRaw } from "../options/parse.js";
import { scanTikzFigures } from "../parser/figure-scan.js";
import { beamerTikzLayerState } from "./overlay-pictures.js";
import { collectContextDefinitions } from "../transform/cst-to-ast.js";
import { scanBeamerNoteCommands } from "./notes.js";
import { scanBeamerMetadataDeclarations } from "./metadata-declarations.js";
import { preambleCommandScope } from "./preamble-edit-context.js";
import {
  createBeamerSyntaxContext,
  beamerOptionalArgumentAfter,
  beamerOverlayArgumentAfter,
  beamerRequiredArgumentAfter,
  beamerControlSequencesIn,
  beamerEnvironmentBoundariesIn,
  type BeamerControlSequence,
  type BeamerEnvironmentBoundary,
  type BeamerSyntaxContext,
} from "./syntax.js";
import type {
  BeamerDelimitedSourceValue,
  BeamerDocumentClassModel,
  BeamerDocumentModel,
  BeamerFrameModel,
  BeamerFrameOption,
  BeamerFrameOptions,
  BeamerPreambleModel,
  BeamerSectionModel,
  BeamerTheoremDeclarationModel,
  BeamerTheoremStyle,
  BeamerTheoremTemplateVariant,
  BeamerThemeKind,
  BeamerThemeUseModel,
  BeamerTikzPictureRoot,
} from "./types.js";

type DocumentRange = {
  documentSpan: Span | null;
  bodySpan: Span;
  preambleSpan: Span;
};

type FrameCandidate = {
  titleCommand?: BeamerControlSequence;
  begin: BeamerEnvironmentBoundary;
  end: BeamerEnvironmentBoundary | null;
};

const THEME_COMMANDS = new Map<string, BeamerThemeKind>([
  ["usetheme", "theme"],
  ["usecolortheme", "color-theme"],
  ["usefonttheme", "font-theme"],
  ["useinnertheme", "inner-theme"],
  ["useoutertheme", "outer-theme"],
]);

/**
 * Scan source syntax only; this does not execute TeX.
 *
 * The accepted frame head order and the option semantics below follow
 * TeX Live 2025's `beamerbaseframe.sty`: `\beamer@copewithframeenv`,
 * `\beamer@framecommand`, `\beamer@@@@frame`, and the `beamerframe` keys.
 */
export function scanBeamerDocument(source: string): BeamerDocumentModel {
  return scanBeamerDocumentWithSyntax(createBeamerSyntaxContext(source, scanBeamerNoteCommands(source).map(note => note.bodySpan)));
}

export function scanBeamerDocumentWithSyntax(
  syntaxContext: BeamerSyntaxContext
): BeamerDocumentModel {
  const { source } = syntaxContext;
  const privateSpans = scanBeamerNoteCommands(source, syntaxContext.syntax).map(note => note.bodySpan);
  const diagnostics: Diagnostic[] = [];
  const documentRange = findDocumentRange(
    syntaxContext,
    diagnostics
  );
  const frameCandidates = collectFrameCandidates(
    syntaxContext,
    documentRange.bodySpan,
    diagnostics
  );
  const preliminaryFrames = frameCandidates.map((candidate, index) =>
    buildFrameModel(syntaxContext, candidate, index, privateSpans)
  );
  const sections = scanSections(
    syntaxContext,
    documentRange.bodySpan,
    preliminaryFrames,
    diagnostics
  );
  const frames = associateFramesWithSections(preliminaryFrames, sections);
  const roots = [...sections, ...frames].sort(
    (left, right) => left.span.from - right.span.from
  );

  roots.forEach((root, sourceOrder) => {
    root.sourceOrder = sourceOrder;
  });

  const document: BeamerDocumentModel = {
    source,
    documentSpan: documentRange.documentSpan,
    documentBodySpan: documentRange.bodySpan,
    preamble: scanPreamble(syntaxContext, documentRange.preambleSpan),
    sections,
    frames,
    roots,
    diagnostics,
  };
  // Ignore stored/scoped declarations rather than mistaking them for global
  // title-page data. Later executing declarations replace both forms.
  document.preamble.documentClass = null;
  for (const command of beamerControlSequencesIn(syntaxContext, document.preamble.span)) {
    if (command.name === "documentclass" && preambleCommandScope(document, { from: command.from, to: command.to }, syntaxContext) === "top-level") {
      document.preamble.documentClass = readDocumentClass(syntaxContext, command, document.preamble.span.to);
      if (document.preamble.documentClass) break;
    }
  }
  for (const declaration of scanBeamerMetadataDeclarations(document, syntaxContext)) {
    if (declaration.scope === "top-level" && declaration.field) document.preamble.metadata[declaration.name] = declaration.field;
    if (declaration.scope === "scoped") diagnostics.push({
      severity: "warning", code: "beamer-scoped-metadata", span: declaration.span,
      message: "Scoped title information is not applied to the presentation preview.",
    });
  }
  return document;
}

function findDocumentRange(
  context: BeamerSyntaxContext,
  diagnostics: Diagnostic[]
): DocumentRange {
  const { source } = context;
  const tokens = beamerEnvironmentBoundariesIn(context, {
    from: 0,
    to: source.length,
  });
  const begin = tokens.find(
    (token) => token.kind === "begin" && token.name === "document"
  );
  if (!begin) {
    diagnostics.push({
      severity: "warning",
      code: "beamer-missing-document",
      message: "No \\\\begin{document} was found; scanning the complete source.",
      span: { from: 0, to: Math.min(source.length, 1) },
    });
    return {
      documentSpan: null,
      bodySpan: { from: 0, to: source.length },
      preambleSpan: { from: 0, to: source.length },
    };
  }

  const end = tokens.find(
    (token) =>
      token.kind === "end" &&
      token.name === "document" &&
      token.span.from >= begin.span.to
  );
  if (!end) {
    diagnostics.push({
      severity: "error",
      code: "beamer-unterminated-document",
      message: "The document environment has no matching \\\\end{document}.",
      span: begin.span,
    });
  }

  const bodyTo = end?.span.from ?? source.length;
  return {
    documentSpan: {
      from: begin.span.from,
      to: end?.span.to ?? source.length,
    },
    bodySpan: { from: begin.span.to, to: bodyTo },
    preambleSpan: { from: 0, to: begin.span.from },
  };
}

function collectFrameCandidates(
  context: BeamerSyntaxContext,
  range: Span,
  diagnostics: Diagnostic[]
): FrameCandidate[] {
  const tokens = beamerEnvironmentBoundariesIn(context, range).filter(
    (token) => token.name === "frame"
  );
  const candidates: FrameCandidate[] = [];
  let open: { begin: BeamerEnvironmentBoundary; depth: number } | null = null;

  for (const token of tokens) {
    if (token.kind === "begin") {
      if (!open) {
        open = { begin: token, depth: 1 };
        continue;
      }
      open.depth += 1;
      diagnostics.push({
        severity: "error",
        code: "beamer-nested-frame",
        message: "Beamer frame environments cannot be nested.",
        span: token.span,
      });
      continue;
    }

    if (!open) {
      diagnostics.push({
        severity: "error",
        code: "beamer-unmatched-frame-end",
        message: "This \\\\end{frame} has no matching frame start.",
        span: token.span,
      });
      continue;
    }

    open.depth -= 1;
    if (open.depth === 0) {
      candidates.push({ begin: open.begin, end: token });
      open = null;
    }
  }

  if (open) {
    candidates.push({ begin: open.begin, end: null });
    diagnostics.push({
      severity: "error",
      code: "beamer-unterminated-frame",
      message: "The frame environment has no matching \\\\end{frame}.",
      span: open.begin.span,
    });
  }

  // Outside a frame Beamer's \maketitle creates a frame itself. Ignore
  // commands in argument/local groups: scanning never executes TeX wrappers.
  for (const command of beamerControlSequencesIn(context, range)) {
    if (command.name !== "maketitle" || candidates.some(candidate =>
      command.from >= candidate.begin.span.from && command.from < (candidate.titleCommand?.to ?? candidate.end?.span.to ?? context.source.length))) continue;
    let node = context.syntax.tree.resolveInner(command.from + 1, 1);
    let grouped = false;
    while (node.parent) { node = node.parent; if (node.name === "Group") grouped = true; }
    if (grouped) continue;
    candidates.push({ titleCommand: command, begin: { kind: "begin", name: "frame", span: { from: command.from, to: command.from } }, end: null });
  }
  return candidates.sort((left, right) => left.begin.span.from - right.begin.span.from);
}

function buildFrameModel(
  context: BeamerSyntaxContext,
  candidate: FrameCandidate,
  index: number,
  privateSpans: readonly Span[]
): BeamerFrameModel {
  const { source } = context;
  if (candidate.titleCommand) {
    const command = candidate.titleCommand;
    const span = { from: command.from, to: command.to };
    const preamble = scanPreamble(context, findDocumentRange(context, []).preambleSpan);
    const inner = [...preamble.themes].reverse().find(use => use.kind === "theme" || use.kind === "inner-theme");
    const modern = /^(metropolis|moloch)$/iu.test(inner?.name.value.trim() ?? "");
    return { kind: "frame", id: formatDocumentRootId({ kind: "beamer-frame", index }), sourceOrder: index,
      span, beginSpan: { from: span.from, to: span.from }, endSpan: null,
      headerSpan: { from: span.from, to: span.from }, bodySpan: span,
      ...(modern ? { options: { source: { span, contentSpan: span, value: "" }, entries: [],
        alignment: "center" as const, fragile: false, plain: true, noFrameNumbering: true } } : {}),
      sectionId: null, subsectionId: null, children: [] };
  }
  const frameEnd = candidate.end?.span.from ?? source.length;
  const header = scanFrameHeader(context, candidate.begin.span.to, frameEnd);
  const bodySpan = { from: header.headerSpan.to, to: frameEnd };
  const id = formatDocumentRootId({ kind: "beamer-frame", index });
  const children = scanFrameTikzPictures(source, bodySpan, index, privateSpans);
  const title =
    header.title ??
    scanFirstCommandValue(context, bodySpan, "frametitle", children);
  const subtitle =
    header.subtitle ??
    scanFirstCommandValue(context, bodySpan, "framesubtitle", children);

  return {
    kind: "frame",
    id,
    sourceOrder: index,
    span: {
      from: candidate.begin.span.from,
      to: candidate.end?.span.to ?? source.length,
    },
    beginSpan: candidate.begin.span,
    endSpan: candidate.end?.span ?? null,
    headerSpan: header.headerSpan,
    bodySpan,
    ...(header.overlay !== undefined ? { overlay: header.overlay } : {}),
    ...(header.options ? { options: parseFrameOptions(source, header.options) } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(subtitle !== undefined ? { subtitle } : {}),
    sectionId: null,
    subsectionId: null,
    children,
  };
}

function scanFrameHeader(
  context: BeamerSyntaxContext,
  from: number,
  frameEnd: number
): {
  headerSpan: Span;
  overlay?: BeamerDelimitedSourceValue;
  options?: BeamerDelimitedSourceValue;
  title?: BeamerDelimitedSourceValue;
  subtitle?: BeamerDelimitedSourceValue;
} {
  let cursor = from;
  let headerEnd = from;
  // Beamer reads each header argument with \@ifnextchar, which skips spaces
  // and comments but stops at the \par of a blank line.
  const unbroken = <T extends { span: Span }>(argument: T | null): T | undefined =>
    argument && !texGapHasParagraphBreak(context.source.slice(cursor, argument.span.from)) ? argument : undefined;

  const overlay = unbroken(beamerOverlayArgumentAfter(context, cursor, frameEnd));
  if (overlay) {
    headerEnd = overlay.span.to;
    cursor = overlay.span.to;
  }

  const options = unbroken(beamerOptionalArgumentAfter(context, cursor, frameEnd));
  if (options) {
    headerEnd = options.span.to;
    cursor = options.span.to;
  }

  const title = unbroken(beamerRequiredArgumentAfter(context, cursor, frameEnd));
  if (title) {
    headerEnd = title.span.to;
    cursor = title.span.to;
  }

  const subtitle = title ? unbroken(beamerRequiredArgumentAfter(context, cursor, frameEnd)) : undefined;
  if (subtitle) {
    headerEnd = subtitle.span.to;
  }

  return {
    headerSpan: { from, to: headerEnd },
    ...(overlay !== undefined ? { overlay } : {}),
    ...(options !== undefined ? { options } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(subtitle !== undefined ? { subtitle } : {}),
  };
}

/** Whether TeX reads a \par from the spaces and comments between two
 * tokens: a line after the first that holds nothing but spaces is blank. */
function texGapHasParagraphBreak(gap: string): boolean {
  const lines = gap.split("\n");
  // The last piece runs into the next token, so only whole lines count.
  return lines.slice(1, -1).some(line => /^[ \t\r]*$/u.test(line));
}

function parseFrameOptions(
  source: string,
  options: BeamerDelimitedSourceValue
): BeamerFrameOptions {
  const optionList = parseOptionListRaw(
    source.slice(options.span.from, options.span.to),
    options.span.from
  );
  const entries: BeamerFrameOption[] = optionList.entries.map((entry) => {
    if (entry.kind === "kv") {
      return {
        span: entry.span,
        keySpan: entry.keySpan ?? entry.span,
        ...(entry.valueSpan != null ? { valueSpan: entry.valueSpan } : {}),
        key: entry.key,
        value: entry.valueRaw,
      };
    }
    return {
      span: entry.span,
      keySpan: entry.kind === "flag"
        ? entry.keySpan ?? entry.span
        : entry.span,
      key: entry.kind === "flag" ? entry.key : entry.raw.trim(),
    };
  });
  let alignment: BeamerFrameOptions["alignment"] = "center";
  let fragile = false;
  let plain = false;
  let allowFrameBreaks: number | undefined;
  let noFrameNumbering = false;
  let label: string | undefined;

  for (const entry of entries) {
    if (entry.key === "t") {
      alignment = "top";
    } else if (entry.key === "b") {
      alignment = "bottom";
    } else if (entry.key === "c") {
      alignment = "center";
    } else if (
      entry.key === "fragile" ||
      entry.key === "containsverbatim"
    ) {
      fragile = entry.value !== "false";
    } else if (entry.key === "plain") {
      plain = entry.value !== "false";
    } else if (entry.key === "label") {
      label = entry.value;
    } else if (entry.key === "allowframebreaks") {
      const factor = entry.value == null ? .95 : Number(entry.value);
      if (Number.isFinite(factor) && factor > 0) allowFrameBreaks = factor;
    } else if (entry.key === "noframenumbering") {
      noFrameNumbering = entry.value !== "false";
    }
  }

  return {
    source: options,
    entries,
    alignment,
    fragile,
    plain,
    ...(allowFrameBreaks == null ? {} : { allowFrameBreaks }),
    ...(noFrameNumbering ? { noFrameNumbering } : {}),
    ...(label !== undefined ? { label } : {}),
  };
}

export function scanFrameTikzPictures(
  source: string,
  bodySpan: Span,
  frameIndex: number,
  privateSpans: readonly Span[]
): BeamerTikzPictureRoot[] {
  const body = source.slice(bodySpan.from, bodySpan.to);
  // A tikzlayer is a picture only when it is the editor's.
  const tikzLayer = body.includes("tikzlayer") && beamerTikzLayerState(source) === "ours";
  return scanTikzFigures(body)
    .filter((figure) => !figure.isTemplate && (figure.environment !== "tikzlayer" || tikzLayer) && !privateSpans.some(span => figure.span.from + bodySpan.from >= span.from && figure.span.to + bodySpan.from <= span.to))
    .map((figure, index) => ({
      kind: "tikzpicture",
      id: formatDocumentRootId({
        kind: "beamer-frame-tikz",
        frameIndex,
        index,
      }),
      span: shiftSpan(figure.span, bodySpan.from),
      beginSpan: shiftSpan(figure.beginSpan, bodySpan.from),
      endSpan: shiftSpan(figure.endSpan, bodySpan.from),
    }));
}

function scanSections(
  context: BeamerSyntaxContext,
  range: Span,
  frames: readonly BeamerFrameModel[],
  diagnostics: Diagnostic[]
): BeamerSectionModel[] {
  const sections: BeamerSectionModel[] = [];
  for (const command of beamerControlSequencesIn(context, range)) {
    if (
      (command.name !== "section" && command.name !== "subsection") ||
      isInsideAnyFrame(command.from, frames)
    ) {
      continue;
    }

    let argumentCursor = command.to;
    const overlay = beamerOverlayArgumentAfter(
      context,
      argumentCursor,
      range.to
    );
    if (overlay) {
      argumentCursor = overlay.span.to;
    }
    const shortTitle =
      beamerOptionalArgumentAfter(context, argumentCursor, range.to) ??
      undefined;
    if (shortTitle) {
      argumentCursor = shortTitle.span.to;
    }
    const title = beamerRequiredArgumentAfter(
      context,
      argumentCursor,
      range.to
    );
    if (!title) {
      diagnostics.push({
        severity: "warning",
        code: "beamer-section-missing-title",
        message: `\\\\${command.name} has no complete title argument.`,
        span: { from: command.from, to: command.to },
      });
      continue;
    }

    sections.push({
      kind: "section",
      id: `section:${sections.length}`,
      sourceOrder: sections.length,
      level: command.name === "section" ? 1 : 2,
      starred: command.starred,
      span: { from: command.from, to: title.span.to },
      commandSpan: { from: command.from, to: command.to },
      ...(shortTitle !== undefined ? { shortTitle } : {}),
      title,
      parentSectionId: null,
    });
  }

  let currentSectionId: string | null = null;
  for (const section of sections) {
    if (section.level === 1) {
      currentSectionId = section.id;
    } else {
      section.parentSectionId = currentSectionId;
    }
  }
  return sections;
}

function associateFramesWithSections(
  frames: readonly BeamerFrameModel[],
  sections: readonly BeamerSectionModel[]
): BeamerFrameModel[] {
  return frames.map((frame) => {
    let sectionId: string | null = null;
    let subsectionId: string | null = null;
    for (const section of sections) {
      if (section.span.from > frame.span.from) {
        break;
      }
      if (section.level === 1) {
        sectionId = section.id;
        subsectionId = null;
      } else {
        subsectionId = section.id;
      }
    }
    return { ...frame, sectionId, subsectionId };
  });
}

function scanPreamble(
  context: BeamerSyntaxContext,
  span: Span
): BeamerPreambleModel {
  const { source } = context;
  const controls = beamerControlSequencesIn(context, span);
  let documentClass: BeamerDocumentClassModel | null = null;
  const themes: BeamerThemeUseModel[] = [];
  const metadata: BeamerPreambleModel["metadata"] = {};
  const atBeginSectionSpans: Span[] = [];
  const macroDefinitions = collectContextDefinitions(
    source.slice(0, span.to)
  ).filter((statement) =>
    statement.kind === "MacroDefinition" ||
    statement.kind === "MacroAlias" ||
    statement.kind === "MacroCommandDefinition"
  );

  for (const command of controls) {
    if (command.name === "documentclass" && !documentClass) {
      documentClass = readDocumentClass(context, command, span.to);
      continue;
    }
    const themeKind = THEME_COMMANDS.get(command.name);
    if (themeKind) {
      const theme = readThemeUse(context, command, themeKind, span.to);
      if (theme) {
        themes.push(theme);
      }
      continue;
    }
    if (command.name === "AtBeginSection") {
      const value = readCommandMainArgument(
        context,
        command.to,
        span.to
      );
      atBeginSectionSpans.push({
        from: command.from,
        to: value?.span.to ?? command.to,
      });
    }
  }

  const theoremDeclarations = scanBeamerTheoremDeclarations({
    context,
    span,
    controls,
    documentClass,
    excludedSpans: macroDefinitions.map((definition) => definition.span),
  });
  return {
    span,
    documentClass,
    themes,
    metadata,
    atBeginSectionSpans,
    theoremDeclarations,
    theoremTemplate: scanBeamerTheoremTemplate(
      context,
      span,
      controls,
      macroDefinitions.map((definition) => definition.span)
    ),
    macroDefinitions,
  };
}

function scanBeamerTheoremDeclarations(params: {
  context: BeamerSyntaxContext;
  span: Span;
  controls: readonly BeamerControlSequence[];
  documentClass: BeamerDocumentClassModel | null;
  excludedSpans: readonly Span[];
}): BeamerTheoremDeclarationModel[] {
  const classOptions = new Set(
    params.documentClass?.options?.value
      .split(",")
      .map((option) => option.trim())
      .filter(Boolean) ?? []
  );
  const declarations = classOptions.has("notheorems") ||
      classOptions.has("noamsthm")
    ? []
    : builtInBeamerTheoremDeclarations(
        params.documentClass?.span ?? { from: 0, to: 0 },
        classOptions.has("envcountsect")
      );
  let style: BeamerTheoremStyle = "plain";

  for (const command of params.controls) {
    if (params.excludedSpans.some((span) =>
      command.from >= span.from && command.from < span.to
    )) {
      continue;
    }
    if (command.name === "theoremstyle") {
      const value = beamerRequiredArgumentAfter(
        params.context,
        command.to,
        params.span.to
      );
      if (value) {
        style = normalizeBeamerTheoremStyle(value.value);
      }
      continue;
    }
    if (command.name !== "newtheorem") {
      continue;
    }
    const declaration = readBeamerTheoremDeclaration(
      params.context,
      command,
      params.span.to,
      style
    );
    if (declaration) {
      declarations.push(declaration);
    }
  }
  return declarations;
}

function readBeamerTheoremDeclaration(
  context: BeamerSyntaxContext,
  command: BeamerControlSequence,
  limit: number,
  style: BeamerTheoremStyle
): BeamerTheoremDeclarationModel | null {
  const name = beamerRequiredArgumentAfter(context, command.to, limit);
  if (!name || name.value.trim().length === 0) {
    return null;
  }
  let cursor = name.span.to;
  const shared = beamerOptionalArgumentAfter(context, cursor, limit);
  if (shared) {
    cursor = shared.span.to;
  }
  const displayName = beamerRequiredArgumentAfter(context, cursor, limit);
  if (!displayName) {
    return null;
  }
  cursor = displayName.span.to;
  const within = shared
    ? null
    : beamerOptionalArgumentAfter(context, cursor, limit);
  if (within) {
    cursor = within.span.to;
  }
  const environmentName = name.value.trim();
  return {
    kind: "theorem-declaration",
    name: environmentName,
    span: { from: command.from, to: cursor },
    commandSpan: { from: command.from, to: command.to },
    nameSource: name,
    displayName,
    style,
    counter: command.starred ? null : environmentName,
    ...(shared ? { sharedCounter: shared.value.trim() } : {}),
    ...(within ? { within: within.value.trim() } : {}),
    starred: command.starred,
    builtIn: false,
  };
}

function builtInBeamerTheoremDeclarations(
  owner: Span,
  withinSection: boolean
): BeamerTheoremDeclarationModel[] {
  const definitions: Array<{
    name: string;
    displayName: string;
    style: BeamerTheoremStyle;
    sharedCounter?: string;
  }> = [
    { name: "theorem", displayName: "Theorem", style: "plain" },
    {
      name: "corollary",
      displayName: "Corollary",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "fact",
      displayName: "Fact",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "lemma",
      displayName: "Lemma",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "problem",
      displayName: "Problem",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "solution",
      displayName: "Solution",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "definition",
      displayName: "Definition",
      style: "definition",
      sharedCounter: "theorem",
    },
    {
      name: "definitions",
      displayName: "Definitions",
      style: "definition",
      sharedCounter: "theorem",
    },
    {
      name: "example",
      displayName: "Example",
      style: "example",
      sharedCounter: "theorem",
    },
    {
      name: "examples",
      displayName: "Examples",
      style: "example",
      sharedCounter: "theorem",
    },
    {
      name: "Beispiel",
      displayName: "Beispiel",
      style: "example",
      sharedCounter: "theorem",
    },
    {
      name: "Beispiele",
      displayName: "Beispiele",
      style: "example",
      sharedCounter: "theorem",
    },
    {
      name: "Loesung",
      displayName: String.raw`L\"osung`,
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "Satz",
      displayName: "Satz",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "Folgerung",
      displayName: "Folgerung",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "Fakt",
      displayName: "Fakt",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "Lemma",
      displayName: "Lemma",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "Theorem",
      displayName: "Theorem",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "Problem",
      displayName: "Problem",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "Corollary",
      displayName: "Corollary",
      style: "plain",
      sharedCounter: "theorem",
    },
    {
      name: "Example",
      displayName: "Example",
      style: "example",
      sharedCounter: "theorem",
    },
    {
      name: "Examples",
      displayName: "Examples",
      style: "example",
      sharedCounter: "theorem",
    },
    {
      name: "Definition",
      displayName: "Definition",
      style: "definition",
      sharedCounter: "theorem",
    },
  ];
  return definitions.map((definition) => {
    const sourceValue: BeamerDelimitedSourceValue = {
      span: owner,
      contentSpan: owner,
      value: definition.name,
    };
    return {
      kind: "theorem-declaration",
      name: definition.name,
      span: owner,
      commandSpan: owner,
      nameSource: sourceValue,
      displayName: {
        span: owner,
        contentSpan: owner,
        value: definition.displayName,
      },
      style: definition.style,
      counter: definition.name === "theorem"
        ? "theorem"
        : definition.sharedCounter ?? definition.name,
      ...(definition.sharedCounter
        ? { sharedCounter: definition.sharedCounter }
        : {}),
      ...(definition.name === "theorem" && withinSection
        ? { within: "section" }
        : {}),
      starred: false,
      builtIn: true,
    };
  });
}

function normalizeBeamerTheoremStyle(value: string): BeamerTheoremStyle {
  const normalized = value.trim().toLowerCase();
  return normalized === "example"
    ? "example"
    : normalized === "definition"
      ? "definition"
      : normalized === "remark"
        ? "remark"
        : "plain";
}

function scanBeamerTheoremTemplate(
  context: BeamerSyntaxContext,
  span: Span,
  controls: readonly BeamerControlSequence[],
  excludedSpans: readonly Span[]
): BeamerTheoremTemplateVariant {
  let result: BeamerTheoremTemplateVariant = "default";
  for (const command of controls) {
    if (
      command.name !== "setbeamertemplate" ||
      excludedSpans.some((excluded) =>
        command.from >= excluded.from && command.from < excluded.to
      )
    ) {
      continue;
    }
    const template = beamerRequiredArgumentAfter(
      context,
      command.to,
      span.to
    );
    if (template?.value.trim() !== "theorems") {
      continue;
    }
    const variant = beamerOptionalArgumentAfter(
      context,
      template.span.to,
      span.to
    )?.value.trim().toLowerCase();
    if (variant === "numbered") {
      result = "numbered";
    } else if (variant === "ams style") {
      result = "ams-style";
    } else if (variant === "normal font") {
      result = "normal-font";
    } else if (variant === "default") {
      result = "default";
    }
  }
  return result;
}

/**
 * Read the first \documentclass declaration without scanning document
 * structure. Document-kind detection consumes this directly.
 */
export function scanBeamerDocumentClass(
  source: string
): BeamerDocumentClassModel | null {
  // This literal control word is required by the grammar. Ordinary snippets
  // need no document syntax index just to classify their editing mode.
  if (!source.includes("\\documentclass")) return null;
  const context = createBeamerSyntaxContext(source);
  const controls = beamerControlSequencesIn(context, {
    from: 0,
    to: source.length,
  });
  for (const command of controls) {
    if (command.name === "documentclass") {
      return readDocumentClass(context, command, source.length);
    }
  }
  return null;
}

function readDocumentClass(
  context: BeamerSyntaxContext,
  command: BeamerControlSequence,
  limit: number
): BeamerDocumentClassModel | null {
  const options =
    beamerOptionalArgumentAfter(context, command.to, limit) ?? undefined;
  const className = beamerRequiredArgumentAfter(
    context,
    options?.span.to ?? command.to,
    limit
  );
  if (!className) {
    return null;
  }
  return {
    span: { from: command.from, to: className.span.to },
    commandSpan: { from: command.from, to: command.to },
    ...(options !== undefined ? { options } : {}),
    className,
  };
}

function readThemeUse(
  context: BeamerSyntaxContext,
  command: BeamerControlSequence,
  kind: BeamerThemeKind,
  limit: number
): BeamerThemeUseModel | null {
  const options =
    beamerOptionalArgumentAfter(context, command.to, limit) ?? undefined;
  const name = beamerRequiredArgumentAfter(
    context,
    options?.span.to ?? command.to,
    limit
  );
  if (!name) {
    return null;
  }
  return {
    kind,
    span: { from: command.from, to: name.span.to },
    commandSpan: { from: command.from, to: command.to },
    ...(options !== undefined ? { options } : {}),
    name,
  };
}

function scanFirstCommandValue(
  context: BeamerSyntaxContext,
  range: Span,
  commandName: string,
  excludedRoots: readonly BeamerTikzPictureRoot[]
): BeamerDelimitedSourceValue | undefined {
  for (const command of beamerControlSequencesIn(context, range)) {
    if (
      command.name !== commandName ||
      excludedRoots.some(
        (root) =>
          command.from >= root.span.from && command.from < root.span.to
      )
    ) {
      continue;
    }
    const value = readCommandMainArgument(context, command.to, range.to);
    if (value) {
      return value;
    }
  }
  return undefined;
}

function readCommandMainArgument(
  context: BeamerSyntaxContext,
  from: number,
  limit: number
): BeamerDelimitedSourceValue | null {
  let cursor = from;
  const overlay = beamerOverlayArgumentAfter(context, cursor, limit);
  if (overlay) {
    cursor = overlay.span.to;
  }
  const optional = beamerOptionalArgumentAfter(context, cursor, limit);
  if (optional) {
    cursor = optional.span.to;
  }
  return beamerRequiredArgumentAfter(context, cursor, limit);
}

function shiftSpan(span: Span, offset: number): Span {
  return { from: span.from + offset, to: span.to + offset };
}

function isInsideAnyFrame(
  offset: number,
  frames: readonly BeamerFrameModel[]
): boolean {
  return frames.some(
    (frame) => offset >= frame.span.from && offset < frame.span.to
  );
}
