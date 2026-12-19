// The payoff layer, as a report: cross-domain STRUCTURAL MOTIFS.
//
// match.js compares whole formulas; this compares every SUBTREE (via the shared
// motifs-lib), so a shape buried inside larger equations still surfaces — and
// ranks by how many DISTINCT laws it bridges, not by how often one law is
// restated. The same motifs are persisted to the graph by build-motifs.js.
//
//   node src/tools/motifs.js

import { computeMotifs, render, meaningful } from "../core/motifs-lib.js"
import { readFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"

const DIR = dirname(fileURLToPath(import.meta.url))
const load = f => readFileSync(resolve(DIR, "../../data", f), "utf8").trim().split("\n").map(l => JSON.parse(l))
const recs = [...load("mathmoddb/normalised.jsonl"), ...load("wikidata/normalised.jsonl")]

const all = computeMotifs(recs)
const digested = all.filter(d => d.families >= 2)
const src = o => `[${o.source.padEnd(9)}]`

// ── A. Shapes that recur across the most distinct laws ────────────────────────
const universal = digested.filter(meaningful).sort((a, b) => b.families - a.families || b.ops - a.ops)
console.log(`${recs.filter(r => r.status === "ok").length} ok formulas · ${all.length} subtree motifs · ${digested.length} span ≥2 law families\n`)
console.log(`━━ A · Shapes shared across the most distinct laws ━━\n`)
for (const d of universal.slice(0, 12)) {
    const cross = d.sources.size > 1 ? "  ⇄ both sources" : ""
    console.log(`  ${render(d.key).padEnd(30)} ${d.families} laws${cross}`)
    console.log(`     ${[...d.byFamily.values()].slice(0, 6).map(o => o.label).join("  ·  ")}\n`)
}

// ── B. Deep shared structures (large motifs) across different laws ────────────
const deep = digested.filter(d => d.ops >= 4).sort((a, b) => b.ops - a.ops || b.families - a.families)
console.log(`\n━━ B · Deep structures (≥4 ops) shared across different laws ━━\n`)
for (const d of deep.slice(0, 10)) {
    console.log(`  ${render(d.key)}      [${d.ops} ops · ${d.families} laws]`)
    for (const o of [...d.byFamily.values()].slice(0, 5)) console.log(`     ${src(o)} ${o.label}`)
    console.log()
}

// ── C. Dimensional analogies — one shape, genuinely different quantity kinds ──
// Dedupe by the DIMENSIONAL signature: for a result form (a = …) the left slot
// is just the named result, so "X = rate/rate" collapses to one; genuinely
// different right-hand physics stays. This is the north star.
console.log(`\n━━ C · Dimensional analogies — one shape, different quantity kinds ━━\n`)
const dimKey = (d, o) => (d.info.top === "Equal" ? o.sig.slice(1) : o.sig).join(" · ")
const analogies = []
for (const d of digested.filter(meaningful)) {
    const tuples = new Map()
    for (const o of d.byFamily.values()) {
        if (o.sig.length && o.sig.every(Boolean)) tuples.set(dimKey(d, o), o)
    }
    if (tuples.size >= 2) analogies.push({ ...d, tuples })
}
analogies.sort((a, b) => b.tuples.size - a.tuples.size || a.ops - b.ops)
for (const d of analogies.slice(0, 10)) {
    console.log(`  ${render(d.key)}      [${d.tuples.size} distinct quantities]`)
    for (const o of [...d.tuples.values()].slice(0, 7)) console.log(`     ${o.sig.join(" · ")}   ↳ ${o.label}`)
    console.log()
}
