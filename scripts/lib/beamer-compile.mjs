import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { execOracleTool as execFileSync } from "./oracle-tool-process.mjs";
import { texOracleEnv } from "./tex-oracle.mjs";

export function compileProbe(runDir, options, { wholeDeck = false, passes = 2 } = {}) {
  const sourceDir = options.sourceDir ?? dirname(options.inputPath);
  const searchPaths = [runDir, sourceDir, ...(options.texRoot ? [`${options.texRoot}//`] : [])];
  const searchPath = searchPaths.join(delimiter) + delimiter;
  const navigationSeed = wholeDeck ? null : readFileSync(join(runDir, "probe.nav"), "utf8");
  const contentsPath = join(runDir, "probe.toc");
  const contentsSeed = existsSync(contentsPath) ? readFileSync(contentsPath, "utf8") : "";
  // A fresh isolated frame can contain local labels/references. The second
  // pass resolves those and replaces the shipout trace with the final output.
  for (let pass = 1; pass <= passes; pass += 1) {
    // Compilation rewrites .nav with just the isolated frame. Restore the
    // original deck context on each pass while retaining .aux label state.
    if (!wholeDeck) {
      writeFileSync(join(runDir, "probe.nav"), navigationSeed, "utf8");
      writeFileSync(contentsPath, contentsSeed, "utf8");
    }
    let stdout;
    try {
      stdout = execFileSync(
        "lualatex",
        [
          "--interaction=nonstopmode",
          "--halt-on-error",
          "--file-line-error",
          "--no-shell-escape",
          `--output-directory=${runDir}`,
          join(runDir, "probe.tex"),
        ],
        {
          cwd: sourceDir,
          encoding: "utf8",
          env: texOracleEnv({
            TEXINPUTS: searchPath + (process.env.TEXINPUTS ?? ""),
            BIBINPUTS: searchPath + (process.env.BIBINPUTS ?? ""),
            TIKZ_BEAMER_TRACE_DIR: runDir,
          }),
          maxBuffer: 30 * 1024 * 1024,
        }
      );
    } catch (error) {
      writeFileSync(join(runDir, `lualatex-pass-${pass}.txt`), `${error.stdout ?? ""}\n${error.stderr ?? ""}`);
      writeFileSync(join(runDir, "lualatex-stdout.txt"), `${error.stdout ?? ""}\n${error.stderr ?? ""}`);
      throw error;
    }
    if (wholeDeck) continue;
    writeFileSync(join(runDir, `lualatex-pass-${pass}.txt`), stdout, "utf8");
    writeFileSync(join(runDir, "lualatex-stdout.txt"), stdout, "utf8");
  }
}
