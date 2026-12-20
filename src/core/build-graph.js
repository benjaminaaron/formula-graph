// Read a normalized JSONL (from any source) and emit the formula-graph RDF.
//   node src/core/build-graph.js data/<src>/normalised.jsonl data/<src>/graph.ttl
//
// Written in batches, so a source of tens of thousands of formulas (a few million
// triples) never has to sit in one in-memory store. Every node has a URI (no blank
// nodes), so the batches join into one valid Turtle file under one prefix header.

import { newStore, storeToTurtle } from "@foerderfunke/sem-ops-utils"
import { addFormulaToStore, FG, FGD, MMODDB } from "./ast-to-rdf.js"
import { closeSync, openSync, readFileSync, writeSync } from "fs"

const [, , inPath, outPath] = process.argv
if (!inPath || !outPath) { console.error("usage: build-graph.js <in.jsonl> <out.ttl>"); process.exit(1) }

const PREFIXES = { fg: FG, fgd: FGD, mathmoddb: MMODDB, prov: "http://www.w3.org/ns/prov#" }
const BATCH = 500
const recs = readFileSync(inPath, "utf8").trim().split("\n").map(l => JSON.parse(l))
const out = openSync(outPath, "w")
let triples = 0
for (let i = 0; i < recs.length; i += BATCH) {
    const store = newStore()
    for (const rec of recs.slice(i, i + BATCH)) addFormulaToStore(store, rec)
    triples += store.size
    const ttl = await storeToTurtle(store, PREFIXES)
    // The first batch carries the prefix header; later batches drop theirs.
    writeSync(out, i === 0 ? ttl : "\n" + ttl.replace(/^(@prefix[^\n]*\n|\s*\n)*/, ""))
}
closeSync(out)
console.log(`✓ ${recs.length} formulas → ${triples} triples written → ${outPath}`)
