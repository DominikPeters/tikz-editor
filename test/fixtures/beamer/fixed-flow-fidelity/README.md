These checked-in LuaLaTeX traces pin command/default columns, 14pt class sizes,
stock block/list flow and a leading display under a size declaration. They retain the
existing exact glyph, rule, font and transform contract.

Regenerate the traces from the repository root.

```sh
node scripts/compare-beamer-priorities.mjs \
  --manifest test/fixtures/beamer/corpus-followups/cases.json \
  --out-dir artifacts/beamer-followup-conformance
node test/fixtures/beamer/fixed-flow-fidelity/capture-oracles.mjs
```
