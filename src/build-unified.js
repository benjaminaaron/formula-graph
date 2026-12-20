// Join the source graphs, the vocabulary and the motif layer into one graph, and
// add cross-source identity links: a MathModDB formula and a Wikidata formula that
// are the SAME law (MathModDB items carry the Wikidata QID via portal P12) are
// linked with owl:sameAs. This is deduplication-by-identity — structural twins
// (same hash, different concept) are deliberately NOT linked. (Wikipedia formulas
// that are their Wikidata item's formula verbatim carry owl:sameAs in their own graph.)
//
// Two graphs come out, both streamed together from the parts (Turtle allows a
// prefix header per part), so no graph ever has to sit in memory as one store:
//   data/knowledge-graph.ttl  every source — for SPARQL endpoints and downloads
//   data/site-graph.ttl       the curated sources the web app loads (SITE_SOURCES)
//
//   node src/build-unified.js

import { turtleToDataset } from "@foerderfunke/sem-ops-utils"
import { closeSync, existsSync, openSync, readFileSync, writeSync } from "fs"
import { FGD } from "./core/ast-to-rdf.js"
import { sanitize } from "./core/motifs-lib.js"
import { SITE_SOURCES, SOURCES, dataPath, loadRecords } from "./core/sources.js"

const P12 = "https://portal.mardi4nfdi.de/prop/direct/P12" // portal → Wikidata QID
const WD_ENTITY = "http://www.wikidata.org/entity/"
const OWL_SAMEAS = "http://www.w3.org/2002/07/owl#sameAs"
const uri = r => `${FGD}${r.source}-${sanitize(r.id)}`

// portal item URI → Wikidata entity URI, from the MathModDB source (P12).
const portalToWd = new Map()
for (const q of turtleToDataset(readFileSync(dataPath("mathmoddb/source.ttl"), "utf8"))) {
    if (q.predicate.value === P12) portalToWd.set(q.subject.value, WD_ENTITY + q.object.value)
}

// Wikidata entity → its formula records. An item with one formula is that law; an
// item with several (Q…~1, Q…~2) is linked only to the one of the same structure.
const wdByEntity = new Map()
for (const r of loadRecords(["wikidata"])) {
    if (!wdByEntity.has(r.sourceItem)) wdByEntity.set(r.sourceItem, [])
    wdByEntity.get(r.sourceItem).push(r)
}
const links = []
for (const r of loadRecords(["mathmoddb"])) {
    const twins = wdByEntity.get(portalToWd.get(r.sourceItem)) || []
    const twin = twins.length === 1 ? twins[0] : twins.find(w => w.structuralHash && w.structuralHash === r.structuralHash)
    if (twin) links.push(`<${uri(r)}> <${OWL_SAMEAS}> <${uri(twin)}> .`)
}
const linksTtl = [...new Set(links)].sort().join("\n") + "\n"

function join(file, parts) {
    const out = openSync(dataPath(file), "w")
    for (const p of parts) {
        writeSync(out, readFileSync(p))
        writeSync(out, "\n")
    }
    writeSync(out, linksTtl)
    closeSync(out)
}
const graphs = sources => sources.map(s => dataPath(s, "graph.ttl")).filter(existsSync)
const vocab = dataPath("formula-graph-vocab.ttl")

join("knowledge-graph.ttl", [vocab, ...graphs(SOURCES), dataPath("motifs.ttl")])
join("site-graph.ttl", [vocab, ...graphs(SITE_SOURCES), dataPath("motifs-site.ttl")])
const mb = f => (readFileSync(dataPath(f)).length / 1e6).toFixed(1) + " MB"
console.log(`✓ Full graph → data/knowledge-graph.ttl (${mb("knowledge-graph.ttl")}, ${graphs(SOURCES).length} sources)`)
console.log(`✓ Site graph → data/site-graph.ttl (${mb("site-graph.ttl")}, ${SITE_SOURCES.join(" + ")})`)
console.log(`  ${links.length} owl:sameAs links between MathModDB and Wikidata (same law in both)`)
