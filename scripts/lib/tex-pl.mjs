// TeX property-list (tftopl output) parsing, shared by the font generators.
const atomPattern = /^(?<kind>[CODH])\s+(?<value>.+)$/;
const charStartPattern = /^\s*\(CHARACTER\s+(?<atom>.+)$/;
const plAtomSource = String.raw`(?:C\s+.|O\s+[0-7]+|D\s+\d+|H\s+[0-9A-Fa-f]+)`;
const metricPattern = /^\s*\((?<kind>CHARWD|CHARHT|CHARDP|CHARIC)\s+R\s+(?<value>[+-]?(?:\d+(?:\.\d*)?|\.\d+))\)/;
const nextLargerPattern = new RegExp(String.raw`^\s*\(NEXTLARGER\s+(?<atom>${plAtomSource})\)`);
const varcharStartPattern = /^\s*\(VARCHAR\b/;
const varcharPartPattern = new RegExp(String.raw`^\s*\((?<part>TOP|MID|BOT|REP)\s+(?<atom>${plAtomSource})\)`);
const fontdimenPattern = /^\s*\((?<name>[A-Z0-9]+)\s+R\s+(?<value>[+-]?(?:\d+(?:\.\d*)?|\.\d+))\)/;
const labelPattern = /^\s*\(LABEL\s+(?<atom>.+)\)/;
const ligPattern = new RegExp(
  String.raw`^\s*\(LIG\s+(?<right>${plAtomSource})\s+(?<out>${plAtomSource})\)`
);
const kernPattern = new RegExp(
  String.raw`^\s*\(KRN\s+(?<right>${plAtomSource})\s+R\s+(?<value>[+-]?(?:\d+(?:\.\d*)?|\.\d+))\)`
);
const designSizePattern = /^\(DESIGNSIZE\s+R\s+(?<value>[+-]?(?:\d+(?:\.\d*)?|\.\d+))\)/;
const checksumPattern = /^\(CHECKSUM\s+O\s+(?<value>[0-7]+)\)/;
const codingSchemePattern = /^\(CODINGSCHEME\s+(?<value>.+)\)/;
const familyPattern = /^\(FAMILY\s+(?<value>.+)\)/;

export function parseAtom(raw) {
  const normalized = raw.trim().replace(/\)+$/, "");
  const match = atomPattern.exec(normalized);
  if (!match?.groups) {
    throw new Error(`Unsupported PL atom: ${raw}`);
  }
  const value = match.groups.value;
  switch (match.groups.kind) {
    case "C":
      return value.codePointAt(0) ?? 0;
    case "O":
      return Number.parseInt(value, 8);
    case "D":
      return Number.parseInt(value, 10);
    case "H":
      return Number.parseInt(value, 16);
    default:
      throw new Error(`Unsupported PL atom kind: ${match.groups.kind}`);
  }
}

export function roundMetric(value) {
  return Number(value.toFixed(6));
}

/**
 * The font in a property list. `round` rounds each real (default: to six
 * decimals); pass `(value) => value` to keep tftopl's digits, which give back
 * the TFM's fix_words exactly.
 */
export function parsePl(pl, round = roundMetric) {
  const font = {
    family: "",
    codingScheme: "",
    checksum: "",
    designSize: 10,
    source: {
      kind: "tfm",
      name: "",
    },
    fontdimen: {},
    chars: {},
    ligKerns: [],
  };
  let currentChar = null;
  let inFontdimen = false;
  let currentLabels = [];

  for (const line of pl.split(/\r?\n/)) {
    const family = familyPattern.exec(line);
    if (family?.groups) {
      font.family = family.groups.value;
      continue;
    }
    const codingScheme = codingSchemePattern.exec(line);
    if (codingScheme?.groups) {
      font.codingScheme = codingScheme.groups.value;
      continue;
    }
    const designSize = designSizePattern.exec(line);
    if (designSize?.groups) {
      font.designSize = Number(designSize.groups.value);
      continue;
    }
    const checksum = checksumPattern.exec(line);
    if (checksum?.groups) {
      font.checksum = checksum.groups.value;
      continue;
    }

    if (line.trim().startsWith("(FONTDIMEN")) {
      inFontdimen = true;
      continue;
    }
    if (inFontdimen) {
      if (line.trim() === ")") {
        inFontdimen = false;
        continue;
      }
      const metric = fontdimenPattern.exec(line);
      if (metric?.groups) {
        font.fontdimen[metric.groups.name.toLowerCase()] = round(Number(metric.groups.value));
      }
      continue;
    }

    const charStart = charStartPattern.exec(line);
    if (charStart?.groups) {
      const code = parseAtom(charStart.groups.atom);
      currentChar = { code };
      font.chars[code] = currentChar;
      continue;
    }
    if (currentChar) {
      const metric = metricPattern.exec(line);
      if (metric?.groups) {
        const key = {
          CHARWD: "width",
          CHARHT: "height",
          CHARDP: "depth",
          CHARIC: "italicCorrection",
        }[metric.groups.kind];
        currentChar[key] = round(Number(metric.groups.value));
        continue;
      }
      const nextLarger = nextLargerPattern.exec(line);
      if (nextLarger?.groups) {
        currentChar.nextLarger = parseAtom(nextLarger.groups.atom);
        continue;
      }
      if (varcharStartPattern.test(line)) {
        currentChar.varchar = {};
        continue;
      }
      const varcharPart = varcharPartPattern.exec(line);
      if (varcharPart?.groups && currentChar.varchar) {
        currentChar.varchar[varcharPart.groups.part.toLowerCase()] = parseAtom(varcharPart.groups.atom);
        continue;
      }
      if (line.trim() === ")") {
        currentChar = null;
        continue;
      }
    }

    const label = labelPattern.exec(line);
    if (label?.groups) {
      currentLabels.push(parseAtom(label.groups.atom));
      continue;
    }
    if (line.trim() === "(STOP)") {
      currentLabels = [];
      continue;
    }
    if (currentLabels.length > 0) {
      const lig = ligPattern.exec(line);
      if (lig?.groups) {
        const right = parseAtom(lig.groups.right);
        const out = parseAtom(lig.groups.out);
        for (const left of currentLabels) {
          font.ligKerns.push(["lig", left, right, out]);
        }
        continue;
      }
      const kern = kernPattern.exec(line);
      if (kern?.groups) {
        const right = parseAtom(kern.groups.right);
        const value = round(Number(kern.groups.value));
        for (const left of currentLabels) {
          font.ligKerns.push(["kern", left, right, value]);
        }
      }
    }
  }

  return font;
}
