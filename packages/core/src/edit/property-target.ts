import { requireDefined } from "../utils/invariants.js";
import { requireArrayValue } from "../utils/collections.js";
import type { AddPlotStatement, AxisStatement, Span, Statement, PathStatement, PathItem, NodeItem, PicOperationItem, ChildOperationItem } from "../ast/types.js";
import type { ParseTikzResult } from "../parser/index.js";
import { parseStatementsFromBodyWithMapping, type ForeachStatementBodyParseResult } from "../foreach/snippet-parse.js";
import { parseTikzForEdit, type EditParseOptions } from "./parse-options.js";
import { normalizeOptionKey } from "./option-key.js";
import type { OptionEntry, OptionListAst } from "../options/types.js";
import { parseOptionListRaw } from "../options/parse.js";
import {
  extractNodeAdornmentPlan,
  extractToLikeOptionPlan,
  makeNodeAdornmentTargetId,
  stripAdornmentInternalStyleOptions
} from "../semantic/path/label-quotes.js";
import { parseCustomStyleDefinition } from "../semantic/style/custom-styles.js";
import { readBalancedBlock } from "../semantic/style/option-utils.js";
import { resolveMatrixCellEditTarget, resolveMatrixMode } from "../semantic/nodes/matrix.js";
import { incrementProfilingCounter } from "../profiling.js";
import { findPathStatementById } from "./statement-find.js";
import { axisBodyStatements, groupPlotStatements, nestedStatements, walkPathItems } from "../ast/walk.js";
import { parseAxisDescriptionId } from "../pgfplots/edit-ids.js";
import { ForeachSnippetParseCache } from "../foreach/snippet-parse-cache.js";

// Every foreach-template target reparses its loop's body, and the canvas
// resolves the targets of all text in a figure on each render, most of them in
// the same few loops: keep recent body parses. Callers only read them.
const LOOP_BODY_PARSE_LIMIT = 64;
const loopBodyParses = new ForeachSnippetParseCache<ForeachStatementBodyParseResult>(LOOP_BODY_PARSE_LIMIT, 4 * 1024 * 1024);

function parseLoopBody(bodyRaw: string, bodySpan: Span): ForeachStatementBodyParseResult {
  return loopBodyParses.getOrParse(bodyRaw, bodySpan, () => parseStatementsFromBodyWithMapping(bodyRaw, bodySpan));
}

// A parse result owns its target index. Normal targets no longer walk every
// preceding path (and all their items) for each object in the scene.
const targetStatementsByParse = new WeakMap<ParseTikzResult, Map<string, Statement>>();

function targetStatements(parse: ParseTikzResult): Map<string, Statement> {
  let index = targetStatementsByParse.get(parse);
  if (index) return index;
  index = new Map();
  const visit = (statements: readonly Statement[]) => {
    for (const statement of statements) {
      index.set(statement.id, statement);
      const nested = nestedStatements(statement);
      if (nested) visit(nested);
      if (statement.kind === "Path") {
        const add = (item: { id?: string }) => { if (item.id) index.set(item.id, statement); };
        walkPathItems(statement.items, { onPathItem: add, onNode: add });
      }
    }
  };
  visit(parse.figure.body);
  targetStatementsByParse.set(parse, index);
  return index;
}

export function findPathStatementInParseResult(parse: ParseTikzResult, sourceId: string): PathStatement | null {
  const statement = targetStatements(parse).get(sourceId);
  return statement?.kind === "Path" && statement.id === sourceId ? statement : null;
}

export type PropertyTargetKind =
  | "figure"
  | "path-statement"
  | "matrix-statement"
  | "style-source"
  | "path-keyword"
  | "node-item"
  | "matrix-cell"
  | "tree-child"
  | "foreach-template"
  | "pic-template"
  | "node-adornment"
  | "to-operation"
  | "edge-operation"
  | "coordinate-operation"
  | "svg-operation"
  /** A pgfplots axis (`axis:N`), or one of its descriptions (`axis:N:xlabel`, …), whose keys live in the axis options. */
  | "pgfplots-axis"
  /** An `\addplot` of an axis (`axis:N:plot:M`). */
  | "pgfplots-plot"
  /** A pgfplots group plot (`group:N`), whose keys live in the `groupplot` options (behaviour AD). */
  | "pgfplots-group";

export const TIKZPICTURE_GLOBAL_TARGET_ID = "__tikzpicture__";
export const STYLE_SOURCE_TARGET_PREFIX = "__style_source__:";
export const FOREACH_TEMPLATE_TARGET_PREFIX = "__foreach_template__:";
export const PIC_TEMPLATE_TARGET_PREFIX = "__pic_template__:";

/** `plus-bracketed`: a new list is written as `+[…]` (an `\addplot` without options keeps its cycle list, behaviour G2). */
export type PropertyTargetOptionsFormat = "bracketed" | "bare" | "braced" | "plus-bracketed";

export type PropertyTarget = {
  id: string;
  kind: PropertyTargetKind;
  pathCommand?: string;
  /** Nodes, edges or pics on this path inherit its current colour. */
  hasColorDependents?: boolean;
  span: Span;
  options?: OptionListAst;
  optionsSpan?: Span;
  optionsFormat?: PropertyTargetOptionsFormat;
  insertOffset: number;
  optionSpan?: Span;
  valueSpan?: Span;
  textSpan?: Span;
  angleRaw?: string;
  angleSpan?: Span;
  distancePt?: number;
  defaultDistancePt?: number;
  distanceExplicit?: boolean;
  pinEdgeRaw?: string | null;
  ownerId?: string;
  ownerSourceId?: string;
  adornmentKind?: "label" | "pin";
  adornmentIndex?: number;
  matrixSourceId?: string;
  matrixKind?: "plain" | "nodes" | "math-nodes";
  matrixTextMode?: "text" | "math";
  matrixTextSpan?: Span;
  matrixBodyOpenOffset?: number;
  matrixOfNodes?: boolean;
  row?: number;
  column?: number;
  cellSpan?: Span;
  treeRootSourceId?: string;
  treeChildSourceId?: string;
  childOperationId?: string;
  treeChildOptions?: OptionListAst;
  treeChildOptionsSpan?: Span;
  treeChildBodySpan?: Span;
  treeChildInsertOffset?: number;
  treeNodeId?: string;
  treeNodeTextSpan?: Span;
  treeNodeOptions?: OptionListAst;
  treeNodeOptionsSpan?: Span;
  treeNodeInsertOffset?: number;
  treeChildForeach?: boolean;
  treeChildNodeSpanFallbackUsed?: boolean;
  foreachLoopId?: string;
  foreachLocalTargetId?: string;
  picCodeSpan?: Span;
  picLocalTargetId?: string;
};

export type PropertyTargetResolution =
  | { kind: "found"; target: PropertyTarget }
  | { kind: "not-found"; reason: string };

/** Incremental parsing reparses statements, while selection may identify a child target. */
export function changedSourceIdsForPropertyTarget(
  target: Pick<PropertyTarget, "id" | "ownerSourceId" | "matrixSourceId" | "treeRootSourceId">
): string[] {
  const sourceId = target.ownerSourceId ?? target.matrixSourceId ?? target.treeRootSourceId ?? target.id;
  const normalized = sourceId.trim();
  return normalized.length > 0 ? [normalized] : [];
}

export function resolvePropertyTarget(source: string, elementId: string, parseOptions: EditParseOptions = {}): PropertyTargetResolution {
  incrementProfilingCounter("resolvePropertyTargetCalls");
  if (
    parseOptions.analysisView?.source === source &&
    parseOptions.analysisView.activeFigureId === parseOptions.activeFigureId
  ) {
    return parseOptions.analysisView.resolvePropertyTarget(elementId);
  }
  const normalizedId = elementId.trim();
  if (normalizedId.length === 0) {
    return { kind: "not-found", reason: "Missing element id" };
  }
  let parseResult: ParseTikzResult | undefined;
  return resolveNormalizedPropertyTarget(source, normalizedId, () => {
    parseResult ??= parseTikzForEdit(source, parseOptions);
    return parseResult;
  });
}

export function resolvePropertyTargetFromParseResult(
  _source: string,
  parseResult: ParseTikzResult,
  elementId: string
): PropertyTargetResolution {
  const parseSource = parseResult.source;
  const normalizedId = elementId.trim();
  if (normalizedId.length === 0) {
    return { kind: "not-found", reason: "Missing element id" };
  }
  return resolveNormalizedPropertyTarget(parseSource, normalizedId, () => parseResult);
}

function resolveNormalizedPropertyTarget(
  source: string,
  normalizedId: string,
  getParseResult: () => ParseTikzResult
): PropertyTargetResolution {
  if (normalizedId === TIKZPICTURE_GLOBAL_TARGET_ID) {
    return resolveFigurePropertyTargetFromParseResult(source, getParseResult());
  }

  if (normalizedId.startsWith(STYLE_SOURCE_TARGET_PREFIX)) {
    return resolveStyleSourceTarget(source, normalizedId);
  }

  const parseResult = getParseResult();
  const picTemplateTarget = resolvePicTemplateTargetFromParseResult(parseResult, normalizedId);
  if (picTemplateTarget) {
    return { kind: "found", target: picTemplateTarget };
  }

  const foreachTemplateTarget = resolveForeachTemplateTargetFromParseResult(parseResult, normalizedId);
  if (foreachTemplateTarget) {
    return { kind: "found", target: foreachTemplateTarget };
  }

  const matrixCellTarget = resolveMatrixCellTargetInStatements(parseResult.figure.body, source, normalizedId);
  if (matrixCellTarget) {
    return { kind: "found", target: matrixCellTarget };
  }
  const treeChildTarget = resolveTreeChildTargetInStatements(parseResult.figure.body, source, normalizedId);
  if (treeChildTarget) {
    return { kind: "found", target: treeChildTarget };
  }

  const owner = targetStatements(parseResult).get(normalizedId);
  const target = findTargetInStatements(owner ? [owner] : parseResult.figure.body, source, normalizedId);
  if (!target) {
    return { kind: "not-found", reason: `No editable source target found for ${normalizedId}` };
  }
  return { kind: "found", target };
}

export function resolveFigurePropertyTargetFromParseResult(
  source: string,
  parseResult: Pick<ParseTikzResult, "figure">
): PropertyTargetResolution {
  const figure = parseResult.figure;
  if (figure.span.from >= figure.span.to) {
    return { kind: "not-found", reason: "No editable tikzpicture target found." };
  }
  const insertOffset = resolveFigureInsertOffset(source, figure.span);
  if (insertOffset == null) {
    return { kind: "not-found", reason: "No editable tikzpicture target found." };
  }

  return {
      kind: "found",
      target: {
        id: TIKZPICTURE_GLOBAL_TARGET_ID,
        kind: "figure",
        span: figure.span,
        ...(figure.options === undefined ? {} : { options: figure.options }),
        ...(figure.options?.span === undefined ? {} : { optionsSpan: figure.options.span }),
        optionsFormat: "bracketed",
        insertOffset
      }
    };
}

function resolveStyleSourceTarget(source: string, targetId: string): PropertyTargetResolution {
  const parsed = parseStyleSourceTargetId(targetId);
  if (!parsed) {
    return { kind: "not-found", reason: `Invalid style source target id: ${targetId}` };
  }
  const span: Span = { from: parsed.from, to: parsed.to };
  if (span.from < 0 || span.to > source.length || span.from >= span.to) {
    return { kind: "not-found", reason: `Style source span out of bounds: ${targetId}` };
  }

  const raw = source.slice(span.from, span.to);
  const standalone = resolveStandaloneCommandTarget(targetId, raw, span);
  if (standalone) {
    return { kind: "found", target: standalone };
  }

  const styleDefinition = resolveStyleDefinitionEntryTarget(targetId, raw, span);
  if (styleDefinition) {
    return { kind: "found", target: styleDefinition };
  }

  return { kind: "not-found", reason: `No editable style source target found for ${targetId}` };
}

function resolveStandaloneCommandTarget(targetId: string, raw: string, span: Span): PropertyTarget | null {
  const tikzset = parseBracedCommandOptionTarget(raw, span.from, "\\tikzset");
  if (tikzset) {
    return {
      id: targetId,
      kind: "style-source",
      span,
      options: tikzset.options,
      optionsSpan: tikzset.optionsSpan,
      optionsFormat: "bare",
      insertOffset: tikzset.optionsSpan.to
    };
  }

  const pgfkeys = parseBracedCommandOptionTarget(raw, span.from, "\\pgfkeys");
  if (pgfkeys) {
    return {
      id: targetId,
      kind: "style-source",
      span,
      options: pgfkeys.options,
      optionsSpan: pgfkeys.optionsSpan,
      optionsFormat: "bare",
      insertOffset: pgfkeys.optionsSpan.to
    };
  }

  const legacy = parseLegacyTikzStyleTarget(raw, span.from);
  if (legacy) {
    return {
      id: targetId,
      kind: "style-source",
      span,
      options: legacy.options,
      optionsSpan: legacy.optionsSpan,
      optionsFormat: legacy.optionsFormat,
      insertOffset: legacy.optionsSpan.to
    };
  }

  return null;
}

function resolveStyleDefinitionEntryTarget(targetId: string, raw: string, span: Span): PropertyTarget | null {
  const parsedEntry = parseOptionListRaw(`[${raw}]`, span.from);
  const entry = parsedEntry.entries[0];
  if (entry?.kind !== "kv") {
    return null;
  }
  const definition = parseCustomStyleDefinition(entry.key) ?? parseReservedStyleDefinition(entry.key);
  if (!definition) {
    return null;
  }

  const valueOffset = entry.raw.lastIndexOf(entry.valueRaw);
  const absoluteValueFrom = valueOffset >= 0 ? entry.span.from + valueOffset - 1 : entry.span.to - entry.valueRaw.length;
  const trimmedValue = entry.valueRaw.trim();
  if (trimmedValue.length === 0) {
    return {
      id: targetId,
      kind: "style-source",
      span,
      options: parseOptionListRaw("", absoluteValueFrom),
      optionsSpan: { from: absoluteValueFrom, to: absoluteValueFrom },
      optionsFormat: "bare",
      insertOffset: absoluteValueFrom
    };
  }

  const wrapper = detectWrappedOptionValue(trimmedValue, absoluteValueFrom);
  if (!wrapper) {
    return {
      id: targetId,
      kind: "style-source",
      span,
      options: parseOptionListRaw(trimmedValue, absoluteValueFrom),
      optionsSpan: { from: absoluteValueFrom, to: absoluteValueFrom + entry.valueRaw.length },
      optionsFormat: "bare",
      insertOffset: absoluteValueFrom + entry.valueRaw.length
    };
  }

  return {
    id: targetId,
    kind: "style-source",
    span,
    options: wrapper.options,
    optionsSpan: wrapper.span,
    optionsFormat: wrapper.format,
    insertOffset: wrapper.span.to
  };
}

function parseBracedCommandOptionTarget(
  raw: string,
  absoluteFrom: number,
  command: "\\tikzset" | "\\pgfkeys"
): { options: OptionListAst; optionsSpan: Span } | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(command)) {
    return null;
  }

  const commandOffset = raw.indexOf(command);
  const openBraceOffset = raw.indexOf("{", commandOffset + command.length);
  if (openBraceOffset < 0) {
    return null;
  }
  const block = readBalancedBlock(raw, openBraceOffset, "{", "}");
  if (!block) {
    return null;
  }

  const contentFrom = absoluteFrom + openBraceOffset + 1;
  const contentTo = absoluteFrom + block.nextIndex - 1;
  return {
    options: parseOptionListRaw(block.content, contentFrom),
    optionsSpan: { from: contentFrom, to: contentTo }
  };
}

function parseLegacyTikzStyleTarget(
  raw: string,
  absoluteFrom: number
): { options: OptionListAst; optionsSpan: Span; optionsFormat: PropertyTargetOptionsFormat } | null {
  const stripped = raw.trim();
  if (!stripped.startsWith("\\tikzstyle")) {
    return null;
  }

  const eqIndex = raw.indexOf("=");
  if (eqIndex < 0) {
    return null;
  }
  let valueStart = eqIndex + 1;
  while (valueStart < raw.length && /\s/.test(raw[valueStart] ?? "")) {
    valueStart += 1;
  }
  let valueEnd = raw.length;
  while (valueEnd > valueStart && /\s|;/.test(raw[valueEnd - 1] ?? "")) {
    valueEnd -= 1;
  }
  if (valueStart >= valueEnd) {
    return null;
  }
  const valueRaw = raw.slice(valueStart, valueEnd);
  const wrapped = detectWrappedOptionValue(valueRaw, absoluteFrom + valueStart);
  if (wrapped) {
    return {
      options: wrapped.options,
      optionsSpan: wrapped.span,
      optionsFormat: wrapped.format
    };
  }
  return {
    options: parseOptionListRaw(valueRaw, absoluteFrom + valueStart),
    optionsSpan: { from: absoluteFrom + valueStart, to: absoluteFrom + valueEnd },
    optionsFormat: "bare"
  };
}

function detectWrappedOptionValue(
  rawValue: string,
  absoluteFrom: number
): { options: OptionListAst; span: Span; format: PropertyTargetOptionsFormat } | null {
  const trimmed = rawValue.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const leading = rawValue.indexOf("{");
    const block = readBalancedBlock(rawValue, leading, "{", "}");
    if (block?.nextIndex === rawValue.trimEnd().length) {
      const span = { from: absoluteFrom + leading + 1, to: absoluteFrom + block.nextIndex - 1 };
      return {
        options: parseOptionListRaw(block.content, absoluteFrom + leading + 1),
        span,
        format: "bare"
      };
    }
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const leading = rawValue.indexOf("[");
    const block = readBalancedBlock(rawValue, leading, "[", "]");
    if (block?.nextIndex === rawValue.trimEnd().length) {
      const span = { from: absoluteFrom + leading, to: absoluteFrom + block.nextIndex };
      return {
        options: parseOptionListRaw(rawValue.slice(leading, block.nextIndex), absoluteFrom + leading),
        span,
        format: "bracketed"
      };
    }
  }
  return null;
}

function parseReservedStyleDefinition(key: string): { name: string } | null {
  const normalized = key.trim().toLowerCase();
  if (
    normalized.endsWith("/.style")
    || normalized.endsWith("/.append style")
    || normalized.endsWith("/.prefix style")
  ) {
    return { name: normalized };
  }
  return null;
}

function parseStyleSourceTargetId(targetId: string): { from: number; to: number } | null {
  const payload = targetId.slice(STYLE_SOURCE_TARGET_PREFIX.length);
  const [fromRaw, toRaw] = payload.split(":");
  const from = Number(fromRaw);
  const to = Number(toRaw);
  if (!Number.isFinite(from) || !Number.isFinite(to)) {
    return null;
  }
  return { from, to };
}

export function makeStyleSourceTargetId(span: Span): string {
  return `${STYLE_SOURCE_TARGET_PREFIX}${span.from}:${span.to}`;
}

export function makeForeachTemplateTargetId(
  loopId: string,
  localTargetId: string,
  nestedLoopLocalIds: readonly string[] = []
): string {
  const loopPath = [loopId, ...nestedLoopLocalIds].join("/");
  return `${FOREACH_TEMPLATE_TARGET_PREFIX}${loopPath}::${localTargetId}`;
}

export function makePicTemplateTargetId(codeSpan: Span, localTargetId: string): string {
  return `${PIC_TEMPLATE_TARGET_PREFIX}${codeSpan.from}:${codeSpan.to}::${localTargetId}`;
}

function parsePicTemplateTargetId(
  targetId: string
): { codeSpan: Span; localTargetId: string } | null {
  if (!targetId.startsWith(PIC_TEMPLATE_TARGET_PREFIX)) {
    return null;
  }
  const payload = targetId.slice(PIC_TEMPLATE_TARGET_PREFIX.length);
  const separator = payload.indexOf("::");
  if (separator <= 0 || separator >= payload.length - 2) {
    return null;
  }
  const spanRaw = payload.slice(0, separator);
  const localTargetId = payload.slice(separator + 2).trim();
  const [fromRaw, toRaw] = spanRaw.split(":");
  const from = Number(fromRaw);
  const to = Number(toRaw);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || localTargetId.length === 0) {
    return null;
  }
  return {
    codeSpan: { from, to },
    localTargetId
  };
}

function resolvePicTemplateTargetFromParseResult(
  parseResult: ParseTikzResult,
  targetId: string
): PropertyTarget | null {
  const parsed = parsePicTemplateTargetId(targetId);
  if (!parsed) {
    return null;
  }
  const source = parseResult.source;
  if (parsed.codeSpan.to > source.length) {
    return null;
  }

  const codeRaw = source.slice(parsed.codeSpan.from, parsed.codeSpan.to);
  const reparsedBody = parseStatementsFromBodyWithMapping(codeRaw, parsed.codeSpan);
  const resolved = resolvePropertyTargetFromParseResult(
    reparsedBody.parseResult.source,
    reparsedBody.parseResult,
    parsed.localTargetId
  );
  if (resolved.kind !== "found") {
    return null;
  }

  const remapped = remapPropertyTargetToOriginalSource(resolved.target, reparsedBody.sourceMapper);
  if (!remapped) {
    return null;
  }
  const templateNodeTextSpan = resolvePathStatementNodeTextSpan(reparsedBody.parseResult.figure.body, parsed.localTargetId);
  const remappedTemplateNodeTextSpan = templateNodeTextSpan ? reparsedBody.sourceMapper.mapSpan(templateNodeTextSpan) : null;

  const textSpan = remapped.textSpan ?? remappedTemplateNodeTextSpan;
  return {
    ...remapped,
    id: targetId,
    kind: "pic-template",
    ...(textSpan == null ? {} : { textSpan }),
    picCodeSpan: parsed.codeSpan,
    picLocalTargetId: parsed.localTargetId
  };
}

function parseForeachTemplateTargetId(
  targetId: string
): { loopId: string; nestedLoopLocalIds: string[]; localTargetId: string } | null {
  if (!targetId.startsWith(FOREACH_TEMPLATE_TARGET_PREFIX)) {
    return null;
  }
  const payload = targetId.slice(FOREACH_TEMPLATE_TARGET_PREFIX.length);
  const separator = payload.indexOf("::");
  if (separator <= 0 || separator >= payload.length - 2) {
    return null;
  }
  const loopPathRaw = payload.slice(0, separator).trim();
  const localTargetId = payload.slice(separator + 2).trim();
  if (loopPathRaw.length === 0 || localTargetId.length === 0) {
    return null;
  }
  const loopPath = loopPathRaw
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  if (loopPath.length === 0) {
    return null;
  }
  const loopId = requireArrayValue(loopPath, 0);
  const nestedLoopLocalIds = loopPath.slice(1);
  return { loopId, nestedLoopLocalIds, localTargetId };
}

function resolveForeachTemplateTargetFromParseResult(
  parseResult: ParseTikzResult,
  targetId: string
): PropertyTarget | null {
  const parsed = parseForeachTemplateTargetId(targetId);
  if (!parsed) {
    return null;
  }
  const loop = findForeachStatementById(parseResult.figure.body, parsed.loopId);
  if (!loop?.bodySpan) {
    return null;
  }

  const loopBody = resolveNestedForeachBody(loop, parsed.nestedLoopLocalIds);
  if (!loopBody) {
    return null;
  }

  const reparsedBody = parseLoopBody(loopBody.bodyRaw, loopBody.bodySpan);
  const resolved = resolvePropertyTargetFromParseResult(
    reparsedBody.parseResult.source,
    reparsedBody.parseResult,
    parsed.localTargetId
  );
  if (resolved.kind !== "found") {
    return null;
  }

  const remapped = remapPropertyTargetToOriginalSource(resolved.target, reparsedBody.sourceMapper);
  if (!remapped) {
    return null;
  }
  const templateNodeTextSpan = resolvePathStatementNodeTextSpan(reparsedBody.parseResult.figure.body, parsed.localTargetId);
  const remappedTemplateNodeTextSpan = templateNodeTextSpan ? reparsedBody.sourceMapper.mapSpan(templateNodeTextSpan) : null;

  const textSpan = remapped.textSpan ?? remappedTemplateNodeTextSpan;
  return {
    ...remapped,
    id: targetId,
    kind: "foreach-template",
    ...(textSpan == null ? {} : { textSpan }),
    foreachLoopId: parsed.loopId,
    foreachLocalTargetId: parsed.localTargetId
  };
}

function resolveNestedForeachBody(
  loop: Extract<Statement, { kind: "Foreach" }>,
  nestedLoopLocalIds: readonly string[]
): { bodyRaw: string; bodySpan: Span } | null {
  let currentLoop = loop;
  let currentBodySpan = loop.bodySpan;
  if (!currentBodySpan) {
    return null;
  }

  for (const nestedLoopLocalId of nestedLoopLocalIds) {
    const reparsedBody = parseLoopBody(currentLoop.bodyRaw, currentBodySpan);
    const nestedLoop = findForeachStatementById(reparsedBody.parseResult.figure.body, nestedLoopLocalId);
    if (!nestedLoop?.bodySpan) {
      return null;
    }
    const mappedBodySpan = reparsedBody.sourceMapper.mapSpan(nestedLoop.bodySpan);
    if (!mappedBodySpan) {
      return null;
    }
    currentLoop = nestedLoop;
    currentBodySpan = mappedBodySpan;
  }

  return {
    bodyRaw: currentLoop.bodyRaw,
    bodySpan: currentBodySpan
  };
}

function resolvePathStatementNodeTextSpan(statements: readonly Statement[], statementId: string): Span | null {
  for (const statement of statements) {
    if (statement.kind === "Path" && statement.id === statementId) {
      const nodeItem = statement.items.find((item): item is NodeItem => item.kind === "Node");
      return nodeItem?.textSpan ?? null;
    }
    const body = nestedStatements(statement);
    if (body) {
      const nested = resolvePathStatementNodeTextSpan(body, statementId);
      if (nested) {
        return nested;
      }
    }
  }
  return null;
}

function findTargetInStatements(statements: Statement[], source: string, elementId: string): PropertyTarget | null {
  for (const statement of statements) {
    if (statement.kind === "Path") {
      if (statement.id === elementId) {
        return makePathStatementTarget(statement, source);
      }

      const fromItems = findTargetInPathItems(statement.items, source, elementId, statement.id, {
        statementCommand: statement.command,
        statementSpan: statement.span
      });
      if (fromItems) {
        return fromItems;
      }
      continue;
    }

    if (statement.kind === "Scope") {
      if (statement.id === elementId) {
        // A PGF environment (`{pgfonlayer}{name}`, ...) takes no TikZ options.
        return statement.environment ? null : makeScopeTarget(statement, source);
      }
      const nested = findTargetInStatements(statement.body, source, elementId);
      if (nested) {
        return nested;
      }
    }

    if (statement.kind === "Axis") {
      const axisTarget = makePgfplotsTarget(statement, source, elementId);
      if (axisTarget) {
        return axisTarget;
      }
      const nested = findTargetInStatements(axisBodyStatements(statement), source, elementId);
      if (nested) {
        return nested;
      }
    }

    // A group plot: its own options, then its cells (axes) and the statements before them.
    if (statement.kind === "GroupPlot") {
      if (statement.id === elementId) {
        return {
          id: statement.id,
          kind: "pgfplots-group",
          span: statement.span,
          ...(statement.options === undefined ? {} : { options: statement.options }),
          ...(statement.optionsSpan === undefined ? {} : { optionsSpan: statement.optionsSpan }),
          optionsFormat: "bracketed",
          insertOffset: statement.beginSpan.to,
          ownerSourceId: statement.id
        };
      }
      const nested = findTargetInStatements(groupPlotStatements(statement), source, elementId);
      if (nested) {
        return nested;
      }
    }
  }

  return null;
}

function findTargetInPathItems(
  items: PathItem[],
  source: string,
  elementId: string,
  ownerSourceId: string,
  context: { statementCommand?: string; statementSpan?: Span } = {}
): PropertyTarget | null {
  for (const [index, item] of items.entries()) {


    if (item.kind === "PathKeyword" && item.id === elementId) {
      return makePathKeywordTarget(item, items, index);
    }

    if (item.kind === "Node" && item.id === elementId) {
      return makeNodeTarget(item, source, ownerSourceId, context);
    }
    const nodeAdornment =
      item.kind === "Node"
        ? makeNodeAdornmentTarget(item, elementId, source, ownerSourceId)
        : null;
    if (nodeAdornment) {
      return nodeAdornment;
    }

    if (item.kind === "ToOperation") {
      if (item.id === elementId) {
        return makeToLikeOperationTarget("to-operation", item.id, item.span, item.options, item.optionsSpan, /\bto\b/, source);
      }
      const nestedNode = findTargetInNodeList(item.nodes, source, elementId, ownerSourceId);
      if (nestedNode) {
        return nestedNode;
      }
      continue;
    }

    if (item.kind === "EdgeOperation") {
      if (item.id === elementId) {
        return makeToLikeOperationTarget("edge-operation", item.id, item.span, item.options, item.optionsSpan, /\bedge\b/, source);
      }
      const nestedNode = findTargetInNodeList(item.nodes, source, elementId, ownerSourceId);
      if (nestedNode) {
        return nestedNode;
      }
      continue;
    }

    if (item.kind === "CoordinateOperation" && item.id === elementId) {
      return makeToLikeOperationTarget(
        "coordinate-operation",
        item.id,
        item.span,
        item.options,
        item.optionsSpan,
        /\bcoordinate\b/,
        source
      );
    }

    if (item.kind === "SvgOperation" && item.id === elementId) {
      return makeToLikeOperationTarget("svg-operation", item.id, item.span, item.options, item.optionsSpan, /\bsvg\b/, source);
    }

    if (item.kind === "ChildOperation") {
      const nested = findTargetInPathItems(item.body, source, elementId, ownerSourceId, context);
      if (nested) {
        return nested;
      }
    }
  }

  return null;
}

function findTargetInNodeList(
  nodes: NodeItem[] | undefined,
  source: string,
  elementId: string,
  ownerSourceId: string
): PropertyTarget | null {
  if (!nodes || nodes.length === 0) {
    return null;
  }

  for (const node of nodes) {
    if (node.id === elementId) {
      return makeNodeTarget(node, source, ownerSourceId);
    }
    const adornment = makeNodeAdornmentTarget(node, elementId, source, ownerSourceId);
    if (adornment) {
      return adornment;
    }
  }
  return null;
}

function makePathStatementTarget(statement: PathStatement, source: string): PropertyTarget {
  const matrixTarget = makeMatrixStatementTarget(statement, source);
  if (matrixTarget) {
    return matrixTarget;
  }
  const head = statementHeadItem(statement);
  const commandRegex =
    head?.kind === "PicOperation"
      ? /\\pic\b/
      : statement.command === "node"
        ? /\\?(?:node|matrix)\b/
        : new RegExp(String.raw`\\?${escapeRegex(statement.command)}\b`);
  const insertOffset = resolveInsertOffset(source, statement.span, commandRegex);
  // `\node` and `\pic` are `\path node` and `\path pic`: their option lists
  // belong to that node or pic. A fresh list in front of one would be read
  // first, so the node's own keys would override what was just written.
  const options = statement.options ?? head?.options;
  const optionsSpan = statement.options?.span ?? head?.optionsSpan ?? head?.options?.span;
  // Nodes, edges and pics on the path take its current colour (a bare `red`).
  const dependents = { found: false };
  walkPathItems(statement.items, {
    onNode: () => { dependents.found = true; },
    onPathItem: (item) => {
      if (item.kind === "EdgeOperation" || item.kind === "PicOperation") dependents.found = true;
      if (item.kind === "ToOperation" && extractToLikeOptionPlan(item).generatedNodes.length > 0) dependents.found = true;
    }
  });

  return {
    id: statement.id,
    kind: "path-statement",
    pathCommand: statement.command,
    ...(dependents.found ? { hasColorDependents: true } : {}),
    span: statement.span,
    ...(options === undefined ? {} : { options }),
    ...(optionsSpan === undefined ? {} : { optionsSpan }),
    insertOffset
  };
}

function statementHeadItem(statement: PathStatement): NodeItem | PicOperationItem | null {
  if (statement.options) {
    return null;
  }
  const first = statement.items[0];
  if (first?.kind === "PicOperation" && statement.items.length === 1) {
    return first;
  }
  if (statement.command !== "node") {
    return null;
  }
  return statement.items.find((item): item is NodeItem => item.kind === "Node") ?? null;
}

function makeMatrixStatementTarget(statement: PathStatement, source: string): PropertyTarget | null {
  const matrixNode = statement.items.find((item): item is NodeItem => item.kind === "Node");
  if (!matrixNode) {
    return null;
  }
  const matrixMode = resolveMatrixMode(matrixNode.options);
  if (!matrixMode.enabled) {
    return null;
  }
  const insertOffset = resolveInsertOffset(source, statement.span, /\\?(?:node|matrix)\b/);
  const bodyOpenOffset = resolveMatrixBodyOpenOffset(source, matrixNode.textSpan);
  const options = normalizeMatrixStatementOptions(matrixNode.options);
  return {
    id: statement.id,
    kind: "matrix-statement",
    pathCommand: statement.command,
    span: statement.span,
    ...(options === undefined ? {} : { options }),
    ...(matrixNode.options?.span === undefined ? {} : { optionsSpan: matrixNode.options.span }),
    optionsFormat: "bracketed",
    insertOffset,
    matrixSourceId: statement.id,
    matrixKind: matrixMode.matrixKind,
    matrixTextMode: matrixMode.textMode,
    matrixOfNodes: matrixMode.matrixOfNodes,
    matrixTextSpan: matrixNode.textSpan,
    ...(bodyOpenOffset === undefined ? {} : { matrixBodyOpenOffset: bodyOpenOffset })
  };
}

function normalizeMatrixStatementOptions(options: OptionListAst | undefined): OptionListAst | undefined {
  if (!options) {
    return options;
  }
  const hasSpecificMatrixKind = options.entries.some(
    (entry) => (entry.kind === "flag" || entry.kind === "kv")
      && (entry.key === "matrix of nodes" || entry.key === "matrix of math nodes")
  );
  if (!hasSpecificMatrixKind) {
    return options;
  }
  const entries = options.entries.filter(
    (entry) => !(entry.kind === "flag" || entry.kind === "kv") || normalizeOptionKey(entry.key) !== "matrix"
  );
  if (entries.length === options.entries.length) {
    return options;
  }
  return {
    ...options,
    entries
  };
}

function resolveMatrixCellTargetInStatements(
  statements: Statement[],
  source: string,
  elementId: string
): PropertyTarget | null {
  const parsedId = parseMatrixCellTargetId(elementId);
  if (!parsedId) {
    return null;
  }

  const ref = findNodeItemInStatements(statements, parsedId.matrixNodeSourceId);
  if (!ref) {
    return null;
  }

  const matrixMode = resolveMatrixMode(ref.node.options);
  if (!matrixMode.enabled) {
    return null;
  }

  const resolvedCell = resolveMatrixCellEditTarget(
    ref.node.text,
    ref.node.textSpan,
    matrixMode,
    parsedId.row,
    parsedId.column,
    ref.node.structuralText
  );
  if (!resolvedCell) {
    return null;
  }

  const matrixCellOptions = resolvedCell.optionSpan
    ? parseOptionListRaw(source.slice(resolvedCell.optionSpan.from, resolvedCell.optionSpan.to), resolvedCell.optionSpan.from)
    : undefined;

  const insertOffset = resolveInsertOffset(source, ref.statement.span, /\\?(?:node|matrix)\b/);
  return {
    id: elementId,
    kind: "matrix-cell",
    span: resolvedCell.cellSpan,
    ...(matrixCellOptions === undefined ? {} : { options: matrixCellOptions }),
    ...(resolvedCell.optionSpan === undefined ? {} : { optionsSpan: resolvedCell.optionSpan }),
    optionsFormat: "bracketed",
    textSpan: resolvedCell.textSpan,
    ...(resolvedCell.optionSpan === undefined ? {} : { optionSpan: resolvedCell.optionSpan }),
    insertOffset,
    matrixSourceId: ref.statement.id,
    matrixKind: matrixMode.matrixKind,
    matrixTextMode: resolvedCell.textMode,
    matrixOfNodes: matrixMode.matrixOfNodes,
    row: parsedId.row,
    column: parsedId.column,
    cellSpan: resolvedCell.cellSpan
  };
}

function findNodeItemInStatements(
  statements: readonly Statement[],
  nodeId: string
): { statement: PathStatement; node: NodeItem } | null {
  for (const statement of statements) {
    const body = nestedStatements(statement);
    if (body) {
      const nested = findNodeItemInStatements(body, nodeId);
      if (nested) {
        return nested;
      }
      continue;
    }
    if (statement.kind !== "Path") {
      continue;
    }
    for (const item of statement.items) {
      if (item.kind === "Node" && item.id === nodeId) {
        return { statement, node: item };
      }
    }
  }
  return null;
}

function findForeachStatementById(
  statements: readonly Statement[],
  statementId: string
): Extract<Statement, { kind: "Foreach" }> | null {
  for (const statement of statements) {
    const body = nestedStatements(statement);
    if (body) {
      const nested = findForeachStatementById(body, statementId);
      if (nested) {
        return nested;
      }
      continue;
    }
    if (statement.kind === "Foreach" && statement.id === statementId) {
      return statement;
    }
  }
  return null;
}

function remapPropertyTargetToOriginalSource(
  target: PropertyTarget,
  mapper: { mapSpan: (span: Span) => Span | null; mapOffset: (offset: number) => number | null }
): PropertyTarget | null {
  const span = mapper.mapSpan(target.span);
  const insertOffset = mapper.mapOffset(target.insertOffset);
  if (!span || insertOffset == null) {
    return null;
  }

  const remapped: PropertyTarget = {
    ...target,
    span,
    insertOffset
  };

  const options = remapOptionList(target.options, mapper);
  if (target.options && !options) {
    return null;
  }
  if (options == null) delete remapped.options;
  else remapped.options = options;

  const treeChildOptions = remapOptionList(target.treeChildOptions, mapper);
  if (target.treeChildOptions && !treeChildOptions) {
    return null;
  }
  if (treeChildOptions == null) delete remapped.treeChildOptions;
  else remapped.treeChildOptions = treeChildOptions;

  const treeNodeOptions = remapOptionList(target.treeNodeOptions, mapper);
  if (target.treeNodeOptions && !treeNodeOptions) {
    return null;
  }
  if (treeNodeOptions == null) delete remapped.treeNodeOptions;
  else remapped.treeNodeOptions = treeNodeOptions;

  const spanKeys: Array<keyof PropertyTarget> = [
    "optionsSpan",
    "optionSpan",
    "valueSpan",
    "textSpan",
    "angleSpan",
    "matrixTextSpan",
    "cellSpan",
    "treeChildOptionsSpan",
    "treeChildBodySpan",
    "treeNodeTextSpan",
    "treeNodeOptionsSpan"
  ];
  for (const key of spanKeys) {
    const value = remapped[key];
    if (!value || typeof value !== "object" || !("from" in value) || !("to" in value)) {
      continue;
    }
    const mapped = mapper.mapSpan(value);
    if (!mapped) {
      return null;
    }
    (remapped as Record<string, unknown>)[key] = mapped;
  }

  const offsetKeys: Array<keyof PropertyTarget> = [
    "matrixBodyOpenOffset",
    "treeChildInsertOffset",
    "treeNodeInsertOffset"
  ];
  for (const key of offsetKeys) {
    const value = remapped[key];
    if (typeof value !== "number") {
      continue;
    }
    const mapped = mapper.mapOffset(value);
    if (mapped == null) {
      return null;
    }
    (remapped as Record<string, unknown>)[key] = mapped;
  }

  return remapped;
}

function remapOptionList(
  options: OptionListAst | undefined,
  mapper: { mapSpan: (span: Span) => Span | null }
): OptionListAst | null {
  if (!options) {
    return null;
  }
  const span = mapper.mapSpan(options.span);
  if (!span) {
    return null;
  }
  const entries: OptionEntry[] = [];
  for (const entry of options.entries) {
    const remapped = remapOptionEntry(entry, mapper);
    if (!remapped) {
      return null;
    }
    entries.push(remapped);
  }
  return {
    ...options,
    span,
    entries
  };
}

function remapOptionEntry(
  entry: OptionEntry,
  mapper: { mapSpan: (span: Span) => Span | null }
): OptionEntry | null {
  const span = mapper.mapSpan(entry.span);
  if (!span) {
    return null;
  }
  if (entry.kind === "unknown") {
    return {
      ...entry,
      span
    };
  }

  let keySpan: Span | undefined;
  if (entry.keySpan) {
    const mappedKeySpan = mapper.mapSpan(entry.keySpan);
    if (!mappedKeySpan) {
      return null;
    }
    keySpan = mappedKeySpan;
  }
  if (entry.kind === "flag") {
    return {
      ...entry,
      span,
      ...(keySpan === undefined ? {} : { keySpan })
    };
  }

  let valueSpan: Span | null | undefined = entry.valueSpan;
  if (entry.valueSpan) {
    const mappedValueSpan = mapper.mapSpan(entry.valueSpan);
    if (!mappedValueSpan) {
      return null;
    }
    valueSpan = mappedValueSpan;
  }
  return {
    ...entry,
    span,
    ...(keySpan === undefined ? {} : { keySpan }),
    ...(valueSpan === undefined ? {} : { valueSpan })
  };
}

function resolveMatrixBodyOpenOffset(source: string, textSpan: Span): number | undefined {
  for (let cursor = textSpan.from - 1; cursor >= 0; cursor -= 1) {
    const char = source[cursor];
    if (char === "{") {
      return cursor;
    }
    if (!/\s/u.test(char ?? "")) {
      break;
    }
  }
  return undefined;
}

function parseMatrixCellTargetId(elementId: string): { matrixNodeSourceId: string; row: number; column: number } | null {
  const match = /^(.*):matrix-cell:(\d+):(\d+)$/.exec(elementId.trim());
  if (!match) {
    return null;
  }
  const matrixNodeSourceId = match[1]?.trim();
  const row = Number.parseInt(match[2] ?? "", 10);
  const column = Number.parseInt(match[3] ?? "", 10);
  if (!matrixNodeSourceId || !Number.isInteger(row) || !Number.isInteger(column) || row <= 0 || column <= 0) {
    return null;
  }
  return { matrixNodeSourceId, row, column };
}

function resolveTreeChildTargetInStatements(
  statements: Statement[],
  source: string,
  elementId: string
): PropertyTarget | null {
  const parsedId = parseTreeChildTargetId(elementId);
  if (!parsedId) {
    return null;
  }

  const child = resolveTreeChildOperationFromSegments(statements, source, parsedId);
  if (!child) {
    return null;
  }

  const node = resolveFirstEditableTreeNode(child.body);
  const nodeOptions = node?.options;
  const nodeSpanInfo = node ? resolveTreeChildNodeSpanInfo(source, child, node) : null;
  const nodeOptionsSpan = nodeSpanInfo?.optionsSpan;
  const nodeTextSpan = nodeSpanInfo?.textSpan;
  const treeChildInsertOffset = resolveInsertOffset(source, child.span, /\bchild\b/);
  const treeNodeInsertOffset = nodeSpanInfo?.insertOffset;
  const treeChildOptionsSpan = child.optionsSpan ?? child.options?.span;

  return {
    id: elementId,
    kind: "tree-child",
    span: child.span,
    ...(nodeOptions === undefined ? {} : { options: nodeOptions }),
    ...(nodeOptionsSpan === undefined ? {} : { optionsSpan: nodeOptionsSpan }),
    ...(nodeOptionsSpan === undefined ? {} : { optionSpan: nodeOptionsSpan }),
    optionsFormat: "bracketed",
    ...(nodeTextSpan === undefined ? {} : { textSpan: nodeTextSpan }),
    insertOffset: treeNodeInsertOffset ?? treeChildInsertOffset,
    treeRootSourceId: parsedId.treeRootSourceId,
    treeChildSourceId: parsedId.treeChildSourceId,
    childOperationId: child.id,
    ...(child.options === undefined ? {} : { treeChildOptions: child.options }),
    ...(treeChildOptionsSpan === undefined ? {} : { treeChildOptionsSpan }),
    ...(child.bodySpan === undefined ? {} : { treeChildBodySpan: child.bodySpan }),
    treeChildInsertOffset,
    ...(node?.id === undefined ? {} : { treeNodeId: node.id }),
    ...(nodeTextSpan === undefined ? {} : { treeNodeTextSpan: nodeTextSpan }),
    ...(nodeOptions === undefined ? {} : { treeNodeOptions: nodeOptions }),
    ...(nodeOptionsSpan === undefined ? {} : { treeNodeOptionsSpan: nodeOptionsSpan }),
    ...(treeNodeInsertOffset === undefined ? {} : { treeNodeInsertOffset }),
    treeChildForeach: (child.foreachClauses?.length ?? 0) > 0,
    treeChildNodeSpanFallbackUsed: nodeSpanInfo?.fallbackUsed ?? false
  };
}

function parseTreeChildTargetId(elementId: string): {
  treeRootSourceId: string;
  treeChildSourceId: string;
  segments: Array<{ childIndexOneBased: number; childOperationId: string }>;
} | null {
  const normalized = elementId.trim();
  if (normalized.length === 0) {
    return null;
  }
  const firstTreeChildMarker = normalized.indexOf(":tree-child:");
  if (firstTreeChildMarker < 0) {
    return null;
  }
  const treeRootSourceId = normalized.slice(0, firstTreeChildMarker).trim();
  if (treeRootSourceId.length === 0) {
    return null;
  }
  const segmentsRaw = normalized.slice(firstTreeChildMarker).split(":tree-child:");
  const segments: Array<{ childIndexOneBased: number; childOperationId: string }> = [];
  for (const rawSegment of segmentsRaw) {
    const segment = rawSegment.trim();
    if (segment.length === 0) {
      continue;
    }
    const firstColon = segment.indexOf(":");
    if (firstColon <= 0) {
      return null;
    }
    const indexRaw = segment.slice(0, firstColon).trim();
    const childOperationId = segment.slice(firstColon + 1).trim();
    if (!/^\d+$/u.test(indexRaw) || childOperationId.length === 0) {
      return null;
    }
    segments.push({
      childIndexOneBased: Number.parseInt(indexRaw, 10),
      childOperationId
    });
  }
  if (segments.length === 0) {
    return null;
  }
  return {
    treeRootSourceId,
    treeChildSourceId: normalized,
    segments
  };
}

function resolveTreeChildOperationFromSegments(
  statements: Statement[],
  source: string,
  parsedId: {
    treeRootSourceId: string;
    segments: Array<{ childIndexOneBased: number; childOperationId: string }>;
  }
): ChildOperationItem | null {
  const rootStatement = findPathStatementById(statements, parsedId.treeRootSourceId);
  if (!rootStatement) {
    return null;
  }
  let currentItems = rootStatement.items;
  let containerSpan: Span = rootStatement.span;
  let currentChild: ChildOperationItem | null = null;
  for (const segment of parsedId.segments) {
    const childOperations = currentItems.filter(
      (item): item is ChildOperationItem => item.kind === "ChildOperation"
    );
    if (childOperations.length === 0) {
      return null;
    }
    const index = segment.childIndexOneBased - 1;
    const indexed = index >= 0 && index < childOperations.length ? childOperations[index] ?? null : null;
    const matched = indexed?.id === segment.childOperationId
      ? indexed
      : childOperations.find((candidate) => candidate.id === segment.childOperationId) ?? indexed;
    if (!matched) {
      return null;
    }
    const absoluteChild = absolutizeChildOperationSpans(source, matched, containerSpan);
    currentChild = absoluteChild;
    currentItems = matched.body;
    containerSpan = absoluteChild.bodySpan ?? absoluteChild.span;
  }
  return currentChild;
}

function absolutizeChildOperationSpans(
  source: string,
  child: ChildOperationItem,
  containerSpan: Span
): ChildOperationItem {
  const absolutize = (
    span: Span | undefined,
    raw: string
  ): Span | undefined => {
    if (!span) {
      return undefined;
    }
    if (raw.length > 0 && source.slice(span.from, span.to) === raw) {
      return span;
    }
    const relativeSpan = {
      from: containerSpan.from + span.from,
      to: containerSpan.from + span.to
    };
    if (raw.length > 0 && source.slice(relativeSpan.from, relativeSpan.to) === raw) {
      return relativeSpan;
    }
    if (raw.length > 0) {
      const containerSlice = source.slice(containerSpan.from, containerSpan.to);
      const rawOffset = containerSlice.indexOf(raw);
      if (rawOffset >= 0) {
        return {
          from: containerSpan.from + rawOffset,
          to: containerSpan.from + rawOffset + raw.length
        };
      }
    }
    return relativeSpan;
  };
  const mapped = { ...child, span: requireDefined(absolutize(child.span, child.raw), "Missing required absolutize(child.span, child.raw)") };
  const optionsSpan = absolutize(child.optionsSpan, child.options?.raw ?? "");
  const bodySpan = absolutize(child.bodySpan, child.bodyRaw);
  if (optionsSpan === undefined) delete mapped.optionsSpan;
  else mapped.optionsSpan = optionsSpan;
  if (bodySpan === undefined) delete mapped.bodySpan;
  else mapped.bodySpan = bodySpan;
  return mapped;
}

function resolveFirstEditableTreeNode(items: PathItem[]): NodeItem | null {
  let encounteredEdgeFromParent = false;
  for (const item of items) {
    if (item.kind === "PathComment" || item.kind === "PathOption") {
      continue;
    }
    if (item.kind === "EdgeFromParentOperation") {
      encounteredEdgeFromParent = true;
      continue;
    }
    if (item.kind === "Node") {
      if (encounteredEdgeFromParent) {
        continue;
      }
      return item;
    }
  }
  return null;
}

function resolveTreeChildNodeSpanInfo(
  source: string,
  child: ChildOperationItem,
  node: NodeItem
): {
  optionsSpan?: Span;
  textSpan?: Span;
  insertOffset: number;
  fallbackUsed: boolean;
} | null {
  let bodySpan = child.bodySpan;
  if (!bodySpan) {
    return null;
  }
  let fallbackUsed = false;
  let bodySlice = source.slice(bodySpan.from, bodySpan.to);
  let nodeOffsetInBody = bodySlice.indexOf(node.raw);
  if (nodeOffsetInBody < 0 && child.bodyRaw.length > 0) {
    const searchStart = Math.max(0, bodySpan.from - 256);
    const searchEnd = Math.min(source.length, bodySpan.to + 256);
    const searchSlice = source.slice(searchStart, searchEnd);
    const bodyOffset = searchSlice.indexOf(child.bodyRaw);
    if (bodyOffset >= 0) {
      const fallbackBodyFrom = searchStart + bodyOffset;
      bodySpan = {
        from: fallbackBodyFrom,
        to: fallbackBodyFrom + child.bodyRaw.length
      };
      fallbackUsed = true;
      bodySlice = source.slice(bodySpan.from, bodySpan.to);
      nodeOffsetInBody = bodySlice.indexOf(node.raw);
    }
  }
  if (nodeOffsetInBody < 0) {
    return null;
  }
  const nodeFrom = bodySpan.from + nodeOffsetInBody;
  const nodeTo = nodeFrom + node.raw.length;
  const nodeSlice = source.slice(nodeFrom, nodeTo);
  const nodeKeywordMatch = /\bnode\b/u.exec(nodeSlice);
  const insertOffset = nodeKeywordMatch
    ? nodeFrom + nodeKeywordMatch.index + nodeKeywordMatch[0].length
    : nodeFrom;

  let optionsSpan: Span | undefined;
  let textSpan: Span | undefined;
  let cursor = insertOffset - nodeFrom;
  while (cursor < nodeSlice.length && /\s/u.test(nodeSlice[cursor] ?? "")) {
    cursor += 1;
  }
  if (nodeSlice[cursor] === "[") {
    const optionsBlock = readBalancedBlock(nodeSlice, cursor, "[", "]");
    if (optionsBlock) {
      optionsSpan = {
        from: nodeFrom + cursor,
        to: nodeFrom + optionsBlock.nextIndex
      };
      cursor = optionsBlock.nextIndex;
    }
  }
  while (cursor < nodeSlice.length && /\s/u.test(nodeSlice[cursor] ?? "")) {
    cursor += 1;
  }
  if (nodeSlice[cursor] === "{") {
    const textBlock = readBalancedBlock(nodeSlice, cursor, "{", "}");
    if (textBlock) {
      textSpan = {
        from: nodeFrom + cursor + 1,
        to: nodeFrom + textBlock.nextIndex - 1
      };
    }
  }

  return {
    ...(optionsSpan === undefined ? {} : { optionsSpan }),
    ...(textSpan === undefined ? {} : { textSpan }),
    insertOffset,
    fallbackUsed
  };
}

function makePgfplotsTarget(axis: AxisStatement, source: string, elementId: string): PropertyTarget | null {
  const description = parseAxisDescriptionId(elementId);
  if (elementId === axis.id || description?.axisId === axis.id) {
    return {
      id: elementId,
      kind: "pgfplots-axis",
      span: axis.span,
      ...(axis.options === undefined ? {} : { options: axis.options }),
      ...(axis.optionsSpan === undefined ? {} : { optionsSpan: axis.optionsSpan }),
      optionsFormat: "bracketed",
      insertOffset: axis.beginSpan.to,
      ownerSourceId: axis.id
    };
  }
  const plot = axis.body.find((item): item is AddPlotStatement => item.kind === "AddPlot" && item.id === elementId);
  if (!plot) {
    return null;
  }
  void source;
  return {
    id: plot.id,
    kind: "pgfplots-plot",
    span: plot.span,
    ...(plot.options === undefined ? {} : { options: plot.options }),
    ...(plot.optionsSpan === undefined ? {} : { optionsSpan: plot.optionsSpan }),
    // G2: `\addplot[opts]` drops the cycle list, so a plot without options gains `+[…]`.
    optionsFormat: plot.options || plot.increment ? "bracketed" : "plus-bracketed",
    insertOffset: plot.incrementSpan?.to ?? plot.commandSpan.to,
    ownerSourceId: axis.id
  };
}

function makeScopeTarget(statement: Extract<Statement, { kind: "Scope" }>, source: string): PropertyTarget {
  return {
    id: statement.id,
    kind: "style-source",
    span: statement.span,
    ...(statement.options === undefined ? {} : { options: statement.options }),
    ...(statement.options?.span === undefined ? {} : { optionsSpan: statement.options.span }),
    optionsFormat: "bracketed",
    insertOffset: resolveInsertOffset(source, statement.span, /\\begin\{scope\*?\}/)
  };
}

function makeNodeTarget(
  node: NodeItem,
  source: string,
  ownerSourceId: string,
  context: { statementCommand?: string; statementSpan?: Span } = {}
): PropertyTarget {
  const optionsSpan = node.optionsSpan ?? node.options?.span;
  return {
    id: node.id,
    kind: "node-item",
    span: node.span,
    ...(node.options === undefined ? {} : { options: node.options }),
    ...(optionsSpan === undefined ? {} : { optionsSpan }),
    insertOffset: resolveNodeInsertOffset(source, node, context),
    ownerSourceId
  };
}

function resolveNodeInsertOffset(
  source: string,
  node: NodeItem,
  context: { statementCommand?: string; statementSpan?: Span }
): number {
  if (
    (context.statementCommand === "node" || context.statementCommand === "matrix")
    && context.statementSpan
    && context.statementSpan.from <= node.span.from
    && node.span.to <= context.statementSpan.to
  ) {
    const statementInsertOffset = resolveInsertOffset(source, context.statementSpan, /\\?(?:node|matrix)\b/);
    if (statementInsertOffset !== context.statementSpan.from) {
      return statementInsertOffset;
    }
  }

  return resolveInsertOffset(source, node.span, /\bnode\b/);
}

function makeNodeAdornmentTarget(
  node: NodeItem,
  elementId: string,
  source: string,
  ownerSourceId: string
): PropertyTarget | null {
  const plan = extractNodeAdornmentPlan(node.options);
  if (plan.adornments.length === 0) {
    return null;
  }

  for (const [index, adornment] of plan.adornments.entries()) {

    const expectedId = makeNodeAdornmentTargetId(node.id, index, adornment.kind);
    if (expectedId !== elementId) {
      continue;
    }

    const options = stripAdornmentInternalStyleOptions(adornment.options);
    return {
      id: elementId,
      kind: "node-adornment",
      span: adornment.span,
      ...(options === undefined ? {} : { options }),
      optionsSpan: adornment.valueSpan,
      optionSpan: adornment.span,
      valueSpan: adornment.valueSpan,
      textSpan: adornment.textSpan,
      angleRaw: adornment.angleRaw,
      ...(adornment.angleSpan === undefined ? {} : { angleSpan: adornment.angleSpan }),
      distancePt: adornment.distancePt,
      defaultDistancePt: adornment.defaultDistancePt,
      distanceExplicit: adornment.distanceExplicit,
      pinEdgeRaw: adornment.pinEdgeRaw,
      insertOffset: adornment.valueSpan.to,
      ownerId: node.id,
      ownerSourceId,
      adornmentKind: adornment.kind,
      adornmentIndex: index
    };
  }

  return null;
}

function makePathKeywordTarget(item: Extract<PathItem, { kind: "PathKeyword" }>, items: PathItem[], index: number): PropertyTarget {
  const maybeOption = items[index + 1];
  const optionItem = maybeOption?.kind === "PathOption" ? maybeOption : null;
  const optionsSpan = optionItem?.span;
  return {
    id: item.id,
    kind: "path-keyword",
    span: item.span,
    ...(optionItem?.options === undefined ? {} : { options: optionItem.options }),
    ...(optionsSpan === undefined ? {} : { optionsSpan }),
    insertOffset: item.span.to
  };
}

function makeToLikeOperationTarget(
  kind: Exclude<PropertyTargetKind, "path-statement" | "path-keyword" | "node-item">,
  id: string,
  span: Span,
  options: OptionListAst | undefined,
  optionsSpan: Span | undefined,
  keywordRegex: RegExp,
  source: string
): PropertyTarget {
  const resolvedOptionsSpan = optionsSpan ?? options?.span;
  return {
    id,
    kind,
    span,
    ...(options === undefined ? {} : { options }),
    ...(resolvedOptionsSpan === undefined ? {} : { optionsSpan: resolvedOptionsSpan }),
    insertOffset: resolveInsertOffset(source, span, keywordRegex)
  };
}

function resolveInsertOffset(source: string, span: Span, tokenRegex: RegExp): number {
  const slice = source.slice(span.from, span.to);
  const match = tokenRegex.exec(slice);
  if (match?.index == null) {
    return span.from;
  }
  return span.from + match.index + match[0].length;
}

function resolveFigureInsertOffset(source: string, span: Span): number | null {
  const figureEnvOffset = resolveInsertOffset(source, span, /\\begin\{(?:tikzpicture\*?|tikzlayer)\}/);
  if (figureEnvOffset !== span.from) {
    return figureEnvOffset;
  }

  const inlineOffset = resolveInsertOffset(source, span, /\\tikz\b/);
  if (inlineOffset !== span.from) {
    return inlineOffset;
  }

  return null;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
