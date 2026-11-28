import type { Span } from "../../ast/types.js";
import { parseOptionListRaw } from "../../options/parse.js";
import type { BeamerDocumentModel } from "../types.js";
import { beamerControlSequencesIn, beamerRequiredArgumentAfter, createBeamerSyntaxContext } from "../syntax.js";
import { beamerNamedFontSize, beamerNamedFontSizes, type BeamerFontSizeProfile } from "./font-sizes.js";
import type { BeamerThemeFont, BeamerThemeFontRole, ResolvedBeamerTheme } from "./types.js";

export type BeamerFontDeclaration = {
  kind: "font-declaration";
  span: Span;
  role: BeamerThemeFontRole;
  values: Readonly<Record<string, string>>;
};

const roles: Readonly<Partial<Record<string, BeamerThemeFontRole>>> = {
  title: "title", subtitle: "subtitle", author: "author", institute: "institute", date: "date",
  "normal text": "normal-text", frametitle: "frame-title", framesubtitle: "frame-subtitle",
  "block title": "block-title", "block body": "block-body",
};

/** Literal preamble role settings, interleaved with theme component uses. */
export function scanBeamerFontDeclarations(document: BeamerDocumentModel, span: Span = document.preamble.span, scoped = false): BeamerFontDeclaration[] {
  const context = createBeamerSyntaxContext(document.source);
  const declarations: BeamerFontDeclaration[] = [];
  for (const command of beamerControlSequencesIn(context, span)) {
    if (command.name !== "setbeamerfont" || document.preamble.macroDefinitions.some(definition =>
      definition.span.from <= command.from && definition.span.to >= command.to)) continue;
    let node = context.syntax.tree.resolveInner(command.from + 1, 1);
    let grouped = false;
    while (node.parent) { node = node.parent; if (node.name === "Group") grouped = true; }
    if (grouped && !scoped) continue;
    const role = beamerRequiredArgumentAfter(context, command.to, span.to);
    if (!role) continue;
    const target = roles[role.value.trim()];
    if (!target) continue;
    const body = beamerRequiredArgumentAfter(context, role.span.to, span.to);
    if (!body) continue;
    const values: Record<string, string> = {};
    for (const entry of parseOptionListRaw(`[${body.value}]`).entries) {
      if (entry.kind === "kv") values[entry.key] = entry.valueRaw.replace(/^\{(.*)\}$/su, "$1").trim();
    }
    declarations.push({ kind: "font-declaration", span: { from: command.from, to: body.span.to }, role: target, values });
  }
  return declarations;
}

export function applyBeamerFontDeclaration(font: BeamerThemeFont, declaration: BeamerFontDeclaration, classSize: BeamerFontSizeProfile): BeamerThemeFont {
  const result = { ...font };
  const namedSize = /^\\([A-Za-z]+)$/u.exec(declaration.values.size ?? "");
  // beamerposter's \veryHuge and kin are size commands only on posters.
  const sizeOptions = typeof classSize === "string" ? {} : { "class-font-size": classSize.classSize, ...(classSize.posterFontScale !== undefined ? { "poster-font-scale": String(classSize.posterFontScale) } : {}) };
  const command = beamerNamedFontSizes({ options: sizeOptions }).find(([name]) => name === namedSize?.[1])?.[0];
  if (command) Object.assign(result, beamerNamedFontSize(classSize, command));
  const explicit = /^\\fontsize\s*\{([\d.]+)(?:pt)?\}\s*\{([\d.]+)(?:pt)?\}(?:\s*\\selectfont)?$/u.exec(declaration.values.size ?? "");
  if (explicit && Number(explicit[1]) > 0 && Number.isFinite(Number(explicit[1])) &&
    Number(explicit[2]) > 0 && Number.isFinite(Number(explicit[2]))) {
    result.sizePt = Number(explicit[1]); result.lineHeightPt = Number(explicit[2]);
  }
  Object.assign(result, beamerFontCodeEffect(declaration.values));
  return result;
}

const FONT_CODE_FAMILIES: Readonly<Partial<Record<string, BeamerThemeFont["family"]>>> = {
  rmfamily: "serif", sffamily: "sans", ttfamily: "monospace",
};
const FONT_CODE_SERIES: Readonly<Partial<Record<string, BeamerThemeFont["series"]>>> = { bfseries: "bold", mdseries: "medium" };
const FONT_CODE_SHAPES: Readonly<Partial<Record<string, BeamerThemeFont["shape"]>>> = {
  itshape: "italic", slshape: "slanted", scshape: "small-caps", upshape: "upright",
};

/**
 * The family, series and shape a `\setbeamerfont` declaration selects.
 * `\usebeamerfont` runs the stored `size`, `shape`, `series` and `family`
 * values as font code, in that order, before `\selectfont`
 * (beamerbasefont.sty), so `series=\rmfamily` switches the family and a
 * later key overrides an earlier one.
 */
export function beamerFontCodeEffect(values: Readonly<Record<string, string>>): Partial<Pick<BeamerThemeFont, "family" | "series" | "shape">> {
  const effect: Partial<Pick<BeamerThemeFont, "family" | "series" | "shape">> = {};
  for (const key of ["size", "shape", "series", "family"] as const) {
    for (const match of (values[key] ?? "").matchAll(/\\([A-Za-z@]+)/gu)) {
      const name = match[1] ?? "";
      const family = FONT_CODE_FAMILIES[name];
      const series = FONT_CODE_SERIES[name];
      const shape = FONT_CODE_SHAPES[name];
      if (family) effect.family = family;
      if (series) effect.series = series;
      if (shape) effect.shape = shape;
    }
  }
  return effect;
}

/** The stock framesubtitle font inherits its face from frametitle, keeping its own size. */
export function applyBeamerFontRoleDeclaration(state: {
  fonts: Record<BeamerThemeFontRole, BeamerThemeFont>;
  fontRoleOverrides?: ResolvedBeamerTheme["fontRoleOverrides"];
}, declaration: BeamerFontDeclaration, classSize: BeamerFontSizeProfile): void {
  state.fonts[declaration.role] = applyBeamerFontDeclaration(state.fonts[declaration.role], declaration, classSize);
  const effect = beamerFontCodeEffect(declaration.values);
  const fields = ["family", "series", "shape"] as const;
  const own = state.fontRoleOverrides?.[declaration.role] ?? [];
  state.fontRoleOverrides = { ...state.fontRoleOverrides,
    [declaration.role]: [...new Set([...own, ...fields.filter(field => declaration.values[field] !== undefined || effect[field] !== undefined)])] };
  if (declaration.role === "frame-title") {
    const overrides = state.fontRoleOverrides["frame-subtitle"] ?? [];
    const child = { ...state.fonts["frame-subtitle"] };
    for (const field of fields) if (!overrides.includes(field)) Object.assign(child, { [field]: state.fonts["frame-title"][field] });
    state.fonts["frame-subtitle"] = child;
  }
}
