// Fetch high-quality Wikidata "defining formulas" (P2534) into data/wikidata/source.ttl.
// WDQS exposes P2534 as MathJax MathML (same shape as the MaRDI portal), so the
// downstream pipeline is identical to MathModDB's.
//
// QUALITY FILTER: P2534 is used by ~112k items, but ~105k are prime numbers
// (every prime has a "defining formula") plus other number-theory trivia. We
// keep only items that are (a subclass of) a genuine equation-like type — laws,
// equations, theorems, constants, quantities, inequalities, special functions —
// which yields ~900 central formulas instead of the 112k firehose.
//
// Usage: npm run fetch:wikidata

import { newStore, storeToTurtle, getRdf } from "@foerderfunke/sem-ops-utils"
import { QueryEngine } from "@comunica/query-sparql"
import { writeFile } from "fs/promises"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"

const ENDPOINT = "https://query.wikidata.org/sparql"
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/wikidata/source.ttl")

// High-quality types: physical law, scientific law, equation, theorem, physical
// constant, mathematical constant, physical quantity, special function, inequality.
const TYPES = "wd:Q214070 wd:Q408891 wd:Q11345 wd:Q65943 wd:Q173227 wd:Q186509 wd:Q107715 wd:Q867707 wd:Q28113351"

const query = `
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
CONSTRUCT {
  ?item wdt:P2534 ?formula .
  ?item rdfs:label ?label .
} WHERE {
  VALUES ?type { ${TYPES} }
  ?item wdt:P2534 ?formula ;
        wdt:P31 ?type ;
        rdfs:label ?label . FILTER(LANG(?label) = "en")
}`

const rdf = getRdf()
const term = t =>
    t.termType !== "Literal" ? rdf.namedNode(t.value)
        : t.language ? rdf.literal(t.value, t.language)
            : rdf.literal(t.value, rdf.namedNode(t.datatype.value))

const quads = await (await new QueryEngine().queryQuads(query, {
    sources: [{ type: "sparql", value: ENDPOINT }],
    httpTimeout: 120_000,
})).toArray()

const store = newStore()
for (const q of quads) store.addQuad(rdf.quad(term(q.subject), term(q.predicate), term(q.object)))

await writeFile(OUT, await storeToTurtle(store, {
    wd: "http://www.wikidata.org/entity/",
    wdt: "http://www.wikidata.org/prop/direct/",
}))
console.log(`✓ Wrote ${store.size} triples to ${OUT}`)
