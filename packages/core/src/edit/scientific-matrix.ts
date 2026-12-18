export const SCIENTIFIC_MATRIX_PRESETS = [
  { id: "diagonal", label: "Diagonal" },
  { id: "dense", label: "Dense columns" },
  { id: "orthonormal", label: "Orthonormal columns" },
  { id: "upper-triangular", label: "Upper triangular" },
  { id: "identity", label: "Identity" },
  { id: "row-vector", label: "Row vector" }
] as const;

export type ScientificMatrixPreset = typeof SCIENTIFIC_MATRIX_PRESETS[number]["id"];

const GREEN_COLUMNS = ["green!45!black", "green!45", "green!30", "green!20", "green!12"] as const;
const BLUE_COLUMNS = ["blue!28!gray", "blue!19!gray", "blue!12!gray", "blue!8!gray"] as const;

export function scientificMatrixCell(preset: ScientificMatrixPreset, row: number, column: number, rows: number, columns: number) {
  const omittedRow = rows >= 6 && row === rows - 2;
  const omittedColumn = columns >= 5 && column === columns - 2;
  if (omittedRow && omittedColumn) return { fill: "white", text: "\\ddots" };
  if (omittedRow) return { fill: "white", text: "\\vdots" };
  if (omittedColumn) return { fill: "white", text: "\\cdots" };
  switch (preset) {
    case "diagonal": return { fill: row === column ? "blue!68!black" : "white", text: "{}" };
    case "identity": return { fill: row === column ? "orange!55" : "white", text: row === column ? "1" : "0" };
    case "upper-triangular": return { fill: row === column ? "orange!85!yellow" : row < column ? "yellow!18" : "white", text: "{}" };
    case "dense": return { fill: BLUE_COLUMNS[column % BLUE_COLUMNS.length] ?? "white", text: "{}" };
    case "orthonormal":
    case "row-vector": return { fill: GREEN_COLUMNS[Math.min(column, GREEN_COLUMNS.length - 1)] ?? "white", text: "{}" };
  }
}
