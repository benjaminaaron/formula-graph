// Merge the source graphs + the vocabulary into one queryable store, and add
// cross-source identity links: a MathModDB formula and a Wikidata formula that
// are the SAME law (MathModDB items carry the Wikidata QID via portal P12) are
// linked with owl:sameAs. This is deduplication-by-identity — structural twins
// (same hash, different concept) are deliberately NOT linked.
//   node src/build-unified.js  →  data/knowledge-graph.ttl

import { storeFromTurtles, storeToTurtle, turtleToDataset, getRdf } from "@foerderfunke/sem-ops-utils"
import { FG, FGD, MMODDB } from "./core/ast-to-rdf.js"
import { existsSync, readFileSync, writeFileSync } from "fs"
import { SOURCES } from "./core/sources.js"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"

const DIR = dirname(fileURLToPath(import.meta.url))
const d = f => resolve(DIR, "../data", f)
const rdf = getRdf()

const PROV = "http://www.w3.org/ns/prov#wasDerivedFrom"
const OWL_SAMEAS = "http://www.w3.org/2002/07/owl#sameAs"
const P12 = "https://portal.mardi4nfdi.de/prop/direct/P12" // portal → Wikidata QID
const WD_ENTITY = "http://www.wikidata.org/entity/"

// Merge vocabulary + every built source graph + the cross-source motif layer.
const graphs = SOURCES.map(s => d(`${s}/graph.ttl`)).filter(existsSync)
const store = storeFromTurtles([
    readFileSync(d("formula-graph-vocab.ttl"), "utf8"),
    ...graphs.map(f => readFileSync(f, "utf8")),
    readFileSync(d("motifs.ttl"), "utf8"),
])

// portal item URI → Wikidata entity URI, from the MathModDB source (P12).
const portalToWd = new Map()
for (const q of turtleToDataset(readFileSync(d("mathmoddb/source.ttl"), "utf8"))) {
    if (q.predicate.value === P12) portalToWd.set(q.subject.value, WD_ENTITY + q.object.value)
}

// Wikidata entity URI → our formula resource (via prov:wasDerivedFrom).
const wdEntityToFormula = new Map()
for (const q of store.getQuads(null, rdf.namedNode(PROV), null)) {
    if (q.object.value.startsWith(WD_ENTITY)) wdEntityToFormula.set(q.object.value, q.subject.value)
}

// Link each MathModDB formula to its Wikidata twin when both exist.
let links = 0
for (const q of store.getQuads(null, rdf.namedNode(PROV), null)) {
    const wd = portalToWd.get(q.object.value)
    const twin = wd && wdEntityToFormula.get(wd)
    if (twin) {
        store.addQuad(rdf.quad(rdf.namedNode(q.subject.value), rdf.namedNode(OWL_SAMEAS), rdf.namedNode(twin)))
        links++
    }
}

const ttl = await storeToTurtle(store, {
    fg: FG, fgd: FGD, mathmoddb: MMODDB,
    prov: "http://www.w3.org/ns/prov#", owl: "http://www.w3.org/2002/07/owl#",
})
writeFileSync(d("knowledge-graph.ttl"), ttl)
console.log(`✓ Unified store: ${store.size} triples → data/knowledge-graph.ttl`)
console.log(`  ${links} cross-source owl:sameAs links (same law in both sources)`)
