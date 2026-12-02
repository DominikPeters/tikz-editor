# TikZ Editor local bridge

This opt-in development bridge lets a trusted local CLI or MCP client read and edit the active document in one explicitly paired browser tab. It is not included in the production web app or Vite preview. It does not run TeX, invoke a shell, or provide filesystem access through MCP. Treat documents as potentially sensitive: the bridge is local, but an AI client may send tool results to its model provider.

## Start and pair

From the repository root, with the root dependencies installed and Node.js 22 or later:

```sh
npm ci --prefix tools/tikz-bridge  # MCP dependencies; CLI alone needs no extra install
export TIKZ_BRIDGE_TOKEN="$(node tools/tikz-bridge/cli.mjs token)"
printf '%s\n' "$TIKZ_BRIDGE_TOKEN"  # copy privately for the browser prompt
npm run dev:web
```

PowerShell equivalent for setting and displaying the process-scoped token:

```powershell
$env:TIKZ_BRIDGE_TOKEN = node tools/tikz-bridge/cli.mjs token
$env:TIKZ_BRIDGE_TOKEN
npm run dev:web
```

Open `http://127.0.0.1:5173/#tikz-bridge`, enter the token, and leave that tab open. Use the IP address, not `localhost`. If you choose another port with Vite, set `TIKZ_BRIDGE_URL` to `http://127.0.0.1:<port>` for the CLI/MCP process and use that port in the browser. The **Disconnect local bridge** button disconnects the browser; refresh or closure also disconnects it. To reconnect, return to `/#tikz-bridge`. Keep the token out of committed files, URLs, and chat. Restart with a new token to revoke old clients, or restart without it to disable the bridge.

Set the same token in the environment of the CLI or the host that starts the MCP subprocess. A shell that already exported the token can start the dev server in the background or in a child terminal and then launch its client; setting it in a VS Code integrated terminal does not change the environment of an already-running VS Code process.

## CLI and tools

```sh
node tools/tikz-bridge/cli.mjs get
node tools/tikz-bridge/cli.mjs replace '<revision-from-get>' diagram.tex
node tools/tikz-bridge/cli.mjs matrix '<revision-from-get>' 2 3 1 1
node tools/tikz-bridge/cli.mjs insert_relative '<revision-from-get>' '{"relativeTo":{"nodeName":"parent","anchor":"east","dxPt":12,"dyPt":-5},"element":{"kind":"node","name":"child","text":"$Q$"}}'
```

| MCP tool | Arguments | Behavior |
|---|---|---|
| `get_source` | none | Read the complete active document: `{ source, documentId, revision }`. |
| `replace_source` | `revision`, `source` | Replace the complete document source as one undoable edit. |
| `insert_matrix` | `revision`, `rows`, `columns`, `x`, `y` | Insert a matrix of nodes using the canvas tool's normal edit action, with dimensions 1–10 and world coordinates in centimeters. |
| `insert_relative` | `revision`, `relativeTo`, `element` | Attach a child to a named anchor in the active figure, using `{ nodeName, anchor?, dxPt, dyPt }` (default anchor `center`, offsets in TeX points). The child follows the parent. |

`get_node_anchors({ node_name: "anchor1" })` returns structured `{ nodeName, unit: "cm", anchors: [{ anchor, x, y }] }`, including Free Anchor coordinates under `center`. Coordinates are in the figure’s resolved world space, with positive y upward. The CLI equivalent is `node tools/tikz-bridge/cli.mjs anchors anchor1`.

The canvas inspection tools (`get_element_list`, `get_node_anchors`, `get_diagnostics`, `get_bounds`, and `get_latest_preview_png`) share the editor's inspection/rendering code and operate on the paired active figure. The PNG is a plain preview without the desktop assistant’s temporary overlay, grid, or zoom arguments. Read the shipped canvas skill at `tikz://skills/canvas-editing`, or call `get_tikz_skill` in a client that discovers tools but not resources.

The supported child shapes are `node` (`name?`, `text?`), `coordinate` (`name`), `matrix` (`name?`, `rows`, `columns`), and `image` (`path`, `widthCm?`). The image path is a relative project asset reference, not a filesystem or URL operation. The parent anchor must exist and be unambiguous. Draw right-angle arrows through the original **Path** tool or use the MCP prompt `draw_right_angle_path` to generate an editable TikZ path via guarded source replacement. `insert_matrix` accepts a scientific `preset` and optional `name`.

Read again after a revision conflict, document/figure switch, or a timeout. Never retry a timed-out write blindly: the browser may have applied it before the connection failed. Matrix insertion requires a ready, editable canvas. The active source is limited to 256 Ki UTF-16 code units. Successful writes return the new source and revision. Use the editor's Undo/Redo normally.

## Workspace MCP configuration

The MCP process uses stdio; don't configure the bridge's HTTP endpoint as an MCP URL. These are examples, not files installed by the bridge. Use the actual absolute script path for your clone (forward slashes work in Windows JSON).

### VS Code with the Copilot harness

Workspace-root `.mcp.json` (see the [VS Code MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)):

```json
{
  "mcpServers": {
    "tikz": {
      "type": "stdio",
      "command": "node",
      "args": ["C:/path/to/tikz-editor/tools/tikz-bridge/mcp.mjs"],
      "env": { "TIKZ_BRIDGE_TOKEN": "${TIKZ_BRIDGE_TOKEN}" },
      "tools": ["get_source", "replace_source", "insert_matrix", "insert_relative", "get_element_list", "get_node_anchors", "get_diagnostics", "get_bounds", "get_latest_preview_png", "get_tikz_skill"]
    }
  }
}
```

For the older editor-managed VS Code format, use `.vscode/mcp.json` with top-level `servers`, omit `tools`, and use `${env:TIKZ_BRIDGE_TOKEN}` instead.

### OpenCode V2

Project `opencode.jsonc` (see the [OpenCode V2 MCP docs](https://opencode.ai/docs/mcp-servers/)):

```json
{
  "mcp": {
    "servers": {
      "tikz": {
        "type": "local",
        "command": ["node", "C:/path/to/tikz-editor/tools/tikz-bridge/mcp.mjs"],
        "protocol": "legacy",
        "environment": { "TIKZ_BRIDGE_TOKEN": "{env:TIKZ_BRIDGE_TOKEN}" }
      }
    }
  }
}
```

For [OpenCode V1](https://opencode.ai/v1/docs/mcp-servers/), place `tikz` directly under `mcp` (no `servers` level), remove `protocol`, and set `enabled` to `true`.

## Verification

Install Playwright Chromium with `npx playwright install chromium`, then run `npm test --prefix tools/tikz-bridge` from the root. Set `TIKZ_TEST_BROWSER_CHANNEL=msedge` if using an installed Microsoft Edge instead. The test runs a loopback Vite server on an ephemeral port and invokes the CLI and the MCP subprocess from a separate browser session.
