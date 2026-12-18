---
name: tikz-canvas-editing
description: Inspect, edit, and verify a paired TikZ canvas.
---

# TikZ canvas editing

1. Read `get_source` for the active document and its revision. Use `get_element_list`, `get_node_anchors`, and `get_bounds` to identify the right objects before changing them. Position inspection returns centimeters; `relativeTo.dxPt/dyPt` are TeX points with positive y upward.
2. Use `insert_relative` to create a child attached to an existing named anchor. For example `relativeTo: { nodeName: "Q", anchor: "east", dxPt: 12, dyPt: -5 }` places the child's center relative to `Q.east`. Keep names unique and declare parents before their dependents. In standalone LaTeX, load TikZ's `calc` library for relative point expressions.
3. For source edits, preserve unrelated figures and use `replace_source` with the revision you read. If it changed, read again and reconsider the edit. For custom right-angle routes use explicit bend coordinates and ensure the final segment approaches the chosen side from outside the node. `-|` runs horizontally then vertically; `|-` runs vertically then horizontally.
4. To draw a right-angle arrow, resolve both endpoint coordinates and the target anchor with `get_node_anchors`. Identify obstacles from the canvas preview. Choose an ordered set of named or explicit waypoints outside those objects, then author one normal TikZ path with `\draw[->] ... -- ...;`. Consecutive points must share x or y. Keep the final leg nonzero and perpendicular to the destination boundary: approach `.east` from the right, `.west` from the left, `.north` from above, and `.south` from below. Keep endpoint names intact; use `|-`/`-|` only when their leg order matches the intended path. In the GUI use the original **Path** tool to place and edit waypoints.
5. For AI diagrams use `insert_matrix` with `preset` (`diagonal`, `dense`, `orthonormal`, `upper-triangular`, `identity`, `row-vector`) and a unique `name`. Cells stay editable; inspect the resulting source and preview.
6. After editing, call `get_diagnostics` and `get_latest_preview_png` to inspect actual output. The MCP inspection tools operate on the paired editor's current figure. If rendering is still pending, retry once the canvas catches up.
