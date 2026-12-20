// Normalise the displayed formulas of Wikipedia articles into canonical ASTs.
//   data/wikipedia/source.json (+ wikidata/domains.json, wikidata/normalised.jsonl)
//   → data/wikipedia/normalised.jsonl
//
// Each formula's TeX goes through MathJax to MathML, the route Wikimedia itself
// uses, and is parsed from its TeX directly if that leaves an error (processTex).
// A record links to the exact article revision it came from, carries the article's
// domain (the same sidebar/categories as its Wikidata item), and is marked sameAs
// the Wikidata formula when it is that formula verbatim (same canonical tree).
// An article taken from a category instead (Analysis of algorithms, Numerical
// analysis) has that category as its field, linked to the category page.
// Titles that redirect to one article (Coulomb constant → Coulomb's law) fetched
// the same revision: its formulas are kept once, under the first of those titles
// linked from Wikidata, with the others as aliases, so one article never counts
// as several laws.
import { readFileSync, writeFileSync } from "fs"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { processTex, report } from "../core/mathml-pipeline.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const data = f => resolve(DIR, "../../data", f)
const OUT = data("wikipedia/normalised.jsonl")

const articles = JSON.parse(readFileSync(data("wikipedia/source.json"), "utf8"))
const domains = JSON.parse(readFileSync(data("wikidata/domains.json"), "utf8"))
const wikidata = readFileSync(data("wikidata/normalised.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l))
const canon = r => r.canonical ? JSON.stringify(r.canonical) : null
const wdByQid = new Map()
for (const r of wikidata) {
    const q = r.id.split(/[#~]/)[0]
    if (!wdByQid.has(q)) wdByQid.set(q, [])
    wdByQid.get(q).push(r)
}

const page = t => t.replace(/ /g, "_")
const items = [], meta = new Map()
const byRevision = new Map() // revision → the titles that fetched it, those linked from Wikidata first
const order = ([x, a], [y, b]) => !a.qid - !b.qid || (x < y ? -1 : 1)
for (const [title, a] of Object.entries(articles).sort(order)) {
    if (!byRevision.has(a.revision)) byRevision.set(a.revision, [])
    byRevision.get(a.revision).push(title)
}
for (const [title, a] of Object.entries(articles).sort(order)) {
    const [first, ...aliases] = byRevision.get(a.revision)
    if (title !== first) continue
    const d = domains[a.qid] || {}
    const url = `https://en.wikipedia.org/w/index.php?title=${encodeURIComponent(page(title))}&oldid=${a.revision}`
    a.formulas.forEach((f, i) => {
        const id = `${page(title)}~${i + 1}`
        items.push({ id, subject: url, label: `${title}: formula ${i + 1}${f.section ? ` (${f.section})` : ""}`, tex: f.tex })
        meta.set(id, {
            url, sourceItem: url, ...(a.qid ? { qid: a.qid } : {}),
            ...(a.category ? { field: a.category, fieldUrl: `https://en.wikipedia.org/wiki/Category:${page(a.category)}` } : {}),
            ...(aliases.length ? { aliases: aliases.map(t => ({ title: t, ...(articles[t].qid ? { qid: articles[t].qid } : {}) })) } : {}),
            ...(f.section ? { section: f.section } : {}),
            ...(d.sidebar || d.categories?.length ? { domain: { primary: d.sidebar || null, tags: d.categories, url: d.url } } : {}),
        })
    })
}

const records = processTex(items, "wikipedia").map(r => {
    const m = meta.get(r.id.split("#")[0])
    const qids = [m.qid, ...(m.aliases || []).map(x => x.qid)].filter(Boolean)
    const twin = r.canonical && qids.flatMap(q => wdByQid.get(q) || []).find(w => canon(w) === canon(r))
    return { ...r, ...m, ...(twin ? { sameAs: `wikidata:${twin.id}` } : {}) }
})

writeFileSync(OUT, records.map(r => JSON.stringify(r)).join("\n") + "\n")
const stats = { ok: 0, partial: 0, failed: 0 }
for (const r of records) stats[r.status] = (stats[r.status] || 0) + 1
report("wikipedia", stats, records.filter(r => r.status !== "ok"), records)
const viaMathJax = records.filter(r => r.input === "tex-mathjax").length
console.log(`  ${viaMathJax} via MathJax→MathML, ${records.length - viaMathJax} from the TeX directly; ${records.filter(r => r.sameAs).length} are their Wikidata item's formula verbatim`)
const aliased = Object.keys(articles).length - byRevision.size
const fromCategories = new Set(records.filter(r => r.field).map(r => r.url)).size
console.log(`\n✓ Wrote ${records.length} records from ${byRevision.size} articles (${fromCategories} of them from categories; ${aliased} more titles redirect to one of them) to ${OUT}`)
