import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createServer } from "vite";
import { chromium } from "playwright";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const cli = fileURLToPath(new URL("cli.mjs", import.meta.url));
const mcp = fileURLToPath(new URL("mcp.mjs", import.meta.url));
const token = randomBytes(32).toString("hex");
const prefix = "/__tikz_bridge";

async function start(t, enabled = true) {
  if (enabled) process.env.TIKZ_BRIDGE_TOKEN = token;
  else delete process.env.TIKZ_BRIDGE_TOKEN;
  const server = await createServer({ root, optimizeDeps: enabled ? {} : { noDiscovery: true, include: [] }, server: { host: "127.0.0.1", port: 0 } });
  t.after(() => server.close());
  await server.listen();
  const url = server.resolvedUrls.local[0].replace(/\/$/, "");
  const env = { ...process.env, TIKZ_BRIDGE_URL: url };
  const ask = (body = { tool: "get_source", args: {} }, headers = {}) => fetch(url + prefix + "/call", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...headers },
    body: JSON.stringify(body)
  });
  return { url, env, ask };
}

test("bridge endpoint is absent by default", async (t) => {
  const { ask } = await start(t, false);
  assert.equal((await ask()).status, 404);
});

test("CLI and MCP edit the real paired canvas with revision and undo protection", { timeout: 90_000 }, async (t) => {
  const { url, env, ask } = await start(t);
  assert.equal((await ask()).status, 503, "an unpaired editor cannot be read");
  assert.equal((await ask(undefined, { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await ask(undefined, { Origin: "http://example.test" })).status, 403);
  const wrongHost = await new Promise((resolve, reject) => {
    const req = request(url + prefix + "/call", { method: "POST", headers: { Host: "example.test" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject).end();
  });
  assert.equal(wrongHost, 403);
  assert.equal((await ask({ tool: "unknown", args: {} })).status, 400);

  const browser = await chromium.launch({ channel: process.env.TIKZ_TEST_BROWSER_CHANNEL });
  const client = new Client({ name: "bridge-e2e", version: "1.0.0" });
  t.after(async () => { await client.close(); await browser.close(); });
  const page = await browser.newPage();
  const diagnostics = [];
  page.on("pageerror", (error) => diagnostics.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) diagnostics.push(`${response.status()} ${response.url()}`);
  });
  page.on("dialog", (dialog) => {
    if (dialog.type() === "prompt") return dialog.accept(token);
    diagnostics.push(dialog.message());
    return dialog.dismiss();
  });
  await page.goto(`${url}/#tikz-bridge`);
  try {
    await page.getByRole("button", { name: "Disconnect local bridge" }).waitFor({ timeout: 15_000 });
  } catch (error) {
    throw new Error(`Editor pairing failed: ${diagnostics.join("; ")}`, { cause: error });
  }
  const duplicatePair = await fetch(url + prefix + "/pair", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Origin: url, "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(duplicatePair.status, 409);

  const cliGet = async () => JSON.parse((await exec(process.execPath, [cli, "get"], { env })).stdout);
  const initial = await cliGet();
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [mcp], env }));
  assert.deepEqual((await client.listTools()).tools.map(({ name }) => name).sort(), ["get_bounds", "get_diagnostics", "get_element_list", "get_latest_preview_png", "get_node_anchors", "get_source", "get_tikz_skill", "insert_matrix", "insert_relative", "replace_source"]);
  const read = async () => (await client.callTool({ name: "get_source", arguments: {} })).structuredContent;
  assert.deepEqual(await read(), initial);
  const { prompts } = await client.listPrompts();
  assert.ok(prompts.some(prompt => prompt.name === "draw_right_angle_path"));
  const drawingPrompt = await client.getPrompt({ name: "draw_right_angle_path", arguments: { request: "Connect A to B.east." } });
  assert.match(drawingPrompt.messages[0].content.text, /original \*\*Path\*\* tool/);
  const { resources } = await client.listResources();
  const skill = resources.find(resource => resource.uri === "tikz://skills/canvas-editing");
  assert.ok(skill);
  const skillDocument = await client.readResource({ uri: skill.uri });
  const skillTool = await client.callTool({ name: "get_tikz_skill", arguments: {} });
  assert.match(skillDocument.contents[0].text, /insert_relative/);
  assert.equal(skillTool.content[0].text, skillDocument.contents[0].text);

  const source = "\\begin{tikzpicture}\n\\draw (0,0) -- (1,1);\n\\end{tikzpicture}";
  const replaced = await client.callTool({ name: "replace_source", arguments: { revision: initial.revision, source } });
  assert.equal(replaced.structuredContent?.source, source);
  const stale = await client.callTool({ name: "replace_source", arguments: { revision: initial.revision, source: "stale" } });
  assert.equal(stale.isError, true);
  assert.match(stale.content[0].text, /revision/i);
  assert.equal((await cliGet()).source, source);
  const waitForCanvas = async (expected) => {
    try {
      await page.waitForFunction((next) => globalThis.__TIKZ_EDITOR_APP_TEST_API__?.getSnapshotSource() === next, expected, { timeout: 10_000 });
    } catch (error) {
      const state = await page.evaluate(() => ({
        source: globalThis.__TIKZ_EDITOR_APP_TEST_API__?.getSource(),
        rendered: globalThis.__TIKZ_EDITOR_APP_TEST_API__?.getSnapshotSource(),
        pending: globalThis.__TIKZ_EDITOR_APP_TEST_API__?.getPendingRequestId()
      }));
      throw new Error(`Canvas failed to render: ${JSON.stringify(state)}; ${diagnostics.join("; ")}`, { cause: error });
    }
  };
  await waitForCanvas(source);
  const inspect = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.notEqual(result.isError, true, result.content[0]?.text);
    return result.content[0].text;
  };
  assert.match(await inspect("get_element_list"), /kind: Path/);
  assert.match(await inspect("get_diagnostics"), /parses cleanly/);
  assert.match(await inspect("get_bounds"), /Scene bounds/);
  const preview = await client.callTool({ name: "get_latest_preview_png", arguments: {} });
  assert.equal(preview.content[0]?.type, "image");
  assert.equal(Buffer.from(preview.content[0].data, "base64").subarray(1, 4).toString(), "PNG");
  assert.match(await inspect("get_node_anchors", { node_name: "missing" }), /No node named/);

  const matrix = await client.callTool({ name: "insert_matrix", arguments: { revision: (await read()).revision, rows: 2, columns: 2, x: 1, y: 1 } });
  assert.match(matrix.structuredContent?.source ?? matrix.content[0].text, /\\matrix\s*\[matrix of nodes\]/);
  await waitForCanvas(matrix.structuredContent.source);
  const scientific = await client.callTool({ name: "insert_matrix", arguments: {
    revision: (await read()).revision, rows: 5, columns: 5, x: 4, y: 1, preset: "upper-triangular", name: "R"
  } });
  assert.match(scientific.structuredContent?.source ?? scientific.content[0].text, /fill=orange!85!yellow/);
  assert.match(scientific.structuredContent.source, /\(R\) at/);
  await waitForCanvas(scientific.structuredContent.source);
  await page.keyboard.press("Control+z");
  await waitForCanvas(matrix.structuredContent.source);
  await page.getByTestId("canvas-viewport").click({ position: { x: 20, y: 60 } });
  await page.keyboard.press("ControlOrMeta+z");
  assert.equal((await read()).source, source);
  await page.keyboard.press("ControlOrMeta+z");
  assert.equal((await read()).source, initial.source);
  assert.notEqual((await read()).revision, initial.revision);

  const beforeNewTab = await read();
  await page.keyboard.press("ControlOrMeta+n");
  const newTab = await cliGet();
  assert.notEqual(newTab.documentId, beforeNewTab.documentId);
  const wrongTab = await client.callTool({ name: "replace_source", arguments: { revision: beforeNewTab.revision, source } });
  assert.equal(wrongTab.isError, true);
  assert.match(wrongTab.content[0].text, /revision/i);
  assert.deepEqual(await read(), newTab);
  const dir = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "tikz-bridge-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "example.tex");
  await writeFile(file, source);
  const cliReplacement = JSON.parse((await exec(process.execPath, [cli, "replace", newTab.revision, file], { env })).stdout);
  assert.equal(cliReplacement.source, source);
  assert.deepEqual(await read(), cliReplacement);
  await waitForCanvas(source);
  const withParent = source.replace("\\draw", "\\node (parent) at (0,0) {Parent};\n\\draw");
  const parent = await client.callTool({ name: "replace_source", arguments: { revision: (await read()).revision, source: withParent } });
  assert.equal(parent.structuredContent?.source, withParent);
  await waitForCanvas(withParent);
  const relativeTo = { nodeName: "parent", anchor: "east", dxPt: 12, dyPt: -5 };
  const relative = await client.callTool({ name: "insert_relative", arguments: { revision: (await read()).revision, relativeTo, element: { kind: "node", name: "child", text: "$Q$" } } });
  assert.match(relative.structuredContent?.source ?? relative.content[0].text, /\$\(parent\.east\)\+\(12pt,-5pt\)\$/);
  await waitForCanvas(relative.structuredContent.source);
  const cliRelative = JSON.parse((await exec(process.execPath, [cli, "insert_relative", (await read()).revision,
    JSON.stringify({ relativeTo, element: { kind: "coordinate", name: "port" } })], { env })).stdout);
  assert.match(cliRelative.source, /\\coordinate \(port\)/);
  await waitForCanvas(cliRelative.source);
  const anchorResult = await client.callTool({ name: "get_node_anchors", arguments: { node_name: "child" } });
  assert.equal(anchorResult.structuredContent?.unit, "cm");
  const cliAnchor = JSON.parse((await exec(process.execPath, [cli, "anchors", "child"], { env })).stdout);
  assert.deepEqual(cliAnchor.anchors, anchorResult.structuredContent.anchors);
  assert.ok(anchorResult.structuredContent?.anchors.some(anchor => anchor.anchor === "center" && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)));

  await page.getByRole("button", { name: "Disconnect local bridge" }).click();
  await assert.rejects(cliGet, /no paired editor/i);
});
