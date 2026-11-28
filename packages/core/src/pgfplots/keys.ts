/**
 * The `/pgfplots/` key tree, as far as the axis evaluator needs it.
 *
 * pgfplots keys are processed in order. A key is one of:
 * - a style definition (`name/.style`, `.append style`, `.prefix style`),
 *   which updates the style registry;
 * - a documented "short style key" (`xlabel style={…}` is
 *   `every axis x label/.append style={…}`, manual styleoptions.tex);
 * - the use of a style (`every axis`, or a user style such as `mystyle`),
 *   which is expanded in place, with `#1` replaced by the value;
 * - anything else, which is handed to the caller's sink: an axis or plot
 *   key, or a TikZ key that falls through to `/tikz/`.
 *
 * Everything here is from the manual's key documentation; see
 * design/pgfplots-behaviour.md for measured defaults.
 */
import type { Span } from "../ast/types.js";
import { parseOptionListRaw, parseStyleValueAsOptionList } from "../options/parse.js";
import type { OptionEntry, OptionListAst } from "../options/types.js";

/** A style: option lists in application order. */
export type PgfplotsStyleRegistry = Map<string, OptionListAst[]>;

/** One key after style expansion. `entry` is the user-written entry it came from (for spans). */
export type PgfplotsKeyUse = {
  key: string;
  value: string | null;
  /** The entry as written where the expansion started (spans point into the document when it was parsed from it). */
  origin: OptionEntry;
};

export type PgfplotsKeyProblem = { key: string; span: Span; reason: "unsupported-handler" | "recursion" };

const SHORT_STYLE_KEYS: Record<string, string> = {
  "label style": "every axis label",
  "title style": "every axis title",
  "legend style": "every axis legend",
  "tick style": "every tick",
  "minor tick style": "every minor tick",
  "major tick style": "every major tick",
  "tick label style": "every tick label",
  "ticklabel style": "every tick label",
  "grid style": "every axis grid",
  "minor grid style": "every minor grid",
  "major grid style": "every major grid",
  "forget plot style": "every forget plot",
  "legend image post style": "every legend image post",
  "colorbar style": "every colorbar",
  "extra tick style": "every extra tick",
  "nodes near coords style": "every node near coord"
};
for (const a of ["x", "y", "z"]) {
  Object.assign(SHORT_STYLE_KEYS, {
    [`${a} label style`]: `every axis ${a} label`,
    [`${a}label style`]: `every axis ${a} label`,
    [`${a} tick label style`]: `every ${a} tick label`,
    [`${a}ticklabel style`]: `every ${a} tick label`,
    [`${a} tick scale label style`]: `every ${a} tick scale label`,
    [`${a}tick style`]: `every ${a} tick`,
    // Documented as `\x tick style` (= `xtick style`); documents also write `x tick style`, which compiles.
    [`${a} tick style`]: `every ${a} tick`,
    [`minor ${a} tick style`]: `every minor ${a} tick`,
    [`major ${a} tick style`]: `every major ${a} tick`,
    [`extra ${a} tick style`]: `every extra ${a} tick`,
    [`${a} grid style`]: `every axis ${a} grid`,
    [`minor ${a} grid style`]: `every minor ${a} grid`,
    [`major ${a} grid style`]: `every major ${a} grid`
  });
}

/**
 * Short keys appending to several styles (manual axisdescription.tex, "Axis
 * Lines"): `axis line style` to all four axis line styles, `x axis line
 * style` to both x ones, `inner/outer axis line style` to both directions.
 */
const MULTI_STYLE_KEYS: Record<string, readonly string[]> = {
  "axis line style": ["every outer x axis line", "every inner x axis line", "every outer y axis line", "every inner y axis line"],
  "inner axis line style": ["every inner x axis line", "every inner y axis line"],
  "outer axis line style": ["every outer x axis line", "every outer y axis line"],
  "x axis line style": ["every outer x axis line", "every inner x axis line"],
  "y axis line style": ["every outer y axis line", "every inner y axis line"]
};

/** The styles pgfplots defines, with their documented initial values (manual styleoptions.tex). */
const INITIAL_STYLES: Record<string, string> = {
  "every axis": "",
  "every axis post": "",
  "every linear axis": "",
  "every axis plot": "",
  "every axis plot post": "",
  "every forget plot": "",
  "every axis label": "",
  "every axis x label": "",
  "every axis y label": "",
  // `every axis title/.style={at={(0.5,1)},above,yshift=6pt}`; the evaluator places it (E3).
  "every axis title": "",
  // Manual axisdescription.tex, "The default every axis legend style is" (behaviour L1).
  "every axis legend": "cells={anchor=center},inner xsep=3pt,inner ysep=2pt,nodes={inner sep=2pt,text depth=0.15em},anchor=north east,shape=rectangle,fill=white,draw=black,at={(0.98,0.98)}",
  "every legend image post": "",
  "every tick": "very thin,gray",
  "every minor tick": "",
  "every major tick": "",
  "every x tick": "",
  "every y tick": "",
  "every minor x tick": "",
  "every minor y tick": "",
  "every major x tick": "",
  "every major y tick": "",
  "every tick label": "",
  "every x tick label": "",
  "every y tick label": "",
  "every x tick scale label": "",
  "every y tick scale label": "",
  "every axis grid": "thin,black!25",
  "every minor grid": "",
  "every major grid": "",
  "every axis x grid": "",
  "every axis y grid": "",
  "every minor x grid": "",
  "every minor y grid": "",
  "every major x grid": "",
  "every major y grid": "",
  "every mark": "",
  // Axis lines (manual axisdescription.tex): the documented defaults.
  "every outer x axis line": "",
  "every outer y axis line": "",
  "every inner x axis line": "",
  "every inner y axis line": "",
  "every boxed x axis": "",
  "every boxed y axis": "",
  "every non boxed x axis": "xtick align=center,enlarge x limits=false,x axis line style={-stealth}",
  "every non boxed y axis": "ytick align=center,enlarge y limits=false,y axis line style={-stealth}",
  "every node near coord": "",
  "axis background": "",
  // The predefined scaling styles, as the manual prints their initial settings (scaling.tex,
  // "Scaling Descriptions: Predefined Styles"); E29 checks them against LuaLaTeX.
  normalsize: "/pgfplots/width=240pt,/pgfplots/height=207pt,/pgfplots/max space between ticks=35",
  small: "width=6.5cm,height=,tick label style={font=\\footnotesize},label style={font=\\small},max space between ticks=25",
  footnotesize: "width=5cm,height=,legend style={font=\\footnotesize},tick label style={font=\\footnotesize},label style={font=\\small},title style={font=\\small},every axis title shift=0pt,max space between ticks=15,every mark/.append style={mark size=8},major tick length=0.1cm,minor tick length=0.066cm",
  tiny: "width=4cm,height=,legend style={font=\\tiny},tick label style={font=\\tiny},label style={font=\\tiny},title style={font=\\footnotesize},every axis title shift=0pt,max space between ticks=12,every mark/.append style={mark size=6},major tick length=0.1cm,minor tick length=0.066cm,every legend image post/.append style={scale=0.8}",
  // Library groupplots (manual libs.groupplots.tex): `group/every plot` (initially empty) is a
  // group cell's first style; `group/empty plot` (initially `hide axis`) is used as a cell option.
  "group/every plot": "",
  "group/empty plot": "hide axis"
};

export function createInitialStyleRegistry(): PgfplotsStyleRegistry {
  const registry: PgfplotsStyleRegistry = new Map();
  for (const [name, value] of Object.entries(INITIAL_STYLES)) {
    registry.set(name, value ? [parseOptionListRaw(`[${value}]`)] : []);
  }
  return registry;
}

export function cloneStyleRegistry(registry: PgfplotsStyleRegistry): PgfplotsStyleRegistry {
  return new Map([...registry].map(([name, lists]) => [name, [...lists]]));
}

/** `/pgfplots/xmin` → `xmin`, `/tikz/thick` → `thick`; whitespace collapsed. */
export function normalizePgfplotsKey(raw: string): string {
  return raw.trim().replace(/\s+/gu, " ").replace(/^\/pgfplots\//u, "").replace(/^\/tikz\//u, "");
}

const STYLE_HANDLER = /^(.*?)\s*\/\.(style|append style|prefix style|code|style args|style \d+ args|style n args|initial|add|append code|prefix code|default|value required|is choice|is if|estore in|store in|try|unknown)$/u;

export type ExpandOptions = {
  /** Called for each style definition, after the registry has been updated. */
  onStyleDefinition?: (name: string, use: PgfplotsKeyUse) => void;
  /** Problems with handlers this module does not support. */
  onProblem?: (problem: PgfplotsKeyProblem) => void;
};

/**
 * Expands `lists` in order against `registry` (which style definitions
 * update) and hands every remaining key to `sink`.
 */
export function expandPgfplotsOptions(
  lists: readonly OptionListAst[],
  registry: PgfplotsStyleRegistry,
  sink: (use: PgfplotsKeyUse) => void,
  options: ExpandOptions = {}
): void {
  const visit = (entries: readonly OptionEntry[], origin: OptionEntry | null, depth: number, argument: string | null): void => {
    for (const rawEntry of entries) {
      const entry = argument === null ? rawEntry : substituteArgument(rawEntry, argument);
      const outer = origin ?? entry;
      if (entry.kind === "unknown") {
        // A style named by a path (`group/empty plot`, `/pgfplots/group/empty plot`) reads as an unknown entry.
        const named = registry.get(normalizePgfplotsKey(entry.raw));
        if (named !== undefined && /\//u.test(entry.raw) && depth <= 32) {
          for (const list of named) visit(list.entries, outer, depth + 1, null);
          continue;
        }
        sink({ key: entry.raw.trim(), value: null, origin: outer });
        continue;
      }
      const key = normalizePgfplotsKey(entry.key);
      const value = entry.kind === "kv" ? entry.valueRaw : null;
      const handler = STYLE_HANDLER.exec(key);
      if (handler) {
        const name = normalizePgfplotsKey(handler[1] ?? "");
        const kind = handler[2] ?? "";
        if (kind === "style" || kind === "append style" || kind === "prefix style") {
          const parsed = value === null ? null : parseStyleValueAsOptionList(value, entry.kind === "kv" ? entry.valueSpan?.from ?? 0 : 0);
          const list = parsed ?? parseOptionListRaw("[]");
          const existing = registry.get(name) ?? [];
          registry.set(name, kind === "style" ? [list] : kind === "append style" ? [...existing, list] : [list, ...existing]);
          options.onStyleDefinition?.(name, { key, value, origin: outer });
        } else {
          options.onProblem?.({ key: `${name}/.${kind}`, span: outer.span, reason: "unsupported-handler" });
        }
        continue;
      }
      // `group style={…}` sets its keys in the `group/` directory (manual libs.groupplots.tex).
      if (key === "group style" && value !== null) {
        const parsed = parseStyleValueAsOptionList(value, entry.kind === "kv" ? entry.valueSpan?.from ?? 0 : 0);
        if (parsed) visit(parsed.entries.map((inner) => (inner.kind === "unknown" ? inner : { ...inner, key: `group/${normalizePgfplotsKey(inner.key).replace(/^group\//u, "")}` })), outer, depth + 1, null);
        continue;
      }
      const shortTarget = SHORT_STYLE_KEYS[key] ?? MULTI_STYLE_KEYS[key];
      if (shortTarget !== undefined && value !== null) {
        const parsed = parseStyleValueAsOptionList(value, entry.kind === "kv" ? entry.valueSpan?.from ?? 0 : 0);
        for (const target of typeof shortTarget === "string" ? [shortTarget] : shortTarget) {
          if (parsed) registry.set(target, [...(registry.get(target) ?? []), parsed]);
          options.onStyleDefinition?.(target, { key, value, origin: outer });
        }
        continue;
      }
      const style = registry.get(key);
      if (style !== undefined && !ELEMENT_STYLES.has(key)) {
        if (depth > 32) {
          options.onProblem?.({ key, span: outer.span, reason: "recursion" });
          continue;
        }
        for (const list of style) visit(list.entries, outer, depth + 1, value);
        continue;
      }
      sink({ key, value, origin: outer });
    }
  };
  for (const list of lists) visit(list.entries, null, 0, null);
}

/** Styles a document invokes by name (the scaling styles, the groupplots ones). */
const INVOKED_STYLES: ReadonlySet<string> = new Set(["normalsize", "small", "footnotesize", "tiny"]);

/**
 * Styles that belong to one kind of element (a tick label, the grid…):
 * naming one as a flag inside axis options would apply it to the axis,
 * which is never what a document means, so they are only read by the
 * evaluator when it builds that element.
 */
const ELEMENT_STYLES = new Set(Object.keys(INITIAL_STYLES).filter((name) => name !== "every axis" && name !== "every linear axis" && name !== "every axis post" && !name.startsWith("group/") && !INVOKED_STYLES.has(name)));

function substituteArgument(entry: OptionEntry, argument: string): OptionEntry {
  if (!entry.raw.includes("#1")) return entry;
  const replaced = entry.raw.split("#1").join(argument.trim().replace(/^\{([\s\S]*)\}$/u, "$1"));
  const reparsed = parseOptionListRaw(`[${replaced}]`).entries[0];
  return reparsed ? { ...reparsed, span: entry.span } : entry;
}

/** The option lists of `names` in the registry, in order, each style expanded recursively against it. */
export function styleLists(registry: PgfplotsStyleRegistry, names: readonly string[]): OptionListAst[] {
  return names.flatMap((name) => registry.get(name) ?? []);
}

/** Flattens styles to the TikZ-level entries they mean (user styles expanded, pgfplots keys passed through). */
export function flattenStyleEntries(lists: readonly OptionListAst[], registry: PgfplotsStyleRegistry): PgfplotsKeyUse[] {
  const uses: PgfplotsKeyUse[] = [];
  // Expansion must not redefine the document's styles.
  expandPgfplotsOptions(lists, cloneStyleRegistry(registry), (use) => uses.push(use));
  return uses;
}

/** Re-serialises key uses as one TikZ option list. */
export function keyUsesToOptionList(uses: readonly PgfplotsKeyUse[]): OptionListAst {
  const raw = uses.map((use) => use.value === null ? use.key : `${use.key}=${use.value}`).join(",");
  return parseOptionListRaw(`[${raw}]`);
}
