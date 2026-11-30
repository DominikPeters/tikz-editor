import { requireArrayValue } from "../../../utils/collections.js";
import { englishDefaults } from '../languages/en.js';
import { EN_US_EXCEPTIONS } from '../languages/data/hyph-en-us.exceptions.js';
import { EN_US_PATTERNS } from '../languages/data/hyph-en-us.patterns.js';
import { TexWeightedLruCache } from '../../tex/cache.js';

export interface Hyphenator {
  hyphenate(word: string): number[];
  /**
   * What a word is for this hyphenator: TeX hyphenates runs of letters (a
   * nonzero \lccode). Default: ASCII letters, English's.
   */
  readonly wordPattern?: RegExp | undefined;
}

/** A language's patterns and exceptions (space-separated, TeX's notation) and its \lefthyphenmin and \righthyphenmin. */
export interface HyphenationPatternData {
  readonly patterns: string;
  readonly exceptions: string;
  readonly leftMin: number;
  readonly rightMin: number;
}

interface HyphenatorOptions {
  leftMin?: number;
  rightMin?: number;
}

interface PatternEntry {
  letters: string;
  values: number[];
}

interface TrieNode {
  children: Map<string, TrieNode>;
  values: number[] | null;
}

const ASCII_WORD = /^[A-Za-z]+$/;

function createTrieNode(): TrieNode {
  return {
    children: new Map<string, TrieNode>(),
    values: null,
  };
}

function parsePattern(pattern: string): PatternEntry {
  let letters = '';
  let index = 0;
  const values: number[] = [0];

  for (const char of pattern) {
    if (char >= '0' && char <= '9') {
      values[index] = Number(char);
      continue;
    }

    letters += char;
    index += 1;
    values[index] ??= 0;
  }

  return { letters, values };
}

function buildPatternTrie(patterns: readonly string[]): TrieNode {
  const root = createTrieNode();

  for (const pattern of patterns) {
    if (!pattern) continue;
    const { letters, values } = parsePattern(pattern.toLowerCase());
    let node = root;
    for (const char of letters) {
      let next = node.children.get(char);
      if (!next) {
        next = createTrieNode();
        node.children.set(char, next);
      }
      node = next;
    }

    if (!node.values) {
      node.values = values;
    } else {
      const length = Math.max(node.values.length, values.length);
      const merged = Array.from<number>({ length }).fill(0);
      for (let i = 0; i < length; i++) {
        merged[i] = Math.max(node.values[i] ?? 0, values[i] ?? 0);
      }
      node.values = merged;
    }
  }

  return root;
}

function parseExceptionWord(word: string): { key: string; splits: number[] } {
  const splits: number[] = [];
  let plain = '';

  for (const char of word.toLowerCase()) {
    if (char === '-') {
      splits.push(plain.length);
    } else {
      plain += char;
    }
  }

  return {
    key: plain,
    splits,
  };
}

function buildExceptionMap(exceptions: readonly string[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  for (const exception of exceptions) {
    const trimmed = exception.trim();
    if (!trimmed) continue;
    const { key, splits } = parseExceptionWord(trimmed);
    if (key) {
      map.set(key, splits);
    }
  }
  return map;
}

function applyMinima(
  splits: number[],
  wordLength: number,
  leftMin: number,
  rightMin: number
): number[] {
  return splits.filter(
    (offset) =>
      offset >= leftMin &&
      offset <= wordLength - rightMin &&
      offset > 0 &&
      offset < wordLength
  );
}

const cachedTrie = buildPatternTrie(EN_US_PATTERNS);
const cachedExceptions = buildExceptionMap(EN_US_EXCEPTIONS);
// Hyphenators live across documents. Neither a stream of new words while
// typing nor document-defined minima should keep every earlier value alive.
const hyphenatorCache = new TexWeightedLruCache<string, EnglishHyphenator>(16, 16);

export function preloadEnglishHyphenator(): Promise<void> {
  return Promise.resolve();
}

/** Liang's algorithm over a language's patterns and exceptions, as TeX hyphenates. */
class PatternHyphenator implements Hyphenator {
  private readonly trie: TrieNode;
  private readonly exceptions: Map<string, number[]>;
  private readonly leftMin: number;
  private readonly rightMin: number;
  private readonly wordTest: RegExp;
  public readonly wordPattern: RegExp | undefined;
  private readonly cache = new TexWeightedLruCache<string, number[]>(16384, 2 * 1024 * 1024);

  constructor(trie: TrieNode, exceptions: Map<string, number[]>, options: HyphenatorOptions & { readonly letters?: string } = {}) {
    this.leftMin = options.leftMin ?? englishDefaults.lefthyphenmin;
    this.rightMin = options.rightMin ?? englishDefaults.righthyphenmin;
    this.trie = trie;
    this.exceptions = exceptions;
    this.wordTest = options.letters ? new RegExp(`^[${options.letters}]+$`, "u") : ASCII_WORD;
    this.wordPattern = options.letters ? new RegExp(`[${options.letters}]+`, "gu") : undefined;
  }

  hyphenate(word: string): number[] {
    if (!this.wordTest.test(word)) {
      return [];
    }

    const lowerWord = word.toLowerCase();
    const cached = this.cache.get(lowerWord);
    if (cached) {
      return cached;
    }

    const exception = this.exceptions.get(lowerWord);
    if (exception) {
      const filtered = applyMinima(
        exception,
        lowerWord.length,
        this.leftMin,
        this.rightMin
      );
      this.cache.set(lowerWord, filtered, lowerWord.length * 2 + filtered.length * 8 + 96);
      return filtered;
    }

    const wrapped = `.${lowerWord}.`;
    const scores = Array.from({ length: wrapped.length + 1 }, () => 0);

    for (let i = 0; i < wrapped.length; i++) {
      let node: TrieNode | undefined = this.trie;

      for (let j = i; j < wrapped.length; j++) {
        node = node.children.get(wrapped.charAt(j));
        if (!node) break;

        if (node.values) {
          const values = node.values;
          for (const [k, value] of values.entries()) {
            const index = i + k;
            if (index < scores.length) {
              scores[index] = Math.max(requireArrayValue(scores, index), value);
            }
          }
        }
      }
    }

    const splits: number[] = [];
    for (let boundary = 1; boundary <= lowerWord.length; boundary++) {
      if (requireArrayValue(scores, boundary + 1) % 2 === 1) {
        splits.push(boundary);
      }
    }

    const filtered = applyMinima(
      splits,
      lowerWord.length,
      this.leftMin,
      this.rightMin
    );
    this.cache.set(lowerWord, filtered, lowerWord.length * 2 + filtered.length * 8 + 96);
    return filtered;
  }
}

export class EnglishHyphenator extends PatternHyphenator {}

/** The letters of Cyrillic languages, and Latin ones, which T2A also gives \lccodes (their words find no Cyrillic patterns). */
const CYRILLIC_LETTERS = String.raw`\p{Script=Cyrillic}A-Za-z`;

/** A hyphenator for a language's generated patterns (languages/data/hyph-*.generated.ts). */
export function createPatternHyphenator(data: HyphenationPatternData): Hyphenator {
  return new PatternHyphenator(
    buildPatternTrie(data.patterns.split(" ")),
    buildExceptionMap(data.exceptions.split(" ")),
    { leftMin: data.leftMin, rightMin: data.rightMin, letters: CYRILLIC_LETTERS }
  );
}

export function createEnglishHyphenator(
  options: HyphenatorOptions = {}
): Hyphenator {
  const leftMin = options.leftMin ?? englishDefaults.lefthyphenmin;
  const rightMin = options.rightMin ?? englishDefaults.righthyphenmin;
  const key = `${leftMin}:${rightMin}`;
  let cached = hyphenatorCache.get(key);
  if (!cached) {
    cached = new EnglishHyphenator(cachedTrie, cachedExceptions, { leftMin, rightMin });
    hyphenatorCache.set(key, cached, 1);
  }
  return cached;
}

export class NoopHyphenator implements Hyphenator {
  hyphenate(): number[] {
    return [];
  }
}
