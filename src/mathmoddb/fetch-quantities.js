// Fetch the symbol → quantity-kind semantics MathModDB keeps in the P983
// statement qualifier "symbol represents" (P984). This is the meaning layer: in
// Ohm's law, σ represents electrical conductivity, J electric current density.
//
// Each symbol (stored as MathML) is run through the SAME pipeline as the formula
// variables, so σ's MathML → "\sigma" → "sigma" matches the variable name our
// normalizer already produced — an exact join, not a fuzzy one.
//   → data/mathmoddb/quantities.json : { <formula URI>: { <varName>: {qk, label} } }
//
// Usage: npm run fetch:quantities

import { QueryEngine } from "@comunica/query-sparql"
import { ComputeEngine } from "@cortex-js/compute-engine"
import { MathMLToLaTeX } from "mathml-to-latex"
import { cleanLatex } from "../core/mathml-pipeline.js"
import { toCanonical } from "../core/normalise.js"
import { writeFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"

const ENDPOINT = "https://query.portal.mardi4nfdi.de/sparql"
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/mathmoddb/quantities.json")

const query = `
PREFIX wd: <https://portal.mardi4nfdi.de/entity/>
PREFIX wdt: <https://portal.mardi4nfdi.de/prop/direct/>
PREFIX p: <https://portal.mardi4nfdi.de/prop/>
PREFIX ps: <https://portal.mardi4nfdi.de/prop/statement/>
PREFIX pq: <https://portal.mardi4nfdi.de/prop/qualifier/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?f ?sym ?qk ?qkLabel WHERE {
  ?f wdt:P1495 wd:Q6534265 ; p:P983 ?st .
  ?st ps:P983 ?sym ; pq:P984 ?qk .
  ?qk rdfs:label ?qkLabel . FILTER(LANG(?qkLabel) = "en")
}`

const rows = await (await new QueryEngine().queryBindings(query, {
    sources: [{ type: "sparql", value: ENDPOINT }], httpTimeout: 120_000,
})).toArray()

// Parse a symbol's MathML into the same canonical variable name the normalizer uses.
const ce = new ComputeEngine()
function symbolName(mathml) {
    try {
        const node = toCanonical(ce.parse(cleanLatex(MathMLToLaTeX.convert(mathml)), { canonical: false }).json)
        return node.kind === "var" || node.kind === "const" ? node.name : null
    } catch { return null }
}

const map = {}
let linked = 0, unparsed = 0
for (const r of rows) {
    const name = symbolName(r.get("sym").value)
    if (!name) { unparsed++; continue }
    const f = r.get("f").value
    ;(map[f] ??= {})[name] = { qk: r.get("qk").value, label: r.get("qkLabel").value }
    linked++
}

writeFileSync(OUT, JSON.stringify(map))
console.log(`✓ ${rows.length} symbol→quantity-kind links (${linked} parsed to a name, ${unparsed} skipped)`)
console.log(`  ${Object.keys(map).length} formulas → ${OUT}`)
