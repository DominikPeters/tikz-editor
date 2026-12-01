import { readListingsOptions } from "../parser/tex-lexical.js";
import { beamerNamedFontSizes } from "./theme/font-sizes.js";
import type { ResolvedBeamerTheme } from "./theme/types.js";
import type { Diagnostic } from "../diagnostics/types.js";
import { concatMappedText, createGeneratedMappedText, projectInputRange, sliceMappedText, type MappedText } from "../text/source-map.js";
import { createBeamerSyntaxContext } from "./syntax.js";
import { matchTexSyntaxEnvironments, type TexSyntaxControlSequence, type TexSyntaxIndex } from "../text/tex/syntax-index.js";
import { createCommandTable, type CommandTable } from "../editing/commands/table.js";
import type { Span } from "../ast/types.js";
import type { MacroBinding } from "../macros/types.js";
import { scanTexPreamble } from "../text/tex/fonts/preamble-fonts.js";

/** Comma-separated package keys, with brace-owned styles kept intact. */
export function packageOptions(raw: string): Map<string, string> {
  const result = new Map<string, string>(); let depth = 0, start = 0;
  for (let i = 0; i <= raw.length; i++) {
    if (raw[i] === "{") depth++; else if (raw[i] === "}") depth--;
    if (i === raw.length || (raw[i] === "," && depth === 0)) {
      const part = raw.slice(start, i).trim(), equal = part.indexOf("=");
      if (part) result.set(equal < 0 ? part : part.slice(0, equal).trim(), equal < 0 ? "true" : part.slice(equal + 1).trim().replace(/^\{(.*)\}$/su, "$1"));
      start = i + 1;
    }
  }
  return result;
}
const pythonKeywords = new Set("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(" "));
const allowed = new Set(["basicstyle", "keywordstyle", "commentstyle", "stringstyle", "language", "columns", "keepspaces", "tabsize", "showstringspaces", "upquote"]);

/**
 * The characters LaTeX's \@noligs makes active in verbatim material
 * (\verbatim@nolig@list): each is set as `\leavevmode\kern\z@\char`, so it
 * forms no ligature or kern with the character before it (`''`, `--`, `<<`,
 * `,,`, `!``). listings sets them without ligatures too.
 */
const NO_LIGATURES = "`<>,'-";

/**
 * Whether upquote changes a preamble's verbatim quotes: upquote, or
 * inconsolata (zi4) without `noupquote`, which loads it at
 * \begin{document}. listings takes it at \begin{document} too, in its own
 * hook, so inconsolata loaded after listings comes too late for it.
 */
function preambleUpquote(source: string): { readonly verbatim: boolean; readonly listings: boolean } {
  const loads = scanTexPreamble(source).loads;
  const listingsAt = loads.findIndex(load => load.name === "listings");
  let verbatim = false;
  let listings = false;
  loads.forEach((load, index) => {
    if (load.name === "upquote") verbatim = listings = true;
    if ((load.name === "inconsolata" || load.name === "zi4") && !load.options.some(option => option.trim() === "noupquote")) {
      verbatim = true;
      if (listingsAt < 0 || index < listingsAt) listings = true;
    }
  });
  return { verbatim, listings };
}

/**
 * Whether the frame around `at` is fragile (`[fragile]`, `[containsverbatim]`):
 * Beamer then reads its body afresh, so verbatim material's catcodes (and
 * \@noligs) take effect; otherwise the body was read as an argument first.
 * Material outside any frame is read where it stands. The keys are
 * beamerbaseframe.sty's: `fragile` (true, singleslide or false) and
 * `containsverbatim` (true or false), the last one deciding.
 */
function fragileFrameAt(source: string, frames: readonly { readonly span: { readonly from: number; readonly to: number }; readonly beginEnd: number }[], at: number): boolean {
  const frame = frames.filter(each => each.span.from <= at && at < each.span.to).at(-1);
  if (!frame) return true;
  const options = /^\s*(?:<[^>]*>\s*)?\[([^\]]*)\]/u.exec(source.slice(frame.beginEnd, frame.beginEnd + 400))?.[1] ?? "";
  let fragile = false;
  for (const option of options.split(",")) {
    const key = /^\s*(fragile|containsverbatim)\s*(?:=\s*\{?\s*([A-Za-z]*)\s*\}?\s*)?$/u.exec(option);
    if (key) fragile = (key[2] ?? "true") !== "false";
  }
  return fragile;
}

/**
 * Commands whose braces are not a macro argument (boxes take a group), or
 * that take none, although the command table does not list them.
 */
const NO_BRACED_ARGUMENT = new Set(["hbox", "vbox", "vtop", "item", "par", "newline", "linebreak", "pagebreak", "newpage", "indent", "noindent", "relax", "and", "selectfont", "begingroup", "endgroup"]);
let commandTable: CommandTable | undefined;
const DOCUMENT_COMMANDS = new Set(["NewDocumentCommand", "RenewDocumentCommand", "ProvideDocumentCommand", "DeclareDocumentCommand"]);

/**
 * The braced mandatory arguments (`m`, `+m`) of the xparse commands the
 * document defines, by name and where: an argument specification's
 * defaults and processors (`O{…}`, `>{…}`) are not arguments, and its `o`,
 * `d`, `r`, `v` ones are not braced. A use takes the last definition before it.
 */
function documentCommandArities(syntax: TexSyntaxIndex): (name: string, at: number) => number | undefined {
  const arities: { readonly name: string; readonly from: number; readonly count: number }[] = [];
  const text = syntax.source;
  for (const control of syntax.controls) {
    if (!DOCUMENT_COMMANDS.has(control.name)) continue;
    const braced = syntax.argumentAfter(control.span.to, "required", text.length);
    const bare = braced ? null : /^\s*(\\[A-Za-z@]+)/u.exec(text.slice(control.span.to, control.span.to + 80));
    const name = braced ? text.slice(braced.contentSpan.from, braced.contentSpan.to).trim() : bare?.[1];
    const spec = syntax.argumentAfter(braced ? braced.span.to : control.span.to + (bare?.[0].length ?? 0), "required", text.length);
    if (!name?.startsWith("\\") || !spec) continue;
    let depth = 0, count = 0;
    for (const char of text.slice(spec.contentSpan.from, spec.contentSpan.to)) {
      if (char === "{") depth++;
      else if (char === "}") depth--;
      else if (char === "m" && depth === 0) count++;
    }
    arities.push({ name: name.slice(1), from: control.span.from, count });
  }
  return (name, at) => arities.filter(arity => arity.name === name && arity.from < at).at(-1)?.count;
}

/**
 * Whether a place is in a command's argument (or an environment's): the
 * argument has been read as tokens, so \verb there fails ("\verb illegal in
 * argument"). A braced group is an argument when the command before it
 * (past its other arguments, spaces and comments) has a mandatory argument
 * in its place (a user macro's or xparse command's from its definition); a
 * command neither the table nor the document defines is taken to have one. A
 * bracketed or overlay argument after a command always is one.
 */
function commandArgumentTest(syntax: TexSyntaxIndex, macros?: ReadonlyMap<string, MacroBinding>): (at: number) => boolean {
  const text = syntax.source;
  const ends = <T extends { readonly span: Span }>(items: readonly T[]) => new Map(items.map(item => [item.span.to, item] as const));
  const groupEnds = ends(syntax.groups), optionalEnds = ends(syntax.optionalArguments), overlayEnds = ends(syntax.overlayArguments);
  const controlEnds = ends(syntax.controls);
  const beginEnds = ends(syntax.environmentBoundaries.filter(boundary => boundary.kind === "begin"));
  const commentEnds = new Map(syntax.comments.map(comment => [comment.to, comment] as const));
  const documentCommands = documentCommandArities(syntax);
  // User macros (\newcommand, \def, …) take the arguments they define.
  const table = macros?.size ? createCommandTable({ macros }) : commandTable ??= createCommandTable();
  const owner = (argument: Span): { readonly braced: number; readonly command?: TexSyntaxControlSequence; readonly environment?: string } | null => {
    let braced = text[argument.from] === "{" ? 1 : 0;
    let position = argument.from;
    for (;;) {
      while (position > 0 && /\s/u.test(text[position - 1] ?? "")) position--;
      const comment = commentEnds.get(position);
      if (comment && comment.from < position) {
        position = comment.from;
        continue;
      }
      const begin = beginEnds.get(position);
      if (begin) return { braced, environment: begin.name };
      const group = groupEnds.get(position);
      if (group) {
        braced++;
        position = group.span.from;
        continue;
      }
      const other = optionalEnds.get(position) ?? overlayEnds.get(position);
      if (other) {
        position = other.span.from;
        continue;
      }
      const command = controlEnds.get(position);
      return command ? { braced, command } : null;
    }
  };
  const isArgument = (argument: Span): boolean => {
    const found = owner(argument);
    if (!found) return false;
    if (found.environment !== undefined) {
      if (text[argument.from] !== "{") return true;
      // A frame's title and subtitle; another environment's mandatory arguments.
      if (found.environment === "frame") return found.braced <= 2;
      return found.braced <= (table.environment(found.environment)?.args.filter(arg => arg.kind === "mandatory").length ?? 0);
    }
    const command = found.command;
    if (!command) return false;
    if (text[argument.from] !== "{") return true;
    if (NO_BRACED_ARGUMENT.has(command.name)) return false;
    const defined = documentCommands(command.name, command.span.from);
    if (defined !== undefined) return found.braced <= defined;
    const schema = table.command(command.name, "text");
    if (!schema) return command.kind === "word" && found.braced <= 1;
    return found.braced <= schema.args.filter(arg => arg.kind === "mandatory").length;
  };
  const arguments_ = [...syntax.groups, ...syntax.optionalArguments, ...syntax.overlayArguments];
  return (at: number) => arguments_.some(argument => argument.contentSpan.from <= at && at < argument.contentSpan.to && isArgument(argument.span));
}

const PREFORMATTED_ENVIRONMENTS: readonly string[] = ["lstlisting", "alltt", "verbatim", "verbatim*", "semiverbatim"];
const PREFORMATTED_SOURCE = /\\begin\s*\{(?:lstlisting|alltt|verbatim\*?|semiverbatim)\}|\\verb(?![A-Za-z@])/u;
/** LaTeX's \verbatim@font, which verbatim, alltt, semiverbatim and \verb select. */
const VERBATIM_FONT = "\\normalfont\\ttfamily";

/**
 * `\verb` from the end of its control word: `\verb*` sets spaces visibly,
 * spaces before the delimiter are skipped (\@sverb), and the material ends
 * at the delimiter's next occurrence on the line; `closed` is false when
 * the line ends first ("\verb ended by end of line").
 */
function readVerb(text: string, from: number): { readonly star: boolean; readonly bodyFrom: number; readonly bodyTo: number; readonly to: number; readonly closed: boolean } {
  let at = from;
  const star = text[at] === "*";
  if (star) at++;
  while (text[at] === " " || text[at] === "\t") at++;
  const delimiter = text[at];
  if (delimiter === undefined || delimiter === "\n" || delimiter === "\r") return { star, bodyFrom: at, bodyTo: at, to: at, closed: false };
  const bodyFrom = at + 1;
  let close = bodyFrom;
  while (close < text.length && text[close] !== delimiter && text[close] !== "\n" && text[close] !== "\r") close++;
  return text[close] === delimiter
    ? { star, bodyFrom, bodyTo: close, to: close + 1, closed: true }
    : { star, bodyFrom, bodyTo: close, to: close, closed: false };
}

/**
 * Lower exact source characters into unbreakable TT lines. alltt and
 * semiverbatim retain TeX control sequences and groups; verbatim, `\verb`
 * and listings treat them as literal code.
 */
export function projectBeamerPreformatted(mapped: MappedText, source: string, diagnostics: Diagnostic[], theme?: ResolvedBeamerTheme, surroundingFont?: { sizePt: number; lineHeightPt: number }, macrosAt?: (offset: number) => ReadonlyMap<string, MacroBinding>): MappedText {
  if (!PREFORMATTED_SOURCE.test(mapped.text)) return mapped;
  const { syntax } = createBeamerSyntaxContext(mapped.text);
  const document = createBeamerSyntaxContext(source).syntax;
  const documentEnvironments = [...matchTexSyntaxEnvironments(document).values()];
  const scopes = [...document.groups, ...documentEnvironments];
  const frames = documentEnvironments.filter(env => env.name === "frame").map(env => ({ span: env.span, beginEnd: env.begin.span.to }));
  let upquote: ReturnType<typeof preambleUpquote> | undefined;
  // One test per set of macros in effect (a frame's definitions change it).
  const argumentTests = new Map<ReadonlyMap<string, MacroBinding> | undefined, (at: number) => boolean>();
  const argumentTest = (macros: ReadonlyMap<string, MacroBinding> | undefined) => {
    let test = argumentTests.get(macros);
    if (!test) argumentTests.set(macros, test = commandArgumentTest(document, macros));
    return test;
  };
  // A paragraph can be laid out more than once in a render: report each once.
  const report = (diagnostic: Diagnostic) => {
    if (!diagnostics.some(each => each.code === diagnostic.code && each.span.from === diagnostic.span.from && each.span.to === diagnostic.span.to)) diagnostics.push(diagnostic);
  };
  const pieces: MappedText[] = []; let cursor = 0;
  const environments = [...matchTexSyntaxEnvironments(syntax).values()].filter(env => PREFORMATTED_ENVIRONMENTS.includes(env.name));
  const verbs = syntax.controls.filter(control => control.name === "verb" && !environments.some(env => env.span.from <= control.span.from && control.span.from < env.span.to));
  const items = [
    ...environments.map(env => ({ kind: "environment" as const, from: env.span.from, env })),
    ...verbs.map(control => ({ kind: "verb" as const, from: control.span.from, control })),
  ].sort((left, right) => left.from - right.from);
  const sourceSpan = (from: number, to: number) => {
    const hit = projectInputRange(mapped.sourceMap, from, to);
    return hit.kind === "source-range" ? { from: hit.from, to: hit.to } : { from: 0, to: 0 };
  };
  for (const item of items) {
    if (item.from < cursor) continue;
    if (item.kind === "verb") {
      // \verb: unbreakable typewriter material, its spaces kept (\@vobeyspaces).
      const verb = readVerb(mapped.text, item.control.commandSpan.to);
      const owner = sourceSpan(item.control.span.from, verb.to);
      const fragile = fragileFrameAt(source, frames, owner.from);
      if (!fragile) {
        report({ severity: "error", code: "beamer-verbatim-needs-fragile", message: "\\verb needs a fragile frame: add [fragile] to the frame's options. Without it, LaTeX reports an error here.", span: owner });
      } else if (argumentTest(macrosAt?.(owner.from))(owner.from)) {
        report({ severity: "error", code: "beamer-verb-in-argument", message: "\\verb cannot be used in a command's argument: LaTeX reads the argument first and reports an error here.", span: owner });
      } else if (!verb.closed) {
        report({ severity: "error", code: "beamer-verb-unterminated", message: "\\verb has no closing delimiter on its line. LaTeX ends it at the line end and reports an error.", span: owner });
      }
      upquote ??= preambleUpquote(source);
      const generated = (text: string, from?: number, to?: number) =>
        createGeneratedMappedText(text, "Beamer preformatted text", from !== undefined && to !== undefined ? sourceSpan(from, to) : owner);
      const characters = verbatimCharacters(mapped, verb.bodyFrom, verb.bodyTo, generated, { visibleSpaces: verb.star, straightQuotes: upquote.verbatim });
      pieces.push(sliceMappedText(mapped, cursor, item.from), generated(`\\mbox{${VERBATIM_FONT} `), ...characters, generated("}"));
      cursor = verb.to;
      continue;
    }
    const env = item.env;
    const name = env.name;
    const owner = sourceSpan(env.span.from, env.span.to);
    const generated = (text: string, from?: number, to?: number) =>
      createGeneratedMappedText(text, "Beamer preformatted text", from !== undefined && to !== undefined ? sourceSpan(from, to) : owner);
    const fragile = fragileFrameAt(source, frames, owner.from);
    if (!fragile && (name === "alltt" || name === "semiverbatim")) {
      // Outside a fragile frame Beamer has read the frame's body as an
      // argument: its spaces and line ends are tokens already, so the
      // material is one typewriter paragraph (semiverbatim's \\ is still \char`\\).
      const body: MappedText[] = [];
      let from = env.begin.span.to;
      // The syntax index masks the body: find its \\, \{ and \} (not in a
      // comment) here. Each is \char`\x, whose number takes one optional
      // space after it: the space token a run of blanks or a line end is.
      for (let at = from; name === "semiverbatim" && at < env.end.span.from; at++) {
        const char = mapped.text[at];
        if (char === "%") {
          while (at < env.end.span.from && mapped.text[at] !== "\n") at++;
        } else if (char === "\\" && "\\{}".includes(mapped.text[at + 1] ?? "")) {
          const space = /^[ \t]*(?:\r?\n(?![ \t]*\r?\n)[ \t]*)?/u.exec(mapped.text.slice(at + 2, env.end.span.from))?.[0] ?? "";
          body.push(sliceMappedText(mapped, from, at), generated(mapped.text[at + 1] === "\\" ? "\\textbackslash{}" : `\\${mapped.text[at + 1]}{}`, at, at + 2 + space.length));
          from = at + 2 + space.length;
          at = from - 1;
        } else if (char === "\\") at++;
      }
      body.push(sliceMappedText(mapped, from, env.end.span.from));
      pieces.push(sliceMappedText(mapped, cursor, env.span.from), generated(`\\begin{flushleft}${VERBATIM_FONT}\\frenchspacing `), ...body, generated("\\end{flushleft}"));
      cursor = env.span.to;
      continue;
    }
    if (!fragile && (name === "verbatim" || name === "verbatim*")) {
      report({ severity: "error", code: "beamer-verbatim-needs-fragile", message: `The ${name} environment needs a fragile frame: add [fragile] to the frame's options. Without it, LaTeX stops with an error.`, span: owner });
    }
    const configuredPackage = name === "lstlisting" && document.controls.some(command => {
      if (command.name !== "usepackage" && command.name !== "RequirePackage") return false;
      const option = document.argumentAfter(command.span.to, "optional", source.length);
      const names = option && document.argumentAfter(option.span.to, "required", source.length);
      return names != null && source.slice(names.contentSpan.from, names.contentSpan.to).split(",").some(name => name.trim() === "listings");
    });
    const options = new Map<string, string>();
    let localUpquote: string | undefined;
    // The shared syntax index deliberately masks a listing's body, including
    // its optional header. Read that balanced header before consuming code.
    const local = name === "lstlisting"
      ? readListingsOptions(mapped.text, env.begin.span.to, env.end.span.from) : null;
    if (name === "lstlisting") {
      for (const command of document.controlsIn({ from: 0, to: owner.from })) {
        if (command.name !== "lstset" || scopes.some(scope => scope.contentSpan.from <= command.span.from && command.span.to <= scope.contentSpan.to && !(scope.contentSpan.from <= owner.from && owner.from < scope.contentSpan.to))) continue;
        const arg = document.argumentAfter(command.span.to, "required", source.length);
        if (arg) for (const [key, value] of packageOptions(source.slice(arg.contentSpan.from, arg.contentSpan.to))) options.set(key, value);
      }
      if (local) {
        for (const [key, value] of packageOptions(mapped.text.slice(local.from + 1, local.to - 1))) {
          options.set(key, value);
          if (key === "upquote") localUpquote = value;
        }
      }
      const unsupported = [...options].filter(([key, value]) => !allowed.has(key) || (key === "columns" && value !== "fullflexible") || (key === "language" && value !== "Python") || (key === "showstringspaces" && value !== "false") || (key === "keepspaces" && value !== "true") || (key === "upquote" && !/^(?:true|t|false|f)$/u.test(value)) || (["keywordstyle", "commentstyle", "stringstyle"].includes(key) && !/^(?:\s|\\(?:bfseries|mdseries|itshape|upshape)|\\color\{[A-Za-z]+(?:![0-9]+(?:![A-Za-z]+)?)?\})*$/u.test(value)));
      if (configuredPackage || unsupported.length || options.get("columns") !== "fullflexible") {
        report({ severity: "warning", code: "beamer-listings-unsupported-options", message: "Listings currently supports fullflexible columns, preserved spaces/tabs, basic font styles and Python token styles. Unsupported listing options remain literal.", span: owner });
        continue;
      }
    }
    let start = local?.to ?? env.begin.span.to, end = env.end.span.from;
    const opening = /^[ \t]*(?:\r\n|\n|\r)/u.exec(mapped.text.slice(start, end)); if (opening) start += opening[0].length;
    // TeX ends the last line at the line end before \end{...}; spaces
    // before it (an indented \end) are a line of their own, but listings
    // drops that last blank line.
    const closing = (name === "lstlisting" ? /(?:\r\n|\n|\r)[ \t]*$/u : /(?:\r\n|\n|\r)$/u).exec(mapped.text.slice(start, end)); if (closing) end = start + closing.index;
    let basic = name === "lstlisting" ? options.get("basicstyle") ?? "" : VERBATIM_FONT;
    // listings, and verbatim material in a fragile frame, set \@noligs'
    // characters apart, and with upquote ' and ` as \textquotesingle and
    // \textasciigrave (TS1). semiverbatim does neither.
    upquote ??= preambleUpquote(source);
    const isTrue = (value: string | undefined) => value === "true" || value === "t";
    const literal = name === "verbatim" || name === "verbatim*";
    const noLigatures = name === "lstlisting" || literal || (name === "alltt" && fragile);
    const straightQuotes = name === "lstlisting"
      // The package's \lstset{upquote} at \begin{document} follows the preamble's \lstset.
      ? localUpquote !== undefined ? isTrue(localUpquote) : upquote.listings || isTrue(options.get("upquote"))
      : noLigatures && upquote.verbatim;
    const tabsize = Number(options.get("tabsize") ?? 8);
    if ((name === "lstlisting" && (!/\\ttfamily\b/u.test(basic) || /[^\x20-\x7e\t\r\n]/u.test(mapped.text.slice(start, end)) || (options.get("language") === "Python" && (/"{3}|'{3}/u.test(mapped.text.slice(start, end)) || (options.get("showstringspaces") !== "false" && /"[^"\n]* [^"\n]*"|'[^'\n]* [^'\n]*'/u.test(mapped.text.slice(start, end))))))) || !Number.isInteger(tabsize) || tabsize < 1 || tabsize > 32 || !/^(?:\s|\\(?:normalfont|ttfamily|small|footnotesize|scriptsize|tiny|normalsize|bfseries|mdseries|itshape|upshape))*$/u.test(basic)) {
      report({ severity: "warning", code: "beamer-listings-unsupported-options", message: "Unsupported listing font style or tab size.", span: owner }); continue;
    }
    for (const [size, sizePt, skip] of beamerNamedFontSizes(theme)) {
      basic = basic.replace(new RegExp(`\\\\${size}(?![A-Za-z])`, "gu"), `\\fontsize{${sizePt}pt}{${skip}pt}\\selectfont`);
    }
    // A following named-size declaration selects its own baseline register.
    // The paragraph frontend otherwise retains the surrounding class register.
    const following = /^\s*\\([A-Za-z]+)/u.exec(mapped.text.slice(env.span.to));
    const followingSkip = beamerNamedFontSizes(theme).find(([size]) => size === following?.[1])?.[2]
      ?? theme?.fonts["normal-text"].lineHeightPt ?? 13.6;
    const lines: MappedText[] = [];
    for (let offset = start; offset <= end;) {
      const next = mapped.text.indexOf("\n", offset), lineEnd = next < 0 || next > end ? end : next;
      let raw = mapped.text.slice(offset, lineEnd).replace(/\r$/u, "");
      // TeX drops the spaces that end an input line.
      if (name !== "lstlisting" && lineEnd !== env.end.span.from) raw = raw.replace(/ +$/u, "");
      let rendered: MappedText[] = [];
      if (name === "lstlisting") {
        let column = 0;
        const tokens = options.get("language") === "Python"
          ? [...raw.matchAll(/#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b[A-Za-z_]\w*\b|./gu)]
          : [...raw.matchAll(/./gu)];
        for (const token of tokens) {
          const text = token[0], at = offset + token.index;
          const style = options.get("language") !== "Python" ? undefined : text.startsWith("#") ? options.get("commentstyle") ?? "\\itshape" : /^["']/u.test(text) ? options.get("stringstyle") : pythonKeywords.has(text) ? options.get("keywordstyle") ?? "\\bfseries" : undefined;
          if (style) rendered.push(generated(`{${style} `));
          for (let i = 0; i < text.length; i++) {
            const char = text.charAt(i);
            if (char === " " || char === "\t") {
              const count = char === "\t" ? tabsize - column % tabsize : 1;
              // A typewriter space has the same width as its zero glyph.
              rendered.push(generated("\\hphantom{0}".repeat(count), at + i, at + i + 1)); column += count;
            } else {
              if (straightQuotes && char === "'") rendered.push(generated("\\textquotesingle{}", at + i, at + i + 1));
              else if (straightQuotes && char === "`") rendered.push(generated("\\textasciigrave{}", at + i, at + i + 1));
              else if (char === "-") rendered.push(generated("\\mbox{-}", at + i, at + i + 1));
              else if (NO_LIGATURES.includes(char)) rendered.push(generated("\\kern0pt "), sliceMappedText(mapped, at + i, at + i + 1));
              else rendered.push(...literalCharacter(mapped, at + i, char, generated));
              column++;
            }
          }
          if (style) rendered.push(generated("}"));
        }
      } else if (literal) {
        rendered = verbatimCharacters(mapped, offset, offset + raw.length, generated, { visibleSpaces: name === "verbatim*", straightQuotes });
      } else {
        // alltt and semiverbatim: \, { and } keep their meaning; semiverbatim's
        // \\, \{ and \} are \char`\\, \char`\{ and \char`\}.
        for (let i = 0; i < raw.length; i++) {
          const char = raw.charAt(i), at = offset + i;
          if (char === " " || char === "\t") rendered.push(generated("\\hphantom{0}", at, at + 1));
          else if (name === "semiverbatim" && char === "\\" && raw.charAt(i + 1) === "\\") {
            rendered.push(generated("\\textbackslash{}", at, at + 2)); i++;
          } else if (char === "\\" && i + 1 < raw.length) {
            // A control symbol (\{, \%) stays whole; \verb works here too.
            const word = /^\\(?:[A-Za-z@]+|.)/u.exec(raw.slice(i))?.[0] ?? char;
            if (word === "\\verb") {
              const verb = readVerb(mapped.text.slice(0, offset + raw.length), at + word.length);
              rendered.push(generated(`\\mbox{${VERBATIM_FONT} `), ...verbatimCharacters(mapped, verb.bodyFrom, verb.bodyTo, generated, { visibleSpaces: verb.star, straightQuotes: upquote.verbatim }), generated("}"));
              i = verb.to - offset - 1;
              continue;
            }
            rendered.push(sliceMappedText(mapped, at, at + word.length)); i += word.length - 1;
          } else if (straightQuotes && char === "'") rendered.push(generated("\\textquotesingle{}", at, at + 1));
          else if (straightQuotes && char === "`") rendered.push(generated("\\textasciigrave{}", at, at + 1));
          else if (noLigatures && NO_LIGATURES.includes(char)) rendered.push(generated("\\kern0pt "), sliceMappedText(mapped, at, at + 1));
          else if ("#$%&_~^".includes(char)) rendered.push(...literalCharacter(mapped, at, char, generated));
          else rendered.push(sliceMappedText(mapped, at, at + 1));
        }
      }
      lines.push(generated(`\\mbox{${basic} ${name === "lstlisting" ? "\\strut{}" : ""}`), ...(rendered.length ? rendered : [generated("\\hphantom{X}")]), generated("}"));
      if (lineEnd === end) break;
      lines.push(generated("\\\\\n")); offset = lineEnd + 1;
    }
    pieces.push(sliceMappedText(mapped, cursor, env.span.from),
      generated(name === "lstlisting"
        ? `\\par\\vspace{6pt}{\\raggedright\\noindent${basic} `
        : `\\begin{flushleft}${basic} `),
      ...lines, generated(name === "lstlisting"
        ? `\\par}\\vspace{${6 + (theme?.fonts["normal-text"].lineHeightPt ?? 13.6) - followingSkip}pt}\\normalfont\\fontsize{${surroundingFont?.sizePt ?? theme?.fonts["normal-text"].sizePt ?? 10.95}pt}{${surroundingFont?.lineHeightPt ?? theme?.fonts["normal-text"].lineHeightPt ?? 13.6}pt}\\selectfont `
        : "\\end{flushleft}"));
    cursor = env.span.to;
  }
  return cursor ? concatMappedText([...pieces, sliceMappedText(mapped, cursor, mapped.text.length)]) : mapped;
}

type Generate = (text: string, from?: number, to?: number) => MappedText;

/** A character TeX prints as itself that the paragraph frontend reads as markup. */
function literalCharacter(mapped: MappedText, at: number, char: string, generated: Generate): MappedText[] {
  if ("#$%&_{}".includes(char)) return [generated(`\\${char}`, at, at + 1)];
  if (char === "\\") return [generated("\\textbackslash{}", at, at + 1)];
  if (char === "^") return [generated("\\textasciicircum{}", at, at + 1)];
  if (char === "~") return [generated("\\textasciitilde{}", at, at + 1)];
  return [sliceMappedText(mapped, at, at + 1)];
}

/**
 * verbatim's and \verb's characters (\@verbatim, \verb): every character is
 * printed, a space or tab as \nobreakspace (a tab is one space), or with
 * the star as \asciispace (␣, the font's slot 32); \@noligs sets `<>,'-
 * and ` apart from the character before them, and upquote's \@noligs sets
 * ' and ` as \textquotesingle and \textasciigrave.
 */
function verbatimCharacters(mapped: MappedText, from: number, to: number, generated: Generate, options: { readonly visibleSpaces: boolean; readonly straightQuotes: boolean }): MappedText[] {
  const rendered: MappedText[] = [];
  for (let at = from; at < to; at++) {
    const char = mapped.text.charAt(at);
    if (char === " " || char === "\t") rendered.push(generated(options.visibleSpaces ? "\\asciispace{}" : "\\hphantom{0}", at, at + 1));
    else if (options.straightQuotes && char === "'") rendered.push(generated("\\textquotesingle{}", at, at + 1));
    else if (options.straightQuotes && char === "`") rendered.push(generated("\\textasciigrave{}", at, at + 1));
    else if (NO_LIGATURES.includes(char)) rendered.push(generated("\\kern0pt "), sliceMappedText(mapped, at, at + 1));
    else rendered.push(...literalCharacter(mapped, at, char, generated));
  }
  return rendered;
}
