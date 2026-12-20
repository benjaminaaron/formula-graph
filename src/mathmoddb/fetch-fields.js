// Fetch the research field each formula belongs to. Every formula sits inside a
// mathematical MODEL (which "contains" it, P1560); models are what a research
// PROBLEM is "modelled by" (P1513); and a research FIELD contains its problems
// (P1560 again). The field — "enzyme kinetics", "epidemiology", "environmental
// engineering" — is what we call a formula's field, at the same grain as a
// Wikipedia topic sidebar or an arXiv category. The problem ("bi bi reaction
// following ordered mechanism") is kept as the finer context, falling back to
// the model name when a formula has no problem.
//
//   field ─P1560→ problem ─P1513→ model ─P1560→ formula
//   → data/mathmoddb/fields.json : { <formula URI>: { field, fieldUri, problem, problemUri, model } }
//
// Usage: npm run fetch:fields

import { QueryEngine } from "@comunica/query-sparql"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"
import { canonicalJson, save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const ENDPOINT = "https://query.portal.mardi4nfdi.de/sparql"
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/mathmoddb/fields.json")

const query = `
PREFIX wd: <https://portal.mardi4nfdi.de/entity/>
PREFIX wdt: <https://portal.mardi4nfdi.de/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?f ?model ?modelLabel ?problem ?problemLabel ?field ?fieldLabel WHERE {
  ?f wdt:P1495 wd:Q6534265 ; wdt:P989 [] .
  ?model wdt:P1560 ?f ; rdfs:label ?modelLabel . FILTER(LANG(?modelLabel) = "en")
  OPTIONAL {
    ?problem wdt:P1513 ?model ; rdfs:label ?problemLabel . FILTER(LANG(?problemLabel) = "en")
    OPTIONAL { ?field wdt:P1560 ?problem ; rdfs:label ?fieldLabel . FILTER(LANG(?fieldLabel) = "en") }
  }
}`

const rows = await retry(async () => (await new QueryEngine().queryBindings(query, {
    sources: [{ type: "sparql", value: ENDPOINT }], httpTimeout: 120_000,
})).toArray(), { label: "SPARQL query" })
// Endpoints don't fix row order; sort so ties (two models, two fields) resolve
// the same way on every fetch.
const VARS = ["f", "model", "modelLabel", "problem", "problemLabel", "field", "fieldLabel"]
const rowKey = r => VARS.map(k => r.get(k)?.value ?? "").join("\t")
rows.sort((a, b) => rowKey(a) < rowKey(b) ? -1 : rowKey(a) > rowKey(b) ? 1 : 0)

// One row per formula: the first that has a research field, else the first with
// a problem, else the first model.
const rank = r => (r.get("field") ? 2 : 0) + (r.get("problem") ? 1 : 0)
const best = new Map()
for (const r of rows) {
    const f = r.get("f").value
    if (!best.has(f) || rank(r) > rank(best.get(f))) best.set(f, r)
}
const map = {}
for (const [f, r] of best) map[f] = {
    field: r.get("fieldLabel")?.value || null,
    fieldUri: r.get("field")?.value || null,
    problem: r.get("problemLabel")?.value || r.get("modelLabel").value,
    problemUri: r.get("problem")?.value || null,
    model: r.get("modelLabel").value,
}

const n = Object.keys(map).length, withField = Object.values(map).filter(v => v.field).length
if (save(OUT, canonicalJson(map), { source: ENDPOINT, query, count: `${n} formulas, ${withField} with a research field` }))
    console.log(`✓ ${rows.length} rows → ${n} formulas, ${withField} with a research field → ${OUT}`)
console.log(`  ${new Set(Object.values(map).map(v => v.field).filter(Boolean)).size} distinct research fields`)
