import type { Span } from "../ast/types.js";
import type { Diagnostic } from "../diagnostics/types.js";
import type { NodeTextEngine } from "../text/types.js";
import { texFileFontFailure, texFileFontsAvailable } from "../text/tex/fonts/tex-file-fonts.js";
import {
  scanTexMathFontPackageUses,
  texMathFontPackagesFromUses,
  texMathFontPackageWarnings,
  type TexMathFontPackageUse,
  type TexMathFontPackages,
} from "../text/tex/math/package-fonts.js";

/**
 * The symbol-font packages (bbm, dsfont, bbold, pifont) a TikZ document's
 * preamble loads: the text before the picture. Their commands work in any
 * node; what the preamble changes is bbold's `\mathbb` and dsfont's `sans`
 * option, which node math follows through the text engine's requests.
 */
export interface DocumentMathFontPackages {
  readonly uses: readonly TexMathFontPackageUse[];
  readonly packages: TexMathFontPackages | null;
}

let last: { readonly preamble: string; readonly result: DocumentMathFontPackages } | null = null;

export function documentMathFontPackages(source: string, pictureFrom: number): DocumentMathFontPackages {
  const preamble = source.slice(0, Math.max(0, pictureFrom));
  if (last?.preamble === preamble) return last.result;
  const uses = scanTexMathFontPackageUses(preamble);
  const result = { uses, packages: texMathFontPackagesFromUses(uses) };
  last = { preamble, result };
  return result;
}

/** The engine, measuring node text with the packages' math alphabets. */
export function textEngineWithMathFontPackages(engine: NodeTextEngine | null | undefined, packages: TexMathFontPackages | null): NodeTextEngine | null | undefined {
  if (!engine || !packages) return engine;
  const measure: NodeTextEngine["measure"] = (request) => engine.measure({ ...request, mathFontPackages: packages });
  // Everything else is the engine's own (its caches, scopes and render payloads).
  return new Proxy(engine, {
    get(target, property) {
      if (property === "measure") return measure;
      const value: unknown = Reflect.get(target, property, target);
      const result: unknown = typeof value === "function" ? value.bind(target) : value;
      return result;
    },
  });
}

/** Warnings at the `\usepackage` of a package whose fonts the preview cannot read, when the picture uses them. */
export function mathFontPackageDiagnostics(source: string, figureSpan: Span): Diagnostic[] {
  const { uses } = documentMathFontPackages(source, figureSpan.from);
  if (uses.length === 0) return [];
  return texMathFontPackageWarnings(uses, source.slice(figureSpan.from, figureSpan.to), texFileFontFailure, texFileFontsAvailable()).map(warning => ({
    severity: "warning",
    code: warning.kind === "unavailable" ? "tex-font-unavailable" : "tex-font-files-missing",
    message: warning.message,
    span: { from: warning.use.from, to: warning.use.to },
  }));
}
