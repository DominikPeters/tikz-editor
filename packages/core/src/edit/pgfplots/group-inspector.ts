/**
 * The inspector of a pgfplots group plot (behaviour AD): grid size,
 * separations, where labels and tick labels go, and the cell size the group
 * options give every cell. Keys of `group style={…}` are written inside it,
 * the others in the `groupplot` options. Kept apart from inspector.ts (axis
 * and plot sections).
 */
import type { GroupPlotStatement, Statement } from "../../ast/types.js";
import { groupPlotStatements } from "../../ast/walk.js";
import { parseStyleValueAsOptionList } from "../../options/parse.js";
import type { OptionEntry } from "../../options/types.js";
import { DEFAULT_HEIGHT, DEFAULT_WIDTH } from "../../pgfplots/layout.js";
import { DEFAULT_GROUP_STYLE, readGroupStyle, type GroupStyle } from "../../pgfplots/group-plot.js";
import { normalizePgfplotsKey } from "../../pgfplots/keys.js";
import type { SceneElement } from "../../semantic/types.js";
import { applySetPropertyActionRaw } from "../actions/set-property.js";
import { unchangedSource } from "../fragment.js";
import { parseTikzForEdit, type EditParseOptions } from "../parse-options.js";
import { resolvePropertyTarget } from "../property-target.js";
import type { EditActionResultLike } from "../result-types.js";
import type { InspectorDescriptor, InspectorProperty, SetPropertyWriteTarget } from "../inspector/types.js";

/** Inspector keys inside `group style` (`group size` is written from Columns and Rows). */
export const GROUP_STYLE_KEY_PREFIX = "__pgfplots_group_style__|";
const COLUMNS_KEY = `${GROUP_STYLE_KEY_PREFIX}columns`;
const ROWS_KEY = `${GROUP_STYLE_KEY_PREFIX}rows`;

export function isGroupPlotId(id: string): boolean {
  return /^group:\d+$/u.test(id);
}

export function findGroupPlotStatement(statements: readonly Statement[], id: string): GroupPlotStatement | null {
  for (const statement of statements) {
    if (statement.kind === "GroupPlot" && statement.id === id) return statement;
    const nested = statement.kind === "Scope" ? statement.body : statement.kind === "GroupPlot" ? groupPlotStatements(statement) : [];
    const found = findGroupPlotStatement(nested, id);
    if (found) return found;
  }
  return null;
}

function write(elementId: string, key: string): SetPropertyWriteTarget {
  return { mode: "setProperty", elementId, level: "command", key, writable: true };
}

function kv(entries: readonly OptionEntry[] | undefined, key: string): Extract<OptionEntry, { kind: "kv" }> | null {
  let found: Extract<OptionEntry, { kind: "kv" }> | null = null;
  for (const entry of entries ?? []) if (entry.kind === "kv" && normalizePgfplotsKey(entry.key) === key) found = entry;
  return found;
}

/** The entries of the group options' `group style={…}`. */
function groupStyleEntries(group: GroupPlotStatement): OptionEntry[] {
  const entry = kv(group.options?.entries, "group style");
  return entry ? parseStyleValueAsOptionList(entry.valueRaw)?.entries ?? [] : [];
}

function authoredGroupKey(group: GroupPlotStatement, key: string): string | null {
  const inner = kv(groupStyleEntries(group), key)?.valueRaw ?? kv(group.options?.entries, `group/${key}`)?.valueRaw;
  return inner === undefined ? null : inner.trim().replace(/^\{([\s\S]*)\}$/u, "$1");
}

const EDGE_LABELS: Record<string, string> = { all: "All", "edge bottom": "Bottom", "edge top": "Top", "edge left": "Left", "edge right": "Right" };

/** The group inspector; null for other ids. */
export function buildGroupPlotInspectorDescriptor(source: string, elementId: string, elements: readonly SceneElement[], parseOptions: EditParseOptions = {}): InspectorDescriptor | null {
  if (!isGroupPlotId(elementId)) return null;
  const group = findGroupPlotStatement(parseTikzForEdit(source, parseOptions).figure.body, elementId);
  if (!group) return null;
  const { style } = readGroupStyle(group.options ? [group.options] : []);
  void elements;
  const text = (id: string, label: string, value: string, placeholder: string, key: string): InspectorProperty => ({ kind: "text", id, label, value, placeholder, write: write(group.id, key) });
  const edge = (id: string, label: string, key: keyof Pick<GroupStyle, "xlabelsAt" | "ylabelsAt" | "xticklabelsAt" | "yticklabelsAt">, styleKey: string, x: boolean): InspectorProperty => {
    const values = x ? ["all", "edge bottom", "edge top"] : ["all", "edge left", "edge right"];
    return { kind: "enum", id, label, value: style[key], options: values.map((value) => ({ value, label: EDGE_LABELS[value] ?? value })), write: write(group.id, `${GROUP_STYLE_KEY_PREFIX}${styleKey}`) };
  };
  const width = kv(group.options?.entries, "width")?.valueRaw.trim() ?? "";
  const height = kv(group.options?.entries, "height")?.valueRaw.trim() ?? "";
  return {
    elementKind: "group",
    elementId,
    writeTargetId: elementId,
    sections: [
      {
        id: "pgfplots-group-grid", title: "Grid", sourceLevel: "command",
        properties: [
          text("pgfplots-group-columns", "Columns", authoredGroupKey(group, "group size") !== null || authoredGroupKey(group, "columns") !== null ? String(style.columns) : "", String(DEFAULT_GROUP_STYLE.columns), COLUMNS_KEY),
          text("pgfplots-group-rows", "Rows", authoredGroupKey(group, "group size") !== null || authoredGroupKey(group, "rows") !== null ? String(style.rows) : "", String(DEFAULT_GROUP_STYLE.rows), ROWS_KEY),
          text("pgfplots-group-horizontal-sep", "Horizontal gap", authoredGroupKey(group, "horizontal sep") ?? "", "1cm", `${GROUP_STYLE_KEY_PREFIX}horizontal sep`),
          text("pgfplots-group-vertical-sep", "Vertical gap", authoredGroupKey(group, "vertical sep") ?? "", "1cm", `${GROUP_STYLE_KEY_PREFIX}vertical sep`)
        ]
      },
      {
        id: "pgfplots-group-labels", title: "Labels", sourceLevel: "command",
        properties: [
          edge("pgfplots-group-xlabels-at", "X labels", "xlabelsAt", "xlabels at", true),
          edge("pgfplots-group-ylabels-at", "Y labels", "ylabelsAt", "ylabels at", false),
          edge("pgfplots-group-xticklabels-at", "X tick labels", "xticklabelsAt", "xticklabels at", true),
          edge("pgfplots-group-yticklabels-at", "Y tick labels", "yticklabelsAt", "yticklabels at", false)
        ]
      },
      {
        id: "pgfplots-group-size", title: "Cell size", sourceLevel: "command",
        properties: [
          text("pgfplots-group-width", "Width", width, `${String(DEFAULT_WIDTH)}pt`, "width"),
          text("pgfplots-group-height", "Height", height, `${String(DEFAULT_HEIGHT)}pt`, "height")
        ]
      }
    ]
  };
}

/** Writes a group inspector field; null for other ids. */
export function applyGroupPlotSetProperty(
  source: string,
  action: { elementId: string; key: string; value: string },
  parseOptions: EditParseOptions = {}
): EditActionResultLike | null {
  const elementId = action.elementId.trim();
  if (!isGroupPlotId(elementId)) return null;
  const resolved = resolvePropertyTarget(source, elementId, parseOptions);
  if (resolved.kind !== "found" || resolved.target.kind !== "pgfplots-group") return { kind: "unsupported", reason: "The group was not found." };
  const group = findGroupPlotStatement(parseTikzForEdit(source, parseOptions).figure.body, elementId);
  if (!group) return { kind: "unsupported", reason: "The group was not found." };
  const finish = (result: EditActionResultLike): EditActionResultLike => (result.kind === "success" || result.kind === "partial" ? { ...result, changedSourceIds: [elementId] } : result);
  if (!action.key.startsWith(GROUP_STYLE_KEY_PREFIX)) {
    return finish(applySetPropertyActionRaw(source, { elementId, key: action.key, value: action.value.trim() }, parseOptions));
  }
  const key = action.key.slice(GROUP_STYLE_KEY_PREFIX.length);
  let value = action.value.trim();
  const inner = groupStyleEntries(group).filter((entry) => entry.raw.trim().length > 0);
  const set = (entries: OptionEntry[], innerKey: string, innerValue: string): string[] => {
    const raws = entries.filter((entry) => entry.kind === "unknown" || normalizePgfplotsKey(entry.key) !== innerKey).map((entry) => entry.raw.trim());
    return innerValue.length > 0 ? [...raws, `${innerKey}=${innerValue}`] : raws;
  };
  let raws: string[];
  if (key === "columns" || key === "rows") {
    // Columns and Rows are written as `group size=C by R` (the manual: use either it or both keys).
    const { style } = readGroupStyle(group.options ? [group.options] : []);
    const n = value.length === 0 ? 1 : Number(value);
    if (!Number.isInteger(n) || n < 1) return { kind: "unsupported", reason: "Enter a whole number of at least 1." };
    const columns = key === "columns" ? n : style.columns;
    const rows = key === "rows" ? n : style.rows;
    const without = inner.filter((entry) => entry.kind === "unknown" || !["group size", "columns", "rows"].includes(normalizePgfplotsKey(entry.key)));
    raws = set(without, "group size", `${String(columns)} by ${String(rows)}`);
  } else {
    if (key.endsWith(" at") && value === "all") value = "";
    raws = set(inner, key, value);
  }
  const next = raws.length > 0 ? `{${raws.join(", ")}}` : "";
  const current = kv(group.options?.entries, "group style")?.valueRaw.trim() ?? "";
  if (next === current) return { kind: "success", newSource: unchangedSource(source), patches: [], changedSourceIds: [elementId] };
  return finish(applySetPropertyActionRaw(source, { elementId, key: "group style", value: next }, parseOptions));
}
