// Read a normalized JSONL (from any source) and emit the formula-graph RDF.
//   node src/core/build-graph.js data/<src>/normalised.jsonl data/<src>/graph.ttl

import { newStore, storeToTurtle } from "@foerderfunke/sem-ops-utils"
import { addFormulaToStore, FG, FGD, MMODDB } from "./ast-to-rdf.js"
import { readFileSync, writeFileSync } from "fs"

const [, , inPath, outPath] = process.argv
if (!inPath || !outPath) { console.error("usage: build-graph.js <in.jsonl> <out.ttl>"); process.exit(1) }

const recs = readFileSync(inPath, "utf8").trim().split("\n").map(l => JSON.parse(l))
const store = newStore()
for (const rec of recs) addFormulaToStore(store, rec)

const ttl = await storeToTurtle(store, {
    fg: FG, fgd: FGD, mathmoddb: MMODDB, prov: "http://www.w3.org/ns/prov#",
})
writeFileSync(outPath, ttl)
console.log(`✓ ${recs.length} formulas → ${store.size} triples → ${outPath}`)
