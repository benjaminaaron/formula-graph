// The payoff: structural matches that span BOTH sources (MathModDB ↔ Wikidata)
// and multiple domains. Reads both normalized JSONL files, groups by structural
// hash, and reports non-trivial skeletons shared across sources.
//   npm run match   (node src/tools/match.js)

import { readFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"

const DIR = dirname(fileURLToPath(import.meta.url))
const load = f => readFileSync(resolve(DIR, "../../data", f), "utf8").trim().split("\n")
    .map(l => JSON.parse(l)).filter(r => r.status === "ok")

const recs = [...load("mathmoddb/normalised.jsonl"), ...load("wikidata/normalised.jsonl")]

// Complexity of a skeleton = number of operator nodes. Filter out trivial shapes
// (bare equalities, single products) that match everything and mean nothing.
const complexity = s => (s.match(/\(/g) || []).length
const MIN_OPS = 3

const byHash = new Map()
for (const r of recs) {
    if (complexity(r.skeleton) < MIN_OPS || r.varCount < 2) continue
    if (!byHash.has(r.structuralHash)) byHash.set(r.structuralHash, [])
    byHash.get(r.structuralHash).push(r)
}

// Keep groups whose formulas come from BOTH sources.
const crossSource = [...byHash.values()]
    .filter(g => new Set(g.map(r => r.source)).size > 1)
    .filter(g => new Set(g.map(r => r.label)).size > 1)
    .sort((a, b) => complexity(b[0].skeleton) - complexity(a[0].skeleton) || b.length - a.length)

console.log(`${recs.length} ok formulas across both sources.`)
console.log(`${crossSource.length} non-trivial skeletons shared across MathModDB and Wikidata:\n`)

for (const g of crossSource.slice(0, 20)) {
    console.log(`skeleton: ${g[0].skeleton}`)
    const seen = new Set()
    for (const r of g) {
        const key = r.source + r.label
        if (seen.has(key)) continue
        seen.add(key)
        console.log(`   [${r.source.padEnd(9)}] ${r.label}`)
        if (seen.size >= 8) break
    }
    console.log()
}
