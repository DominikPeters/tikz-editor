import { sourceSlice } from "../edit/fragment.js";
import { isObjectRecord } from "../utils/records.js";
import type { Tree } from "@lezer/common";
import { parseSyntax } from "@tikz-editor/lezer-tikz";

import { FeatureFlags } from "../ast/features.js";
import type { Diagnostic } from "../diagnostics/types.js";
import type { AxisBodyItem, NodeItem, PathItem, TikzFigure, TikzFigureInventoryItem, Span, Statement } from "../ast/types.js";
import { isAxisCommand, nestedStatements } from "../ast/walk.js";
import type { ParseTikzOptions, ParseTikzResult } from "./index.js";
import type { SourcePatch } from "../edit/types.js";
import {
  compareDiagnosticPosition,
  getCachedContextDefinitions,
  resolveActiveFigureSpan,
  resolveParseWindowSource,
  scanFigureSpans
} from "./shared.js";
import { applyStructuralMasks, parseTikz } from "./index.js";
import { collectContextDefinitions, scanFigureOptionsSpan } from "../transform/cst-to-ast.js";
import { buildLineStarts, lineForOffset } from "../text/line-map.js";
import { nodeTextValidatorForParse, rememberNodeTextValidator, syntaxDiagnostics, validateNodeText } from "./node-text-validation.js";

export type IncrementalParseTrigger = "drag-element" | "drag-handle" | "other";

export type IncrementalParseFallbackReason =
  | "structural-mask-changed"
  | "context-definitions-changed"
  | "missing-patches"
  | "no-previous-cache"
  | "source-unchanged-active-figure-mismatch"
  | "active-figure-unresolved"
  | "active-figure-mismatch"
  | "global-diagnostics"
  | "patch-outside-active-figure"
  | "patch-touches-figure-delimiter"
  | "patch-source-id-mismatch"
  | "patch-overlaps-unknown-statement"
  | "statement-structure-changed"
  | "statement-parse-error"
  | "statement-global-diagnostics"
  | "runtime-error";

export type IncrementalParseStats = {
  strategy: "full" | "incremental" | "reused";
  fallbackReason?: IncrementalParseFallbackReason;
  patchApplication?: "direct" | "rebased" | "discarded";
  reparsedStatementCount: number;
  reusedStatementCount: number;
};

export type IncrementalParseEvaluateInput = {
  source: string;
  sourceRevision?: number | null;
  activeFigureId?: string | null;
  includeContextDefinitions?: boolean;
  patches?: readonly SourcePatch[] | null;
  patchBaseRevision?: number | null;
  changedSourceIds?: readonly string[];
  trigger?: IncrementalParseTrigger;
  /** Infer a source edit against the last evaluated revision, after coalescing. */
  inferChanges?: boolean;
  /** Omission retains the primed validator; an explicit undefined clears it. */
  nodeTextValidator?: ParseTikzOptions["nodeTextValidator"];
  structuralMasks?: ParseTikzOptions["structuralMasks"];
};

export type IncrementalParseEvaluateResult = {
  parse: ParseTikzResult;
  stats: IncrementalParseStats;
  /** Changes relative to the cached parse, including any coalesced edits. */
  changes?: { patches: SourcePatch[]; changedSourceIds: string[] };
};

export type IncrementalParseSession = {
  evaluate: (input: IncrementalParseEvaluateInput) => IncrementalParseEvaluateResult;
  prime: (parse: ParseTikzResult, options?: Pick<ParseTikzOptions, "activeFigureId" | "includeContextDefinitions" | "structuralMasks"> & { sourceRevision?: number | null }) => void;
  fork: () => IncrementalParseSession;
  reset: () => void;
};

type StatementRef = {
  sourceId: string;
  span: Span;
  parentPath: number[];
  index: number;
};

type ParseDiagnosticPartition = {
  localBySourceId: Map<string, Diagnostic[]>;
  global: Diagnostic[];
};

type CachedIncrementalParseState = {
  source: string;
  sourceRevision: number | null;
  activeFigureId: string | null;
  includeContextDefinitions: boolean;
  nodeTextValidator: ParseTikzOptions["nodeTextValidator"];
  structuralMasks: readonly Span[];
  figures: TikzFigureInventoryItem[];
  activeFigureSpan: Span | null;
  contextDefinitions: Statement[];
  figure: TikzFigure;
  statementRefsBySourceId: Map<string, StatementRef>;
  diagnosticPartition: ParseDiagnosticPartition;
  /** Built on first use: most consumers of an incremental parse never read it. */
  tree: () => Tree;
};

const SNIPPET_PREFIX = "\\begin{tikzpicture}\n";
const SNIPPET_SUFFIX = "\n\\end{tikzpicture}";

export function createIncrementalParseSession(): IncrementalParseSession {
  return createSession(null);
}

function createSession(initial: CachedIncrementalParseState | null): IncrementalParseSession {
  let cached = initial;

  const prime = (
    parse: ParseTikzResult,
    options: Pick<ParseTikzOptions, "activeFigureId" | "includeContextDefinitions" | "structuralMasks"> & { sourceRevision?: number | null } = {}
  ): void => {
    cached = buildCache(parse, {
      activeFigureId: options.activeFigureId ?? parse.activeFigureId,
      includeContextDefinitions: options.includeContextDefinitions ?? false,
      structuralMasks: options.structuralMasks ?? [],
      sourceRevision: options.sourceRevision ?? null
    });
  };

  const evaluate = (input: IncrementalParseEvaluateInput): IncrementalParseEvaluateResult => {
    const activeFigureId = input.activeFigureId;
    const includeContextDefinitions = input.includeContextDefinitions ?? false;
    const nodeTextValidator = "nodeTextValidator" in input ? input.nodeTextValidator : cached?.nodeTextValidator;
    const structuralMasks = input.structuralMasks ?? [];
    const structuralSource = applyStructuralMasks(input.source, structuralMasks);
    let patches = normalizePatches(input.patches ?? []);
    let patchApplication: IncrementalParseStats["patchApplication"] =
      patches.length > 0 ? "direct" : undefined;
    let changedSourceIds = normalizeSourceIds(input.changedSourceIds ?? []);
    if (input.inferChanges && cached) {
      const currentCache = cached;
      patches = deriveSingleSourcePatch(currentCache.source, input.source);
      changedSourceIds = normalizeSourceIds(patches.flatMap((patch) => {
        const owner = findContainingStatementRef(currentCache.statementRefsBySourceId, patch.oldSpan);
        return owner ? [owner.sourceId] : [];
      }));
      // These patches already refer to the actual cached revision.
      patchApplication = patches.length > 0 ? "rebased" : undefined;
    }
    if (!input.inferChanges && cached && patches.length > 0) {
      const currentCache = cached;
      const patchBaseMatchesCache = revisionsMatch(input.patchBaseRevision, currentCache.sourceRevision);
      const patchesApplyToCached =
        applyPatchesToSource(currentCache.source, patches) === input.source ||
        patches.some((patch) => isWholeStatementPatch(currentCache, patch));
      const canUsePatchesDirectly = patchBaseMatchesCache
        ? patchesApplyToCached
        : input.patchBaseRevision == null && patchesApplyToCached;
      if (!canUsePatchesDirectly) {
        patches = deriveSingleSourcePatch(currentCache.source, input.source);
        patchApplication = patches.length > 0 ? "rebased" : "discarded";
      }
    }

    // Only an absent id means "the cached figure": null asks for no figure.
    if (
      cached?.source === input.source &&
      cached.activeFigureId === (activeFigureId === undefined ? cached.activeFigureId : activeFigureId) &&
      cached.includeContextDefinitions === includeContextDefinitions &&
      patches.length === 0 && sameSpans(cached.structuralMasks, structuralMasks)
    ) {
      const nextCache = {
        ...cached,
        nodeTextValidator,
        sourceRevision: input.sourceRevision ?? cached.sourceRevision
      };
      const parse = createParseResultFromCache(nextCache, input.source, nodeTextValidator);
      cached = nextCache;
      return {
        parse,
        stats: {
          strategy: "reused",
          reparsedStatementCount: 0,
          reusedStatementCount: cached.statementRefsBySourceId.size
        }
      };
    }

    const fallbackToFull = (reason: IncrementalParseFallbackReason): IncrementalParseEvaluateResult => {
      const parse = parseTikz(input.source, {
        recover: true,
        ...(activeFigureId !== undefined ? { activeFigureId } : {}),
        includeContextDefinitions,
        ...(nodeTextValidator !== undefined ? { nodeTextValidator } : {}),
        structuralMasks
      });
      cached = buildCache(parse, {
        activeFigureId: activeFigureId ?? parse.activeFigureId,
        includeContextDefinitions, structuralMasks, sourceRevision: input.sourceRevision ?? null
      });
      return { parse, stats: {
        strategy: "full", fallbackReason: reason, ...(patchApplication !== undefined ? { patchApplication } : {}),
        reparsedStatementCount: countStatements(parse.figure.body), reusedStatementCount: 0
      } };
    };

    if (cached?.source === input.source && !sameSpans(cached.structuralMasks, structuralMasks)) {
      return fallbackToFull("structural-mask-changed");
    }
    // Text changed only outside the picture and the statements it reads (its
    // context definitions): every statement stands, only where they stand moved.
    const currentCache = cached;
    const figureSpan = currentCache?.activeFigureSpan;
    const shiftOnly = currentCache != null && figureSpan != null && changedSourceIds.length === 0 && patches.length > 0 &&
      currentCache.activeFigureId === (activeFigureId === undefined ? currentCache.activeFigureId : activeFigureId) &&
      currentCache.includeContextDefinitions === includeContextDefinitions &&
      currentCache.diagnosticPartition.global.length === 0 &&
      patches.every((patch) => (patch.oldSpan.to <= figureSpan.from || patch.oldSpan.from >= figureSpan.to) &&
        ![...currentCache.statementRefsBySourceId.values()].some((ref) => ref.span.from <= patch.oldSpan.to && patch.oldSpan.from <= ref.span.to));
    const fallback = shiftOnly ? null : decideFallbackReason({
      cached,
      inputSource: input.source,
      activeFigureId,
      includeContextDefinitions,
      patches,
      changedSourceIds
    });
    if (fallback || !cached) {
      return fallbackToFull(fallback ?? "no-previous-cache");
    }

    try {
      const previousSource = cached.source;
      const changedRefs = new Map<string, StatementRef>();
      for (const sourceId of changedSourceIds) {
        const ref = cached.statementRefsBySourceId.get(sourceId);
        if (!ref) {
          return fallbackToFull("patch-source-id-mismatch");
        }
        changedRefs.set(sourceId, ref);
      }

      for (const patch of shiftOnly ? [] : patches) {
        const owner = findContainingStatementRef(cached.statementRefsBySourceId, patch.oldSpan);
        if (!owner) {
          return fallbackToFull("patch-overlaps-unknown-statement");
        }
        if (!changedRefs.has(owner.sourceId)) {
          return fallbackToFull("patch-source-id-mismatch");
        }
      }

      const rebasedMasks = cached.structuralMasks.map(mask => shiftSpanThroughPatches(mask, patches));
      if (!sameSpans(rebasedMasks, structuralMasks)) {
        const changedSpans = [...changedRefs.values()].map(ref => shiftSpanThroughPatches(ref.span, patches));
        if ([...rebasedMasks, ...structuralMasks].some(mask => !changedSpans.some(span => span.from <= mask.from && mask.to <= span.to))) {
          return fallbackToFull("structural-mask-changed");
        }
      }
      const nextFigures = shiftFigureInventory(cached.figures, patches, structuralSource);
      // Typing a delimiter, comment or verbatim text can move where figures
      // begin and end, which shifting the old inventory cannot show.
      if (patches.some((patch) => figureScanMayChange(previousSource, input.source, patch)) &&
        !sameSpans(scanFigureSpans(structuralSource), nextFigures.map((figure) => figure.span))) {
        return fallbackToFull("patch-touches-figure-delimiter");
      }
      const nextActiveFigureSpan = resolveActiveFigureSpan(
        nextFigures.map((figure) => figure.span),
        activeFigureId ?? cached.activeFigureId
      );
      if (!nextActiveFigureSpan) {
        return fallbackToFull("active-figure-unresolved");
      }
      const contextDefinitions = includeContextDefinitions
        ? getCachedContextDefinitions(input.source.slice(0, nextActiveFigureSpan.from), collectContextDefinitions)
        : [];
      if (shiftOnly && includeContextDefinitions) {
        // Definitions are statements of the picture; none may appear, go or change.
        const before = cached.contextDefinitions;
        if (before.length !== contextDefinitions.length || before.some((definition, index) => {
          const nextDefinition = contextDefinitions[index];
          return !nextDefinition || previousSource.slice(definition.span.from, definition.span.to) !==
            input.source.slice(nextDefinition.span.from, nextDefinition.span.to);
        })) {
          return fallbackToFull("context-definitions-changed");
        }
      }

      const nextFigure = shiftFigure(cached.figure, patches);
      const changedSourceIdSet = new Set(changedSourceIds);
      const statementReplacementDiagnostics = new Map<string, Diagnostic[]>();

      for (const sourceId of changedSourceIds) {
        const previousRef = cached.statementRefsBySourceId.get(sourceId);
        if (!previousRef) {
          return fallbackToFull("patch-source-id-mismatch");
        }
        const nextSpan = shiftSpanThroughPatches(previousRef.span, patches);
        const snippet = input.source.slice(nextSpan.from, nextSpan.to);
        const snippetMasks = structuralMasks.filter(mask => nextSpan.from <= mask.from && mask.to <= nextSpan.to)
          .map(mask => ({ from: mask.from - nextSpan.from + SNIPPET_PREFIX.length, to: mask.to - nextSpan.from + SNIPPET_PREFIX.length }));
        const parsedSnippet = parseStatementSnippet(snippet, snippetMasks);
        if (parsedSnippet.parse.figure.body.length !== 1) {
          return fallbackToFull("statement-structure-changed");
        }
        if (parsedSnippet.hasParseError) {
          return fallbackToFull("statement-parse-error");
        }

        const replacement = parsedSnippet.parse.figure.body.at(0);
        const previousStatement = getStatementAtPath(nextFigure, previousRef.parentPath, previousRef.index);
        if (!replacement || replacement.kind !== previousStatement?.kind) {
          return fallbackToFull("statement-structure-changed");
        }

        // Item ids are positional: an added or removed item (an option list
        // a property edit inserts, a deleted point) renumbers the items after
        // it, and can change generated ids in other statements. Rebuild ids
        // from the complete document then.
        if (identityStructure(previousStatement) !== identityStructure(replacement)) {
          return fallbackToFull("statement-structure-changed");
        }

        const rebasedStatement = shiftSpansDeep(replacement, nextSpan.from - SNIPPET_PREFIX.length);
        // A statement without its `;` (an unknown command before `\end{scope}`) reads on into
        // the snippet's suffix: alone it is not what the document has there.
        if (rebasedStatement.span.from !== nextSpan.from || rebasedStatement.span.to !== nextSpan.to) {
          return fallbackToFull("statement-structure-changed");
        }
        alignStatementIds(previousStatement, rebasedStatement);
        setStatementAtPath(nextFigure, previousRef.parentPath, previousRef.index, rebasedStatement);

        const partition = partitionDiagnostics(parsedSnippet.parse.diagnostics, parsedSnippet.parse.figure.body);
        if (partition.global.length > 0) {
          return fallbackToFull("statement-global-diagnostics");
        }
        const localDiagnostics = partition.localBySourceId.get(replacement.id) ?? [];
        for (const diagnostic of localDiagnostics) {
          shiftDiagnosticInPlace(diagnostic, nextSpan.from - SNIPPET_PREFIX.length);
        }
        statementReplacementDiagnostics.set(sourceId, localDiagnostics);
      }

      nextFigure.span = nextActiveFigureSpan;
      const nextIndex = buildStatementIndex(nextFigure.body);
      const nextDiagnosticPartition = shiftDiagnosticPartition(
        cached.diagnosticPartition,
        patches,
        statementReplacementDiagnostics,
        changedSourceIdSet
      );

      const nextCache: CachedIncrementalParseState = {
        source: input.source,
        sourceRevision: input.sourceRevision ?? null,
        activeFigureId: activeFigureId ?? cached.activeFigureId,
        includeContextDefinitions,
        nodeTextValidator,
        structuralMasks,
        figures: nextFigures,
        activeFigureSpan: nextActiveFigureSpan,
        contextDefinitions,
        figure: nextFigure,
        statementRefsBySourceId: nextIndex,
        diagnosticPartition: nextDiagnosticPartition,
        tree: lazySyntaxTree(structuralSource, nextActiveFigureSpan)
      };
      const parse = createParseResultFromCache(nextCache, input.source, nodeTextValidator);
      cached = nextCache;
      return {
        parse,
        changes: { patches, changedSourceIds },
        stats: {
          strategy: "incremental",
          ...(patchApplication !== undefined ? { patchApplication } : {}),
          reparsedStatementCount: changedSourceIds.length,
          reusedStatementCount: Math.max(0, nextIndex.size - changedSourceIds.length)
        }
      };
    } catch {
      return fallbackToFull("runtime-error");
    }
  };

  return {
    evaluate,
    prime,
    fork: () => createSession(cached),
    reset: () => { cached = null; }
  };
}


// What the figure scanner reacts to: comments, verbatim, environment delimiters.
const FIGURE_SCAN_TOKENS = /%|\\(?:begin|end|verb)(?![a-zA-Z])/u;

/** Whether the lines a patch touches, before or after it, hold anything the figure scanner reads. */
function figureScanMayChange(before: string, after: string, patch: SourcePatch): boolean {
  const lines = (text: string, span: Span) => {
    const end = text.indexOf("\n", span.to);
    return text.slice(text.lastIndexOf("\n", span.from - 1) + 1, end < 0 ? text.length : end);
  };
  return FIGURE_SCAN_TOKENS.test(lines(before, patch.oldSpan)) || FIGURE_SCAN_TOKENS.test(lines(after, patch.newSpan));
}

function sameSpans(left: readonly Span[], right: readonly Span[]): boolean {
  return left.length === right.length && left.every((span, index) => {
    const other = right[index];
    return span.from === other?.from && span.to === other.to;
  });
}

function identityStructure(statement: Statement): string {
  const items = (entries: readonly PathItem[]): string => entries.map((item) => {
    const foreachClauses = item.kind === "Node" || item.kind === "PicOperation" || item.kind === "ChildOperation"
      ? item.foreachClauses : undefined;
    const clauses = foreachClauses?.map((clause) => clause.kind).join(",") ?? "";
    if (item.kind === "ChildOperation") return `${item.kind}[${clauses}](${items(item.body)})`;
    if (item.kind === "ToOperation" || item.kind === "EdgeOperation" || item.kind === "EdgeFromParentOperation") {
      return `${item.kind}(${items(item.nodes ?? [])};${"pics" in item ? items(item.pics ?? []) : ""})`;
    }
    return `${item.kind}[${clauses}]`;
  }).join("|");
  if (statement.kind === "Scope") {
    // A PGF environment that loses its end, or changes its name, reaches past
    // its old span or ends differently: reparse the document.
    const environment = statement.environment;
    const head = environment ? `${environment.name},${environment.endName ?? ""},${environment.terminated};` : "";
    return `Scope(${head}${statement.body.map(identityStructure).join("|")})`;
  }
  if (statement.kind === "Path") return `Path(${items(statement.items)})`;
  // Axis commands are numbered per axis, and their trailing paths take
  // statement ids: an added or removed one renumbers what follows.
  if (statement.kind === "Axis") {
    return `Axis(${statement.environment},${statement.terminated};${axisBodyStructure(statement.body)})`;
  }
  // A group plot is reparsed as one statement (an edit in any of its cells); an added or
  // removed `\nextgroupplot` adds or removes an axis id, which renumbers what follows.
  if (statement.kind === "GroupPlot") {
    return `GroupPlot(${statement.terminated};${axisBodyStructure(statement.preamble)};${statement.cells.map((cell) => `Cell(${axisBodyStructure(cell.body)})`).join("|")})`;
  }
  // A plain unknown command edited into an environment, or an environment
  // that loses its `\end`, reaches past its old span: reparse the document.
  if (statement.kind === "UnknownStatement" && statement.environment) {
    return `Environment(${JSON.stringify(statement.environment.name)},${statement.environment.terminated})`;
  }
  return statement.kind;
}

function axisBodyStructure(body: readonly AxisBodyItem[]): string {
  return body.map((item) => isAxisCommand(item)
    ? item.kind === "AddPlot" ? `AddPlot(${item.trailingPath ? identityStructure(item.trailingPath) : ""})` : item.kind
    : identityStructure(item)).join("|");
}

function alignStatementIds(previous: Statement, next: Statement): void {
  next.id = previous.id;
  // A statement parsed on its own does not see the overlay command around it.
  if (previous.overlayGroups) next.overlayGroups = previous.overlayGroups;

  if (previous.kind === "Path" && next.kind === "Path") {
    alignPathItems(previous.items, next.items);
    return;
  }
  if (previous.kind === "Scope" && next.kind === "Scope") {
    alignStatements(previous.body, next.body);
    return;
  }
  if (previous.kind === "Axis" && next.kind === "Axis") {
    alignAxisBody(previous.body, next.body, previous.id);
    return;
  }
  if (previous.kind === "GroupPlot" && next.kind === "GroupPlot") {
    alignAxisBody(previous.preamble, next.preamble, previous.id);
    next.cells.forEach((cell, index) => {
      const before = previous.cells[index];
      if (!before) return;
      cell.id = before.id;
      if (cell.groupCell) cell.groupCell = { ...cell.groupCell, groupId: previous.id };
      alignAxisBody(before.body, cell.body, before.id);
    });
  }
}

/** An axis reparsed alone takes the ids of the one it replaces; `identityStructure` matched their shapes. */
function alignAxisBody(previous: readonly AxisBodyItem[], next: AxisBodyItem[], axisId: string): void {
  const limit = Math.min(previous.length, next.length);
  for (let index = 0; index < limit; index += 1) {
    const previousItem = previous[index];
    const nextItem = next[index];
    if (!previousItem || previousItem.kind !== nextItem?.kind) {
      continue;
    }
    if (isAxisCommand(previousItem) && isAxisCommand(nextItem)) {
      nextItem.id = previousItem.id;
      nextItem.axisId = axisId;
      // A scope's markers name each other: keep the pairing in the ids just taken.
      if (previousItem.kind === "AxisScopeEnd" && nextItem.kind === "AxisScopeEnd") nextItem.beginId = previousItem.beginId;
      if (previousItem.kind === "AxisScopeBegin" && nextItem.kind === "AxisScopeBegin") {
        if (previousItem.endId !== undefined) nextItem.endId = previousItem.endId;
        else delete nextItem.endId;
      }
      if (previousItem.kind === "AddPlot" && nextItem.kind === "AddPlot" && previousItem.trailingPath && nextItem.trailingPath) {
        alignStatementIds(previousItem.trailingPath, nextItem.trailingPath);
      }
      continue;
    }
    if (!isAxisCommand(previousItem) && !isAxisCommand(nextItem)) {
      alignStatementIds(previousItem, nextItem);
    }
  }
}

function alignStatements(previous: readonly Statement[], next: Statement[]): void {
  const limit = Math.min(previous.length, next.length);
  for (let index = 0; index < limit; index += 1) {
    const previousStatement = previous.at(index);
    const nextStatement = next.at(index);
    if (!previousStatement || !nextStatement) {
      continue;
    }
    if (previousStatement.kind !== nextStatement.kind) {
      continue;
    }
    alignStatementIds(previousStatement, nextStatement);
  }
}

function alignPathItems(previous: readonly PathItem[], next: PathItem[]): void {
  const limit = Math.min(previous.length, next.length);
  for (let index = 0; index < limit; index += 1) {
    const previousItem = previous.at(index);
    const nextItem = next.at(index);
    if (!previousItem || !nextItem) {
      continue;
    }
    if (previousItem.kind !== nextItem.kind) {
      continue;
    }

    nextItem.id = previousItem.id;
    if (previousItem.kind === "Node" && nextItem.kind === "Node") {
      alignNodeItem(previousItem, nextItem);
      continue;
    }
    if (previousItem.kind === "ChildOperation" && nextItem.kind === "ChildOperation") {
      alignClauseIds(previousItem.foreachClauses, nextItem.foreachClauses);
      alignPathItems(previousItem.body, nextItem.body);
      continue;
    }
    if (previousItem.kind === "PicOperation" && nextItem.kind === "PicOperation") {
      alignClauseIds(previousItem.foreachClauses, nextItem.foreachClauses);
      continue;
    }
    if (
      (previousItem.kind === "ToOperation" && nextItem.kind === "ToOperation") ||
      (previousItem.kind === "EdgeOperation" && nextItem.kind === "EdgeOperation") ||
      (previousItem.kind === "EdgeFromParentOperation" && nextItem.kind === "EdgeFromParentOperation")
    ) {
      alignNodeItems(previousItem.nodes, nextItem.nodes);
      if ("pics" in previousItem && "pics" in nextItem) {
        alignPathItems(previousItem.pics ?? [], nextItem.pics ?? []);
      }
    }
  }
}

function alignNodeItems(previous: readonly NodeItem[] | undefined, next: NodeItem[] | undefined): void {
  if (!previous || !next) {
    return;
  }
  const limit = Math.min(previous.length, next.length);
  for (let index = 0; index < limit; index += 1) {
    const previousNode = previous.at(index);
    const nextNode = next.at(index);
    if (!previousNode || !nextNode) {
      continue;
    }
    nextNode.id = previousNode.id;
    alignNodeItem(previousNode, nextNode);
  }
}

function alignNodeItem(previous: NodeItem, next: NodeItem): void {
  alignClauseIds(previous.foreachClauses, next.foreachClauses);
  if (previous.adornment && next.adornment) {
    next.adornment.ownerNodeId = previous.adornment.ownerNodeId;
    next.adornment.ownerSourceId = previous.adornment.ownerSourceId;
  }
}

function alignClauseIds(
  previous: readonly { id: string; kind: string }[] | undefined,
  next: Array<{ id: string; kind: string }> | undefined
): void {
  if (!previous || !next) {
    return;
  }
  const limit = Math.min(previous.length, next.length);
  for (let index = 0; index < limit; index += 1) {
    const previousClause = previous.at(index);
    const nextClause = next.at(index);
    if (!previousClause || !nextClause) {
      continue;
    }
    if (previousClause.kind !== nextClause.kind) {
      continue;
    }
    nextClause.id = previousClause.id;
  }
}

function decideFallbackReason(input: {
  cached: CachedIncrementalParseState | null;
  inputSource: string;
  activeFigureId: string | null | undefined;
  includeContextDefinitions: boolean;
  patches: SourcePatch[];
  changedSourceIds: string[];
}): IncrementalParseFallbackReason | null {
  if (!input.cached) {
    return "no-previous-cache";
  }
  if (input.activeFigureId === null) {
    return input.cached.figures.length > 1
      ? "active-figure-unresolved"
      : "active-figure-mismatch";
  }
  if ((input.activeFigureId ?? input.cached.activeFigureId) !== input.cached.activeFigureId) {
    return input.inputSource === input.cached.source
      ? "source-unchanged-active-figure-mismatch"
      : "active-figure-mismatch";
  }
  if (input.includeContextDefinitions !== input.cached.includeContextDefinitions) {
    return "active-figure-mismatch";
  }
  if (input.patches.length === 0) {
    return "missing-patches";
  }
  if (input.changedSourceIds.length === 0) {
    return "patch-source-id-mismatch";
  }
  if (input.cached.diagnosticPartition.global.length > 0) {
    return "global-diagnostics";
  }
  const activeFigureSpan = input.cached.activeFigureSpan;
  if (!activeFigureSpan) {
    return "active-figure-unresolved";
  }
  const delimiterSpans = resolveFigureDelimiterSpans(input.cached.figures, activeFigureSpan);
  for (const patch of input.patches) {
    if (
      patch.oldSpan.from < activeFigureSpan.from ||
      patch.oldSpan.to > activeFigureSpan.to
    ) {
      return "patch-outside-active-figure";
    }
    if (
      spansOverlap(patch.oldSpan, delimiterSpans.begin) ||
      spansOverlap(patch.oldSpan, delimiterSpans.end)
    ) {
      return "patch-touches-figure-delimiter";
    }
  }
  return null;
}

function parseStatementSnippet(snippet: string, structuralMasks?: ParseTikzOptions["structuralMasks"]): {
  parse: ParseTikzResult;
  hasParseError: boolean;
} {
  const source = `${SNIPPET_PREFIX}${snippet}\n${SNIPPET_SUFFIX.slice(1)}`;
  const parse = parseTikz(source, {
    recover: true,
    ...(structuralMasks !== undefined ? { structuralMasks } : {})
  });
  return {
    parse,
    hasParseError: parse.diagnostics.some((diagnostic) => diagnostic.severity === "error")
  };
}

function createParseResultFromCache(
  cache: CachedIncrementalParseState, source: string, validator: ParseTikzOptions["nodeTextValidator"]
): ParseTikzResult {
  return rememberNodeTextValidator({
    source,
    get tree() {
      return cache.tree();
    },
    figure: cache.figure,
    figures: cache.figures,
    activeFigureId: cache.activeFigureId,
    diagnostics: [...collectDiagnostics(cache.diagnosticPartition), ...validateNodeText(cache.figure, source, validator)].sort(compareDiagnosticPosition),
    features: FeatureFlags
  }, validator);
}

function lazy<T>(build: () => T): () => T {
  let value: { readonly current: T } | undefined;
  return () => (value ??= { current: build() }).current;
}

/** Keep the deferred tree independent of the evaluator's previous-cache context. */
function lazySyntaxTree(source: string, span: Span): () => Tree {
  // A closure created inside evaluate shares a lexical context with callbacks
  // that use currentCache, keeping every preceding parse alive through this
  // tree builder during a long incremental gesture.
  return lazy(() => parseSyntax(resolveParseWindowSource(source, span)));
}

function buildCache(
  parse: ParseTikzResult,
  options: {
    activeFigureId: string | null | undefined;
    includeContextDefinitions: boolean;
    structuralMasks: readonly Span[];
    sourceRevision: number | null;
  }
): CachedIncrementalParseState {
  // The figure the parse resolved, not the one requested: a request may name
  // a root this source no longer has, which a full parse replaces with its
  // default, and the cache must describe what the parse holds.
  const activeFigureId = parse.activeFigureId ?? options.activeFigureId ?? null;
  const activeFigureSpan = resolveActiveFigureSpan(parse.figures.map((figure) => figure.span), activeFigureId);
  const partition = partitionDiagnostics(syntaxDiagnostics(parse.diagnostics), parse.figure.body);
  return {
    source: parse.source,
    sourceRevision: options.sourceRevision,
    activeFigureId,
    includeContextDefinitions: options.includeContextDefinitions,
    nodeTextValidator: nodeTextValidatorForParse(parse),
    structuralMasks: options.structuralMasks,
    figures: structuredClone(parse.figures),
    activeFigureSpan,
    contextDefinitions:
      options.includeContextDefinitions && activeFigureSpan
        ? getCachedContextDefinitions(parse.source.slice(0, activeFigureSpan.from), collectContextDefinitions)
        : [],
    // Consumers do not change parse trees (foreach reindexing rewrites ids
    // to the values they already have), so the cache shares the caller's
    // tree; an edit copies only the statements it moves.
    figure: parse.figure,
    statementRefsBySourceId: buildStatementIndex(parse.figure.body),
    diagnosticPartition: partition,
    tree: lazy(() => parse.tree)
  };
}

function buildStatementIndex(statements: readonly (Statement | AxisBodyItem)[], parentPath: number[] = []): Map<string, StatementRef> {
  const refs = new Map<string, StatementRef>();
  for (let index = 0; index < statements.length; index += 1) {
    const statement = statements.at(index);
    if (!statement || isAxisCommand(statement)) {
      continue;
    }
    refs.set(statement.id, {
      sourceId: statement.id,
      span: statement.span,
      parentPath,
      index
    });
    if (statement.kind === "Scope" || statement.kind === "Axis") {
      // An axis indexes its TikZ statements by their place in its whole body,
      // so an edit inside one reparses that statement alone. An edit in an
      // axis command (a plot's coordinates) reparses the axis.
      const nested = buildStatementIndex(statement.body, [...parentPath, index]);
      for (const [sourceId, ref] of nested) {
        refs.set(sourceId, ref);
      }
    }
  }
  return refs;
}

function partitionDiagnostics(
  diagnostics: readonly Diagnostic[],
  statements: readonly Statement[]
): ParseDiagnosticPartition {
  const refs = [...buildStatementIndex(statements).values()];
  const localBySourceId = new Map<string, Diagnostic[]>();
  const global: Diagnostic[] = [];
  for (const diagnostic of diagnostics) {
    let bestRef: StatementRef | null = null;
    for (const ref of refs) {
      if (ref.span.from <= diagnostic.span.from && ref.span.to >= diagnostic.span.to) {
        if (!bestRef || width(ref.span) < width(bestRef.span)) {
          bestRef = ref;
        }
      }
    }
    if (!bestRef) {
      global.push(diagnostic);
      continue;
    }
    const existing = localBySourceId.get(bestRef.sourceId);
    if (existing) {
      existing.push(diagnostic);
    } else {
      localBySourceId.set(bestRef.sourceId, [diagnostic]);
    }
  }
  return {
    localBySourceId,
    global
  };
}

function shiftFigureInventory(
  figures: readonly TikzFigureInventoryItem[],
  patches: readonly SourcePatch[],
  source: string
): TikzFigureInventoryItem[] {
  const lineStarts = buildLineStarts(source);
  return figures.map((figure) => {
    const shifted = shiftSpansDeep(structuredClone(figure), patches);
    // Edits outside the active picture can add/remove another picture's
    // option list. Rebasing spans cannot discover that header change.
    const optionsSpan = scanFigureOptionsSpan(source, shifted.beginSpan.to, shifted.endSpan.from);
    if (optionsSpan) shifted.optionsSpan = optionsSpan;
    else delete shifted.optionsSpan;
    shifted.startLine = lineForOffset(shifted.span.from, lineStarts);
    shifted.endLine = lineForOffset(Math.max(shifted.span.from, shifted.span.to - 1), lineStarts);
    return shifted;
  });
}

function shiftDiagnosticPartition(
  partition: ParseDiagnosticPartition,
  patches: readonly SourcePatch[],
  replacements: ReadonlyMap<string, Diagnostic[]>,
  changedSourceIds: ReadonlySet<string>
): ParseDiagnosticPartition {
  const localBySourceId = new Map<string, Diagnostic[]>();
  for (const [sourceId, diagnostics] of partition.localBySourceId) {
    if (changedSourceIds.has(sourceId)) {
      localBySourceId.set(sourceId, structuredClone(replacements.get(sourceId) ?? []));
      continue;
    }
    const nextDiagnostics = structuredClone(diagnostics);
    for (const diagnostic of nextDiagnostics) {
      shiftDiagnosticThroughPatchesInPlace(diagnostic, patches);
    }
    localBySourceId.set(sourceId, nextDiagnostics);
  }
  for (const [sourceId, diagnostics] of replacements) {
    if (!localBySourceId.has(sourceId)) localBySourceId.set(sourceId, structuredClone(diagnostics));
  }
  const global = structuredClone(partition.global);
  for (const diagnostic of global) {
    shiftDiagnosticThroughPatchesInPlace(diagnostic, patches);
  }
  return {
    localBySourceId,
    global
  };
}

function collectDiagnostics(partition: ParseDiagnosticPartition): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const localDiagnostics of partition.localBySourceId.values()) {
    diagnostics.push(...localDiagnostics);
  }
  diagnostics.push(...partition.global);
  return diagnostics.sort(compareDiagnosticPosition);
}

/**
 * The figure with spans moved through the patches. Statements that end
 * before the first patch are unchanged and shared with the previous parse;
 * the rest (including any scope around a patch) are copied.
 */
function shiftFigure(figure: TikzFigure, patches: readonly SourcePatch[]): TikzFigure {
  const firstChange = Math.min(...patches.map((patch) => patch.oldSpan.from));
  const { body, ...rest } = figure;
  return {
    ...cloneShiftingSpans(rest, patches),
    body: body.map((statement) => {
      // An overlay command's head also holds the spans of its bodies, which reach past it.
      const reach = statement.kind === "OverlayGroup" ? statement.groupSpan : statement.span;
      return reach.to < firstChange || standsThroughPatches(reach, patches) ? statement : cloneShiftingSpans(statement, patches);
    })
  };
}

/**
 * A statement no patch reaches whose place the patches keep (they add and
 * remove as much before it): every span in it stands, so it is shared, not
 * copied. Statements on the path to a patch are always copied, as the patched
 * statement is replaced in its parent's body.
 */
function standsThroughPatches(span: Span, patches: readonly SourcePatch[]): boolean {
  if (patches.some((patch) => patch.oldSpan.from <= span.to && span.from <= patch.oldSpan.to)) return false;
  const next = shiftSpanThroughPatches(span, patches);
  return next.from === span.from && next.to === span.to;
}

/**
 * A copy of an AST value with every span shifted through the patches, in one
 * pass (as structuredClone and then shiftSpansDeep: any object with numeric
 * `from` and `to` is a span). Anything but plain objects and arrays falls
 * back to that pair.
 */
function cloneShiftingSpans<T>(value: T, patches: readonly SourcePatch[]): T {
  const copies = new Map<object, unknown>();
  const copy = (current: unknown): unknown => {
    if (!current || typeof current !== "object") return current;
    const known = copies.get(current);
    if (known !== undefined) return known;
    if (Array.isArray(current)) {
      const result: unknown[] = [];
      copies.set(current, result);
      for (const entry of current) result.push(copy(entry));
      return result;
    }
    if (Object.getPrototypeOf(current) !== Object.prototype) {
      const result = shiftSpansDeep(structuredClone(current), patches);
      copies.set(current, result);
      return result;
    }
    if (!isObjectRecord(current)) return current;
    const record = current;
    const result: Record<string, unknown> = {};
    copies.set(current, result);
    for (const key of Object.keys(record)) result[key] = copy(record[key]);
    if (typeof record.from === "number" && typeof record.to === "number") {
      const next = shiftSpanThroughPatches({ from: record.from, to: record.to }, patches);
      result.from = next.from;
      result.to = next.to;
    }
    return result;
  };
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- This internal AST clone preserves every field and only replaces numeric span endpoints with numbers.
  return copy(value) as T;
}

function shiftSpansDeep<T>(value: T, patchesOrDelta: readonly SourcePatch[] | number): T {
  const patches = typeof patchesOrDelta === "number" ? null : patchesOrDelta;
  const delta = typeof patchesOrDelta === "number" ? patchesOrDelta : 0;
  const visited = new WeakSet<object>();
  const visit = (current: unknown): void => {
    if (!current || typeof current !== "object") {
      return;
    }
    if (visited.has(current)) {
      return;
    }
    visited.add(current);
    if (Array.isArray(current)) {
      for (const entry of current) {
        visit(entry);
      }
      return;
    }
    if (
      "from" in current &&
      "to" in current &&
      typeof current.from === "number" &&
      typeof current.to === "number"
    ) {
      const span = { from: current.from, to: current.to };
      const next = patches ? shiftSpanThroughPatches(span, patches) : shiftSpan(span, delta);
      current.from = next.from;
      current.to = next.to;
    }
    for (const child of Object.values(current)) {
      visit(child);
    }
  };
  visit(value);
  return value;
}

function shiftDiagnosticThroughPatchesInPlace(diagnostic: Diagnostic, patches: readonly SourcePatch[]): void {
  diagnostic.span = shiftSpanThroughPatches(diagnostic.span, patches);
}

function shiftDiagnosticInPlace(diagnostic: Diagnostic, delta: number): void {
  diagnostic.span = shiftSpan(diagnostic.span, delta);
}

function shiftSpan(span: Span, delta: number): Span {
  return {
    from: span.from + delta,
    to: span.to + delta
  };
}

function shiftSpanThroughPatches(span: Span, patches: readonly SourcePatch[]): Span {
  let next = { ...span };
  // All old spans refer to the same source. Apply right to left so a
  // replacement cannot shift a span into the range of a later patch.
  for (let index = patches.length - 1; index >= 0; index--) {
    const patch = patches[index];
    if (!patch) {
      throw new Error(`Missing source patch at index ${index}`);
    }
    next = shiftSpanThroughSinglePatch(next, patch);
  }
  return next;
}

function shiftSpanThroughSinglePatch(span: Span, patch: SourcePatch): Span {
  const oldSpan = patch.oldSpan;
  const newSpan = { from: oldSpan.from, to: oldSpan.from + patch.replacement.length };
  const delta = width(newSpan) - width(oldSpan);
  if (span.to <= oldSpan.from) {
    return span;
  }
  if (span.from >= oldSpan.to) {
    return {
      from: span.from + delta,
      to: span.to + delta
    };
  }
  if (span.from >= oldSpan.from && span.to <= oldSpan.to) {
    if (span.from === oldSpan.from && span.to === oldSpan.to) {
      return { ...newSpan };
    }
    const relativeFrom = span.from - oldSpan.from;
    const relativeTo = span.to - oldSpan.from;
    return {
      from: newSpan.from + Math.min(relativeFrom, width(newSpan)),
      to: newSpan.from + Math.min(relativeTo, width(newSpan))
    };
  }
  return {
    from: span.from,
    to: span.to + delta
  };
}

function width(span: Span): number {
  return span.to - span.from;
}

function spansOverlap(left: Span, right: Span): boolean {
  return left.from < right.to && right.from < left.to;
}

function resolveFigureDelimiterSpans(figures: readonly TikzFigureInventoryItem[], figureSpan: Span): {
  begin: Span;
  end: Span;
} {
  const figure = figures.find((candidate) => candidate.span.from === figureSpan.from && candidate.span.to === figureSpan.to);
  if (!figure) {
    throw new Error("Active figure is missing from the inventory");
  }
  return {
    begin: figure.beginSpan,
    end: figure.endSpan
  };
}

function getStatementAtPath(figure: TikzFigure, parentPath: readonly number[], index: number): Statement | null {
  const entry = getBodyAtPath(figure, parentPath).at(index);
  return entry && !isAxisCommand(entry) ? entry : null;
}

function setStatementAtPath(figure: TikzFigure, parentPath: readonly number[], index: number, statement: Statement): void {
  const body = getBodyAtPath(figure, parentPath);
  body[index] = statement;
}

function getBodyAtPath(figure: TikzFigure, parentPath: readonly number[]): Array<Statement | AxisBodyItem> {
  let body: Array<Statement | AxisBodyItem> = figure.body;
  for (const scopeIndex of parentPath) {
    const statement = body.at(scopeIndex);
    if (statement?.kind !== "Scope" && statement?.kind !== "Axis") {
      throw new Error(`Expected scope or axis at path ${parentPath.join("/")}`);
    }
    body = statement.body;
  }
  return body;
}

function findContainingStatementRef(
  refsBySourceId: ReadonlyMap<string, StatementRef>,
  span: Span
): StatementRef | null {
  let best: StatementRef | null = null;
  // Text inserted right at a statement's start or end lands outside its shifted
  // span, so the statement does not own it: reparsing it would never read it.
  const insertion = span.from === span.to;
  for (const ref of refsBySourceId.values()) {
    if (insertion ? ref.span.from < span.from && span.to < ref.span.to : ref.span.from <= span.from && ref.span.to >= span.to) {
      if (!best || width(ref.span) < width(best.span)) {
        best = ref;
      }
    }
  }
  return best;
}

function normalizeSourceIds(sourceIds: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const sourceId of sourceIds) {
    const normalized = sourceId.trim();
    if (!normalized) {
      continue;
    }
    unique.add(normalized);
  }
  return [...unique];
}

function normalizePatches(patches: readonly SourcePatch[]): SourcePatch[] {
  return [...patches]
    .filter((patch) => patch.oldSpan.from <= patch.oldSpan.to && patch.newSpan.from <= patch.newSpan.to)
    .sort((left, right) => left.oldSpan.from - right.oldSpan.from);
}

function revisionsMatch(left: number | null | undefined, right: number | null | undefined): boolean {
  return left != null && right != null && left === right;
}

function applyPatchesToSource(source: string, patches: readonly SourcePatch[]): string | null {
  let cursor = 0;
  let output = "";
  for (const patch of patches) {
    if (patch.oldSpan.from < cursor || patch.oldSpan.to > source.length) {
      return null;
    }
    output += source.slice(cursor, patch.oldSpan.from);
    output += patch.replacement;
    cursor = patch.oldSpan.to;
  }
  output += source.slice(cursor);
  return output;
}

function deriveSingleSourcePatch(previous: string, next: string): SourcePatch[] {
  if (previous === next) {
    return [];
  }

  let prefix = 0;
  const limit = Math.min(previous.length, next.length);
  while (prefix < limit && previous.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix += 1;
  }

  let previousSuffix = previous.length;
  let nextSuffix = next.length;
  while (
    previousSuffix > prefix &&
    nextSuffix > prefix &&
    previous.charCodeAt(previousSuffix - 1) === next.charCodeAt(nextSuffix - 1)
  ) {
    previousSuffix -= 1;
    nextSuffix -= 1;
  }

  return [
    {
      oldSpan: { from: prefix, to: previousSuffix },
      newSpan: { from: prefix, to: nextSuffix },
      replacement: sourceSlice(next, { from: prefix, to: nextSuffix })
    }
  ];
}

function isWholeStatementPatch(cache: CachedIncrementalParseState, patch: SourcePatch): boolean {
  for (const ref of cache.statementRefsBySourceId.values()) {
    if (ref.span.from === patch.oldSpan.from && ref.span.to === patch.oldSpan.to) {
      return true;
    }
  }
  return false;
}

function countStatements(statements: readonly Statement[]): number {
  let count = 0;
  for (const statement of statements) {
    count += 1;
    const nested = nestedStatements(statement);
    if (nested) {
      count += countStatements(nested);
    }
  }
  return count;
}
