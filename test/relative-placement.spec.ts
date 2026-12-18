import { describe, expect, it } from "vitest";
import { applyEditAction } from "../packages/core/src/edit/actions.js";
import { renderTikzToSvg } from "../packages/core/src/render/index.js";
import { wp } from "./coords-helpers.js";

const picture = String.raw`\begin{tikzpicture}
\node[draw] (parent) at (0,0) {Parent};
\end{tikzpicture}`;

describe("relative object placement", () => {
  it("binds an existing node to an explicit side and offset", () => {
    const src = picture.replace("\\end{tikzpicture}", String.raw`\node (child) at (4,2) {Child};\end{tikzpicture}`);
    const result = applyEditAction(src, [], { kind: "positionNodeRelativeTo", nodeId: "path:1",
      targetNodeName: "parent", targetNodeSourceId: "path:0", offset: { anchor: "west", dxPt: -12, dyPt: 5 } });
    if (result.kind !== "success") throw new Error(result.kind);
    expect(result.newSource).toContain(String.raw`at ($(parent.west)+(-12pt,5pt)$)`);
  });
  it("names an unnamed parent and creates its child in one transaction", () => {
    const src = picture.replace(" (parent)", "");
    const result = applyEditAction(src, [], { kind: "addRelativeNode", parent: { nodeName: "", nodeSourceId: "path:0", anchor: "east" },
      at: wp(0, 0), dxPt: 12, dyPt: 0, text: "$Q$" });
    if (result.kind !== "success") throw new Error(result.kind);
    expect(result.newSource).toContain(String.raw`\node[draw] (node1)`);
    expect(result.newSource).toContain(String.raw`at ($(node1.east)+(12pt,0pt)$) {$Q$}`);
  });
  it("keeps a LaTeX node and a nested coordinate at their offsets when the parent moves", () => {
    const label = applyEditAction(picture, [], { kind: "addElement", at: wp(60, 80), template: {
      kind: "node", name: "label", text: "$Q$",
      relativeTo: { nodeName: "parent", anchor: "east", dxPt: 12, dyPt: -5 }
    } });
    if (label.kind !== "success") throw new Error(label.kind);
    expect(label.newSource).toContain(String.raw`at ($(parent.east)+(12pt,-5pt)$)`);
    const port = applyEditAction(label.newSource, [], { kind: "addElement", at: wp(0, 0), template: {
      kind: "coordinate", name: "port", relativeTo: { nodeName: "label", anchor: "center", dxPt: 5, dyPt: 3 }
    } });
    if (port.kind !== "success") throw new Error(port.kind);
    for (const src of [port.newSource, port.newSource.replace("at (0,0)", "at (2,3)")]) {
      const targets = renderTikzToSvg(src).semantic.nodeAnchorTargets;
      const pos = (name: string, anchor: string) => {
        const found = targets.find(t => t.nodeName === name && t.anchor === anchor);
        if (!found) throw new Error(`Missing ${name}.${anchor}`);
        return found.world;
      };
      const parent = pos("parent", "east"), child = pos("label", "center"), portPosition = pos("port", "center");
      expect(child.x - parent.x).toBeCloseTo(12);
      expect(child.y - parent.y).toBeCloseTo(-5);
      expect(portPosition.x - child.x).toBeCloseTo(5);
      expect(portPosition.y - child.y).toBeCloseTo(3);
    }
  });
});
