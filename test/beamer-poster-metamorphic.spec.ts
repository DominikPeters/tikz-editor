import { describe, expect, it } from "vitest";

import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { checkPosterRelations, POSTER_RELATIONS } from "./beamer-poster-relations.js";

// Metamorphic relations on generated posters, without TeX: each pair must
// render the same scene (design/beamerposter-fuzzing.md, "Oracles" 2). The
// LuaLaTeX comparison of the same profile runs nightly
// (`npm run compare:beamer-fuzz -- --profile poster`).
const SEED = Number(process.env.TIKZ_POSTER_FUZZ_SEED ?? 20261127);
const CASES = Number(process.env.TIKZ_POSTER_FUZZ_CASES ?? 11);

describe("generated posters satisfy the metamorphic relations", () => {
  it(`seed ${SEED}, ${CASES} posters`, async () => {
    const { violations, checked } = await checkPosterRelations(prepareBeamerDocument, { seed: SEED, cases: CASES });
    for (const relation of POSTER_RELATIONS) expect(checked[relation.name], relation.name).toBeGreaterThan(0);
    expect(violations.map(v => `${v.relation} on case ${v.plan.index} (${v.plan.family}): ${v.difference}`)).toEqual([]);
  }, 120_000);
});
