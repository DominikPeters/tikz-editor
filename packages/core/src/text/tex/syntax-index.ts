import { requireArrayValue } from "../../utils/collections.js";
import { TreeFragment, type SyntaxNodeRef, type Tree } from "@lezer/common";
import type { LRParser } from "@lezer/lr";

import type { Span } from "../../ast/types.js";
import { TexWeightedLruCache } from "./cache.js";
import { maskTexRecovery, NO_TEX_RECOVERY, scanTexRecovery } from "./recovery.js";

// Callers index both node text and whole documents, and every document edit
// is a new key; an index retains roughly 50 bytes per source character, so
// the budget is in bytes (a few large decks, or many short texts).
const SYNTAX_INDEX_CACHE_LIMIT = 128;
const SYNTAX_INDEX_CACHE_BYTES = 32 * 1024 * 1024;
const OPAQUE_ENVIRONMENT_NAMES = [
  "BVerbatim",
  "Verbatim",
  "alltt",
  "lstlisting",
  "minted",
  "semiverbatim",
  "verbatim",
  "verbatim*",
] as const;

export type TexSyntaxArgumentKind = "required" | "optional" | "overlay";

export interface TexSyntaxControlSequence {
  readonly name: string;
  readonly kind: "word" | "symbol";
  /** The control sequence itself, excluding an immediately following star. */
  readonly commandSpan: Span;
  /** The complete command token, including an immediately following star. */
  readonly span: Span;
  readonly starSpan: Span | null;
}

export interface TexSyntaxSpan extends Span {
  readonly recovered: boolean;
}

export interface TexSyntaxDelimitedArgument {
  readonly kind: TexSyntaxArgumentKind;
  readonly span: Span;
  readonly contentSpan: Span;
  readonly complete: boolean;
  readonly recovered: boolean;
}

export interface TexSyntaxEnvironmentBoundary {
  readonly kind: "begin" | "end";
  readonly name: string;
  readonly span: Span;
  readonly commandSpan: Span;
  readonly nameSpan: Span;
  readonly recovered: boolean;
  readonly opaque: boolean;
}

export interface TexSyntaxOpaqueEnvironment {
  readonly name: string;
  readonly span: Span;
  readonly beginSpan: Span;
  readonly bodySpan: Span;
  readonly endSpan: Span | null;
  readonly recovered: boolean;
}

export interface TexSyntaxMatchedEnvironment {
  readonly name: string;
  readonly begin: TexSyntaxEnvironmentBoundary;
  readonly end: TexSyntaxEnvironmentBoundary;
  readonly span: Span;
  readonly contentSpan: Span;
}

export interface TexSyntaxIndex {
  readonly source: string;
  /** The text the tree was parsed from: `source` with any masks applied. */
  readonly parseSource: string;
  /**
   * Whether the tree is the one a fresh parse gives. It is, unless it was
   * reparsed from an earlier tree and recovered from errors: how Lezer
   * recovers depends on what it reused (see `reparseChanges`).
   */
  readonly exact: boolean;
  readonly tree: Tree;
  readonly controls: readonly TexSyntaxControlSequence[];
  readonly environmentBoundaries: readonly TexSyntaxEnvironmentBoundary[];
  readonly comments: readonly TexSyntaxSpan[];
  readonly whitespace: readonly TexSyntaxSpan[];
  readonly groups: readonly TexSyntaxDelimitedArgument[];
  readonly optionalArguments: readonly TexSyntaxDelimitedArgument[];
  readonly overlayArguments: readonly TexSyntaxDelimitedArgument[];
  readonly opaqueEnvironments: readonly TexSyntaxOpaqueEnvironment[];
  readonly errors: readonly TexSyntaxSpan[];
  readonly controlByStart: ReadonlyMap<number, TexSyntaxControlSequence>;
  readonly environmentBoundaryByStart: ReadonlyMap<
    number,
    TexSyntaxEnvironmentBoundary
  >;
  readonly triviaEndByStart: ReadonlyMap<number, number>;
  readonly commentEndByStart: ReadonlyMap<number, number>;
  readonly whitespaceEndByStart: ReadonlyMap<number, number>;
  readonly textEndByStart: ReadonlyMap<number, number>;
  readonly groupByStart: ReadonlyMap<number, TexSyntaxDelimitedArgument>;
  readonly optionalArgumentByStart: ReadonlyMap<
    number,
    TexSyntaxDelimitedArgument
  >;
  readonly overlayArgumentByStart: ReadonlyMap<
    number,
    TexSyntaxDelimitedArgument
  >;
  controlsIn(range: Span): readonly TexSyntaxControlSequence[];
  environmentBoundariesIn(
    range: Span
  ): readonly TexSyntaxEnvironmentBoundary[];
  argumentAfter(
    offset: number,
    kind: TexSyntaxArgumentKind,
    limit: number
  ): TexSyntaxDelimitedArgument | null;
}

const syntaxIndexCache = new WeakMap<LRParser, TexWeightedLruCache<string, TexSyntaxIndex>>();
const matchedEnvironmentCache = new WeakMap<
  TexSyntaxIndex,
  ReadonlyMap<number, TexSyntaxMatchedEnvironment>
>();

// Recent indexes per parser. Successive sources are usually one edit apart
// (typing), so a new index reparses from the tree of the one sharing most
// text with it rather than afresh, and takes its place. A document's render
// also indexes fragments of it (captions, notes, footnotes) with the same
// parser; when too many are kept the smallest goes first, since a fragment
// reparses quickly from scratch and a whole document does not.
const RECENT_INDEX_LIMIT = 8;
const recentIndexesByParser = new WeakMap<LRParser, TexSyntaxIndex[]>();

export function getTexSyntaxIndex(
  source: string,
  parser: LRParser
): TexSyntaxIndex {
  const recent = recentIndexesByParser.get(parser) ?? [];
  let reparsedFrom: TexSyntaxIndex | null = null;
  const index = cachedIndex(syntaxIndexCache, parser, source, () => {
    let best: { index: TexSyntaxIndex; change: ReturnType<typeof changedSpan>; unchanged: number } | null = null;
    for (const candidate of recent) {
      const change = changedSpan(candidate.source, source);
      const unchanged = change.fromA + candidate.source.length - change.toA;
      if (!best || unchanged > best.unchanged) best = { index: candidate, change, unchanged };
    }
    if (!best || best.unchanged === 0) return buildTexSyntaxIndex(source, parser);
    reparsedFrom = best.index;
    return buildTexSyntaxIndex(source, parser, { previous: best.index });
  });
  rememberRecentIndex(parser, index, reparsedFrom);
  return index;
}

/**
 * The index of `source` as a fresh parse gives it. The shared index is
 * replaced when it is not exact, so everything reading it agrees.
 */
export function getExactTexSyntaxIndex(
  source: string,
  parser: LRParser
): TexSyntaxIndex {
  const index = getTexSyntaxIndex(source, parser);
  if (index.exact) return index;
  const exact = buildTexSyntaxIndex(source, parser);
  syntaxIndexCache.get(parser)?.set(source, exact, source.length * 64 + 4096);
  rememberRecentIndex(parser, exact, index);
  return exact;
}

/** Put `index` first among the recent ones, in place of the one it replaces. */
function rememberRecentIndex(parser: LRParser, index: TexSyntaxIndex, replaced: TexSyntaxIndex | null): void {
  let recent = (recentIndexesByParser.get(parser) ?? []).filter((entry) => entry !== index && entry !== replaced);
  recent = [index, ...recent];
  // The history is a second owner of indexes, independent of the reusable
  // cache. Its count limit alone could pin eight arbitrarily large documents.
  // Preserve one oversized current document so indexing its small captions
  // does not discard the only tree from which its next edit can reparse.
  const oversized = recent.find((entry) => syntaxIndexBytes(entry.source) > SYNTAX_INDEX_CACHE_BYTES);
  recent = recent.filter((entry) => entry === oversized || syntaxIndexBytes(entry.source) <= SYNTAX_INDEX_CACHE_BYTES);
  let bytes = recent.reduce((sum, entry) => sum + (entry === oversized ? 0 : syntaxIndexBytes(entry.source)), 0);
  while (recent.length > RECENT_INDEX_LIMIT || bytes > SYNTAX_INDEX_CACHE_BYTES) {
    const candidates = recent.slice(1).filter((entry) => entry !== oversized);
    if (candidates.length === 0) break;
    const smallest = candidates.reduce((min, entry) => entry.source.length < min.source.length ? entry : min);
    recent = recent.filter((entry) => entry !== smallest);
    bytes -= syntaxIndexBytes(smallest.source);
  }
  recentIndexesByParser.set(parser, recent);
}

function syntaxIndexBytes(source: string): number {
  return source.length * 64 + 4096;
}

/** Whether two trees have the same nodes at the same places. */
export function sameSyntaxTree(left: Tree, right: Tree): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  const a = left.cursor(), b = right.cursor();
  for (;;) {
    if (a.type !== b.type || a.from !== b.from || a.to !== b.to) return false;
    const more = a.next();
    if (more !== b.next()) return false;
    if (!more) return true;
  }
}

/** The single span where `previous` and `next` differ, as a Lezer change. */
function changedSpan(previous: string, next: string): { fromA: number; toA: number; fromB: number; toB: number } {
  let prefix = 0;
  const limit = Math.min(previous.length, next.length);
  while (prefix < limit && previous.charCodeAt(prefix) === next.charCodeAt(prefix)) prefix += 1;
  let previousEnd = previous.length;
  let nextEnd = next.length;
  while (previousEnd > prefix && nextEnd > prefix && previous.charCodeAt(previousEnd - 1) === next.charCodeAt(nextEnd - 1)) {
    previousEnd -= 1;
    nextEnd -= 1;
  }
  return { fromA: prefix, toA: previousEnd, fromB: prefix, toB: nextEnd };
}

/**
 * What Lezer must reparse: the text that changed, and the previous parse's
 * error recoveries. An error-free reparse equals a fresh parse. How Lezer
 * recovers from an error depends on what it reused, so a recovery kept from
 * an earlier tree often differs from a fresh parse's; reparsing recoveries
 * makes that rare, though not impossible.
 */
function reparseChanges(
  previous: TexSyntaxIndex,
  parseSource: string
): { fromA: number; toA: number; fromB: number; toB: number }[] {
  const change = changedSpan(previous.parseSource, parseSource);
  const shift = change.toB - change.fromB - (change.toA - change.fromA);
  const spans = [{ from: change.fromA, to: change.toA }, ...previous.errors]
    .sort((left, right) => left.from - right.from);
  const merged: { from: number; to: number }[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
    else merged.push({ from: span.from, to: span.to });
  }
  // Spans before the change keep their offsets; spans after it shift.
  return merged.map(({ from, to }) => ({
    fromA: from,
    toA: to,
    fromB: from <= change.fromA ? from : from + shift,
    toB: to < change.toA ? to : to + shift,
  }));
}

function cachedIndex(
  caches: WeakMap<LRParser, TexWeightedLruCache<string, TexSyntaxIndex>>,
  parser: LRParser,
  source: string,
  build: () => TexSyntaxIndex
): TexSyntaxIndex {
  let cache = caches.get(parser);
  if (!cache) {
    cache = new TexWeightedLruCache(SYNTAX_INDEX_CACHE_LIMIT, SYNTAX_INDEX_CACHE_BYTES);
    caches.set(parser, cache);
  }
  const cached = cache.get(source);
  if (cached) {
    return cached;
  }
  const index = build();
  cache.set(source, index, source.length * 64 + 4096);
  return index;
}

const recoveredIndexCache = new WeakMap<LRParser, TexWeightedLruCache<string, TexSyntaxIndex>>();

/**
 * The syntax index of `source` with its unbalanced openers and closers
 * masked out of the parse (T1), so that the parser's own error recovery
 * cannot spread past the construct being edited: `\textbf{bo` in one
 * item leaves the list around it intact. Balanced source parses as with
 * `getTexSyntaxIndex`.
 */
export function getRecoveredTexSyntaxIndex(
  source: string,
  parser: LRParser
): TexSyntaxIndex {
  const recovery = scanTexRecovery(source);
  const parseSource = recovery === NO_TEX_RECOVERY ? source : maskTexRecovery(source, recovery);
  if (parseSource === source) {
    return getTexSyntaxIndex(source, parser);
  }
  return cachedIndex(recoveredIndexCache, parser, source, () => buildTexSyntaxIndex(source, parser, { parseSource }));
}

const OPAQUE_ENVIRONMENT_BEGIN = new RegExp(`\\\\begin\\{(${OPAQUE_ENVIRONMENT_NAMES.map(name => name.replace("*", "\\*")).join("|")})\\}`, "uy");
const TOKENIZED_VERBATIM_BOUNDARY = /\\(begin|end)\{(alltt|semiverbatim)\}/uy;

/**
 * The text as LaTeX reads its verbatim material, for the parser (same
 * length):
 *
 * - The material of each `\verb` (and `\verb*`) is masked: LaTeX reads it
 *   with every special character made other, from the delimiter after the
 *   command to that delimiter's next occurrence on the line, so its braces,
 *   `%` and `\end{frame}` are characters, not structure. The command stays;
 *   the rest is the mask `0`, text that never joins a control word.
 * - With `tokenizeEnvironments`, alltt and Beamer's semiverbatim, whose
 *   `\`, `{` and `}` keep their meaning: their commands, groups and overlay
 *   specifications are TeX's. Their names are masked (capitalized) so the
 *   parser does not take them as opaque environments, and the specials they
 *   make other (`%$&#^_~`) are masked as text. The shared index keeps them
 *   opaque, so that their source cannot change the document's structure.
 *
 * Comments and opaque environments' bodies are left as they are.
 */
export function maskTexVerbatimSyntax(text: string, tokenizeEnvironments = false): string {
  if (!text.includes("\\verb") && !(tokenizeEnvironments && (text.includes("{alltt}") || text.includes("{semiverbatim}")))) return text;
  const masked = text.split("");
  const state = { changed: false };
  const mask = (from: number, to: number, replacement?: string) => {
    for (let index = from; index < to; index++) masked[index] = replacement?.[index - from] ?? "0";
    state.changed = true;
  };
  let tokenized: string | null = null;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (tokenized !== null && "%$&#^_~".includes(char ?? "")) {
      mask(at, at + 1);
    } else if (char === "%") {
      const end = text.indexOf("\n", at);
      if (end < 0) break;
      at = end;
    } else if (char === "\\") {
      TOKENIZED_VERBATIM_BOUNDARY.lastIndex = at;
      const boundary = TOKENIZED_VERBATIM_BOUNDARY.exec(text);
      if (tokenizeEnvironments && boundary && (boundary[1] === "begin" ? tokenized === null : tokenized === boundary[2])) {
        const name = boundary[2] ?? "";
        const nameFrom = at + (boundary[1] ?? "").length + 2;
        mask(nameFrom, nameFrom + 1, name.charAt(0).toUpperCase());
        tokenized = boundary[1] === "begin" ? name : null;
        at += boundary[0].length - 1;
        continue;
      }
      OPAQUE_ENVIRONMENT_BEGIN.lastIndex = at;
      const opaque = tokenized === null ? OPAQUE_ENVIRONMENT_BEGIN.exec(text) : null;
      if (opaque) {
        const end = text.indexOf(`\\end{${opaque[1]}}`, at + opaque[0].length);
        if (end < 0) break;
        at = end;
        continue;
      }
      if (!text.startsWith("verb", at + 1) || /[A-Za-z@]/u.test(text[at + 5] ?? "")) {
        at++;
        continue;
      }
      let from = at + 5;
      if (text[from] === "*") from++;
      while (text[from] === " " || text[from] === "\t") from++;
      const delimiter = text[from];
      if (delimiter === undefined || delimiter === "\n" || delimiter === "\r") {
        at = from - 1;
        continue;
      }
      let to = from + 1;
      while (to < text.length && text[to] !== delimiter && text[to] !== "\n" && text[to] !== "\r") to++;
      if (text[to] === delimiter) to++;
      mask(from, to);
      at = to - 1;
    }
  }
  return state.changed ? masked.join("") : text;
}

const tokenizedVerbatimIndexCache = new WeakMap<LRParser, TexWeightedLruCache<string, TexSyntaxIndex>>();

/**
 * The index of `index`'s source with alltt and semiverbatim read as TeX
 * reads them (maskTexVerbatimSyntax's `tokenizeEnvironments`), for what
 * executes inside them, such as overlay specifications; `index` itself
 * when the source has neither.
 */
export function tokenizedVerbatimTexSyntaxIndex(index: TexSyntaxIndex, parser: LRParser): TexSyntaxIndex {
  const parseSource = maskTexVerbatimSyntax(index.parseSource, true);
  if (parseSource === index.parseSource) return index;
  // Sources that differ only where they are masked parse alike: key by both.
  return cachedIndex(tokenizedVerbatimIndexCache, parser, `${index.source}\u0000${parseSource}`, () => buildTexSyntaxIndex(index.source, parser, { parseSource }));
}

export function buildTexSyntaxIndex(
  source: string,
  parser: LRParser,
  options: {
    parseSource?: string;
    /**
     * An index to reparse from. Lezer is told what changed by diffing the
     * texts parsed, not the sources: masks differ between the two parses
     * wherever they appear, vanish or move, not only where the source does.
     */
    previous?: TexSyntaxIndex;
  } = {}
): TexSyntaxIndex {
  const parseSource = maskTexVerbatimSyntax(options.parseSource ?? source);
  if (parseSource.length !== source.length) {
    throw new Error("A TeX syntax parse source must preserve source length.");
  }
  const previous = options.previous;
  const fragments = previous
    ? TreeFragment.applyChanges(
        TreeFragment.addTree(previous.tree),
        reparseChanges(previous, parseSource)
      )
    : undefined;
  const tree = parser.parse(parseSource, fragments);
  const controlsByStart = new Map<number, TexSyntaxControlSequence>();
  const boundariesByStart = new Map<
    number,
    TexSyntaxEnvironmentBoundary
  >();
  const comments: TexSyntaxSpan[] = [];
  const whitespace: TexSyntaxSpan[] = [];
  const groups: TexSyntaxDelimitedArgument[] = [];
  const optionalArguments: TexSyntaxDelimitedArgument[] = [];
  const overlayArguments: TexSyntaxDelimitedArgument[] = [];
  const opaqueEnvironments: TexSyntaxOpaqueEnvironment[] = [];
  const errors: TexSyntaxSpan[] = [];
  const triviaEndByStart = new Map<number, number>();
  const commentEndByStart = new Map<number, number>();
  const whitespaceEndByStart = new Map<number, number>();
  const textEndByStart = new Map<number, number>();
  const groupByStart = new Map<number, TexSyntaxDelimitedArgument>();
  const optionalArgumentByStart = new Map<
    number,
    TexSyntaxDelimitedArgument
  >();
  const overlayArgumentByStart = new Map<
    number,
    TexSyntaxDelimitedArgument
  >();

  tree.iterate({
    enter(node) {
      if (node.type.isError) {
        errors.push({
          from: node.from,
          to: node.to,
          recovered: true,
        });
        return;
      }
      if (node.name === "ControlSequence" || node.name === "IncludeGraphicsCmd" || node.name === "EnvironmentDefinitionCmd" || node.name === "CommandDefinitionCmd") {
        addControl(source, node, controlsByStart);
      } else if (node.name === "BeginCommand") {
        addEnvironmentControl(source, node.from, "begin", controlsByStart);
      } else if (node.name === "EndCommand") {
        addEnvironmentControl(source, node.from, "end", controlsByStart);
      } else if (node.name === "Comment") {
        const span = syntaxSpan(node);
        comments.push(span);
        triviaEndByStart.set(node.from, node.to);
        commentEndByStart.set(node.from, node.to);
      } else if (node.name === "Whitespace") {
        const span = syntaxSpan(node);
        whitespace.push(span);
        triviaEndByStart.set(node.from, node.to);
        whitespaceEndByStart.set(node.from, node.to);
      } else if (node.name === "Text") {
        textEndByStart.set(node.from, node.to);
      } else if (node.name === "Group" || node.name === "MathGroup" || node.name === "DefinitionBody") {
        addArgument(
          source,
          node,
          "required",
          "{",
          "}",
          groups,
          groupByStart
        );
      } else if (node.name === "OptionalArgument") {
        addArgument(
          source,
          node,
          "optional",
          "[",
          "]",
          optionalArguments,
          optionalArgumentByStart
        );
      } else if (node.name === "OverlaySpecification") {
        addArgument(
          source,
          node,
          "overlay",
          "<",
          ">",
          overlayArguments,
          overlayArgumentByStart
        );
      } else if (
        node.name === "BeginEnvironment" ||
        node.name === "BeginMathEnvironment"
      ) {
        addEnvironmentBoundary(
          source,
          node,
          "begin",
          false,
          boundariesByStart,
          controlsByStart
        );
      } else if (
        node.name === "EndEnvironment" ||
        node.name === "EndMathEnvironment"
      ) {
        addEnvironmentBoundary(
          source,
          node,
          "end",
          false,
          boundariesByStart,
          controlsByStart
        );
      } else if (node.name === "OpaqueEnvironment") {
        const opaque = opaqueEnvironmentFromSyntax(source, node);
        if (opaque) {
          opaqueEnvironments.push(opaque);
          addOpaqueBoundary(
            source,
            opaque,
            "begin",
            boundariesByStart,
            controlsByStart
          );
          if (opaque.endSpan) {
            addOpaqueBoundary(
              source,
              opaque,
              "end",
              boundariesByStart,
              controlsByStart
            );
          }
        }
      }
      return;
    },
  });

  markRecovered(groups, errors);
  markRecovered(optionalArguments, errors);
  markRecovered(overlayArguments, errors);
  markRecovered([...boundariesByStart.values()], errors);
  markRecovered(opaqueEnvironments, errors);
  // Lezer's preorder traversal is source ordered. Maps preserve that
  // insertion order, including the begin/end pair projected atomically from
  // an opaque token, so no post-parse sorting pass is required.
  const controls = [...controlsByStart.values()];
  const environmentBoundaries = [...boundariesByStart.values()];

  const index: TexSyntaxIndex = {
    source,
    parseSource,
    exact: !previous || errors.length === 0,
    tree,
    controls,
    environmentBoundaries,
    comments,
    whitespace,
    groups,
    optionalArguments,
    overlayArguments,
    opaqueEnvironments,
    errors,
    controlByStart: controlsByStart,
    environmentBoundaryByStart: boundariesByStart,
    triviaEndByStart,
    commentEndByStart,
    whitespaceEndByStart,
    textEndByStart,
    groupByStart,
    optionalArgumentByStart,
    overlayArgumentByStart,
    controlsIn(range) {
      return valuesInRange(controls, range, (control) => control.span.from);
    },
    environmentBoundariesIn(range) {
      return valuesInRange(
        environmentBoundaries,
        range,
        (boundary) => boundary.span.from
      );
    },
    argumentAfter(offset, kind, limit) {
      if (offset < 0 || offset > limit || limit > source.length) {
        return null;
      }
      let cursor = offset;
      for (
        let triviaEnd = triviaEndByStart.get(cursor);
        triviaEnd !== undefined && triviaEnd <= limit;
        triviaEnd = triviaEndByStart.get(cursor)
      ) {
        cursor = triviaEnd;
      }
      const argument = argumentMapForKind(
        kind,
        groupByStart,
        optionalArgumentByStart,
        overlayArgumentByStart
      ).get(cursor);
      return argument && argument.span.to <= limit ? argument : null;
    },
  };
  return index;
}

export function matchTexSyntaxEnvironments(
  index: TexSyntaxIndex
): ReadonlyMap<number, TexSyntaxMatchedEnvironment> {
  const cached = matchedEnvironmentCache.get(index);
  if (cached) {
    return cached;
  }
  const matched = new Map<number, TexSyntaxMatchedEnvironment>();
  const stack: TexSyntaxEnvironmentBoundary[] = [];
  for (const boundary of index.environmentBoundaries) {
    if (boundary.kind === "begin") {
      stack.push(boundary);
      continue;
    }
    const begin = stack.at(-1);
    if (begin?.name !== boundary.name) {
      continue;
    }
    stack.pop();
    if (begin.recovered || boundary.recovered) {
      continue;
    }
    matched.set(begin.span.from, {
      name: begin.name,
      begin,
      end: boundary,
      span: { from: begin.span.from, to: boundary.span.to },
      contentSpan: { from: begin.span.to, to: boundary.span.from },
    });
  }
  matchedEnvironmentCache.set(index, matched);
  return matched;
}

function addControl(
  source: string,
  node: SyntaxNodeRef,
  controlsByStart: Map<number, TexSyntaxControlSequence>
): void {
  if (controlsByStart.has(node.from)) {
    return;
  }
  if (source.charCodeAt(node.from) !== 92 || node.to <= node.from + 1) {
    return;
  }
  const first = source.charCodeAt(node.from + 1);
  const word =
    first === 64 ||
    (first >= 65 && first <= 90) ||
    (first >= 97 && first <= 122);
  const name = source.slice(node.from + 1, node.to);
  if (
    !word &&
    (name.length !== 1 || first === 10 || first === 13)
  ) {
    return;
  }
  const starSpan =
    word && source[node.to] === "*"
      ? { from: node.to, to: node.to + 1 }
      : null;
  controlsByStart.set(node.from, {
    name,
    kind: word ? "word" : "symbol",
    commandSpan: { from: node.from, to: node.to },
    span: { from: node.from, to: starSpan?.to ?? node.to },
    starSpan,
  });
}

function addEnvironmentControl(
  source: string,
  from: number,
  name: "begin" | "end",
  controlsByStart: Map<number, TexSyntaxControlSequence>
): void {
  const to = from + name.length + 1;
  if (
    controlsByStart.has(from) ||
    source.slice(from, to) !== `\\${name}`
  ) {
    return;
  }
  controlsByStart.set(from, {
    name,
    kind: "word",
    commandSpan: { from, to },
    span: { from, to },
    starSpan: null,
  });
}

function addArgument(
  source: string,
  node: SyntaxNodeRef,
  kind: TexSyntaxArgumentKind,
  open: string,
  close: string,
  target: TexSyntaxDelimitedArgument[],
  byStart: Map<number, TexSyntaxDelimitedArgument>
): void {
  if (source[node.from] !== open || byStart.has(node.from)) {
    return;
  }
  const complete = node.to > node.from && source[node.to - 1] === close;
  const argument: TexSyntaxDelimitedArgument = {
    kind,
    span: { from: node.from, to: node.to },
    contentSpan: {
      from: Math.min(node.to, node.from + 1),
      to: Math.max(node.from + 1, node.to - (complete ? 1 : 0)),
    },
    complete,
    recovered: !complete,
  };
  target.push(argument);
  byStart.set(node.from, argument);
}

function addEnvironmentBoundary(
  source: string,
  node: SyntaxNodeRef,
  kind: "begin" | "end",
  opaque: boolean,
  boundariesByStart: Map<number, TexSyntaxEnvironmentBoundary>,
  controlsByStart: Map<number, TexSyntaxControlSequence>
): void {
  if (boundariesByStart.has(node.from)) {
    return;
  }
  const prefix = `\\${kind}{`;
  if (!source.startsWith(prefix, node.from)) {
    return;
  }
  const contentFrom = node.from + prefix.length;
  const complete = node.to > contentFrom && source[node.to - 1] === "}";
  const rawContentTo = Math.max(contentFrom, node.to - (complete ? 1 : 0));
  const nameSpan = trimSourceSpan(source, {
    from: contentFrom,
    to: rawContentTo,
  });
  const name = source.slice(nameSpan.from, nameSpan.to);
  if (!name) {
    return;
  }
  const commandTo = node.from + kind.length + 1;
  const boundary: TexSyntaxEnvironmentBoundary = {
    kind,
    name,
    span: { from: node.from, to: node.to },
    commandSpan: { from: node.from, to: commandTo },
    nameSpan,
    recovered: !complete,
    opaque,
  };
  boundariesByStart.set(node.from, boundary);
  addEnvironmentControl(source, node.from, kind, controlsByStart);
}

function opaqueEnvironmentFromSyntax(
  source: string,
  node: SyntaxNodeRef
): TexSyntaxOpaqueEnvironment | null {
  const token = node.node.firstChild;
  if (
    !token ||
    (token.name !== "OpaqueEnvironmentToken" &&
      token.name !== "UnterminatedOpaqueEnvironmentToken")
  ) {
    return null;
  }
  const name = OPAQUE_ENVIRONMENT_NAMES.find((candidate) =>
    source.startsWith(`\\begin{${candidate}}`, token.from)
  );
  if (!name) {
    return null;
  }
  const beginSpan = {
    from: token.from,
    to: token.from + `\\begin{${name}}`.length,
  };
  const endMarker = `\\end{${name}}`;
  const complete =
    token.name === "OpaqueEnvironmentToken" &&
    source.startsWith(endMarker, token.to - endMarker.length);
  const endSpan = complete
    ? { from: token.to - endMarker.length, to: token.to }
    : null;
  return {
    name,
    span: { from: node.from, to: node.to },
    beginSpan,
    bodySpan: {
      from: beginSpan.to,
      to: endSpan?.from ?? token.to,
    },
    endSpan,
    recovered: !complete,
  };
}

function addOpaqueBoundary(
  source: string,
  opaque: TexSyntaxOpaqueEnvironment,
  kind: "begin" | "end",
  boundariesByStart: Map<number, TexSyntaxEnvironmentBoundary>,
  controlsByStart: Map<number, TexSyntaxControlSequence>
): void {
  const span = kind === "begin" ? opaque.beginSpan : opaque.endSpan;
  if (!span) {
    return;
  }
  const nameFrom = span.from + kind.length + 2;
  const nameSpan = {
    from: nameFrom,
    to: span.to - 1,
  };
  boundariesByStart.set(span.from, {
    kind,
    name: opaque.name,
    span,
    commandSpan: {
      from: span.from,
      to: span.from + kind.length + 1,
    },
    nameSpan,
    recovered: false,
    opaque: true,
  });
  addEnvironmentControl(source, span.from, kind, controlsByStart);
}

function syntaxSpan(node: SyntaxNodeRef): TexSyntaxSpan {
  return {
    from: node.from,
    to: node.to,
    recovered: false,
  };
}

function markRecovered(
  values: readonly { readonly span: Span; readonly recovered: boolean }[],
  errors: readonly TexSyntaxSpan[]
): void {
  for (const value of values) {
    if (!value.recovered && containsError(errors, value.span)) {
      (value as { recovered: boolean }).recovered = true;
    }
  }
}

function containsError(
  errors: readonly TexSyntaxSpan[],
  span: Span
): boolean {
  let low = 0;
  let high = errors.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((errors[middle]?.from ?? Number.POSITIVE_INFINITY) < span.from) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  for (let index = low; index < errors.length; index += 1) {
    const error = errors[index];
    if (!error || error.from > span.to) {
      return false;
    }
    if (error.to <= span.to) {
      return true;
    }
  }
  return false;
}

function trimSourceSpan(source: string, span: Span): Span {
  let from = span.from;
  let to = span.to;
  while (from < to && /\s/u.test(source[from] ?? "")) {
    from += 1;
  }
  while (to > from && /\s/u.test(source[to - 1] ?? "")) {
    to -= 1;
  }
  return { from, to };
}

function argumentMapForKind(
  kind: TexSyntaxArgumentKind,
  groups: ReadonlyMap<number, TexSyntaxDelimitedArgument>,
  optional: ReadonlyMap<number, TexSyntaxDelimitedArgument>,
  overlay: ReadonlyMap<number, TexSyntaxDelimitedArgument>
): ReadonlyMap<number, TexSyntaxDelimitedArgument> {
  if (kind === "required") {
    return groups;
  }
  return kind === "optional" ? optional : overlay;
}

function valuesInRange<T>(
  values: readonly T[],
  range: Span,
  position: (value: T) => number
): readonly T[] {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (position(requireArrayValue(values, middle)) < range.from) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const result: T[] = [];
  for (let index = low; index < values.length; index += 1) {
    const value = requireArrayValue(values, index);
    if (position(value) >= range.to) {
      break;
    }
    result.push(value);
  }
  return result;
}
