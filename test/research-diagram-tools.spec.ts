import { describe, expect, it } from "vitest";
import { applyEditAction } from "../packages/core/src/edit/actions.js";
import { renderTikzToSvg } from "../packages/core/src/render/index.js";
import { wp } from "./coords-helpers.js";

const picture = (body: string) => `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`;

describe("research diagram tool source edits", () => {
  it("inserts an editable arrow through routed waypoints", () => {
    const result = applyEditAction(picture(String.raw`\coordinate (origin) at (0,0);`), [], {
      kind: "addElement", at: wp(0, 0), template: {
        kind: "line", hasArrow: true, fromAnchor: { nodeName: "origin", anchor: "" },
        via: [wp(0, 20), wp(30, 20)], to: wp(30, 0)
      }
    });
    if (result.kind !== "success") throw new Error(`Insertion failed: ${result.kind}`);
    expect(result.newSource).toMatch(/\\draw\[->\] \(origin\) -- \(0,[^)]+\) -- \([^)]+\) -- \([^)]+,0\);/u);
    const rendered = renderTikzToSvg(result.newSource);
    expect(rendered.semantic.scene.elements.some(element => element.kind === "Path" && element.commands.filter(command => command.kind === "L").length === 3)).toBe(true);
  });

  it("adds a named coordinate with a unique default name and exposes it to arrow snapping", () => {
    const result = applyEditAction(picture(String.raw`\coordinate (anchor1) at (0,0);`), [], {
      kind: "addElement", at: wp(0, 20), template: { kind: "coordinate" }
    });
    if (result.kind !== "success") throw new Error(`Insertion failed: ${result.kind}`);
    expect(result.newSource).toMatch(/\\coordinate \(anchor2\) at \(0,[^)]+\);/u);
    const rendered = renderTikzToSvg(result.newSource);
    const anchor = rendered.semantic.nodeAnchorTargets.find(target => target.nodeName === "anchor2");
    expect(anchor?.world.y).toBeCloseTo(20, 0);
    if (!anchor?.coordinateHandleId) throw new Error("Missing coordinate move handle");
    const moved = applyEditAction(result.newSource, rendered.semantic.editHandles, {
      kind: "moveHandle", handleId: anchor.coordinateHandleId, newWorld: wp(18, 46)
    });
    expect(moved.kind).toBe("success");
    if (moved.kind !== "success") return;
    const movedAnchor = renderTikzToSvg(moved.newSource).semantic.nodeAnchorTargets.find(target => target.nodeName === "anchor2");
    expect(movedAnchor?.world.y).toBeCloseTo(46, 0);
  });
});
