import { SCIENTIFIC_MATRIX_PRESETS, type ScientificMatrixPreset } from "@tikz-editor/core/edit/scientific-matrix";

export const BRIDGE_PATH = "/__tikz_bridge";
export const MAX_SOURCE_LENGTH = 256 * 1024;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;

type RelativePlacement = { nodeName: string; anchor?: string; dxPt: number; dyPt: number };
type RelativeElement =
  | { kind: "node"; name?: string; text?: string }
  | { kind: "coordinate"; name: string }
  | { kind: "matrix"; name?: string; rows: number; columns: number }
  | { kind: "image"; path: string; widthCm?: number };

export type BridgeInspection =
  | { tool: "get_diagnostics"; args: Record<string, never> }
  | { tool: "get_element_list"; args: Record<string, never> }
  | { tool: "get_bounds"; args: Record<string, never> }
  | { tool: "get_latest_preview_png"; args: Record<string, never> }
  | { tool: "get_node_anchors"; args: { node_name: string } };

export type BridgeCall =
  | BridgeInspection
  | { tool: "get_source"; args: Record<string, never> }
  | { tool: "replace_source"; args: { revision: string; source: string } }
  | { tool: "insert_matrix"; args: { revision: string; rows: number; columns: number; x: number; y: number; name?: string; preset?: ScientificMatrixPreset } }
  | { tool: "insert_relative"; args: { revision: string; relativeTo: RelativePlacement; element: RelativeElement } };

export type SourceState = { source: string; revision: string; documentId: string };
export type BridgeResult = { ok: true; value: SourceState | { text: string; nodeName?: string; unit?: "cm"; anchors?: { anchor: string; x: number; y: number }[] } | { png: string } } | { ok: false; error: string };
export type BridgeJob = BridgeCall & { id: string; deadline: number };

export function isBridgeCall(input: unknown): input is BridgeCall {
  if (!isObject(input) || Object.keys(input).length !== 2 || !isObject(input.args)) return false;
  const args = input.args;
  const keys = Object.keys(args).length;
  if (input.tool === "get_source" || input.tool === "get_diagnostics" || input.tool === "get_element_list" ||
      input.tool === "get_bounds" || input.tool === "get_latest_preview_png") return keys === 0;
  if (input.tool === "get_node_anchors") return keys === 1 && typeof args.node_name === "string" && args.node_name.length > 0 && args.node_name.length <= 200;
  if (typeof args.revision !== "string" || !/^[a-f0-9-]{36}:\d+$/.test(args.revision)) return false;
  if (input.tool === "replace_source") {
    return keys === 2 && typeof args.source === "string" && args.source.length <= MAX_SOURCE_LENGTH;
  }
  if (input.tool === "insert_relative") return keys === 3 && isPlacement(args.relativeTo) && isElement(args.element);
  return input.tool === "insert_matrix" && keysAre(args, ["revision", "rows", "columns", "x", "y", "name", "preset"]) &&
    (args.name === undefined || name(args.name)) &&
    (args.preset === undefined || SCIENTIFIC_MATRIX_PRESETS.some(preset => preset.id === args.preset)) && dimension(args.rows) && dimension(args.columns) &&
    boundedNumber(args.x, 1000) && boundedNumber(args.y, 1000);
}

const dimension = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 10;
const boundedNumber = (n: unknown, max: number): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= max;
const name = (value: unknown) => typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(value);
const keysAre = (obj: Record<string, unknown>, keys: string[]) => Object.keys(obj).every(key => keys.includes(key));

function isPlacement(value: unknown): value is RelativePlacement {
  return isObject(value) && keysAre(value, ["nodeName", "anchor", "dxPt", "dyPt"]) && name(value.nodeName) &&
    (value.anchor === undefined || (typeof value.anchor === "string" && /^[A-Za-z0-9_ -]{1,32}$/.test(value.anchor))) &&
    boundedNumber(value.dxPt, 10000) && boundedNumber(value.dyPt, 10000);
}

function isElement(value: unknown): value is RelativeElement {
  if (!isObject(value)) return false;
  if (value.kind === "image") {
    return keysAre(value, ["kind", "path", "widthCm"]) && typeof value.path === "string" && value.path.length <= 200 &&
      /^(?:[\w-]+\/)*[\w-][\w.-]*\.(?:png|jpe?g|gif|webp|svg|pdf)$/i.test(value.path) &&
      (value.widthCm === undefined || (boundedNumber(value.widthCm, 100) && value.widthCm > 0));
  }
  if (value.name !== undefined && !name(value.name)) return false;
  if (value.kind === "node") return keysAre(value, ["kind", "name", "text"]) &&
    (value.text === undefined || (typeof value.text === "string" && value.text.length <= 512));
  if (value.kind === "coordinate") return keysAre(value, ["kind", "name"]) && name(value.name);
  return value.kind === "matrix" && keysAre(value, ["kind", "name", "rows", "columns"]) && dimension(value.rows) && dimension(value.columns);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
