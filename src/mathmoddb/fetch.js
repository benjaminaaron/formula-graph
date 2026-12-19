// Fetch the MathModDB knowledge graph from the MaRDI portal's SPARQL endpoint
// and write it to data/mathmoddb/source.ttl.
//
// The endpoint (query.portal.mardi4nfdi.de/sparql) serves the WHOLE MaRDI
// portal — millions of items. MathModDB is ~2,150 of them, tagged with
// `community = MathModDB` (wdt:P1495 → Q6534265). That filter is the only thing
// isolating them, so it is the heart of the query; without it a bare ?s ?p ?o
// would try to dump the entire portal and time out.
//
// We keep just the direct-claim triples (wdt:… — defining formula, relations,
// QIDs) plus English label/description, which is the clean, useful projection.
// Dropping the FILTER would also pull in Wikibase statement-reification nodes,
// all-language labels and bookkeeping triples.
//
// Usage: npm run fetch:mathmoddb

import { newStore, storeToTurtle, getRdf } from "@foerderfunke/sem-ops-utils"
import { QueryEngine } from "@comunica/query-sparql"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const ENDPOINT = "https://query.portal.mardi4nfdi.de/sparql"
const DIRECT = "https://portal.mardi4nfdi.de/prop/direct/"
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/mathmoddb/source.ttl")

const query = `
PREFIX wdt: <${DIRECT}>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX schema: <http://schema.org/>
CONSTRUCT {
    ?s ?p ?o .
    ?s rdfs:label ?label .
    ?s schema:description ?desc .
} WHERE {
    ?s wdt:P1495 <https://portal.mardi4nfdi.de/entity/Q6534265> . # community = MathModDB
    { ?s ?p ?o . FILTER(STRSTARTS(STR(?p), "${DIRECT}")) }
    UNION { ?s rdfs:label ?label .        FILTER(LANG(?label) = "en") }
    UNION { ?s schema:description ?desc . FILTER(LANG(?desc)  = "en") }
}`

const rdf = getRdf()
// Re-mint Comunica terms through the rdf-ext factory so datatypes (the MathML
// formula literals) and language tags survive serialization.
const term = t =>
    t.termType !== "Literal" ? rdf.namedNode(t.value)
        : t.language ? rdf.literal(t.value, t.language)
            : rdf.literal(t.value, rdf.namedNode(t.datatype.value))

const quads = await retry(async () => (await new QueryEngine().queryQuads(query, {
    sources: [{ type: "sparql", value: ENDPOINT }],
})).toArray(), { label: "SPARQL query" })

// Insert in sorted order so the Turtle is canonical (endpoints don't fix row order).
const key = q => `${q.subject.value}\t${q.predicate.value}\t${q.object.value}`
quads.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)
const store = newStore()
for (const q of quads) store.addQuad(rdf.quad(term(q.subject), term(q.predicate), term(q.object)))

if (save(OUT, await storeToTurtle(store, { mmd: "https://portal.mardi4nfdi.de/entity/", mmdt: DIRECT }), { source: ENDPOINT, query, count: `${store.size} triples` })) console.log(`✓ Wrote ${store.size} triples to ${OUT}`)
