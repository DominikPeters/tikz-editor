import { englishDefaults } from '../languages/en.js';
import type { Hyphenator } from './hyphenate.js';
import type { DiscretionaryMeasurement, MeasurementService } from './measure.js';
import type { BreakRef, ParagraphRun, TextRun } from './types.js';

export interface BoxItem {
  kind: 'box';
  width: number;
  payload: {
    runIndex: number;
    runKind: 'text' | 'math';
    text?: string;
  };
}

export interface GlueItem {
  kind: 'glue';
  width: number;
  stretch: number;
  /** Infinite stretch order (1 fil, 2 fill, 3 filll); `stretch` is then its coefficient. */
  stretchOrder?: 1 | 2 | 3;
  shrink: number;
  payload: {
    runIndex: number;
    breakRef: BreakRef;
  };
}

export interface PenaltyItem {
  kind: 'penalty';
  width: number;
  penalty: number;
  flagged?: boolean;
  payload: {
    runIndex: number;
    breakRef?: BreakRef;
    breakKind: 'space' | 'hyphen' | 'forced';
    sourceOffset: number;
    visibleHyphen: boolean;
    splitOffset?: number;
    hyphenSource?: 'automatic' | 'explicit';
    discretionary?: DiscretionaryMeasurement;
  };
}

export type Item = BoxItem | GlueItem | PenaltyItem;

export interface ParagraphBuildOptions {
  hyphenator?: Hyphenator | null;
  enableAutomaticHyphenation?: boolean;
  hyphenpenalty?: number;
  exhyphenpenalty?: number;
  spaceStretch?: number;
  spaceShrink?: number;
}

export interface ParagraphModel {
  runs: ParagraphRun[];
  items: Item[];
  runWidths: Map<number, number>;
  errors: string[];
  measurement: MeasurementService;
}

const EXPLICIT_HYPHEN_CHARS = new Set(['-', '\u2010', '\u2011', '\u2012', '\u2013', '\u2014']);
const FORCED_BREAK_PENALTY = -10_000;

function itemWidthForRun(
  run: ParagraphRun,
  measurement: MeasurementService
): number {
  if (run.kind === 'text') {
    measurement.precomputeWord(run.text, run.wrapper);
    return measurement.measureWord(run.text, run.wrapper);
  }

  if (run.kind === 'space') {
    if (run.texGlue) {
      return run.texGlue.width;
    }
    if (run.breakRef.kind === 'mspace') {
      return measurement.measureMath(run.wrapper);
    }
    return measurement.measureText(run.text, run.wrapper);
  }

  if (run.kind === 'penalty') {
    return 0;
  }

  return measurement.measureMath(run.wrapper);
}

function addExplicitHyphenPenaltiesForTextRun(
  run: TextRun,
  items: Item[],
  exhyphenpenalty: number
): void {
  if (run.text.length < 2) {
    return;
  }

  for (let i = 0; i < run.text.length - 1; i++) {
    const char = run.text.charAt(i);
    if (!EXPLICIT_HYPHEN_CHARS.has(char)) {
      continue;
    }

    const splitOffset = i + 1;
    items.push({
      kind: 'penalty',
      width: 0,
      penalty: exhyphenpenalty,
      flagged: true,
      payload: {
        runIndex: run.runIndex,
        breakKind: 'hyphen',
        sourceOffset: run.sourceStart + splitOffset,
        visibleHyphen: false,
        splitOffset,
        hyphenSource: 'explicit',
      },
    });
  }
}

function addAutomaticHyphenPenaltiesForTextRun(
  run: TextRun,
  items: Item[],
  measurement: MeasurementService,
  hyphenator: Hyphenator,
  hyphenpenalty: number
): void {
  const hyphenWidth = measurement.measureText('-', run.wrapper);
  const wordPattern = hyphenator.wordPattern ? new RegExp(hyphenator.wordPattern.source, hyphenator.wordPattern.flags) : /[A-Za-z]+/g;
  let match = wordPattern.exec(run.text);

  while (match) {
    const word = match[0];
    const wordStart = match.index;
    const splits = hyphenator.hyphenate(word);
    for (const split of splits) {
      const splitOffset = wordStart + split;
      if (split <= 0 || split >= word.length || splitOffset <= 0 || splitOffset >= run.text.length) {
        continue;
      }

      const discretionary = measurement.measureDiscretionary?.(
        run.text,
        wordStart,
        splitOffset,
        '-',
        run.wrapper
      );
      const penaltyWidth = discretionary?.insertedWidth
        ?? (measurement.measureHyphenatedPrefix
          ? measurement.measureHyphenatedPrefix(
              run.text,
              wordStart,
              splitOffset,
              '-',
              run.wrapper
            )
          : hyphenWidth);

      items.push({
        kind: 'penalty',
        width: penaltyWidth,
        penalty: hyphenpenalty,
        flagged: true,
        payload: {
          runIndex: run.runIndex,
          breakKind: 'hyphen',
          sourceOffset: run.sourceStart + splitOffset,
          visibleHyphen: true,
          splitOffset,
          hyphenSource: 'automatic',
          ...(discretionary !== undefined ? { discretionary: discretionary } : {}),
        },
      });
    }
    match = wordPattern.exec(run.text);
  }
}

export function runsToItems(
  runs: ParagraphRun[],
  measurement: MeasurementService,
  options: ParagraphBuildOptions = {}
): ParagraphModel {
  const items: Item[] = [];
  const errors: string[] = [];
  const runWidths = new Map<number, number>();

  const hyphenator = options.hyphenator ?? null;
  const enableAutomaticHyphenation = options.enableAutomaticHyphenation ?? false;
  const hyphenpenalty = options.hyphenpenalty ?? englishDefaults.hyphenpenalty;
  const exhyphenpenalty = options.exhyphenpenalty ?? englishDefaults.exhyphenpenalty;

  for (const run of runs) {
    const width = itemWidthForRun(run, measurement);
    runWidths.set(run.runIndex, width);

    if (run.kind === 'text') {
      items.push({
        kind: 'box',
        width,
        payload: {
          runIndex: run.runIndex,
          runKind: 'text',
          text: run.text,
        },
      });

      addExplicitHyphenPenaltiesForTextRun(run, items, exhyphenpenalty);

      if (enableAutomaticHyphenation && run.allowAutomaticHyphenation !== false) {
        if (!hyphenator) {
          errors.push(
            'Automatic hyphenation requested but no hyphenator instance is configured.'
          );
        } else {
          addAutomaticHyphenPenaltiesForTextRun(
            run,
            items,
            measurement,
            hyphenator,
            hyphenpenalty
          );
        }
      }
      continue;
    }

    if (run.kind === 'space') {
      const isForcedMspaceBreak =
        run.breakRef.kind === 'mspace' && run.breakRef.isForcedLineBreak === true;
      if (isForcedMspaceBreak) {
        items.push({
          kind: 'penalty',
          width: 0,
          penalty: FORCED_BREAK_PENALTY,
          payload: {
            runIndex: run.runIndex,
            breakRef: run.breakRef,
            breakKind: 'forced',
            sourceOffset: run.sourceEnd,
            visibleHyphen: false,
          },
        });
        continue;
      }

      const stretch = run.texGlue?.stretch ?? options.spaceStretch ?? 0;
      const shrink = run.texGlue?.shrink ?? options.spaceShrink ?? 0;

      items.push({
        kind: 'glue',
        width,
        stretch,
        ...(run.texGlue?.stretchOrder !== undefined ? { stretchOrder: run.texGlue.stretchOrder } : {}),
        shrink,
        payload: {
          runIndex: run.runIndex,
          breakRef: run.breakRef,
        },
      });

      items.push({
        kind: 'penalty',
        width: 0,
        penalty: run.texGlue?.breakPenalty ?? 0,
        payload: {
          runIndex: run.runIndex,
          breakRef: run.breakRef,
          breakKind: 'space',
          sourceOffset: run.sourceEnd,
          visibleHyphen: false,
        },
      });
      continue;
    }

    if (run.kind === 'penalty') {
      items.push({
        kind: 'penalty',
        width: 0,
        penalty: run.penalty,
        payload: {
          runIndex: run.runIndex,
          breakKind: 'space',
          sourceOffset: run.sourceEnd,
          visibleHyphen: false,
        },
      });
      continue;
    }

    if ((run as { kind?: unknown }).kind !== 'math') {
      errors.push('Unsupported run kind.');
      continue;
    }

    items.push({
      kind: 'box',
      width,
      payload: {
        runIndex: run.runIndex,
        runKind: 'math',
      },
    });
  }

  return {
    runs,
    items,
    runWidths,
    errors,
    measurement,
  };
}

export function getBreakableRunIndices(items: Item[]): Set<number> {
  const indices = new Set<number>();
  for (const item of items) {
    if (item.kind === 'penalty' && item.penalty < 10_000) {
      indices.add(item.payload.runIndex);
    }
  }
  return indices;
}
