// Fetch the domain each formula belongs to. MathModDB has no explicit research
// field, but every formula sits inside a mathematical MODEL (which "contains" it,
// P1560), and models are what a research PROBLEM is "modelled by" (P1513). The
// research problem — "charge transport", "opinion dynamics", "spreading of
// infectious diseases" — is the most field-like label available, so we use it as
// the domain (falling back to the model name when a formula has no problem).
//
//   problem ─P1513→ model ─P1560→ formula
//   → data/mathmoddb/fields.json : { <formula URI>: { field, fieldUri, model } }
//
// Usage: npm run fetch:fields

import { QueryEngine } from "@comunica/query-sparql"
import { writeFileSync } from "fs"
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
SELECT ?f ?model ?modelLabel ?problem ?problemLabel WHERE {
  ?f wdt:P1495 wd:Q6534265 ; wdt:P989 [] .
  ?model wdt:P1560 ?f ; rdfs:label ?modelLabel . FILTER(LANG(?modelLabel) = "en")
  OPTIONAL { ?problem wdt:P1513 ?model ; rdfs:label ?problemLabel . FILTER(LANG(?problemLabel) = "en") }
}`

const rows = await retry(async () => (await new QueryEngine().queryBindings(query, {
    sources: [{ type: "sparql", value: ENDPOINT }], httpTimeout: 120_000,
})).toArray(), { label: "SPARQL query" })
// Endpoints don't fix row order; sort so ties (two models, two symbols with one
// name) resolve the same way on every fetch.
const rowKey = r => [...r.keys()].map(k => r.get(k)?.value ?? "").join("\t")
rows.sort((a, b) => rowKey(a) < rowKey(b) ? -1 : rowKey(a) > rowKey(b) ? 1 : 0)

// One domain per formula: prefer the research problem, else the model name.
const map = {}
for (const r of rows) {
    const f = r.get("f").value
    const problem = r.get("problem")?.value
    if (map[f] && !(problem && !map[f].fieldUri)) continue // keep first; upgrade model-only → problem
    map[f] = {
        field: r.get("problemLabel")?.value || r.get("modelLabel").value,
        fieldUri: problem || null,
        model: r.get("modelLabel").value,
    }
}

if (save(OUT, canonicalJson(map), { source: ENDPOINT, query, count: `${Object.keys(map).length} formulas with a domain` })) console.log(`✓ ${rows.length} rows → ${Object.keys(map).length} formulas with a domain → ${OUT}`)
console.log(`  ${Object.values(map).filter(v => v.fieldUri).length} have a research problem, rest use the model name`)
