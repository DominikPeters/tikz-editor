import { describe, expect, it } from "vitest";
import { createCommandTable } from "../../packages/core/src/editing/commands/table.js";
import { parseMarkedSource, parseScenarioKeys } from "../../packages/core/src/editing/testing/index.js";
import { buildEditTree } from "../../packages/core/src/editing/tree/build.js";
import { checkEditTree } from "../../packages/core/src/editing/tree/invariants.js";
import { KeystrokeSession } from "./fuzz/keystroke-session.js";

const commands = createCommandTable();

describe("preformatted editing", () => {
  it.each(["lstlisting", "alltt", "verbatim", "verbatim*", "semiverbatim"])("types special characters literally in %s", environment => {
    for (const char of "%$&_~^") {
      const { source: text, selection: { anchor, focus } } = parseMarkedSource(String.raw`\begin{${environment}}A‸B\end{${environment}}`);
      const session = new KeystrokeSession(text, commands, anchor, focus);
      for (const key of parseScenarioKeys(char)) session.press(key);
      expect(session.text).toBe(text.slice(0, anchor) + char + text.slice(anchor));
      expect(checkEditTree(session.view().tree)).toEqual([]);
    }
  });
  it("keeps alltt's braces active and special characters literal within a style", () => {
    const source = String.raw`\begin{alltt}\textbf{a% $ _}\end{alltt}`;
    const tree = buildEditTree(source);
    expect(tree.diagnostics).toEqual([]);
    expect(checkEditTree(tree)).toEqual([]);
    const style = tree.nodes.find(node => node.command === "textbf")!;
    expect(tree.slots[style.slots[0]].mode).toBe("verbatim");
    const { source: text, selection: { anchor, focus } } = parseMarkedSource(String.raw`\begin{alltt}A‸B\end{alltt}`);
    const session = new KeystrokeSession(text, commands, anchor, focus);
    for (const key of parseScenarioKeys("{")) session.press(key);
    expect(session.text).toBe(text.slice(0, anchor) + "{}" + text.slice(anchor));
  });
  it("edits verbatim as literal source and semiverbatim as alltt", () => {
    const verbatim = buildEditTree(String.raw`\begin{verbatim}
\textbf{a} % $ {
\end{verbatim}`);
    expect(verbatim.diagnostics).toEqual([]);
    expect(checkEditTree(verbatim)).toEqual([]);
    const container = verbatim.nodes.find(node => node.command === "verbatim")!;
    expect(container.kind).toBe("container");
    expect(verbatim.slots[container.slots[0]].mode).toBe("verbatim");
    // Every character is a leaf: no command is bound inside.
    expect(verbatim.nodes.some(node => node.command === "textbf")).toBe(false);
    const { source: text, selection: { anchor, focus } } = parseMarkedSource(String.raw`\begin{verbatim}A‸B\end{verbatim}`);
    const session = new KeystrokeSession(text, commands, anchor, focus);
    for (const key of parseScenarioKeys("{")) session.press(key);
    expect(session.text).toBe(text.slice(0, anchor) + "{" + text.slice(anchor));
    const semiverbatim = buildEditTree(String.raw`\begin{semiverbatim}
\alert<2>{a} % $
\end{semiverbatim}`);
    expect(semiverbatim.diagnostics).toEqual([]);
    expect(checkEditTree(semiverbatim)).toEqual([]);
    const alert = semiverbatim.nodes.find(node => node.command === "alert")!;
    expect(semiverbatim.slots[alert.slots[0]].mode).toBe("verbatim");
  });
  it("reads semiverbatim's \\\\ as the backslash it prints, alltt's as a line break", () => {
    const semiverbatim = buildEditTree(String.raw`\begin{semiverbatim}
a \\ b \{
\end{semiverbatim}`);
    expect(checkEditTree(semiverbatim)).toEqual([]);
    expect(semiverbatim.nodes.filter(node => node.command === "\\").map(node => node.kind)).toEqual(["symbol"]);
    expect(semiverbatim.nodes.some(node => node.kind === "break")).toBe(false);
    const alltt = buildEditTree(String.raw`\begin{alltt}
a \\ b
\end{alltt}`);
    expect(checkEditTree(alltt)).toEqual([]);
    expect(alltt.nodes.some(node => node.kind === "break")).toBe(true);
  });
});
