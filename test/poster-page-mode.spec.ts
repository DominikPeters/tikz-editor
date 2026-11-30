import { describe, expect, it } from "vitest";
import { posterPageMode } from "../packages/app/src/presentation/poster-mode";
import { makeEmptySnapshot } from "../packages/app/src/compute";

// Before the first render has a deck, the layout is chosen from the source,
// so a poster opens in the poster layout instead of switching to it.
const doc = (body: string) => String.raw`\documentclass[final]{beamer}
\usepackage[size=a1]{beamerposter}
\begin{document}
${body}
\end{document}`;
const state = (source: string, id: string) => ({ documentKind: "beamer" as const, activeDocumentId: id, source, snapshot: makeEmptySnapshot(source) });

describe("poster page mode before the first render", () => {
  it("reads a one-frame poster from the source", () => {
    expect(posterPageMode(state(doc(String.raw`\begin{frame}x\end{frame}`), "a"))).toBe("poster");
  });
  it("reads several frames as pages", () => {
    expect(posterPageMode(state(doc(String.raw`\begin{frame}x\end{frame}\begin{frame}y\end{frame}`), "b"))).toBe("pages");
  });
  it("leaves a deck without beamerposter alone", () => {
    expect(posterPageMode(state(String.raw`\documentclass{beamer}\begin{document}\begin{frame}x\end{frame}\end{document}`, "c"))).toBeNull();
  });
});
