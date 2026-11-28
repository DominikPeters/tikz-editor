/**
 * E28 cases (behaviour AD, groupplots) for check-cases.mts: the exploration
 * sets of e28-group-explore.mts (`E28_SET=a|b|c|d`) rendered by the editor and
 * compared with LuaLaTeX (Tier 2 and the picture bounding box; the harness
 * probes no group cell here). The fresh validation set is `v` (e28-fresh.ts).
 */
import { SETS } from "./e28-sets.js";

const set = process.env.E28_SET ?? "a";
export const NAME = `e28-group-${set}`;
export const EXTRA_PREAMBLE = "\\usepgfplotslibrary{groupplots}";
// Sets a-f read anchors themselves; the fresh set v is probed per cell by the harness (Tier 1).
export const PROBES = set === "v" ? undefined : (["pictureBox"] as const);
export const CASES = (SETS[set] ?? []).map(([id, body]) => ({ id: `${set}-${id}`, body }));
