import { describe, expect, it } from "vitest";
import { evaluatePgfMathText } from "../packages/core/src/semantic/pgfmath/evaluator.js";

// LuaLaTeX probe artifacts/poster-fixes/plots/paren.tex: pgfmath closes
// parentheses still open at the end of the expression. A corpus poster
// (atigb) plots `abs(-(x + 0)*(x + 1)*(x - 1) + 2*3*1` this way.
describe("pgfmath parentheses open at the end of an expression", () => {
  it.each([
    ["abs(-2*3", "6"],
    ["abs(-(1 + 0)*(1 + 1)*(1 - 1) + 2*3*1", "6"],
    ["(2+3", "5"],
    ["2*(3+(4", "14"],
  ])("%s gives %s", (expression, expected) => {
    const result = evaluatePgfMathText(expression);
    expect(result.ok).toBe(true);
    expect(result.ok ? result.text : null).toBe(expected);
  });

  it("still rejects a missing ')' when other input follows", () => {
    expect(evaluatePgfMathText("(2+3]").ok).toBe(false);
  });
});
