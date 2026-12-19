// Normalise the fetched Wikidata formulas (P2534) into canonical ASTs.
//   data/wikidata/source.ttl (+ quantities.json, domains.json) → data/wikidata/normalised.jsonl
// Same shared pipeline as MathModDB — both sources are MathJax MathML.

import { turtleToDataset } from "@foerderfunke/sem-ops-utils"
import { processFormulas, report } from "../core/mathml-pipeline.js"
import { existsSync, readFileSync, writeFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"

const DIR = dirname(fileURLToPath(import.meta.url))
const IN = resolve(DIR, "../../data/wikidata/source.ttl")
const OUT = resolve(DIR, "../../data/wikidata/normalised.jsonl")
const DOMAINS = resolve(DIR, "../../data/wikidata/domains.json")
const QUANT = resolve(DIR, "../../data/wikidata/quantities.json")
const DIRECT = "http://www.wikidata.org/prop/direct/"
const ENT = "http://www.wikidata.org/entity/"

const ds = turtleToDataset(readFileSync(IN, "utf8"))
const labels = {}
const formulas = []
for (const q of ds) {
    if (q.predicate.value.endsWith("rdf-schema#label")) labels[q.subject.value] = q.object.value
    if (q.predicate.value === DIRECT + "P2534") formulas.push({ subject: q.subject.value, mathml: q.object.value })
}
for (const f of formulas) { f.id = f.subject.replace(ENT, ""); f.label = labels[f.subject] || "" }

const { records, stats, failures } = processFormulas(formulas, "wikidata")

// Attach, keyed by QID (split systems share their item's annotations):
//  • symbol meanings (fetch:wikidata-quantities) — what each variable stands for;
//  • the Wikipedia-sourced domain (fetch:domains) — `primary` is the topic-sidebar
//    title (the clean headline domain, if any), `tags` the article's category bar,
//    `url` the page it all came from (traceability).
const load = f => existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {}
const domains = load(DOMAINS), quantities = load(QUANT)
for (const r of records) {
    const qid = r.id.split("#")[0]
    if (quantities[qid]) r.quantities = quantities[qid]
    const d = domains[qid]
    if (d && (d.sidebar || d.categories.length)) {
        r.domain = { primary: d.sidebar || null, tags: d.categories, url: d.url }
    }
}
writeFileSync(OUT, records.map(r => JSON.stringify(r)).join("\n") + "\n")
report("wikidata", stats, failures, records)
console.log(`\n✓ Wrote ${records.length} records to ${OUT}`)
