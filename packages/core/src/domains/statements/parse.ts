import type { SyntaxNode } from "@lezer/common";

import {
  colorletStatementId,
  defineColorStatementId,
  foreachStatementId,
  macroAliasStatementId,
  macroCommandDefinitionStatementId,
  macroDefinitionStatementId,
  overlayDeclarationStatementId,
  overlayGroupStatementId,
  pgfLayerStatementId,
  pgfMathStatementId,
  pgfkeysStatementId,
  scopeStatementId,
  tikzLibraryStatementId,
  tikzSetStatementId,
  tikzStyleStatementId
} from "../../ast/ids.js";
import type {
  AxisBodyItem,
  ColorletStatement,
  DefineColorStatement,
  ForeachStatement,
  MacroAliasStatement,
  MacroCommandDefinitionStatement,
  MacroDefinitionStatement,
  OverlayDeclarationStatement,
  OverlayGroupCommand,
  OverlayGroupStatement,
  PgfEnvironmentArgument,
  PgfEnvironmentName,
  PgfLayerStatement,
  PgfMathStatement,
  PgfScopeEnvironment,
  PgfkeysStatement,
  ScopeStatement,
  Span,
  Statement,
  TikzLibraryStatement,
  TikzSetStatement,
  TikzStyleStatement
} from "../../ast/types.js";
import { mapOverlaySpec, mapPathStatement } from "../paths/parse.js";
import { mapAxisStatement, mapGroupPlotStatement, mapPgfplotsLibraryStatement, mapPgfplotsSetStatement, mapPgfplotsTableReadStatement } from "../pgfplots/parse.js";
import { mapUnknownEnvironmentStatement, mapUnknownStatement } from "../../transform/unknown.js";
import { parseOptionListRaw, parseStyleValueAsOptionList } from "../../options/parse.js";
import { parseForeachHeaderRaw } from "../../foreach/header.js";
import { findFirstChildByName, findFirstNodeByName, firstNamedChild, forEachChild } from "../../syntax/cursor.js";

export type StatementMappingState = {
  nextStatementIndex: number;
};

export function mapBodyStatements(node: SyntaxNode, source: string, state: StatementMappingState): Statement[] {
  const statements: Statement[] = [];

  forEachChild(node, (child) => {
    statements.push(...mapBodyChild(child, source, state));
  });

  return statements;
}

/** One child of a picture, scope or axis body: a statement, or none for a comment or stray token. */
function mapBodyChild(child: SyntaxNode, source: string, state: StatementMappingState): Statement[] {
  const maybeStatement = unwrapStatementLikeNode(child);

  if (maybeStatement.type.name === "OverlayGroupStatement") {
    return mapOverlayGroupStatement<Statement>(maybeStatement, source, state, (member) => mapBodyChild(member, source, state));
  }
  const mapped = mapStatementNode(maybeStatement, source, state);
  return mapped ? [mapped] : [];
}

const AXIS_COMMAND_NODES = new Set(["AddPlotStatement", "AddLegendEntryStatement", "AddLegendImageStatement", "LegendStatement",
  "PgfplotsExtraStatement", "PgfplotsInvokeForeachStatement", "AxisLabelStatement", "AxisFontEnvironment"]);

const OVERLAY_GROUP_COMMANDS: readonly OverlayGroupCommand[] = ["only", "uncover", "visible", "invisible", "alt", "temporal", "onslide"];

/**
 * An overlay command around statements, as its head followed by the
 * statements of its bodies, each naming the head and its body.
 */
export function mapOverlayGroupStatement<Member extends { overlayGroups?: Statement["overlayGroups"] }>(
  node: SyntaxNode,
  source: string,
  state: StatementMappingState,
  // Maps one item of a body: a statement, or inside an axis an axis item (an `\addplot`).
  mapMember: (child: SyntaxNode) => Member[]
): Array<OverlayGroupStatement | Member> {
  const statementIndex = allocateStatementIndex(state);
  const commandNode = findFirstChildByName(node, "OverlayGroupCmd") ?? findFirstChildByName(node, "OnslideCmd");
  const specNode = findFirstChildByName(node, "OverlaySpec");
  const modifierNode = findFirstChildByName(node, "OverlayModifier");
  const bodies = findChildrenByName(node, "OverlayBody");
  const command = OVERLAY_GROUP_COMMANDS.find((name) => commandNode && name === source.slice(commandNode.from + 1, commandNode.to)) ?? "only";
  const modifier = modifierNode ? source.slice(modifierNode.from, modifierNode.to).trim() : "";
  const head: OverlayGroupStatement = {
    kind: "OverlayGroup",
    id: overlayGroupStatementId(statementIndex),
    span: { from: node.from, to: specNode?.to ?? commandNode?.to ?? node.to },
    groupSpan: { from: node.from, to: node.to },
    command,
    ...(modifier === "*" || modifier === "+" ? { modifier } : {}),
    spec: specNode ? mapOverlaySpec(specNode, source) : { span: { from: node.from, to: node.from }, contentSpan: { from: node.from, to: node.from }, raw: "" },
    branches: bodies.map((body) => ({ from: body.from + 1, to: source[body.to - 1] === "}" ? body.to - 1 : body.to }))
  };
  const statements: Array<OverlayGroupStatement | Member> = [head];
  bodies.forEach((body, branch) => {
    const members: Member[] = [];
    forEachChild(body, (child) => { members.push(...mapMember(child)); });
    for (const member of members) {
      member.overlayGroups = [{ groupId: head.id, branch }, ...(member.overlayGroups ?? [])];
      statements.push(member);
    }
  });
  return statements;
}

function mapOverlayDeclarationStatement(node: SyntaxNode, source: string, state: StatementMappingState): OverlayDeclarationStatement {
  const statementIndex = allocateStatementIndex(state);
  const pause = findFirstChildByName(node, "PauseCmd") !== null;
  const specNode = findFirstChildByName(node, "OverlaySpec");
  const modifierNode = findFirstChildByName(node, "OverlayModifier");
  const countNode = findFirstChildByName(node, "OptionList");
  const modifier = modifierNode ? source.slice(modifierNode.from, modifierNode.to).trim() : "";
  const countSpan = countNode ? { from: countNode.from + 1, to: source[countNode.to - 1] === "]" ? countNode.to - 1 : countNode.to } : undefined;
  return {
    kind: "OverlayDeclaration",
    id: overlayDeclarationStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    command: pause ? "pause" : "onslide",
    ...(modifier === "*" || modifier === "+" ? { modifier } : {}),
    ...(specNode ? { spec: mapOverlaySpec(specNode, source) } : {}),
    ...(countSpan ? { countRaw: source.slice(countSpan.from, countSpan.to), countSpan } : {})
  };
}

export function unwrapStatementLikeNode(node: SyntaxNode): SyntaxNode {
  const actualBodyItem = node.type.name === "BodyItem" ? (firstNamedChild(node) ?? node) : node;
  return actualBodyItem.type.name === "Statement" ? (firstNamedChild(actualBodyItem) ?? actualBodyItem) : actualBodyItem;
}

export function mapStatementNode(node: SyntaxNode, source: string, state: StatementMappingState): Statement | null {
  if (node.type.name === "PathStatement") {
    return mapPathStatement(node, source, allocateStatementIndex(state));
  }

  if (node.type.name === "UnknownStatement") {
    return mapUnknownStatement(node, source, allocateStatementIndex(state));
  }

  if (node.type.name === "UnknownEnvironmentStatement") {
    return mapUnknownEnvironmentStatement(node, source, allocateStatementIndex(state));
  }

  if (node.type.name === "StyleDefinitionStatement") {
    return mapStyleDefinitionStatement(node, source, state);
  }

  if (node.type.name === "ColorletStatement") {
    return mapColorletStatement(node, source, state);
  }

  if (node.type.name === "DefineColorStatement") {
    return mapDefineColorStatement(node, source, state);
  }

  if (node.type.name === "TikzLibraryStatement") {
    return mapTikzLibraryStatement(node, source, state);
  }

  if (node.type.name === "MacroDefinitionStatement") {
    return mapMacroDefinitionStatement(node, source, state);
  }

  if (node.type.name === "MacroAliasStatement") {
    return mapMacroAliasStatement(node, source, state);
  }

  if (node.type.name === "MacroCommandDefinitionStatement") {
    return mapMacroCommandDefinitionStatement(node, source, state);
  }

  if (node.type.name === "PgfMathStatement") {
    return mapPgfMathStatement(node, source, state);
  }

  if (node.type.name === "TikzSetStatement" || node.type.name === "TikzStyleStatement" || node.type.name === "PgfkeysStatement") {
    return mapStyleDefinitionStatement(node, source, state);
  }

  if (node.type.name === "FontSizeStatement") {
    return mapUnknownStatement(node, source, allocateStatementIndex(state));
  }

  if (node.type.name === "ScopeStatement") {
    return mapScopeStatement(node, source, state);
  }

  if (node.type.name === "PgfEnvironmentStatement") {
    return mapPgfEnvironmentStatement(node, source, state);
  }

  if (node.type.name === "PgfLayerStatement") {
    return mapPgfLayerStatement(node, source, state);
  }

  if (node.type.name === "OverlayDeclarationStatement") {
    return mapOverlayDeclarationStatement(node, source, state);
  }

  if (node.type.name === "ForeachStatement") {
    return mapForeachStatement(node, source, state);
  }

  if (node.type.name === "AxisStatement" || node.type.name === "GroupPlotStatement") {
    const mapItem = (child: SyntaxNode, mapAxisMember: (member: SyntaxNode) => AxisBodyItem[]): AxisBodyItem[] => {
      const unwrapped = unwrapStatementLikeNode(child);
      return unwrapped.type.name === "OverlayGroupStatement"
        ? mapOverlayGroupStatement<AxisBodyItem>(unwrapped, source, state, mapAxisMember)
        : mapBodyChild(child, source, state);
    };
    return node.type.name === "GroupPlotStatement" ? mapGroupPlotStatement(node, source, state, mapItem) : mapAxisStatement(node, source, state, mapItem);
  }

  if (node.type.name === "PgfplotsSetStatement") {
    return mapPgfplotsSetStatement(node, source, state);
  }

  if (node.type.name === "UsePgfplotsLibraryStatement") {
    return mapPgfplotsLibraryStatement(node, source, state);
  }

  if (node.type.name === "TexLengthStatement") {
    return mapUnknownStatement(node, source, allocateStatementIndex(state));
  }

  if (node.type.name === "PgfplotsTableReadStatement") {
    return mapPgfplotsTableReadStatement(node, source, state);
  }

  // An axis command in an overlay body outside any axis: reported as outside the axis.
  if (AXIS_COMMAND_NODES.has(node.type.name)) {
    return mapUnknownStatement(node, source, allocateStatementIndex(state));
  }

  return null;
}

function mapScopeStatement(node: SyntaxNode, source: string, state: StatementMappingState): ScopeStatement {
  const statementIndex = allocateStatementIndex(state);
  const optionsNode = findFirstChildByName(node, "OptionList");

  return {
    kind: "Scope",
    id: scopeStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    ...(optionsNode ? { options: parseOptionListRaw(source.slice(optionsNode.from, optionsNode.to), optionsNode.from) } : {}),
    body: mapBodyStatements(node, source, state)
  };
}

const PGF_ENVIRONMENT_NAMES: readonly PgfEnvironmentName[] = [
  "pgfonlayer",
  "pgfscope",
  "pgfinterruptboundingbox",
  "pgftransparencygroup",
  "pgflowlevelscope",
  "pgfviewboxscope"
];

/**
 * A PGF environment (`{pgfonlayer}{name}`, `{pgfscope}`, ...) as a scope
 * without options whose `environment` describes it. The begin token holds
 * the arguments (lezer-tikz pgf-environment-tokens.ts).
 */
function mapPgfEnvironmentStatement(node: SyntaxNode, source: string, state: StatementMappingState): ScopeStatement {
  const statementIndex = allocateStatementIndex(state);
  const beginNode = findFirstChildByName(node, "BeginPgfEnvironment");
  const endNode = findFirstChildByName(node, "EndPgfEnvironment");
  const beginSpan = beginNode ? { from: beginNode.from, to: beginNode.to } : { from: node.from, to: node.from };
  const begin = readPgfEnvironmentWord(source.slice(beginSpan.from, beginSpan.to));
  const end = endNode ? readPgfEnvironmentWord(source.slice(endNode.from, endNode.to)) : null;
  const name = begin?.name ?? "pgfscope";
  const argumentsRead = readPgfEnvironmentArguments(source, beginSpan.from + (begin?.length ?? 0), beginSpan.to);
  const layer = name === "pgfonlayer" && argumentsRead[0]?.delimiter === "{" ? argumentsRead[0].raw.trim() : undefined;
  const environment: PgfScopeEnvironment = {
    name,
    form: begin?.form ?? "latex",
    beginSpan,
    arguments: argumentsRead,
    ...(endNode ? { endSpan: { from: endNode.from, to: endNode.to } } : {}),
    ...(end && end.name !== name ? { endName: end.name } : {}),
    terminated: endNode !== null,
    ...(layer !== undefined ? { layer } : {})
  };
  return {
    kind: "Scope",
    id: scopeStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    body: mapBodyStatements(node, source, state),
    environment
  };
}

/** The environment a begin or end delimiter names, its form and the delimiter's length before any argument. */
function readPgfEnvironmentWord(text: string): { name: PgfEnvironmentName; form: PgfScopeEnvironment["form"]; length: number } | null {
  const latex = /^\\(?:begin|end)[ \t\r\n]*\{([^{}]*)\}/u.exec(text);
  if (latex) {
    const name = PGF_ENVIRONMENT_NAMES.find((candidate) => candidate === latex[1]);
    return name ? { name, form: "latex", length: latex[0].length } : null;
  }
  const word = /^\\([A-Za-z@]+)/u.exec(text);
  if (!word) return null;
  for (const [prefix, form] of [["end", "plain"], ["stop", "context"], ["start", "context"], ["", "plain"]] as const) {
    const name = PGF_ENVIRONMENT_NAMES.find((candidate) => `${prefix}${candidate}` === word[1]);
    if (name) return { name, form, length: word[0].length };
  }
  return null;
}

/** The brace and bracket groups between `from` and `to`, skipping spaces and comments between them. */
function readPgfEnvironmentArguments(source: string, from: number, to: number): PgfEnvironmentArgument[] {
  const argumentsRead: PgfEnvironmentArgument[] = [];
  let cursor = from;
  while (cursor < to) {
    const char = source.charAt(cursor);
    if (char === "%") {
      while (cursor < to && source.charAt(cursor) !== "\n" && source.charAt(cursor) !== "\r") cursor += 1;
      continue;
    }
    if (char !== "{" && char !== "[") {
      cursor += 1;
      continue;
    }
    const close = char === "{" ? "}" : "]";
    let depth = 0;
    let end = cursor;
    while (end < to) {
      const current = source.charAt(end);
      if (current === "\\") {
        end += 2;
        continue;
      }
      if (current === "%") {
        while (end < to && source.charAt(end) !== "\n" && source.charAt(end) !== "\r") end += 1;
        continue;
      }
      if (current === char || (char === "[" && current === "{")) depth += 1;
      else if (current === close || (char === "[" && current === "}")) depth -= 1;
      end += 1;
      if (depth === 0) break;
    }
    argumentsRead.push({ delimiter: char, raw: source.slice(cursor + 1, Math.max(cursor + 1, end - 1)), span: { from: cursor, to: end } });
    cursor = end;
  }
  return argumentsRead;
}

function mapPgfLayerStatement(node: SyntaxNode, source: string, state: StatementMappingState): PgfLayerStatement {
  const statementIndex = allocateStatementIndex(state);
  const groupNode = findFirstChildByName(node, "Group");
  const command = findFirstChildByName(node, "PgfSetLayersCmd") ? "set" : "declare";
  const argumentRaw = groupNode ? extractGroupInnerRaw(groupNode, source) : "";
  const names = command === "set"
    ? argumentRaw.split(",").map((entry) => entry.trim()).filter((entry) => entry.length > 0)
    : [argumentRaw.trim()].filter((entry) => entry.length > 0);
  return {
    kind: "PgfLayer",
    id: pgfLayerStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    command,
    argumentRaw,
    ...(groupNode ? { argumentSpan: toGroupInnerSpan(groupNode, source) } : {}),
    names
  };
}

function mapForeachStatement(node: SyntaxNode, source: string, state: StatementMappingState): ForeachStatement {
  const statementIndex = allocateStatementIndex(state);
  const ungroupedNode = findFirstChildByName(node, "PgfplotsForeachUngroupedCmd");
  const foreachCmdNode = findFirstChildByName(node, "ForeachCmd") ?? ungroupedNode;
  const foreachBodyNode = findFirstChildByName(node, "ForeachBody");

  const prefixFrom = foreachCmdNode ? foreachCmdNode.to : node.from;
  const prefixTo = foreachBodyNode ? foreachBodyNode.from : node.to;
  const prefixSlice = source.slice(prefixFrom, Math.max(prefixFrom, prefixTo));
  const parsedHeader = parseForeachHeaderRaw(prefixSlice);
  const headerStartOffset = prefixSlice.indexOf(parsedHeader.headerRaw);
  const headerFrom = headerStartOffset >= 0 ? prefixFrom + headerStartOffset : prefixFrom;
  const bodyRaw = foreachBodyNode ? source.slice(foreachBodyNode.from, foreachBodyNode.to) : "";
  const bodySpan = foreachBodyNode ? { from: foreachBodyNode.from, to: foreachBodyNode.to } : undefined;

  const options =
    parsedHeader.optionsRaw && parsedHeader.optionsSpan
      ? parseOptionListRaw(parsedHeader.optionsRaw, headerFrom + parsedHeader.optionsSpan.from)
      : undefined;
  const optionsSpan =
    parsedHeader.optionsSpan != null
      ? {
          from: headerFrom + parsedHeader.optionsSpan.from,
          to: headerFrom + parsedHeader.optionsSpan.to
        }
      : undefined;
  const headerSpan =
    parsedHeader.headerRaw.length > 0
      ? {
          from: headerFrom,
          to: headerFrom + parsedHeader.headerRaw.length
        }
      : undefined;

  return {
    kind: "Foreach",
    id: foreachStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    ...(options !== undefined ? { options } : {}),
    ...(optionsSpan !== undefined ? { optionsSpan } : {}),
    ...(headerSpan !== undefined ? { headerSpan } : {}),
    headerRaw: parsedHeader.headerRaw,
    variablesRaw: parsedHeader.variablesRaw,
    listRaw: parsedHeader.listRaw,
    prefixRaw: parsedHeader.headerRaw,
    bodyRaw,
    ...(bodySpan !== undefined ? { bodySpan } : {}),
    ...(ungroupedNode ? { pgfplots: "ungrouped" as const } : {})
  };
}

function mapMacroDefinitionStatement(node: SyntaxNode, source: string, state: StatementMappingState): MacroDefinitionStatement {
  const statementIndex = allocateStatementIndex(state);
  const nameNode = findFirstChildByName(node, "CommandName");
  const valueNode = findFirstChildByName(node, "Group");
  const parameterNode = findFirstChildByName(node, "DefParameterText");
  const parameterCount = parameterNode
    ? Math.max(0, ...[...source.slice(parameterNode.from, parameterNode.to).matchAll(/#([1-9])/gu)].map(match => Number(match[1])))
    : 0;

  return {
    kind: "MacroDefinition",
    id: macroDefinitionStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    raw: source.slice(node.from, node.to),
    commandRaw: "\\def",
    nameRaw: nameNode ? source.slice(nameNode.from, nameNode.to) : "",
    ...(nameNode ? { nameSpan: toSpan(nameNode) } : {}),
    ...(parameterCount > 0 ? { parameterCount } : {}),
    ...(source.slice(node.from, node.to).startsWith("\\expandafter") ? { expandValue: true } : {}),
    valueRaw: valueNode ? extractGroupInnerRaw(valueNode, source) : "",
    ...(valueNode ? { valueSpan: toGroupInnerSpan(valueNode, source) } : {})
  };
}

function mapMacroAliasStatement(node: SyntaxNode, source: string, state: StatementMappingState): MacroAliasStatement {
  const statementIndex = allocateStatementIndex(state);
  const nameNode = findFirstChildByName(node, "CommandName");
  const targetNode = findFirstChildByName(node, "LetAliasTarget");
  const targetCommandNode = targetNode ? findFirstChildByName(targetNode, "CommandName") : null;
  const targetGroupNode = targetNode ? findFirstChildByName(targetNode, "Group") : null;

  return {
    kind: "MacroAlias",
    id: macroAliasStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    raw: source.slice(node.from, node.to),
    commandRaw: "\\let",
    nameRaw: nameNode ? source.slice(nameNode.from, nameNode.to) : "",
    ...(nameNode ? { nameSpan: toSpan(nameNode) } : {}),
    targetRaw: targetCommandNode
      ? source.slice(targetCommandNode.from, targetCommandNode.to)
      : targetGroupNode
        ? extractGroupInnerRaw(targetGroupNode, source)
        : "",
    ...(targetCommandNode
      ? { targetSpan: toSpan(targetCommandNode) }
      : targetGroupNode
        ? { targetSpan: toGroupInnerSpan(targetGroupNode, source) }
        : {})
  };
}

function mapMacroCommandDefinitionStatement(
  node: SyntaxNode,
  source: string,
  state: StatementMappingState
): MacroCommandDefinitionStatement {
  const statementIndex = allocateStatementIndex(state);
  const newCommandNode = findFirstChildByName(node, "NewCommandCmd");
  const renewCommandNode = findFirstChildByName(node, "RenewCommandCmd");
  const provideCommandNode = findFirstChildByName(node, "ProvideCommandCmd");
  const declareRobustCommandNode = findFirstChildByName(node, "DeclareRobustCommandCmd");
  const declareMathOperatorNode = findFirstChildByName(node, "DeclareMathOperatorCmd");
  const commandNode = newCommandNode
    ?? renewCommandNode
    ?? provideCommandNode
    ?? declareRobustCommandNode
    ?? declareMathOperatorNode;
  const commandRaw = resolveMacroCommandRaw({
    declareMathOperatorNode,
    declareRobustCommandNode,
    provideCommandNode,
    renewCommandNode
  });
  const commandNameNode = findFirstChildByName(node, "MacroCommandName");
  const commandNameTokenNode = commandNameNode ? findFirstChildByName(commandNameNode, "CommandName") : null;
  const commandNameGroupNode = commandNameNode ? findFirstChildByName(commandNameNode, "Group") : null;
  const bodyNode = resolveMacroCommandBodyNode(node);
  const arityNode = findFirstNodeByName(node, "MacroCommandArity");
  const arityNumberNode = arityNode ? findFirstChildByName(arityNode, "Number") : null;
  const defaultArgNode = findFirstNodeByName(node, "MacroCommandDefaultArg");

  const parsedNameFromGroup = commandNameGroupNode ? parseCommandNameFromGroup(commandNameGroupNode, source) : null;
  const nameRaw = commandNameTokenNode
    ? source.slice(commandNameTokenNode.from, commandNameTokenNode.to)
    : parsedNameFromGroup?.nameRaw ?? "";
  const nameSpan = commandNameTokenNode ? toSpan(commandNameTokenNode) : parsedNameFromGroup?.nameSpan;

  const arityRaw = arityNumberNode ? source.slice(arityNumberNode.from, arityNumberNode.to) : "";
  const parsedArity = Number.parseInt(arityRaw, 10);
  const arity = Number.isFinite(parsedArity) ? Math.max(0, parsedArity) : 0;

  const starred =
    commandNode != null && commandNameNode != null
      ? source.slice(commandNode.to, commandNameNode.from).includes("*")
      : false;

  return {
    kind: "MacroCommandDefinition",
    id: macroCommandDefinitionStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    raw: source.slice(node.from, node.to),
    commandRaw,
    nameRaw,
    ...(nameSpan !== undefined ? { nameSpan } : {}),
    arity,
    ...(arityNumberNode ? { aritySpan: toSpan(arityNumberNode) } : {}),
    ...(defaultArgNode ? { optionalDefaultRaw: extractBracketInnerRaw(defaultArgNode, source) } : {}),
    ...(defaultArgNode ? { optionalDefaultSpan: toBracketInnerSpan(defaultArgNode, source) } : {}),
    bodyRaw: commandRaw === "\\DeclareMathOperator"
      ? toDeclareMathOperatorBody(bodyNode ? extractGroupInnerRaw(bodyNode, source) : "", starred)
      : bodyNode ? extractGroupInnerRaw(bodyNode, source) : "",
    ...(bodyNode ? { bodySpan: toGroupInnerSpan(bodyNode, source) } : {}),
    starred
  };
}

function resolveMacroCommandRaw(nodes: {
  declareMathOperatorNode: SyntaxNode | null;
  declareRobustCommandNode: SyntaxNode | null;
  provideCommandNode: SyntaxNode | null;
  renewCommandNode: SyntaxNode | null;
}): MacroCommandDefinitionStatement["commandRaw"] {
  if (nodes.declareMathOperatorNode) {
    return "\\DeclareMathOperator";
  }
  if (nodes.declareRobustCommandNode) {
    return "\\DeclareRobustCommand";
  }
  if (nodes.provideCommandNode) {
    return "\\providecommand";
  }
  if (nodes.renewCommandNode) {
    return "\\renewcommand";
  }
  return "\\newcommand";
}

function toDeclareMathOperatorBody(operatorNameRaw: string, starred: boolean): string {
  return `${starred ? "\\operatorname*" : "\\operatorname"}{${operatorNameRaw}}`;
}

function mapPgfMathStatement(node: SyntaxNode, source: string, state: StatementMappingState): PgfMathStatement {
  const statementIndex = allocateStatementIndex(state);
  const setMacroNode = findFirstChildByName(node, "PgfMathSetMacroCmd") ?? findFirstChildByName(node, "PgfMathTruncateMacroCmd");
  const parseNode = findFirstChildByName(node, "PgfMathParseCmd");
  const commandNode = setMacroNode
    ?? parseNode
    ?? findFirstChildByName(node, "PgfMathSetSeedCmd");
  // `\pgfmathsetmacro\name{…}`: the target may be an unbraced control sequence.
  const groups = findChildrenByName(node, "Group");
  const target = findFirstChildByName(node, "CommandName");
  const rawCommand = commandNode ? source.slice(commandNode.from, commandNode.to) : "\\pgfmathparse";
  const commandRaw = rawCommand === "\\pgfmathsetmacro" || rawCommand === "\\pgfmathtruncatemacro" || rawCommand === "\\pgfmathsetseed"
    ? rawCommand : "\\pgfmathparse";
  const targetArg = setMacroNode && target ? [{ raw: source.slice(target.from, target.to), span: { from: target.from, to: target.to } }] : [];

  return {
    kind: "PgfMath",
    id: pgfMathStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    raw: source.slice(node.from, node.to),
    commandRaw,
    argsRaw: [...targetArg.map((arg) => arg.raw), ...groups.map((group) => extractGroupInnerRaw(group, source))],
    argsSpan: [...targetArg.map((arg) => arg.span), ...groups.map((group) => toGroupInnerSpan(group, source))]
  };
}

function mapStyleDefinitionStatement(node: SyntaxNode, source: string, state: StatementMappingState): Statement | null {
  if (node.type.name === "StyleDefinitionStatement") {
    const actual = firstNamedChild(node);
    if (!actual) {
      return null;
    }
    return mapStyleDefinitionStatement(actual, source, state);
  }

  if (node.type.name === "TikzSetStatement") {
    return mapTikzSetStatement(node, source, state);
  }
  if (node.type.name === "TikzStyleStatement") {
    return mapTikzStyleStatement(node, source, state);
  }
  if (node.type.name === "PgfkeysStatement") {
    return mapPgfkeysStatement(node, source, state);
  }
  return null;
}

function mapTikzSetStatement(node: SyntaxNode, source: string, state: StatementMappingState): TikzSetStatement {
  const statementIndex = allocateStatementIndex(state);
  const payloadNode = findFirstChildByName(node, "StylePayload");
  const payloadRaw = payloadNode ? source.slice(payloadNode.from, payloadNode.to) : "";
  const optionList = parseStyleValueAsOptionList(payloadRaw, payloadNode?.from ?? node.from) ?? parseOptionListRaw("[]", node.from);

  return {
    kind: "TikzSet",
    id: tikzSetStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    raw: source.slice(node.from, node.to),
    commandRaw: "\\tikzset",
    payloadRaw,
    ...(payloadNode ? { payloadSpan: toSpan(payloadNode) } : {}),
    optionList
  };
}

function mapTikzStyleStatement(node: SyntaxNode, source: string, state: StatementMappingState): TikzStyleStatement {
  const statementIndex = allocateStatementIndex(state);
  const cmdNode = findFirstChildByName(node, "TikzStyleCmd");
  const styleNameGroup = findFirstChildByName(node, "Group");
  const styleNameIdentifier = findFirstChildByName(node, "IdentifierLike");
  const styleNameNode = styleNameGroup ?? styleNameIdentifier;
  const styleNameRaw =
    styleNameNode == null
      ? ""
      : styleNameNode.type.name === "Group"
        ? extractGroupInnerRaw(styleNameNode, source)
        : source.slice(styleNameNode.from, styleNameNode.to);

  const payloadNode =
    findFirstChildByName(node, "OptionList") ??
    findFirstChildByName(node, "StylePayload");
  const payloadRaw = payloadNode ? source.slice(payloadNode.from, payloadNode.to) : "";
  const optionList =
    payloadNode?.type.name === "OptionList"
      ? parseOptionListRaw(payloadRaw, payloadNode.from)
      : parseStyleValueAsOptionList(payloadRaw, payloadNode?.from ?? node.from) ?? parseOptionListRaw("[]", node.from);
  const betweenRaw =
    cmdNode && styleNameNode && payloadNode
      ? source.slice(styleNameNode.to, payloadNode.from)
      : "";

  return {
    kind: "TikzStyle",
    id: tikzStyleStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    raw: source.slice(node.from, node.to),
    commandRaw: "\\tikzstyle",
    styleNameRaw: styleNameRaw.trim(),
    ...(styleNameNode ? { styleNameSpan: styleNameNode.type.name === "Group" ? toGroupInnerSpan(styleNameNode, source) : toSpan(styleNameNode) } : {}),
    definitionKind: betweenRaw.includes("+") ? "append" : "style",
    payloadRaw,
    ...(payloadNode ? { payloadSpan: toSpan(payloadNode) } : {}),
    optionList
  };
}

function mapPgfkeysStatement(node: SyntaxNode, source: string, state: StatementMappingState): PgfkeysStatement {
  const statementIndex = allocateStatementIndex(state);
  const payloadNode = findFirstChildByName(node, "StylePayload");
  const payloadRaw = payloadNode ? source.slice(payloadNode.from, payloadNode.to) : "";
  const optionList = parseStyleValueAsOptionList(payloadRaw, payloadNode?.from ?? node.from) ?? parseOptionListRaw("[]", node.from);

  return {
    kind: "Pgfkeys",
    id: pgfkeysStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    raw: source.slice(node.from, node.to),
    commandRaw: "\\pgfkeys",
    payloadRaw,
    ...(payloadNode ? { payloadSpan: toSpan(payloadNode) } : {}),
    optionList
  };
}

function mapTikzLibraryStatement(node: SyntaxNode, source: string, state: StatementMappingState): TikzLibraryStatement {
  const statementIndex = allocateStatementIndex(state);
  const groupNode = findFirstChildByName(node, "Group");
  const librariesRaw = groupNode ? extractGroupInnerRaw(groupNode, source) : "";
  const libraries = librariesRaw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  return {
    kind: "TikzLibrary",
    id: tikzLibraryStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    raw: source.slice(node.from, node.to),
    commandRaw: "\\usetikzlibrary",
    librariesRaw,
    ...(groupNode ? { librariesSpan: toGroupInnerSpan(groupNode, source) } : {}),
    libraries
  };
}

function mapColorletStatement(node: SyntaxNode, source: string, state: StatementMappingState): ColorletStatement {
  const statementIndex = allocateStatementIndex(state);
  const groups = findChildrenByName(node, "Group");
  const nameGroup = groups.at(0) ?? null;
  const valueGroup = groups.at(1) ?? null;
  return {
    kind: "Colorlet",
    id: colorletStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    raw: source.slice(node.from, node.to),
    commandRaw: "\\colorlet",
    nameRaw: nameGroup ? extractGroupInnerRaw(nameGroup, source) : "",
    ...(nameGroup ? { nameSpan: toGroupInnerSpan(nameGroup, source) } : {}),
    valueRaw: valueGroup ? extractGroupInnerRaw(valueGroup, source) : "",
    ...(valueGroup ? { valueSpan: toGroupInnerSpan(valueGroup, source) } : {})
  };
}

function mapDefineColorStatement(node: SyntaxNode, source: string, state: StatementMappingState): DefineColorStatement {
  const statementIndex = allocateStatementIndex(state);
  const groups = findChildrenByName(node, "Group");
  const nameGroup = groups.at(0) ?? null;
  const modelGroup = groups.at(1) ?? null;
  const specificationGroup = groups.at(2) ?? null;

  return {
    kind: "DefineColor",
    id: defineColorStatementId(statementIndex),
    span: { from: node.from, to: node.to },
    raw: source.slice(node.from, node.to),
    commandRaw: "\\definecolor",
    nameRaw: nameGroup ? extractGroupInnerRaw(nameGroup, source) : "",
    ...(nameGroup ? { nameSpan: toGroupInnerSpan(nameGroup, source) } : {}),
    modelRaw: modelGroup ? extractGroupInnerRaw(modelGroup, source) : "",
    ...(modelGroup ? { modelSpan: toGroupInnerSpan(modelGroup, source) } : {}),
    specificationRaw: specificationGroup ? extractGroupInnerRaw(specificationGroup, source) : "",
    ...(specificationGroup ? { specificationSpan: toGroupInnerSpan(specificationGroup, source) } : {})
  };
}

function resolveMacroCommandBodyNode(node: SyntaxNode): SyntaxNode | null {
  const groups: SyntaxNode[] = [];
  forEachChild(node, (child) => {
    if (child.type.name === "Group") {
      groups.push(child);
    }
  });

  if (groups.length === 0) {
    return null;
  }
  return groups.at(-1) ?? null;
}

function parseCommandNameFromGroup(
  groupNode: SyntaxNode,
  source: string
): { nameRaw: string; nameSpan?: Span } | null {
  const inner = toGroupInnerSpan(groupNode, source);
  const innerRaw = source.slice(inner.from, inner.to);
  const match = /\\[A-Za-z@]+/.exec(innerRaw);
  if (!match) {
    return null;
  }

  const from = inner.from + match.index;
  const to = from + match[0].length;
  return {
    nameRaw: match[0],
    nameSpan: { from, to }
  };
}

function toGroupInnerSpan(node: SyntaxNode, source: string): Span {
  const hasOpen = source[node.from] === "{";
  const hasClose = source[node.to - 1] === "}";
  const from = hasOpen ? node.from + 1 : node.from;
  const to = hasClose ? node.to - 1 : node.to;
  return {
    from,
    to: Math.max(from, to)
  };
}

function extractGroupInnerRaw(node: SyntaxNode, source: string): string {
  const span = toGroupInnerSpan(node, source);
  return source.slice(span.from, span.to);
}

function toBracketInnerSpan(node: SyntaxNode, source: string): Span {
  const hasOpen = source[node.from] === "[";
  const hasClose = source[node.to - 1] === "]";
  const from = hasOpen ? node.from + 1 : node.from;
  const to = hasClose ? node.to - 1 : node.to;
  return {
    from,
    to: Math.max(from, to)
  };
}

function extractBracketInnerRaw(node: SyntaxNode, source: string): string {
  const span = toBracketInnerSpan(node, source);
  return source.slice(span.from, span.to);
}

function toSpan(node: SyntaxNode): Span {
  return { from: node.from, to: node.to };
}

function findChildrenByName(node: SyntaxNode, childName: string): SyntaxNode[] {
  const matches: SyntaxNode[] = [];
  forEachChild(node, (child) => {
    if (child.type.name === childName) {
      matches.push(child);
    }
  });
  return matches;
}

function allocateStatementIndex(state: StatementMappingState): number {
  const statementIndex = state.nextStatementIndex;
  state.nextStatementIndex += 1;
  return statementIndex;
}
