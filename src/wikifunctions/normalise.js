// Normalise the Wikifunctions number functions into canonical ASTs.
//   data/wikifunctions/source.json → data/wikifunctions/normalised.jsonl
//
// Each function is read as an equation, f = <its body> (read.js). Functions that
// are not closed formulas — they branch, loop, or work on lists, strings or
// digits, as most number-theory sequences do — are kept as failed, with the
// reason. The arithmetic and elementary functions themselves are left out.
import { readFileSync, writeFileSync } from "fs"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { normalise } from "../core/normalise.js"
import { report } from "../core/mathml-pipeline.js"
import { latex } from "../core/mathjson-to-latex.js"
import { isOperation, nameOf, read } from "./read.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const IN = resolve(DIR, "../../data/wikifunctions/source.json")
const OUT = resolve(DIR, "../../data/wikifunctions/normalised.jsonl")
const SITE = "https://www.wikifunctions.org"
const at = (zid, revision) => `${SITE}/w/index.php?title=${zid}&oldid=${revision}`

const source = JSON.parse(readFileSync(IN, "utf8"))
const records = []
const stats = { ok: 0, partial: 0, failed: 0 }
let operations = 0
for (const z of source.selected) {
    if (isOperation(z)) { operations++; continue }
    const revision = source.functions[z].revision
    const base = { id: z, source: "wikifunctions", label: nameOf(source, z), url: at(z, revision), sourceItem: at(z, revision), revision }
    let r
    try { r = read(source, z) } catch (e) {
        stats.failed++
        records.push({ ...base, status: "failed", error: e.constant ? `not a formula: ${e.message}` : `not a closed formula: ${e.message}` })
        continue
    }
    const result = normalise(r.mathjson)
    stats[result.status] = (stats[result.status] || 0) + 1
    const im = r.implementation, code = im.object.Z14K3, imRevision = source.implementations[im.zid].revision
    records.push({
        ...base,
        input: im.object.Z14K2 ? "composition" : code.Z16K1 === "Z610" ? "python" : "javascript",
        implementation: { id: im.zid, revision: imRevision, url: at(im.zid, imRevision) },
        ...(r.calls.length ? { inlined: r.calls.map(c => ({ id: c, label: nameOf(source, c) })) } : {}),
        original: im.object.Z14K2 ? JSON.stringify(im.object.Z14K2) : code.Z16K2,
        latex: latex(r.mathjson), mathjson: r.mathjson,
        status: result.status, type: result.type, skeleton: result.skeleton, shape: result.shape,
        structuralHash: result.structuralHash, varCount: result.varCount, canonical: result.canonical,
    })
}

writeFileSync(OUT, records.map(r => JSON.stringify(r)).join("\n") + "\n")
report("wikifunctions", stats, records.filter(r => r.status !== "ok"), records)
const why = new Map()
for (const r of records.filter(r => r.status === "failed")) {
    const k = r.error.replace(/^not a closed formula: /, "").replace(/“[^”]*” \(Z\d+\)|Z\d+/g, "…").replace(/(code with the unknown name|code that calls) .*/, "$1 …")
    why.set(k, (why.get(k) || 0) + 1)
}
console.log("  not closed formulas, by reason:")
for (const [k, n] of [...why].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`    ${String(n).padStart(4)}  ${k}`)
const by = k => records.filter(r => r.input === k).length
console.log(`\n✓ Wrote ${records.length} records (${by("composition")} from compositions, ${by("javascript")} from JavaScript, ${by("python")} from Python) to ${OUT}; ${operations} functions are operations themselves (add, sine, …) and left out`)
