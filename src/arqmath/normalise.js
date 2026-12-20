// Normalise the ARQMath sample (Math Stack Exchange formulas) into canonical ASTs.
//   data/arqmath/formulas.tsv → data/arqmath/normalised.jsonl
//
// Each formula's TeX takes the MathJax→MathML route, falling back to the TeX
// itself (processTex). A thread is one law family — a question and its answers
// discuss one problem — and every record links to the post it was written in.
import { readFileSync, writeFileSync } from "fs"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { processTex, report } from "../core/mathml-pipeline.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const IN = resolve(DIR, "../../data/arqmath/formulas.tsv")
const OUT = resolve(DIR, "../../data/arqmath/normalised.jsonl")

const [header, ...lines] = readFileSync(IN, "utf8").trim().split("\n")
const cols = header.split("\t")
const rows = lines.map(l => Object.fromEntries(l.split("\t").map((v, i) => [cols[i], v])))
const postUrl = r => `https://math.stackexchange.com/${r.type === "question" ? "q" : "a"}/${r.post_id}`

const meta = new Map()
const items = rows.map(r => {
    meta.set(r.id, { url: postUrl(r), sourceItem: postUrl(r), field: "Math Stack Exchange" })
    return { id: r.id, subject: postUrl(r), label: `Math.SE thread ${r.thread_id}: ${r.type} ${r.post_id}`, tex: r.formula }
})
const records = processTex(items, "arqmath").map(r => ({ ...r, ...meta.get(r.id.split("#")[0]) }))

writeFileSync(OUT, records.map(r => JSON.stringify(r)).join("\n") + "\n")
const stats = { ok: 0, partial: 0, failed: 0 }
for (const r of records) stats[r.status] = (stats[r.status] || 0) + 1
report("arqmath", stats, records.filter(r => r.status !== "ok"), records)
console.log(`\n✓ Wrote ${records.length} records from ${new Set(rows.map(r => r.thread_id)).size} threads to ${OUT}`)
