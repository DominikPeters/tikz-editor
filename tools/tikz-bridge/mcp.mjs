import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { callBridge } from "./bridge-client.mjs";

const server = new McpServer({ name: "tikz-local-bridge", version: "1.0.0" });
const revision = z.string().regex(/^[a-f0-9-]{36}:\d+$/).describe("Opaque revision from the active editor; call get_source first.");
const dimension = z.number().int().min(1).max(10);
const coordinate = z.number().min(-1000).max(1000);
const outputSchema = { source: z.string(), revision: z.string(), documentId: z.string() };

function register(name, description, inputSchema, annotations) {
  server.registerTool(name, { description, inputSchema, outputSchema, annotations: { openWorldHint: false, ...annotations } }, async (args) => {
    try {
      const value = await callBridge(name, args);
      return { structuredContent: value, content: [{ type: "text", text: JSON.stringify(value) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: error.message }] };
    }
  });
}

register("get_source", "Read the complete TikZ or TeX source of the active document in the paired editor, plus its revision for guarded edits.",
  z.strictObject({}), { readOnlyHint: true });
register("replace_source", "Replace the complete source of the active document as one undoable edit. A stale revision is rejected.",
  z.strictObject({ revision, source: z.string().max(256 * 1024).describe("Complete replacement source, not a patch.") }),
  { destructiveHint: true });
register("insert_matrix", "Insert an editable plain or scientific matrix on the active canvas as one undoable edit. Name it to expose its matrix and cell anchors.",
  z.strictObject({ revision, rows: dimension, columns: dimension, x: coordinate.describe("Canvas world X in centimeters."), y: coordinate.describe("Canvas world Y in centimeters."),
    name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/).optional(),
    preset: z.enum(["diagonal", "dense", "orthonormal", "upper-triangular", "identity", "row-vector"]).optional() }),
  { destructiveHint: false });

const name = z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/);
const offset = z.number().min(-10000).max(10000);
register("insert_relative", "Insert a node, coordinate, matrix or existing project image relative to a named anchor on the active TikZ canvas. The child follows the parent's position. One undoable edit; stale revisions are rejected.",
  z.strictObject({
    revision,
    relativeTo: z.strictObject({
      nodeName: name, anchor: z.string().regex(/^[A-Za-z0-9_ -]{1,32}$/).optional().describe("Anchor name; defaults to center."),
      dxPt: offset.describe("Horizontal shift in TeX points."), dyPt: offset.describe("Vertical shift in TeX points.")
    }),
    element: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("node"), name: name.optional(), text: z.string().max(512).optional() }),
      z.strictObject({ kind: z.literal("coordinate"), name }),
      z.strictObject({ kind: z.literal("matrix"), name: name.optional(), rows: dimension, columns: dimension }),
      z.strictObject({ kind: z.literal("image"), path: z.string().max(200).regex(/^(?:[\w-]+\/)*[\w-][\w.-]*\.(?:png|jpe?g|gif|webp|svg|pdf)$/i), widthCm: z.number().positive().max(100).optional() })
    ])
  }), { destructiveHint: false });

for (const [tool, description] of Object.entries({
  get_diagnostics: "Read syntax and render diagnostics for the active canvas.",
  get_element_list: "List rendered canvas objects with source IDs, names, and source lines.",
  get_node_anchors: "List the resolved anchor names and world positions for a named canvas object.",
  get_bounds: "Read the bounds of the active canvas, in centimeters.",
  get_latest_preview_png: "Render the current canvas as a PNG for checking the result of edits."
})) {
  const inputSchema = tool === "get_node_anchors" ? z.strictObject({ node_name: z.string().min(1).max(200) }) : z.strictObject({});
  server.registerTool(tool, { description, inputSchema, annotations: { readOnlyHint: true, openWorldHint: false } }, async (args) => {
    try {
      const value = await callBridge(tool, args);
      if (tool === "get_node_anchors") {
        const { text, nodeName, unit, anchors } = value;
        return { structuredContent: { nodeName, unit, anchors }, content: [{ type: "text", text }] };
      }
      return { content: value.png ? [{ type: "image", mimeType: "image/png", data: value.png }] : [{ type: "text", text: value.text }] };
    } catch (error) { return { isError: true, content: [{ type: "text", text: error.message }] }; }
  });
}

const skillUri = "tikz://skills/canvas-editing";
const readSkill = () => readFile(new URL("./SKILL.md", import.meta.url), "utf8");
server.registerResource("canvas-editing-skill", skillUri, {
  description: "Workflow for inspecting, editing and verifying a TikZ canvas.", mimeType: "text/markdown"
}, async () => ({ contents: [{ uri: skillUri, mimeType: "text/markdown", text: await readSkill() }] }));
server.registerTool("get_tikz_skill", {
  description: "Read the TikZ canvas-editing skill before editing. Explains anchors, offsets, routing, and verification.",
  inputSchema: z.strictObject({}), annotations: { readOnlyHint: true, openWorldHint: false }
}, async () => ({ content: [{ type: "text", text: await readSkill() }] }));

server.registerPrompt("draw_right_angle_path", {
  description: "Draw an orthogonal arrow using editable TikZ Path segments and named anchors.",
  argsSchema: { request: z.string().min(1).max(4000).describe("Endpoints, required waypoints, and objects to avoid.") }
}, async ({ request }) => ({ messages: [{ role: "user", content: { type: "text", text: `${await readSkill()}\n\n## Drawing request\n${request}` } }] }));

await server.connect(new StdioServerTransport());
