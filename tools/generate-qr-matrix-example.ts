// Usage: npx tsx tools/generate-qr-matrix-example.ts > qr-matrices.tex
import { generateElementSource } from "../packages/core/src/edit/element-templates.js";
import { captureSiteContext } from "../packages/core/src/semantic/site-context.js";
import { defaultAxisBasis } from "../packages/core/src/semantic/coords/axis-basis.js";
import { worldTransform } from "../packages/core/src/coords/transforms.js";
import { worldPoint, pt } from "../packages/core/src/coords/index.js";
import { statementPointWriter } from "../packages/core/src/edit/new-statement.js";
import { PT_PER_CM } from "../packages/core/src/edit/format.js";
import type { ScientificMatrixPreset } from "../packages/core/src/edit/scientific-matrix.js";

const site = captureSiteContext({ transform: worldTransform(1, 0, 0, 1, 0, 0), axisBasis: defaultAxisBasis() });
function matrix(name: string, preset: ScientificMatrixPreset, x: number, y: number, rows = 6, columns = 6) {
  return generateElementSource({ kind: "matrix", name, preset, rows, columns },
    worldPoint(pt(x * PT_PER_CM), pt(y * PT_PER_CM)), () => statementPointWriter("", site));
}

process.stdout.write([
  String.raw`\documentclass[border=8pt]{standalone}
\usepackage{tikz}
\usetikzlibrary{matrix}
\begin{document}
\begin{tikzpicture}`,
  matrix("W", "diagonal", 0, 0),
  matrix("Psi", "dense", 3.75, 0),
  matrix("Q", "orthonormal", 7.5, 0),
  matrix("R", "upper-triangular", 11.25, 0),
  String.raw`\node[above=3pt] at (W.north) {$W_g^{1/2}$};
\node[above=3pt] at (Psi.north) {$\Psi_g$};
\node[above=3pt] at (Q.north) {$Q$};
\node[above=3pt] at (R.north) {$R$};
\node[below=3pt] at (W.south) {$64\times64$};
\node[below=3pt] at (Psi.south) {$64\times(M+1)$};
\node[below=3pt] at (Q.south) {$64\times(M+1)$};
\node[below=3pt] at (R.south) {$(M+1)\times(M+1)$};
\node at (1.875,0) {$\times$};
\node at (5.625,0) {$=$};
\draw[->,thick,blue!60!black] (Q.south east) -- ++(0,-20pt) -| (Psi.south west);`,
  matrix("I", "identity", 7.5, -4.4),
  matrix("Chi", "row-vector", 11.25, -4.4, 1),
  String.raw`\node[above=3pt] at (I.north) {$I$};
\node[above=3pt] at (Chi.north) {$\chi(t)$};
\draw[->, thick, blue!60!black] (R.east) -- ++(12pt,0) |- (Chi.east);
\end{tikzpicture}
\end{document}`,
  ""
].join("\n"));
