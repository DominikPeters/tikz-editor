import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { callBridge } from "./bridge-client.mjs";

const usage = `Usage: node tools/tikz-bridge/cli.mjs <command>
  token
  get
  anchors <node-name>
  replace <revision> <utf8-file>
  matrix <revision> <rows> <columns> <x-cm> <y-cm>
  insert_relative <revision> '<JSON with relativeTo and element>'`;

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "token" && args.length === 0) {
    console.log(randomBytes(32).toString("hex"));
  } else if (command === "--help" && args.length === 0) {
    console.log(usage);
  } else {
    let response;
    if (command === "get" && args.length === 0) {
      response = await callBridge("get_source", {});
    } else if (command === "anchors" && args.length === 1) {
      response = await callBridge("get_node_anchors", { node_name: args[0] });
    } else if (command === "replace" && args.length === 2) {
      const [revision, file] = args;
      response = await callBridge("replace_source", { revision, source: await readFile(file, "utf8") });
    } else if (command === "matrix" && args.length === 5 && args.slice(1).every(arg => arg.trim() !== "")) {
      const [revision] = args;
      const [rows, columns, x, y] = args.slice(1).map(Number);
      response = await callBridge("insert_matrix", { revision, rows, columns, x, y });
    } else if (command === "insert_relative" && args.length === 2) {
      const [revision, json] = args;
      const input = JSON.parse(json);
      if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 2 ||
          !Object.hasOwn(input, "relativeTo") || !Object.hasOwn(input, "element")) {
        throw new Error("Relative placement JSON must contain exactly relativeTo and element.");
      }
      response = await callBridge("insert_relative", { revision, ...input });
    } else {
      throw new Error(usage);
    }
    console.log(JSON.stringify(response));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
