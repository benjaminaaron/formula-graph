// Fetch what each symbol in a Wikidata formula stands for. Wikidata records it
// with the same pattern as MathModDB: an "in defining formula" statement (P7235)
// holding the symbol, qualified by "symbol represents" (P9758) → the quantity.
//   Ohm's law:  P7235 "I"  — P9758 → electric current
//
// Symbols are parsed by the SAME pipeline as the formulas, so a symbol's name
// joins onto the variable name exactly (see core/mathml-pipeline.js symbolName).
//   → data/wikidata/quantities.json : { <QID>: { <varName>: { qk, label } } }
//
// Usage: npm run fetch:wikidata-quantities

import { QueryEngine } from "@comunica/query-sparql"
import { createEngine, symbolName } from "../core/mathml-pipeline.js"
import { writeFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"
import { ENDPOINT, PREFIXES, SELECTED_ITEM } from "./selection.js"
import { canonicalJson, save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/wikidata/quantities.json")
const ENT = "http://www.wikidata.org/entity/"

const query = `${PREFIXES}
SELECT DISTINCT ?item ?sym ?qk ?qkLabel WHERE {
  ${SELECTED_ITEM}
  ?item p:P7235 ?st .
  ?st ps:P7235 ?sym ; pq:P9758 ?qk .
  ?qk rdfs:label ?qkLabel . FILTER(LANG(?qkLabel) = "en")
}`

const rows = await retry(async () => (await new QueryEngine().queryBindings(query, {
    sources: [{ type: "sparql", value: ENDPOINT }], httpTimeout: 120_000,
})).toArray(), { label: "SPARQL query" })
// Endpoints don't fix row order; sort so ties (two models, two symbols with one
// name) resolve the same way on every fetch.
const rowKey = r => [...r.keys()].map(k => r.get(k)?.value ?? "").join("\t")
rows.sort((a, b) => rowKey(a) < rowKey(b) ? -1 : rowKey(a) > rowKey(b) ? 1 : 0)

const ce = createEngine()
const map = {}
let linked = 0, unparsed = 0
for (const r of rows) {
    const name = symbolName(ce, r.get("sym").value)
    if (!name) { unparsed++; continue }
    const q = r.get("item").value.replace(ENT, "")
    ;(map[q] ??= {})[name] = { qk: r.get("qk").value, label: r.get("qkLabel").value }
    linked++
}

if (save(OUT, canonicalJson(map), { source: ENDPOINT, query, count: `${linked} symbol links in ${Object.keys(map).length} formulas (${unparsed} symbols unparsed)` })) console.log(`✓ ${rows.length} symbol→quantity links (${linked} parsed to a name, ${unparsed} skipped)`)
console.log(`  ${Object.keys(map).length} formulas → ${OUT}`)
