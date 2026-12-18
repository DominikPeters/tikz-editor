import { matchTexSyntaxEnvironments } from "../text/tex/syntax-index.js";
import { beamerControlSequencesIn, beamerRequiredArgumentAfter, beamerOptionalArgumentAfter, createBeamerSyntaxContext, type BeamerSyntaxContext } from "./syntax.js";

const declarations = new Set("tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge rmfamily sffamily ttfamily bfseries mdseries itshape upshape slshape normalfont centering raggedleft raggedright".split(" "));

/** Formatting declarations still active at a structural split. The generic
 * paragraph frontend executes them itself when no split occurs. */
export function createBeamerAmbientText(source: string, syntaxContext?: BeamerSyntaxContext) {
  // A render passes its own index: the shared one of the same text can be an
  // older incremental parse, and a text-edit mask changes the structure.
  const context = syntaxContext ?? createBeamerSyntaxContext(source);
  const environments = [...matchTexSyntaxEnvironments(context.syntax).values()];
  const storedOptions = new Set(environments.filter(env => env.name === "tcolorbox").flatMap(env => {
    const options = beamerOptionalArgumentAfter(context, env.begin.span.to, source.length);
    return options ? [options.span.from] : [];
  }));
  const controls = beamerControlSequencesIn(context, { from: 0, to: source.length }).filter(({ name, from }) => {
    if (!declarations.has(name) && !["begingroup", "endgroup", "color", "fontsize", "selectfont"].includes(name)) return false;
    // Definition bodies and default arguments are stored for expansion.
    for (let node = context.syntax.tree.resolveInner(from + 1, 1).parent; node; node = node.parent) {
      if (node.name === "Definition") return false;
    }
    return true;
  });
  // \begingroup ... \endgroup scope declarations like braces do.
  const groupPairs: { from: number; to: number }[] = [];
  const openGroups: number[] = [];
  for (const control of controls) {
    if (control.name === "begingroup") openGroups.push(control.from);
    else if (control.name === "endgroup") {
      const from = openGroups.pop();
      if (from !== undefined) groupPairs.push({ from, to: control.to });
    }
  }
  const events = controls.flatMap(command => {
    if (!declarations.has(command.name) && command.name !== "color" && command.name !== "fontsize") return [];
    let to = command.to;
    if (command.name === "fontsize") {
      // `\fontsize{size}{skip}\selectfont` is one declaration.
      const size = beamerRequiredArgumentAfter(context, to, source.length);
      const skip = size && beamerRequiredArgumentAfter(context, size.span.to, source.length);
      const select = skip && controls.find(control => control.name === "selectfont" && control.from >= skip.span.to &&
        !source.slice(skip.span.to, control.from).trim());
      if (!select) return [];
      to = select.to;
    }
    if (command.name === "color") {
      const optional = beamerOptionalArgumentAfter(context, to, source.length);
      const color = beamerRequiredArgumentAfter(context, optional?.span.to ?? to, source.length);
      if (!color) return [];
      to = color.span.to;
    }
    let end = source.length;
    let node = context.syntax.tree.resolveInner(command.from + 1, 1);
    while (node.parent) {
      node = node.parent;
      // tcolorbox stores fonttitle/fontupper options for separate saveboxes.
      // Ordinary square brackets in prose do not create TeX groups.
      if (node.name === "Group" || node.name === "Environment" ||
          node.name === "OptionalArgument" && storedOptions.has(node.from)) end = Math.min(end, node.to);
    }
    for (const group of groupPairs) if (group.from < command.from && command.from < group.to) end = Math.min(end, group.to);
    return [{ from: command.from, to, end, text: source.slice(command.from, to) }];
  });
  for (const env of environments) {
    if (!["column", "block", "alertblock", "exampleblock"].includes(env.name)) continue;
    events.push({ from: env.begin.span.from, to: env.begin.span.to, end: env.end.span.to, text: "\\raggedright" });
  }
  const lists = environments.filter(env => ["itemize", "enumerate"].includes(env.name));
  for (const env of lists) {
    const depth = lists.filter(parent => parent.begin.span.from < env.begin.span.from && env.end.span.to < parent.end.span.to).length;
    if (depth > 0) events.push({ from: env.begin.span.from, to: env.begin.span.to, end: env.end.span.to,
      text: depth > 1 ? "\\footnotesize" : "\\small" });
  }
  events.sort((a, b) => a.from - b.from);
  const cache = new Map<number, string>();
  const at = (offset: number): string => {
    const cached = cache.get(offset);
    if (cached !== undefined) return cached;
    const text = events.filter(event => event.to <= offset && offset < event.end).map(event => event.text).join(" ");
    cache.set(offset, text);
    return text;
  };
  const allLists = environments.filter(env => ["itemize", "enumerate", "description"].includes(env.name));
  const minipages = environments.filter(env => ["column", "minipage"].includes(env.name));
  const listDepthAt = (offset: number) => {
    const start = Math.max(0, ...minipages.filter(env => env.begin.span.to <= offset && offset < env.end.span.from).map(env => env.begin.span.to));
    return allLists.filter(env => start <= env.begin.span.from && env.begin.span.to <= offset && offset < env.end.span.from).length;
  };
  // Beamer chooses the enumerate template by enumdepth, independently
  // of itemdepth (which also counts itemize) and LaTeX's minipage reset.
  const containingLists = (offset: number) => lists.filter(env => env.begin.span.to <= offset && offset < env.end.span.from);
  return Object.assign(at, {
    listDepthAt,
    itemDepthAt: (offset: number) => containingLists(offset).length,
    enumerateDepthAt: (offset: number) => containingLists(offset).filter(env => env.name === "enumerate").length,
  });
}
