import { describe, expect, it } from "vitest";

import { generateBeamerFuzzCases, POSTER_FAMILIES } from "../scripts/lib/beamer-fuzz-cases.mjs";
import { POSTER_AXES, REJECTED_HEADLINE_FORMS } from "../scripts/lib/beamer-fuzz-poster.mjs";

describe("the poster fuzz profile", () => {
  const cases = generateBeamerFuzzCases({ seed: 20261127, cases: 24, profile: "poster" });
  const plans = cases.map(c => c.fixture.choices.poster!);

  it("replays exactly and varies with the seed", () => {
    expect(generateBeamerFuzzCases({ seed: 20261127, cases: 24, profile: "poster" })).toEqual(cases);
    expect(generateBeamerFuzzCases({ seed: 20261128, cases: 24, profile: "poster" })).not.toEqual(cases);
    expect(new Set(cases.map(c => c.id)).size).toBe(cases.length);
    expect(new Set(cases.map(c => c.source)).size).toBe(cases.length);
  });

  it("preserves small paint probes on a landscape A0 poster", () => {
    // At 2000px the reference PDF had only 14 solid pixels in this circle.
    const poster = generateBeamerFuzzCases({ seed: 90, cases: 3, profile: "poster" })[2];
    expect(poster.source).toContain(String.raw`\fill[fuzzpaint] (0,0) circle[radius=0.2cm]`);
    expect(poster.fixture.paintColors).toContainEqual({ color: "#ff00ff", visible: [true] });
    expect(poster.fixture.width! * 0.32 / 118.9).toBeGreaterThanOrEqual(11);
  });

  it("covers every family first and every document axis value", () => {
    expect(cases.slice(0, POSTER_FAMILIES.length).map(c => c.fixture.family)).toEqual(POSTER_FAMILIES);
    for (const [axis, values] of Object.entries(POSTER_AXES)) {
      expect(new Set<unknown>(plans.map(plan => plan[axis as keyof typeof POSTER_AXES])), axis).toEqual(new Set<unknown>(values));
    }
  });

  it("writes the project files its sources load, with names unique to the case", () => {
    const owners = new Map<string, string>();
    for (const c of cases) {
      const plan = c.fixture.choices.poster!;
      for (const name of Object.keys(c.files ?? {})) {
        expect(owners.has(name), name).toBe(false);
        owners.set(name, c.id);
        expect(name).toContain(plan.themeName);
      }
      if (plan.local) expect(c.files).toHaveProperty(`beamertheme${plan.themeName}.sty`);
      if (plan.local?.nestedColor) expect(c.files).toHaveProperty(`beamercolortheme${plan.themeName}c.sty`);
      if (plan.inputBlock !== null) expect(c.source).toContain(`\\input{${plan.themeName}-block}`);
      // beamerposter is loaded by the theme or by the main preamble, never both.
      const loads = [c.source, ...Object.values(c.files ?? {})].join("\n").match(/beamerposter\}/gu) ?? [];
      expect(loads).toHaveLength(1);
      expect(c.fixture.oracleText.length).toBeGreaterThan(0);
    }
  });

  it("includes headline templates the interpreter rejects, indirect loads and the three block families", () => {
    const themes = cases.flatMap(c => Object.entries(c.files ?? {}).filter(([name]) => name.startsWith("beamertheme")).map(([, text]) => text));
    expect(plans.some(plan => plan.local?.headline.rejected)).toBe(true);
    for (const plan of plans.filter(plan => plan.local?.headline.rejected)) expect(REJECTED_HEADLINE_FORMS).toContain(plan.local!.headline.rejected);
    expect(themes.some(text => text.includes("\\RequirePackage[size="))).toBe(true);
    for (const role of ["block begin", "block alerted begin", "block example begin"]) expect(themes.some(text => text.includes(`{${role}}`)), role).toBe(true);
    expect(cases.some(c => c.source.includes("\\begin{beamercolorbox}"))).toBe(true);
    expect(themes.some(text => text.includes("\\mode<article>"))).toBe(true);
  });
});
