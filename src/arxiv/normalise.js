// Normalise the displayed equations of the arXiv sample into canonical ASTs.
//   data/arxiv/source.json → data/arxiv/normalised.jsonl
//
// Each equation's TeX (LaTeXML's alttext) takes the MathJax→MathML route, falling
// back to the TeX itself (processTex). A paper is one law family; every record
// links to the exact version and equation it came from, and carries the paper's
// arXiv category (by OAI's name) as its field and its licence.
import { readFileSync, writeFileSync } from "fs"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { processTex, report } from "../core/mathml-pipeline.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const IN = resolve(DIR, "../../data/arxiv/source.json")
const OUT = resolve(DIR, "../../data/arxiv/normalised.jsonl")

const papers = JSON.parse(readFileSync(IN, "utf8"))
const items = [], meta = new Map()
for (const [id, p] of Object.entries(papers).sort(([a], [b]) => a < b ? -1 : 1)) {
    p.formulas.forEach((f, i) => {
        const fid = `${id}~${i + 1}`
        const url = `https://arxiv.org/html/${p.version}${f.anchor ? "#" + f.anchor : ""}`
        // family() groups by the text before the first ":" "(" or ",", so the id
        // comes first and the title loses those characters: one paper, one family
        items.push({ id: fid, subject: url, label: `arXiv ${id} — ${p.title.replace(/[:(,]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)}: equation ${i + 1}`, tex: f.tex })
        meta.set(fid, { url, sourceItem: `https://arxiv.org/abs/${p.version}`, field: p.field, category: p.category, license: p.license })
    })
}
const records = processTex(items, "arxiv").map(r => ({ ...r, ...meta.get(r.id.split("#")[0]) }))

writeFileSync(OUT, records.map(r => JSON.stringify(r)).join("\n") + "\n")
const stats = { ok: 0, partial: 0, failed: 0 }
for (const r of records) stats[r.status] = (stats[r.status] || 0) + 1
report("arxiv", stats, records.filter(r => r.status !== "ok"), records)
console.log(`\n✓ Wrote ${records.length} records from ${Object.keys(papers).length} papers to ${OUT}`)
