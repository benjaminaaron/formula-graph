// Normalise the fetched Wikidata formulas (P2534) into canonical ASTs.
//   data/wikidata/source.ttl (+ tex.json, quantities.json, domains.json) → data/wikidata/normalised.jsonl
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
const TEX = resolve(DIR, "../../data/wikidata/tex.json")
const DIRECT = "http://www.wikidata.org/prop/direct/"
const ENT = "http://www.wikidata.org/entity/"

const ds = turtleToDataset(readFileSync(IN, "utf8"))
const labels = {}
const formulas = []
for (const q of ds) {
    if (q.predicate.value.endsWith("rdf-schema#label")) labels[q.subject.value] = q.object.value
    if (q.predicate.value === DIRECT + "P2534") formulas.push({ subject: q.subject.value, mathml: q.object.value })
}
// An item with several formula statements numbers them (Q…~1, Q…~2) so each keeps
// its own id and graph node; a single formula keeps the bare QID. (A statement that
// is a system of equations further splits into rows, Q…#0, Q…#1.)
const perItem = new Map()
for (const f of formulas) perItem.set(f.subject, (perItem.get(f.subject) || 0) + 1)
const seen = new Map()
for (const f of formulas) {
    const qid = f.subject.replace(ENT, ""), n = (seen.get(f.subject) || 0) + 1
    seen.set(f.subject, n)
    f.id = perItem.get(f.subject) > 1 ? `${qid}~${n}` : qid
    f.label = labels[f.subject] || ""
}

const load = f => existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {}
const qidOf = r => r.id.split(/[#~]/)[0]
const isOk = r => r.status === "ok"

// MathML first: it parses better overall. An item whose MathML leaves a parse error
// is retried from its original TeX (fetch:wikidata-tex), and the TeX result replaces
// it only if every row parses cleanly — the two routes fail on different formulas.
const tex = load(TEX)
const byItem = new Map()
for (const r of processFormulas(formulas, "wikidata").records) byItem.set(qidOf(r), [...(byItem.get(qidOf(r)) || []), r])
let fromTex = 0
for (const [qid, recs] of byItem) {
    if (recs.every(isOk) || !tex[qid]) continue
    const alt = processFormulas(tex[qid].map((latex, i) => ({ id: tex[qid].length > 1 ? `${qid}~${i + 1}` : qid, subject: ENT + qid, label: recs[0].label, latex })), "wikidata").records
    if (alt.length && alt.every(isOk)) { byItem.set(qid, alt); fromTex++ }
}
const records = [...byItem.values()].flat()
const stats = { ok: 0, partial: 0, failed: 0 }
for (const r of records) stats[r.status] = (stats[r.status] || 0) + 1

// Attach, keyed by QID (split systems share their item's annotations):
//  • symbol meanings (fetch:wikidata-quantities) — what each variable stands for;
//  • the Wikipedia-sourced domain (fetch:domains) — `primary` is the topic-sidebar
//    title (the clean headline domain, if any), `tags` the article's category bar,
//    `url` the page it all came from (traceability).
const domains = load(DOMAINS), quantities = load(QUANT)
for (const r of records) {
    const qid = qidOf(r)
    if (quantities[qid]) r.quantities = quantities[qid]
    const d = domains[qid]
    if (d && (d.sidebar || d.categories.length)) {
        r.domain = { primary: d.sidebar || null, tags: d.categories, url: d.url }
    }
}
writeFileSync(OUT, records.map(r => JSON.stringify(r)).join("\n") + "\n")
report("wikidata", stats, records.filter(r => !isOk(r)), records)
console.log(`  ${fromTex} items parsed from their original TeX after the MathML route failed`)
console.log(`\n✓ Wrote ${records.length} records to ${OUT}`)
