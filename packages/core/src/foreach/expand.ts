import {
  addLegendEntryId,
  addLegendImageId,
  addPlotId,
  axisScopeBeginId,
  axisStatementId,
  groupPlotStatementId,
  legendStatementId,
  pgfplotsExtraId,
  pgfplotsLibraryStatementId,
  pgfLayerStatementId,
  pgfplotsSetStatementId,
  colorletStatementId,
  defineColorStatementId,
  childForeachClauseId,
  childOperationItemId,
  coordinateItemId,
  coordinateOperationItemId,
  decorateOperationItemId,
  edgeOperationItemId,
  edgeFromParentOperationItemId,
  foreachStatementId,
  letOperationItemId,
  macroAliasStatementId,
  macroCommandDefinitionStatementId,
  macroDefinitionStatementId,
  overlayDeclarationStatementId,
  overlayGroupStatementId,
  pgfMathStatementId,
  pgfkeysStatementId,
  nodeForeachClauseId,
  nodeItemId,
  pathCommentItemId,
  pathForeachItemId,
  pathKeywordItemId,
  pathOptionItemId,
  picForeachClauseId,
  picOperationItemId,
  plotOperationItemId,
  pathStatementId,
  scopeStatementId,
  tikzLibraryStatementId,
  tikzSetStatementId,
  tikzStyleStatementId,
  svgOperationItemId,
  toOperationItemId,
  unknownPathItemId,
  unknownStatementId
} from "../ast/ids.js";
import { axisBodyStatements, groupPlotStatements, isAxisCommand, nestedStatements } from "../ast/walk.js";
import type {
  AxisBodyItem,
  AxisStatement,
  GroupPlotStatement,
  ChildForeachClause,
  ChildOperationItem,
  ForeachStatement,
  NodeForeachClause,
  NodeItem,
  PathForeachItem,
  PathItem,
  PathStatement,
  PicForeachClause,
  PicOperationItem,
  ScopeStatement,
  Span,
  Statement,
  TikzFigure,
  UnknownStatement
} from "../ast/types.js";
import {
  collectMacroAlias,
  collectMacroBindings,
  collectMacroCommandDefinition,
  collectMacroDefinition,
  expandMacroBindings,
} from "../macros/index.js";
import type {
  MacroBinding,
  MacroOriginFrame as MacroOriginFrameType,
} from "../macros/types.js";
import { buildForeachIterations, expandForeachMacroList } from "./options.js";
import {
  parsePathItemsFromFragmentWithSyntheticMapping,
  parseAxisBodyFromBodyWithMapping,
  parseStatementsFromBody,
  parseStatementsFromBodyWithMapping,
  type ForeachStatementBodyParseResult,
  type PathFragmentParseResult
} from "./snippet-parse.js";
import { expandTexConditionals } from "../conditionals/expand.js";
import { substituteForeachBindingsWithMap } from "./substitute.js";
import { readTexControlSequence, skipTexWhitespaceAndComments } from "../parser/tex-lexical.js";
import { ForeachSnippetParseCache } from "./snippet-parse-cache.js";
import type {
  ExpansionSourceMap,
  ForeachExpansionDiagnostic,
  ForeachExpansionResult,
  ForeachOriginFrame,
  ForeachStatementAttribution
} from "./types.js";

type ExpandContext = {
  maxForeachExpansions: number;
  expansionCount: number;
  macroExpansionCount: number;
  maxMacroStatementExpansions: number;
  diagnostics: ForeachExpansionDiagnostic[];
  statementAttribution: WeakMap<Statement, ForeachStatementAttribution>;
  statementSourceMaps: WeakMap<Statement, ExpansionSourceMap>;
  pathItemForeachStack: WeakMap<PathItem, ForeachOriginFrame[]>;
  pathItemSourceMaps: WeakMap<PathItem, ExpansionSourceMap>;
  statementMacroAttribution: WeakMap<Statement, MacroOriginFrameType[]>;
  macroBindings: Map<string, MacroBinding>;
  breakforeachWarned: Set<string>;
  templateLocalIdByExpandedId: Map<string, string>;
};

type TemplateSource = {
  sourceId: string;
  sourceSpan: { from: number; to: number };
};

type ClauseForeach = ChildForeachClause | NodeForeachClause | PicForeachClause;

type ClauseVariant = {
  bindings: Record<string, string>;
  stack: ForeachOriginFrame[];
};

type FragmentParseResult = {
  hasParseError: boolean;
};

type ExpandedSubstitutedFragment<T extends FragmentParseResult> = {
  parsed: T;
  mapSpan: (span: Span) => Span | null;
};

export function expandForeachFigure(
  figure: TikzFigure,
  _source: string,
  maxForeachExpansions = 10_000
): ForeachExpansionResult {
  const macroBindings = collectMacroBindings(figure.body);

  const context: ExpandContext = {
    maxForeachExpansions,
    expansionCount: 0,
    macroExpansionCount: 0,
    maxMacroStatementExpansions: 1_000,
    diagnostics: [],
    statementAttribution: new WeakMap<Statement, ForeachStatementAttribution>(),
    statementSourceMaps: new WeakMap<Statement, ExpansionSourceMap>(),
    pathItemForeachStack: new WeakMap<PathItem, ForeachOriginFrame[]>(),
    pathItemSourceMaps: new WeakMap<PathItem, ExpansionSourceMap>(),
    statementMacroAttribution: new WeakMap<Statement, MacroOriginFrameType[]>(),
    macroBindings,
    breakforeachWarned: new Set<string>(),
    templateLocalIdByExpandedId: new Map<string, string>()
  };

  const expandedBody = expandStatements(figure.body, [], {}, context);
  reindexStatements(expandedBody, context.statementAttribution, context.templateLocalIdByExpandedId);

  return {
    figureBody: expandedBody,
    diagnostics: context.diagnostics,
    statementAttribution: context.statementAttribution,
    statementSourceMaps: context.statementSourceMaps,
    pathItemForeachStack: context.pathItemForeachStack,
    pathItemSourceMaps: context.pathItemSourceMaps,
    statementMacroAttribution: context.statementMacroAttribution,
    templateLocalIdByExpandedId: context.templateLocalIdByExpandedId
  };
}

function expandStatements(
  statements: Statement[],
  stack: ForeachOriginFrame[],
  inheritedBindings: Record<string, string>,
  context: ExpandContext,
  templateSource?: TemplateSource
): Statement[] {
  const expanded: Statement[] = [];
  for (const statement of statements) {
    expanded.push(...expandStatement(statement, stack, inheritedBindings, context, templateSource));
  }
  return expanded;
}

function expandStatement(
  statement: Statement,
  stack: ForeachOriginFrame[],
  inheritedBindings: Record<string, string>,
  context: ExpandContext,
  templateSource: TemplateSource | undefined
): Statement[] {
  if (statement.kind === "Foreach") {
    return expandForeachStatement(statement, stack, inheritedBindings, context);
  }

  if (statement.kind === "MacroDefinition") {
    collectMacroDefinition(statement, context.macroBindings);
    maybeRecordStatementAttribution(statement, stack, context, templateSource);
    return [statement];
  }

  if (statement.kind === "MacroCommandDefinition") {
    collectMacroCommandDefinition(statement, context.macroBindings);
    maybeRecordStatementAttribution(statement, stack, context, templateSource);
    return [statement];
  }

  if (statement.kind === "MacroAlias") {
    collectMacroAlias(statement, context.macroBindings);
    maybeRecordStatementAttribution(statement, stack, context, templateSource);
    return [statement];
  }

  if (statement.kind === "Scope") {
    const scope = statement;
    const expandedBody = expandStatements(
      scope.body,
      stack,
      inheritedBindings,
      context,
      templateSource
    );
    const expandedScope: ScopeStatement = {
      ...scope,
      body: expandedBody
    };
    maybeRecordStatementAttribution(expandedScope, stack, context, templateSource);
    return [expandedScope];
  }

  // An axis's TikZ statements expand as a scope's do; its axis commands
  // (`\addplot`, legends) stay as written for the axis evaluator.
  if (statement.kind === "Axis") {
    const expandedAxis: AxisStatement = {
      ...statement,
      body: statement.body.flatMap((item): AxisBodyItem[] => isAxisCommand(item)
        ? [item]
        : item.kind === "Foreach"
          ? expandAxisForeachStatement(item, stack, inheritedBindings, context)
          : expandStatements([item], stack, inheritedBindings, context, templateSource))
    };
    maybeRecordStatementAttribution(expandedAxis, stack, context, templateSource);
    return [expandedAxis];
  }

  // A group plot's cells are axes: each expands as an axis does (behaviour AD).
  if (statement.kind === "GroupPlot") {
    const expandedGroup: GroupPlotStatement = {
      ...statement,
      preamble: statement.preamble.flatMap((item): AxisBodyItem[] => isAxisCommand(item) ? [item] : expandStatements([item], stack, inheritedBindings, context, templateSource)),
      cells: statement.cells.map((cell) => expandStatements([cell], stack, inheritedBindings, context, templateSource).find((entry): entry is AxisStatement => entry.kind === "Axis") ?? cell)
    };
    maybeRecordStatementAttribution(expandedGroup, stack, context, templateSource);
    return [expandedGroup];
  }

  if (statement.kind === "Path") {
    const expandedPath = expandPathStatement(statement, stack, inheritedBindings, context);
    maybeRecordStatementAttribution(expandedPath, stack, context, templateSource);
    return [expandedPath];
  }

  // An environment is skipped whole: a macro call is a statement on its own.
  if (statement.kind === "UnknownStatement" && !statement.environment) {
    const macroExpanded = tryExpandMacroStatement(statement, stack, context, templateSource);
    if (macroExpanded != null) {
      return macroExpanded;
    }
  }

  maybeRecordStatementAttribution(statement, stack, context, templateSource);
  return [statement];
}

function expandForeachStatement(
  statement: ForeachStatement,
  stack: ForeachOriginFrame[],
  inheritedBindings: Record<string, string>,
  context: ExpandContext
): Statement[] {
  const variablesRaw = statement.variablesRaw?.trim() ?? "";
  const listRaw = statement.listRaw?.trim() ?? "";
  if (variablesRaw.length === 0 || listRaw.length === 0) {
    context.diagnostics.push({
      severity: "warning",
      code: "invalid-foreach-header",
      message: "Could not parse foreach loop header.",
      span: statement.span
    });
    return [];
  }

  const { iterations, diagnostics } = buildForeachIterations({
    variablesRaw,
    listRaw: expandForeachMacroList(listRaw, context.macroBindings),
    options: statement.options,
    baseBindings: inheritedBindings,
    loopSpan: statement.span
  });
  context.diagnostics.push(...diagnostics);
  maybeWarnUnsupportedBreakforeach(statement.id, statement.bodyRaw, statement.span, context);
  if (iterations.length === 0) {
    return [];
  }

  const expanded: Statement[] = [];
  for (const iteration of iterations) {
    if (!consumeExpansionBudget(context, statement.span)) {
      break;
    }

    const combinedBindings = {
      ...inheritedBindings,
      ...iteration.bindings
    };
    const frame: ForeachOriginFrame = {
      loopId: statement.id,
      loopSpan: statement.span,
      iterationIndex: iteration.index,
      bindings: { ...iteration.bindings }
    };
    const nextStack = [...stack, frame];

    const fragment = expandSubstitutedFragment(
      statement.bodyRaw,
      combinedBindings,
      context,
      parseLoopStatementBody,
      { retryWithoutMacroExpansionOnParseError: true }
    );
    const parsedBody = fragment.parsed;
    if (parsedBody.hasParseError) {
      context.diagnostics.push({
        severity: "warning",
        code: "foreach-body-parse-error",
        message: "Could not parse expanded foreach body.",
        span: statement.span
      });
    }

    const expandedIteration = expandStatements(
      parsedBody.parseResult.figure.body,
      nextStack,
      combinedBindings,
      context,
      { sourceId: statement.id, sourceSpan: statement.span }
    );
    recordStatementSourceMaps(expandedIteration, {
      sourceId: statement.id,
      sourceSpan: statement.span,
      sourceKind: "foreach",
      mapSpan: (span) => {
        const generatedSpan = parsedBody.sourceMapper.mapSpan(span);
        if (!generatedSpan) {
          return null;
        }
        return statement.bodySpan
          ? offsetSpan(fragment.mapSpan(generatedSpan), statement.bodySpan.from)
          : null;
      }
    }, context);
    expanded.push(...expandedIteration);
  }

  return expanded;
}

/** The loop variable `\pgfplotsinvokeforeach` bodies are expanded with (their `#1`). */
const INVOKE_VARIABLE = "\\pgfplotsinvokeforeachelement";

/**
 * A loop inside a pgfplots axis (`\foreach`, `\pgfplotsforeachungrouped`,
 * `\pgfplotsinvokeforeach`): each iteration's body is read as axis body
 * items, so `\addplot` in it is a plot of the axis (cycle list position
 * included). Measured in experiment E16 (behaviour V0): with `\foreach` and
 * `\pgfplotsforeachungrouped`, a plot's input (expression, coordinates,
 * table) sees the iteration's value, but its options and any TikZ statement
 * are evaluated after the loop, where TeX stops with an undefined control
 * sequence; `\pgfplotsinvokeforeach` substitutes `#1` everywhere.
 */
function expandAxisForeachStatement(
  statement: ForeachStatement,
  stack: ForeachOriginFrame[],
  inheritedBindings: Record<string, string>,
  context: ExpandContext
): AxisBodyItem[] {
  const invoke = statement.pgfplots === "invoke";
  const variablesRaw = invoke ? INVOKE_VARIABLE : statement.variablesRaw?.trim() ?? "";
  const listRaw = statement.listRaw?.trim() ?? "";
  if (variablesRaw.length === 0 || listRaw.length === 0) {
    context.diagnostics.push({ severity: "warning", code: "invalid-foreach-header", message: "Could not parse foreach loop header.", span: statement.span });
    return [];
  }
  const { iterations, diagnostics } = buildForeachIterations({
    variablesRaw,
    listRaw: expandForeachMacroList(listRaw, context.macroBindings),
    options: statement.options,
    baseBindings: inheritedBindings,
    loopSpan: statement.span
  });
  context.diagnostics.push(...diagnostics);
  const variables = invoke ? [] : (statement.variablesRaw ?? "").split("/").map((name) => name.trim()).filter((name) => /^\\[A-Za-z@]+$/u.test(name));
  const late = (raw: string): boolean => variables.some((name) => new RegExp(`${name.replace(/\\/gu, "\\\\")}(?![A-Za-z@])`, "u").test(raw));
  let warnedLate = false;
  const warnLate = (): void => {
    if (warnedLate) return;
    warnedLate = true;
    context.diagnostics.push({
      severity: "warning",
      code: "pgfplots-foreach-late-variable",
      message: "Inside an axis, pgfplots evaluates plot options and TikZ statements after the loop has ended, so TeX stops here with an undefined control sequence. Use `\\pgfplotsinvokeforeach{list}{… #1 …}` instead; the editor draws each iteration.",
      span: statement.span
    });
  };
  const expanded: AxisBodyItem[] = [];
  for (const iteration of iterations) {
    if (!consumeExpansionBudget(context, statement.span)) break;
    const combinedBindings = { ...inheritedBindings, ...iteration.bindings };
    const frame: ForeachOriginFrame = { loopId: statement.id, loopSpan: statement.span, iterationIndex: iteration.index, bindings: { ...iteration.bindings } };
    const nextStack = [...stack, frame];
    const value = iteration.bindings[INVOKE_VARIABLE] ?? "";
    const template = invoke ? statement.bodyRaw.split("#1").join(value) : statement.bodyRaw;
    const fragment = expandSubstitutedFragment(template, invoke ? inheritedBindings : combinedBindings, context, parseAxisLoopBody, { retryWithoutMacroExpansionOnParseError: true });
    const parsed = fragment.parsed;
    if (parsed.hasParseError) {
      context.diagnostics.push({ severity: "warning", code: "foreach-body-parse-error", message: "Could not parse expanded foreach body.", span: statement.span });
    }
    if (!invoke && late(statement.bodyRaw)) {
      // Plot inputs see the value; options and TikZ statements would not (TeX error).
      const template = parseAxisLoopBody(statement.bodyRaw, { from: 0, to: statement.bodyRaw.length });
      if (template.items.some((item) => (item.kind === "AddPlot" ? late([item.options?.raw ?? "", ...(item.extraOptions ?? []).map((extra) => extra.options.raw)].join("")) : !isAxisCommand(item) && late(sliceSpan(statement.bodyRaw, template.sourceMapper.mapSpan(item.span)))))) warnLate();
    }
    const items = parsed.items.flatMap((item): AxisBodyItem[] => isAxisCommand(item)
      ? [item]
      : item.kind === "Foreach"
        ? expandAxisForeachStatement(item, nextStack, combinedBindings, context)
        : expandStatements([item], nextStack, combinedBindings, context, { sourceId: statement.id, sourceSpan: statement.span }));
    recordStatementSourceMaps(items.filter((item): item is Statement => !isAxisCommand(item)), {
      sourceId: statement.id,
      sourceSpan: statement.span,
      sourceKind: "foreach",
      mapSpan: (span) => {
        if (invoke) return null;
        const generatedSpan = parsed.sourceMapper.mapSpan(span);
        if (!generatedSpan) return null;
        return statement.bodySpan ? offsetSpan(fragment.mapSpan(generatedSpan), statement.bodySpan.from) : null;
      }
    }, context);
    expanded.push(...items);
  }
  return expanded;
}

function sliceSpan(text: string, span: Span | null): string {
  return span ? text.slice(span.from, span.to) : "";
}

function parseAxisLoopBody(raw: string, span: Span): ReturnType<typeof parseAxisBodyFromBodyWithMapping> {
  const parsed = parseAxisBodyFromBodyWithMapping(raw, span);
  return { ...parsed, items: structuredClone(parsed.items) };
}

function expandPathStatement(
  statement: PathStatement,
  stack: ForeachOriginFrame[],
  inheritedBindings: Record<string, string>,
  context: ExpandContext
): PathStatement {
  const expandedItems = expandPathItems(statement.items, stack, inheritedBindings, context);
  return {
    ...statement,
    items: expandedItems
  };
}

function recordStatementSourceMaps(
  statements: Statement[],
  sourceMap: ExpansionSourceMap,
  context: ExpandContext
): void {
  for (const statement of statements) {
    const existing = context.statementSourceMaps.get(statement);
    context.statementSourceMaps.set(statement, existing ? composeExpansionSourceMaps(existing, sourceMap) : sourceMap);
    if (statement.kind === "Scope") {
      recordStatementSourceMaps(statement.body, sourceMap, context);
    } else if (statement.kind === "Axis") {
      recordStatementSourceMaps(axisBodyStatements(statement), sourceMap, context);
    } else if (statement.kind === "GroupPlot") {
      recordStatementSourceMaps(groupPlotStatements(statement), sourceMap, context);
    }
  }
}

function recordPathItemSourceMaps(
  items: PathItem[],
  sourceMap: ExpansionSourceMap,
  context: ExpandContext
): void {
  for (const item of items) {
    const existing = context.pathItemSourceMaps.get(item);
    context.pathItemSourceMaps.set(item, existing ? composeExpansionSourceMaps(existing, sourceMap) : sourceMap);
    if (item.kind === "ChildOperation") {
      recordPathItemSourceMaps(item.body, sourceMap, context);
    }
  }
}

function composeExpansionSourceMaps(inner: ExpansionSourceMap, outer: ExpansionSourceMap): ExpansionSourceMap {
  return {
    sourceId: outer.sourceId,
    sourceSpan: outer.sourceSpan,
    sourceKind: inner.sourceKind,
    mapSpan: (span) => {
      const innerMapped = inner.mapSpan(span);
      return innerMapped ? outer.mapSpan(innerMapped) : null;
    }
  };
}

type TemplateSourceMapper = {
  mapSpan: (span: { from: number; to: number }) => { from: number; to: number } | null;
};

function mapSubstitutedFragmentSpan(
  span: { from: number; to: number },
  mapSubstitutionSpan: (span: { from: number; to: number }) => { from: number; to: number } | null,
  templateMapper: TemplateSourceMapper
): { from: number; to: number } | null {
  const templateSpan = mapSubstitutionSpan(span);
  return templateSpan ? templateMapper.mapSpan(templateSpan) : null;
}

function createContiguousTemplateMapper(sourceSpan: { from: number; to: number } | null): TemplateSourceMapper {
  return {
    mapSpan: (span) => sourceSpan ? offsetSpan(span, sourceSpan.from) : null
  };
}

function createTemplateMapper(item: NodeItem | ChildOperationItem | PicOperationItem): TemplateSourceMapper {
  const clauses = item.foreachClauses ?? [];
  if (clauses.length === 0) {
    return createContiguousTemplateMapper(item.span);
  }

  const lastClauseEnd = clauses.reduce((max, clause) => Math.max(max, clause.span.to), clauses[0]?.span.to ?? item.span.from);
  const suffixLength = item.span.to - lastClauseEnd;
  const prefixLength = item.templateRaw.length - suffixLength;
  const prefixSourceSpan = { from: item.span.from, to: item.span.from + prefixLength };
  const suffixSourceSpan = { from: lastClauseEnd, to: item.span.to };

  return {
    mapSpan: (span) => {
      if (span.to <= prefixLength) {
        return {
          from: prefixSourceSpan.from + span.from,
          to: prefixSourceSpan.from + span.to
        };
      }
      if (span.from >= prefixLength) {
        return {
          from: suffixSourceSpan.from + (span.from - prefixLength),
          to: suffixSourceSpan.from + (span.to - prefixLength)
        };
      }
      return {
        from: prefixSourceSpan.from + span.from,
        to: suffixSourceSpan.from + (span.to - prefixLength)
      };
    }
  };
}

function resolvePathForeachBodySpan(item: PathForeachItem): { from: number; to: number } | null {
  if (item.bodyRaw.length === 0) {
    return null;
  }
  const bodyOffset = item.raw.lastIndexOf(item.bodyRaw);
  if (bodyOffset < 0) {
    return null;
  }
  return {
    from: item.span.from + bodyOffset,
    to: item.span.from + bodyOffset + item.bodyRaw.length
  };
}

function offsetSpan(span: { from: number; to: number } | null, offset: number): { from: number; to: number } | null {
  return span ? { from: span.from + offset, to: span.to + offset } : null;
}

/**
 * Each evaluation expands every loop again, parsing its body once per
 * iteration, almost always from text an earlier evaluation parsed already.
 * Keep recent parses and hand out copies: expansion renumbers statement ids
 * in place and keys its maps by node identity, so no two uses may share nodes.
 */
const FRAGMENT_PARSE_CACHE_LIMIT = 4096;
const FRAGMENT_PARSE_CACHE_BYTES = 16 * 1024 * 1024;
const statementBodyParses = new ForeachSnippetParseCache<ForeachStatementBodyParseResult>(FRAGMENT_PARSE_CACHE_LIMIT, FRAGMENT_PARSE_CACHE_BYTES);
const pathFragmentParses = new ForeachSnippetParseCache<PathFragmentParseResult>(FRAGMENT_PARSE_CACHE_LIMIT, FRAGMENT_PARSE_CACHE_BYTES);

function parseLoopStatementBody(raw: string, span: Span): ForeachStatementBodyParseResult {
  const parsed = statementBodyParses.getOrParse(raw, span, () => parseStatementsFromBodyWithMapping(raw, span));
  const figure = parsed.parseResult.figure;
  return { ...parsed, parseResult: { ...parsed.parseResult, figure: { ...figure, body: structuredClone(figure.body) } } };
}

function parseLoopPathFragment(raw: string, span: Span): PathFragmentParseResult {
  const parsed = pathFragmentParses.getOrParse(raw, span, () => parsePathItemsFromFragmentWithSyntheticMapping(raw, span));
  return { ...parsed, value: structuredClone(parsed.value) };
}

function expandSubstitutedFragment<T extends FragmentParseResult>(
  templateRaw: string,
  bindings: Record<string, string>,
  context: ExpandContext,
  parse: (raw: string, span: Span) => T,
  options: { retryWithoutMacroExpansionOnParseError?: boolean } = {}
): ExpandedSubstitutedFragment<T> {
  const substituted = substituteForeachBindingsWithMap(templateRaw, bindings);
  const macroExpandedRaw = context.macroBindings.size === 0
    ? substituted.output
    : expandMacroBindings(substituted.output, context.macroBindings);
  const expandedRaw = expandTexConditionals(macroExpandedRaw);
  let selectedRaw = expandedRaw;
  let parsed = parse(expandedRaw, { from: 0, to: expandedRaw.length });

  if (
    options.retryWithoutMacroExpansionOnParseError === true
    && parsed.hasParseError
    && macroExpandedRaw !== substituted.output
  ) {
    const fallbackRaw = expandTexConditionals(substituted.output);
    if (fallbackRaw !== expandedRaw) {
      const fallbackParsed = parse(fallbackRaw, { from: 0, to: fallbackRaw.length });
      if (!fallbackParsed.hasParseError) {
        selectedRaw = fallbackRaw;
        parsed = fallbackParsed;
      }
    }
  }

  return {
    parsed,
    mapSpan: selectedRaw === substituted.output
      ? substituted.mapSpan
      : () => null
  };
}

function expandPathItems(
  items: PathItem[],
  stack: ForeachOriginFrame[],
  inheritedBindings: Record<string, string>,
  context: ExpandContext
): PathItem[] {
  const expanded: PathItem[] = [];

  for (const item of items) {
    if (item.kind === "PathForeach") {
      const variablesRaw = item.variablesRaw?.trim() ?? "";
      const listRaw = item.listRaw?.trim() ?? "";
      if (variablesRaw.length === 0 || listRaw.length === 0) {
        context.diagnostics.push({
          severity: "warning",
          code: "invalid-foreach-header",
          message: "Could not parse path foreach loop header.",
          span: item.span
        });
        continue;
      }

      const { iterations, diagnostics } = buildForeachIterations({
        variablesRaw,
        listRaw: expandForeachMacroList(listRaw, context.macroBindings),
        options: item.options,
        baseBindings: inheritedBindings,
        loopSpan: item.span
      });
      context.diagnostics.push(...diagnostics);
      maybeWarnUnsupportedBreakforeach(item.id, item.bodyRaw, item.span, context);
      for (const iteration of iterations) {
        if (!consumeExpansionBudget(context, item.span)) {
          break;
        }

        const combinedBindings = {
          ...inheritedBindings,
          ...iteration.bindings
        };
        const frame: ForeachOriginFrame = {
          loopId: item.id,
          loopSpan: item.span,
          iterationIndex: iteration.index,
          bindings: { ...iteration.bindings }
        };
        const nextStack = [...stack, frame];
        const fragment = expandSubstitutedFragment(
          item.bodyRaw,
          combinedBindings,
          context,
          parseLoopPathFragment
        );
        const parsedItems = fragment.parsed;
        if (parsedItems.hasParseError) {
          context.diagnostics.push({
            severity: "warning",
            code: "foreach-body-parse-error",
            message: "Could not parse expanded path foreach body.",
            span: item.span
          });
        }

        const expandedItems = expandPathItems(parsedItems.value, nextStack, combinedBindings, context);
        recordPathItemSourceMaps(expandedItems, {
          sourceId: item.id,
          sourceSpan: item.span,
          sourceKind: "foreach",
          mapSpan: (span) => {
            const generatedSpan = parsedItems.sourceMapper.mapSpan(span);
            if (!generatedSpan) {
              return null;
            }
            return mapSubstitutedFragmentSpan(
              generatedSpan,
              fragment.mapSpan,
              createContiguousTemplateMapper(resolvePathForeachBodySpan(item))
            );
          }
        }, context);
        for (const expandedItem of expandedItems) {
          markPathItemForeachStack(expandedItem, nextStack, context);
        }
        expanded.push(...expandedItems);
      }

      continue;
    }

    if (item.kind === "ChildOperation") {
      const expandedChildren = expandChildOperationItem(item, stack, inheritedBindings, context);
      expanded.push(...expandedChildren);
      continue;
    }

    if (item.kind === "Node" && (item).foreachClauses && (item).foreachClauses.length > 0) {
      const expandedNodes = expandNodeForeachItem(item, stack, inheritedBindings, context);
      expanded.push(...expandedNodes);
      continue;
    }

    if (item.kind === "PicOperation" && item.foreachClauses && item.foreachClauses.length > 0) {
      const expandedPics = expandPicForeachItem(item, stack, inheritedBindings, context);
      expanded.push(...expandedPics);
      continue;
    }

    if (stack.length > 0) {
      markPathItemForeachStack(item, stack, context);
    }
    expanded.push(item);
  }

  return expanded;
}

function buildClauseVariants(args: {
  clauses: readonly ClauseForeach[];
  stack: ForeachOriginFrame[];
  inheritedBindings: Record<string, string>;
  context: ExpandContext;
  diagnosticSubject: "child" | "node" | "pic";
  breakforeachBodyRaw?: string;
}): ClauseVariant[] {
  const {
    clauses,
    stack,
    inheritedBindings,
    context,
    diagnosticSubject,
    breakforeachBodyRaw
  } = args;
  let variants: ClauseVariant[] = [
    { bindings: { ...inheritedBindings }, stack: [...stack] }
  ];

  for (const clause of clauses) {
    const nextVariants: ClauseVariant[] = [];
    for (const variant of variants) {
      const variablesRaw = clause.variablesRaw?.trim() ?? "";
      const listRaw = clause.listRaw?.trim() ?? "";
      if (variablesRaw.length === 0 || listRaw.length === 0) {
        context.diagnostics.push({
          severity: "warning",
          code: "invalid-foreach-header",
          message: `Could not parse ${diagnosticSubject} foreach loop header.`,
          span: clause.span
        });
        continue;
      }

      const { iterations, diagnostics } = buildForeachIterations({
        variablesRaw,
        listRaw: expandForeachMacroList(listRaw, context.macroBindings),
        options: clause.options,
        baseBindings: variant.bindings,
        loopSpan: clause.span
      });
      context.diagnostics.push(...diagnostics);
      if (breakforeachBodyRaw !== undefined) {
        maybeWarnUnsupportedBreakforeach(
          clause.id,
          breakforeachBodyRaw,
          clause.span,
          context
        );
      }

      for (const iteration of iterations) {
        if (!consumeExpansionBudget(context, clause.span)) {
          break;
        }

        const combinedBindings = {
          ...variant.bindings,
          ...iteration.bindings
        };
        const frame: ForeachOriginFrame = {
          loopId: clause.id,
          loopSpan: clause.span,
          iterationIndex: iteration.index,
          bindings: { ...iteration.bindings }
        };
        nextVariants.push({
          bindings: combinedBindings,
          stack: [...variant.stack, frame]
        });
      }
    }
    variants = nextVariants;
  }

  return variants;
}

function expandChildOperationItem(
  item: ChildOperationItem,
  stack: ForeachOriginFrame[],
  inheritedBindings: Record<string, string>,
  context: ExpandContext
): PathItem[] {
  const clauses = item.foreachClauses ?? [];

  if (clauses.length === 0) {
    const expandedBody = expandPathItems(item.body, stack, inheritedBindings, context);
    const expandedChild: ChildOperationItem = {
      ...item,
      body: expandedBody
    };
    if (stack.length > 0) {
      markPathItemForeachStack(expandedChild, stack, context);
    }
    return [expandedChild];
  }

  const variants = buildClauseVariants({
    clauses,
    stack,
    inheritedBindings,
    context,
    diagnosticSubject: "child",
    breakforeachBodyRaw: item.bodyRaw
  });

  const expanded: PathItem[] = [];
  for (const variant of variants) {
    const fragment = expandSubstitutedFragment(
      item.templateRaw,
      variant.bindings,
      context,
      parseLoopPathFragment
    );
    const parsed = fragment.parsed;
    if (parsed.hasParseError) {
      context.diagnostics.push({
        severity: "warning",
        code: "foreach-body-parse-error",
        message: "Could not parse expanded child foreach body.",
        span: item.span
      });
    }

    const expandedChildren = parsed.value.filter((entry): entry is ChildOperationItem => entry.kind === "ChildOperation");
    if (expandedChildren.length === 0) {
      continue;
    }

    for (const expandedChildItem of expandedChildren) {
      const expandedBody = expandPathItems(expandedChildItem.body, variant.stack, variant.bindings, context);
      const expandedChild: ChildOperationItem = {
        ...expandedChildItem,
        body: expandedBody
      };
      const sourceMap: ExpansionSourceMap = {
        sourceId: item.id,
        sourceSpan: item.span,
        sourceKind: "foreach",
        mapSpan: (span) => {
          const generatedSpan = parsed.sourceMapper.mapSpan(span);
          if (!generatedSpan) {
            return null;
          }
          return mapSubstitutedFragmentSpan(
            generatedSpan,
            fragment.mapSpan,
            createTemplateMapper(item)
          );
        }
      };
      recordPathItemSourceMaps([expandedChild], sourceMap, context);
      markPathItemForeachStack(expandedChild, variant.stack, context);
      expanded.push(expandedChild);
    }
  }

  return expanded;
}

function maybeWarnUnsupportedBreakforeach(
  loopId: string,
  bodyRaw: string,
  span: { from: number; to: number },
  context: ExpandContext
): void {
  if (context.breakforeachWarned.has(loopId)) {
    return;
  }
  if (!/\\breakforeach\b/.test(bodyRaw)) {
    return;
  }
  context.breakforeachWarned.add(loopId);
  context.diagnostics.push({
    severity: "warning",
    code: "unsupported-breakforeach",
    message: "\\breakforeach is not supported yet.",
    span
  });
}

function expandNodeForeachItem(
  item: NodeItem,
  stack: ForeachOriginFrame[],
  inheritedBindings: Record<string, string>,
  context: ExpandContext
): PathItem[] {
  const clauses = item.foreachClauses ?? [];
  if (clauses.length === 0) {
    if (stack.length > 0) {
      markPathItemForeachStack(item, stack, context);
    }
    return [item];
  }

  const variants = buildClauseVariants({
    clauses,
    stack,
    inheritedBindings,
    context,
    diagnosticSubject: "node"
  });

  const expanded: PathItem[] = [];
  for (const variant of variants) {
    const fragment = expandSubstitutedFragment(
      item.templateRaw,
      variant.bindings,
      context,
      parseLoopPathFragment
    );
    const parsed = fragment.parsed;
    if (parsed.hasParseError) {
      context.diagnostics.push({
        severity: "warning",
        code: "foreach-body-parse-error",
        message: "Could not parse expanded node foreach body.",
        span: item.span
      });
    }

    const expandedItems = expandPathItems(parsed.value, variant.stack, variant.bindings, context);
    recordPathItemSourceMaps(expandedItems, {
      sourceId: item.id,
      sourceSpan: item.span,
      sourceKind: "foreach",
      mapSpan: (span) => {
        const generatedSpan = parsed.sourceMapper.mapSpan(span);
        if (!generatedSpan) {
          return null;
        }
        return mapSubstitutedFragmentSpan(
          generatedSpan,
          fragment.mapSpan,
          createTemplateMapper(item)
        );
      }
    }, context);
    for (const expandedItem of expandedItems) {
      markPathItemForeachStack(expandedItem, variant.stack, context);
    }
    expanded.push(...expandedItems);
  }

  return expanded;
}

function expandPicForeachItem(
  item: PicOperationItem,
  stack: ForeachOriginFrame[],
  inheritedBindings: Record<string, string>,
  context: ExpandContext
): PathItem[] {
  const clauses = item.foreachClauses ?? [];
  if (clauses.length === 0) {
    if (stack.length > 0) {
      markPathItemForeachStack(item, stack, context);
    }
    return [item];
  }

  const variants = buildClauseVariants({
    clauses,
    stack,
    inheritedBindings,
    context,
    diagnosticSubject: "pic"
  });

  const expanded: PathItem[] = [];
  for (const variant of variants) {
    const template = normalizePicForeachTemplateRaw(item.templateRaw);
    const fragment = expandSubstitutedFragment(
      template.raw,
      variant.bindings,
      context,
      parseLoopPathFragment
    );
    const parsed = fragment.parsed;
    if (parsed.hasParseError) {
      context.diagnostics.push({
        severity: "warning",
        code: "foreach-body-parse-error",
        message: "Could not parse expanded pic foreach body.",
        span: item.span
      });
    }

    const expandedItems = expandPathItems(parsed.value, variant.stack, variant.bindings, context)
      .filter((entry): entry is PicOperationItem => entry.kind === "PicOperation");
    recordPathItemSourceMaps(expandedItems, {
      sourceId: item.id,
      sourceSpan: item.span,
      sourceKind: "foreach",
      mapSpan: (span) => {
        const generatedSpan = parsed.sourceMapper.mapSpan(span);
        if (!generatedSpan) {
          return null;
        }
        return mapSubstitutedFragmentSpan(
          generatedSpan,
          (fragmentSpan) => {
            const normalizedTemplateSpan = fragment.mapSpan(fragmentSpan);
            return normalizedTemplateSpan ? template.mapSpan(normalizedTemplateSpan) : null;
          },
          createTemplateMapper(item)
        );
      }
    }, context);
    for (const expandedItem of expandedItems) {
      markPathItemForeachStack(expandedItem, variant.stack, context);
    }
    expanded.push(...expandedItems);
  }

  return expanded;
}

function normalizePicForeachTemplateRaw(templateRaw: string): { raw: string; mapSpan: (span: Span) => Span | null } {
  let raw = templateRaw;
  const leadingWhitespace = raw.search(/\S/u);
  const keywordStart = leadingWhitespace < 0 ? 0 : leadingWhitespace;
  const hasTopLevelPicCommand =
    raw.startsWith("\\pic", keywordStart) && !/[A-Za-z@]/u.test(raw[keywordStart + "\\pic".length] ?? "");

  if (hasTopLevelPicCommand) {
    raw = `${raw.slice(0, keywordStart)}pic${raw.slice(keywordStart + "\\pic".length)}`;
  }

  const trailingSemicolon = /;\s*$/u.exec(raw);
  if (trailingSemicolon) {
    raw = raw.slice(0, trailingSemicolon.index);
  }

  return {
    raw,
    mapSpan: (span) => {
      if (span.from < 0 || span.to < span.from || span.to > raw.length) {
        return null;
      }

      const mapOffset = (offset: number) => hasTopLevelPicCommand && offset >= keywordStart ? offset + 1 : offset;
      return {
        from: mapOffset(span.from),
        to: mapOffset(span.to)
      };
    }
  };
}

function markPathItemForeachStack(item: PathItem, stack: ForeachOriginFrame[], context: ExpandContext): void {
  if (stack.length === 0) {
    return;
  }
  context.pathItemForeachStack.set(item, cloneForeachStack(stack));
  if (item.kind === "ChildOperation") {
    for (const nestedItem of item.body) {
      markPathItemForeachStack(nestedItem, stack, context);
    }
  }
}

function maybeRecordStatementAttribution(
  statement: Statement,
  stack: ForeachOriginFrame[],
  context: ExpandContext,
  templateSource: TemplateSource | undefined
): void {
  context.statementAttribution.set(statement, {
    sourceId: templateSource?.sourceId ?? statement.id,
    sourceSpan: templateSource?.sourceSpan ?? statement.span,
    foreachStack: cloneForeachStack(stack)
  });
}

function consumeExpansionBudget(context: ExpandContext, span: { from: number; to: number }): boolean {
  if (context.expansionCount < context.maxForeachExpansions) {
    context.expansionCount += 1;
    return true;
  }

  context.diagnostics.push({
    severity: "warning",
    code: "foreach-expansion-limit",
    message: `Foreach expansion limit (${context.maxForeachExpansions}) reached.`,
    span
  });
  return false;
}

function cloneForeachStack(stack: ForeachOriginFrame[]): ForeachOriginFrame[] {
  return stack.map((frame) => ({
    loopId: frame.loopId,
    loopSpan: frame.loopSpan,
    iterationIndex: frame.iterationIndex,
    bindings: { ...frame.bindings }
  }));
}

// ---------------------------------------------------------------------------
// Macro pre-collection and statement-level expansion
// ---------------------------------------------------------------------------

const CONTROL_SEQUENCE_REGEX_MACRO = /^\\[A-Za-z@]+/;

function tryExpandMacroStatement(
  statement: UnknownStatement,
  stack: ForeachOriginFrame[],
  context: ExpandContext,
  templateSource: TemplateSource | undefined
): Statement[] | null {
  if (context.macroBindings.size === 0) {
    return null;
  }

  const raw = statement.raw;
  const expanded = normalizeExpandedMacroStatement(
    expandTexConditionals(expandMacroBindings(raw, context.macroBindings)),
    raw
  );
  if (expanded === raw) {
    return null;
  }

  if (context.macroExpansionCount >= context.maxMacroStatementExpansions) {
    context.diagnostics.push({
      severity: "warning",
      code: "macro-statement-expansion-limit",
      message: `Macro statement expansion limit (${context.maxMacroStatementExpansions}) reached.`,
      span: statement.span
    });
    return null;
  }
  context.macroExpansionCount += 1;

  const parsed = parseStatementsFromBody(expanded);
  if (parsed.hasParseError) {
    context.diagnostics.push({
      severity: "warning",
      code: "macro-body-parse-error",
      message: "Could not parse expanded macro body as TikZ statements.",
      span: statement.span
    });
    return null;
  }

  // Determine provenance: find which macro(s) were involved
  const macroMatch = CONTROL_SEQUENCE_REGEX_MACRO.exec(raw.trim());
  const macroProvenance: MacroOriginFrameType[] = [];
  if (macroMatch) {
    const binding = context.macroBindings.get(macroMatch[0]);
    if (binding) {
      macroProvenance.push(...binding.provenance);
    }
  }

  // Recursively expand the parsed statements (they may contain more macros/foreach)
  const result = expandStatements(parsed.value, stack, {}, context, templateSource ?? {
    sourceId: statement.id,
    sourceSpan: statement.span
  });
  recordStatementSourceMaps(result, {
    sourceId: statement.id,
    sourceSpan: statement.span,
    sourceKind: "macro",
    mapSpan: () => ({ ...statement.span })
  }, context);

  // Record macro attribution on all expanded statements
  if (macroProvenance.length > 0) {
    for (const expandedStatement of result) {
      const existing = context.statementMacroAttribution.get(expandedStatement);
      if (existing) {
        context.statementMacroAttribution.set(expandedStatement, [...macroProvenance, ...existing]);
      } else {
        context.statementMacroAttribution.set(expandedStatement, [...macroProvenance]);
      }
    }
  }

  return result;
}

function normalizeExpandedMacroStatement(expanded: string, raw: string): string {
  const rawTrimmed = raw.trimEnd();
  const expandedTrimmed = expanded.trimEnd();
  if (!rawTrimmed.endsWith(";") || !expandedTrimmed.endsWith(";")) {
    return expanded;
  }

  const finalSemicolon = expandedTrimmed.length - 1;
  // A macro body's terminator and the call's terminator can be separated by
  // TeX whitespace or comments; escaped control symbols are not terminators.
  let precedingSemicolon = false;
  for (let cursor = 0; cursor < finalSemicolon;) {
    cursor = skipTexWhitespaceAndComments(expanded, cursor, finalSemicolon);
    if (cursor === finalSemicolon) break;
    const command = readTexControlSequence(expanded, cursor);
    precedingSemicolon = command == null && expanded[cursor] === ";";
    cursor = command?.to ?? cursor + 1;
  }
  if (!precedingSemicolon) return expanded;

  return `${expandedTrimmed.slice(0, -1)}${expanded.slice(expandedTrimmed.length)}`;
}

function reindexStatements(
  statements: Statement[],
  attributionByStatement: WeakMap<Statement, ForeachStatementAttribution>,
  templateLocalIdByExpandedId: Map<string, string>
): void {
  const state = { nextStatementIndex: findNextStatementIndexSeed(statements) };
  reindexStatementsInPlace(statements, state, attributionByStatement, templateLocalIdByExpandedId);
}

function reindexStatementsInPlace(
  statements: Statement[],
  state: { nextStatementIndex: number },
  attributionByStatement: WeakMap<Statement, ForeachStatementAttribution>,
  templateLocalIdByExpandedId: Map<string, string>,
  /** The new id of each renamed overlay command head, by the id its statements still name. */
  overlayGroupIds: Map<string, string> = new Map()
): void {
  for (const statement of statements) {
    const preserveExistingId = shouldPreserveStatementId(statement, attributionByStatement);
    const statementIndex = preserveExistingId ? parseStatementIndex(statement.id) ?? state.nextStatementIndex : state.nextStatementIndex;
    if (!preserveExistingId) {
      state.nextStatementIndex += 1;
    }
    const previousId = statement.id;
    // An overlay command's statements follow its head, so they are renamed with it.
    if (statement.overlayGroups?.some((group) => overlayGroupIds.has(group.groupId))) {
      statement.overlayGroups = statement.overlayGroups.map((group) => ({ ...group, groupId: overlayGroupIds.get(group.groupId) ?? group.groupId }));
    }

    if (statement.kind === "OverlayGroup" || statement.kind === "OverlayDeclaration") {
      if (!preserveExistingId) {
        statement.id = statement.kind === "OverlayGroup" ? overlayGroupStatementId(statementIndex) : overlayDeclarationStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
        if (statement.kind === "OverlayGroup") overlayGroupIds.set(previousId, statement.id);
      }
      continue;
    }

    if (statement.kind === "Path") {
      if (!preserveExistingId) {
        statement.id = pathStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
        reindexPathItems(statement, statementIndex, templateLocalIdByExpandedId);
      }
      continue;
    }

    if (statement.kind === "Scope") {
      if (!preserveExistingId) {
        statement.id = scopeStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      reindexStatementsInPlace(statement.body, state, attributionByStatement, templateLocalIdByExpandedId, overlayGroupIds);
      continue;
    }

    if (statement.kind === "GroupPlot") {
      if (!preserveExistingId) {
        statement.id = groupPlotStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      for (const cell of statement.cells) if (cell.groupCell) cell.groupCell = { ...cell.groupCell, groupId: statement.id };
      reindexStatementsInPlace(groupPlotStatements(statement), state, attributionByStatement, templateLocalIdByExpandedId, overlayGroupIds);
      continue;
    }

    if (statement.kind === "Axis") {
      if (!preserveExistingId) {
        statement.id = axisStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      reindexAxisCommands(statement, state, preserveExistingId, templateLocalIdByExpandedId);
      reindexStatementsInPlace(axisBodyStatements(statement), state, attributionByStatement, templateLocalIdByExpandedId, overlayGroupIds);
      continue;
    }

    if (statement.kind === "PgfplotsSet" || statement.kind === "PgfplotsLibrary") {
      if (!preserveExistingId) {
        statement.id = statement.kind === "PgfplotsSet" ? pgfplotsSetStatementId(statementIndex) : pgfplotsLibraryStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "PgfLayer") {
      if (!preserveExistingId) {
        statement.id = pgfLayerStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "Foreach") {
      if (!preserveExistingId) {
        statement.id = foreachStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "MacroDefinition") {
      if (!preserveExistingId) {
        statement.id = macroDefinitionStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "MacroAlias") {
      if (!preserveExistingId) {
        statement.id = macroAliasStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "MacroCommandDefinition") {
      if (!preserveExistingId) {
        statement.id = macroCommandDefinitionStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "PgfMath") {
      if (!preserveExistingId) {
        statement.id = pgfMathStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "TikzSet") {
      if (!preserveExistingId) {
        statement.id = tikzSetStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "TikzStyle") {
      if (!preserveExistingId) {
        statement.id = tikzStyleStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "Pgfkeys") {
      if (!preserveExistingId) {
        statement.id = pgfkeysStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "TikzLibrary") {
      if (!preserveExistingId) {
        statement.id = tikzLibraryStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "Colorlet") {
      if (!preserveExistingId) {
        statement.id = colorletStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (statement.kind === "DefineColor") {
      if (!preserveExistingId) {
        statement.id = defineColorStatementId(statementIndex);
        templateLocalIdByExpandedId.set(statement.id, previousId);
      }
      continue;
    }

    if (!preserveExistingId) {
      statement.id = unknownStatementId(statementIndex);
      templateLocalIdByExpandedId.set(statement.id, previousId);
    }
  }
}

/**
 * An axis copied by a loop takes the ids of its new statement index: its
 * commands' ids are the axis's, and each plot's trailing path is a statement.
 */
function reindexAxisCommands(
  axis: AxisStatement,
  state: { nextStatementIndex: number },
  preserveExistingId: boolean,
  templateLocalIdByExpandedId: Map<string, string>
): void {
  const counters = { AddPlot: 0, AddLegendEntry: 0, AddLegendImage: 0, Legend: 0, PgfplotsExtra: 0, AxisScopeBegin: 0 };
  // Scope markers pair by position (a loop repeats the same ids): an end closes the innermost open begin it names.
  const open: Array<{ begin: Extract<AxisBodyItem, { kind: "AxisScopeBegin" }>; previousId: string }> = [];
  for (const item of axis.body) {
    if (!isAxisCommand(item)) continue;
    if (item.kind === "AxisScopeBegin") {
      const previousId = item.id;
      item.axisId = axis.id;
      item.id = axisScopeBeginId(axis.id, counters.AxisScopeBegin++);
      delete item.endId;
      if (item.id !== previousId) templateLocalIdByExpandedId.set(item.id, previousId);
      open.push({ begin: item, previousId });
      continue;
    }
    if (item.kind === "AxisScopeEnd") {
      let at = open.length - 1;
      while (at >= 0 && open[at]?.previousId !== item.beginId) at -= 1;
      const entry = at >= 0 ? open[at] : undefined;
      if (!entry) continue;
      open.length = at;
      const previousEndId = item.id;
      item.axisId = axis.id;
      item.id = `${entry.begin.id}:end`;
      item.beginId = entry.begin.id;
      entry.begin.endId = item.id;
      if (item.id !== previousEndId) templateLocalIdByExpandedId.set(item.id, previousEndId);
      continue;
    }
    const index = counters[item.kind]++;
    const previousId = item.id;
    item.axisId = axis.id;
    item.id = item.kind === "AddPlot" ? addPlotId(axis.id, index)
      : item.kind === "AddLegendEntry" ? addLegendEntryId(axis.id, index)
        : item.kind === "AddLegendImage" ? addLegendImageId(axis.id, index)
          : item.kind === "Legend" ? legendStatementId(axis.id, index) : pgfplotsExtraId(axis.id, index);
    if (item.id !== previousId) templateLocalIdByExpandedId.set(item.id, previousId);
    if (item.kind === "AddPlot" && item.trailingPath && !preserveExistingId) {
      const trailingIndex = state.nextStatementIndex;
      state.nextStatementIndex += 1;
      const previousTrailingId = item.trailingPath.id;
      item.trailingPath.id = pathStatementId(trailingIndex);
      templateLocalIdByExpandedId.set(item.trailingPath.id, previousTrailingId);
      reindexPathItems(item.trailingPath, trailingIndex, templateLocalIdByExpandedId);
    }
  }
}

function findNextStatementIndexSeed(statements: Statement[]): number {
  let maxIndex = -1;
  const visit = (statement: Statement): void => {
    const parsed = parseStatementIndex(statement.id);
    if (parsed != null && parsed > maxIndex) {
      maxIndex = parsed;
    }
    for (const nested of nestedStatements(statement) ?? []) {
      visit(nested);
    }
    if (statement.kind === "Axis") {
      for (const item of statement.body) {
        const trailing = item.kind === "AddPlot" ? item.trailingPath : undefined;
        const trailingIndex = trailing ? parseStatementIndex(trailing.id) : null;
        if (trailingIndex != null && trailingIndex > maxIndex) maxIndex = trailingIndex;
      }
    }
  };
  for (const statement of statements) {
    visit(statement);
  }
  return maxIndex + 1;
}

function parseStatementIndex(statementId: string): number | null {
  const match = /:(\d+)$/.exec(statementId.trim());
  if (!match?.[1]) {
    return null;
  }
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function shouldPreserveStatementId(
  statement: Statement,
  attributionByStatement: WeakMap<Statement, ForeachStatementAttribution>
): boolean {
  const attribution = attributionByStatement.get(statement);
  if (!attribution) {
    return false;
  }
  if (attribution.foreachStack.length > 0) {
    return false;
  }
  if (attribution.sourceId !== statement.id) {
    return false;
  }
  return attribution.sourceSpan.from === statement.span.from && attribution.sourceSpan.to === statement.span.to;
}

function reindexPathItems(
  statement: PathStatement,
  statementIndex: number,
  templateLocalIdByExpandedId: Map<string, string>
): void {
  for (const [itemIndex, item] of statement.items.entries()) {
    const previousId = item.id;
    if (item.kind === "Coordinate") {
      item.id = coordinateItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "Node") {
      reindexTopLevelNodeItem(item, statementIndex, itemIndex, templateLocalIdByExpandedId);
      continue;
    }
    if (item.kind === "PathForeach") {
      item.id = pathForeachItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "PicOperation") {
      item.id = picOperationItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      if (item.foreachClauses) {
        for (const [clauseIndex, clause] of item.foreachClauses.entries()) {
          clause.id = picForeachClauseId(statementIndex, itemIndex, clauseIndex);
        }
      }
      continue;
    }
    if (item.kind === "PathComment") {
      item.id = pathCommentItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "PathOption") {
      item.id = pathOptionItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "PathKeyword") {
      item.id = pathKeywordItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "PlotOperation") {
      item.id = plotOperationItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "ToOperation") {
      item.id = toOperationItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "EdgeOperation") {
      item.id = edgeOperationItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      for (let nodeIndex = 0; nodeIndex < (item.nodes?.length ?? 0); nodeIndex += 1) {
        const node = item.nodes?.[nodeIndex];
        if (!node) {
          continue;
        }
        node.id = `${item.id}:node:${nodeIndex}`;
      }
      continue;
    }
    if (item.kind === "ChildOperation") {
      item.id = childOperationItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      if (item.foreachClauses) {
        for (const [clauseIndex, clause] of item.foreachClauses.entries()) {
          clause.id = childForeachClauseId(statementIndex, itemIndex, clauseIndex);
        }
      }
      reindexNestedPathItems(item.body, statementIndex, `${item.id}:body`, templateLocalIdByExpandedId);
      continue;
    }
    if (item.kind === "EdgeFromParentOperation") {
      item.id = edgeFromParentOperationItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      for (let nodeIndex = 0; nodeIndex < (item.nodes?.length ?? 0); nodeIndex += 1) {
        const node = item.nodes?.[nodeIndex];
        if (!node) {
          continue;
        }
        node.id = `${item.id}:node:${nodeIndex}`;
      }
      continue;
    }
    if (item.kind === "SvgOperation") {
      item.id = svgOperationItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "LetOperation") {
      item.id = letOperationItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "CoordinateOperation") {
      item.id = coordinateOperationItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "DecorateOperation") {
      item.id = decorateOperationItemId(statementIndex, itemIndex);
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    item.id = unknownPathItemId(statementIndex, itemIndex);
    templateLocalIdByExpandedId.set(item.id, previousId);
  }
}

function reindexTopLevelNodeItem(
  item: NodeItem,
  statementIndex: number,
  itemIndex: number,
  templateLocalIdByExpandedId: Map<string, string>
): void {
  const previousId = item.id;
  item.id = nodeItemId(statementIndex, itemIndex);
  templateLocalIdByExpandedId.set(item.id, previousId);
  if (item.foreachClauses) {
    for (const [clauseIndex, clause] of item.foreachClauses.entries()) {
      clause.id = nodeForeachClauseId(statementIndex, itemIndex, clauseIndex);
    }
  }
}

function reindexNestedPathItems(
  items: PathItem[],
  statementIndex: number,
  parentPrefix: string,
  templateLocalIdByExpandedId: Map<string, string>
): void {
  for (const [itemIndex, item] of items.entries()) {
    const nestedPrefix = `${parentPrefix}:${itemIndex}`;
    const previousId = item.id;

    if (item.kind === "Coordinate") {
      item.id = `coordinate:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "Node") {
      item.id = `node:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      if (item.foreachClauses) {
        for (const [clauseIndex, clause] of item.foreachClauses.entries()) {
          clause.id = `${item.id}:foreach:${clauseIndex}`;
        }
      }
      continue;
    }
    if (item.kind === "PathForeach") {
      item.id = `path-foreach:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "PicOperation") {
      item.id = `pic-operation:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      if (item.foreachClauses) {
        for (const [clauseIndex, clause] of item.foreachClauses.entries()) {
          clause.id = `${item.id}:foreach:${clauseIndex}`;
        }
      }
      continue;
    }
    if (item.kind === "PathComment") {
      item.id = `path-comment:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "PathOption") {
      item.id = `path-option:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "PathKeyword") {
      item.id = `path-keyword:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "PlotOperation") {
      item.id = `plot-operation:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "ToOperation") {
      item.id = `to-operation:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      for (let nodeIndex = 0; nodeIndex < (item.nodes?.length ?? 0); nodeIndex += 1) {
        const node = item.nodes?.[nodeIndex];
        if (node) {
          node.id = `${item.id}:node:${nodeIndex}`;
        }
      }
      continue;
    }
    if (item.kind === "EdgeOperation") {
      item.id = `edge-operation:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      for (let nodeIndex = 0; nodeIndex < (item.nodes?.length ?? 0); nodeIndex += 1) {
        const node = item.nodes?.[nodeIndex];
        if (node) {
          node.id = `${item.id}:node:${nodeIndex}`;
        }
      }
      continue;
    }
    if (item.kind === "ChildOperation") {
      item.id = `child-operation:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      if (item.foreachClauses) {
        for (const [clauseIndex, clause] of item.foreachClauses.entries()) {
          clause.id = `${item.id}:foreach:${clauseIndex}`;
        }
      }
      reindexNestedPathItems(item.body, statementIndex, `${item.id}:body`, templateLocalIdByExpandedId);
      continue;
    }
    if (item.kind === "EdgeFromParentOperation") {
      item.id = `edge-from-parent-operation:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      for (let nodeIndex = 0; nodeIndex < (item.nodes?.length ?? 0); nodeIndex += 1) {
        const node = item.nodes?.[nodeIndex];
        if (node) {
          node.id = `${item.id}:node:${nodeIndex}`;
        }
      }
      continue;
    }
    if (item.kind === "SvgOperation") {
      item.id = `svg-operation:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "LetOperation") {
      item.id = `let-operation:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "CoordinateOperation") {
      item.id = `coordinate-operation:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }
    if (item.kind === "DecorateOperation") {
      item.id = `decorate-operation:${statementIndex}:${nestedPrefix}`;
      templateLocalIdByExpandedId.set(item.id, previousId);
      continue;
    }

    item.id = `unknown-path-item:${statementIndex}:${nestedPrefix}`;
    templateLocalIdByExpandedId.set(item.id, previousId);
  }
}
