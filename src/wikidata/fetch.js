// Fetch high-quality Wikidata "defining formulas" (P2534) into data/wikidata/source.ttl.
// WDQS exposes P2534 as MathJax MathML (same shape as the MaRDI portal), so the
// downstream pipeline is identical to MathModDB's.
//
// QUALITY FILTER (see selection.js): only items whose type is equation-like —
// laws, equations, theorems, constants, quantities, inequalities, special
// functions — ~720 central formulas instead of P2534's 112k-item firehose.
//
// Usage: npm run fetch:wikidata

import { newStore, storeToTurtle, getRdf } from "@foerderfunke/sem-ops-utils"
import { QueryEngine } from "@comunica/query-sparql"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"
import { ENDPOINT, TYPES } from "./selection.js"
import { save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/wikidata/source.ttl")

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

const quads = await retry(async () => (await new QueryEngine().queryQuads(query, {
    sources: [{ type: "sparql", value: ENDPOINT }],
    httpTimeout: 120_000,
})).toArray(), { label: "SPARQL query" })

// Insert in sorted order so the Turtle is canonical (endpoints don't fix row order).
const key = q => `${q.subject.value}\t${q.predicate.value}\t${q.object.value}`
quads.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)
const store = newStore()
for (const q of quads) store.addQuad(rdf.quad(term(q.subject), term(q.predicate), term(q.object)))

if (save(OUT, await storeToTurtle(store, {
    wd: "http://www.wikidata.org/entity/",
    wdt: "http://www.wikidata.org/prop/direct/",
}), { source: ENDPOINT, query, count: `${store.size} triples` })) console.log(`✓ Wrote ${store.size} triples to ${OUT}`)
