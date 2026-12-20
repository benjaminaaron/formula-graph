// Fetch a discipline for every field label, from a published library
// classification rather than our judgment: the Dewey Decimal Classification
// number (Wikidata P1036) of the field's Wikidata item, or, where the item has
// none, of the nearest items up from it (up to two steps; the path is
// recorded): the disciplines it is studied by (P2579) where it names any, else
// what it is a subclass of (P279) or part of (P361). A discipline is a DDC division, the first
// two digits: 51 mathematics, 53 physics, 54 chemistry, 57 life sciences,
// 33 economics… named after the Wikidata item that carries the division's number.
//
// How a field label finds its Wikidata item:
//   MathModDB research fields (mathmoddb/fields.json): the portal item's Wikidata link (P12)
//   Wikipedia sidebar domains (wikidata/domains.json): the English Wikipedia article of that title
//   Wikipedia categories articles were taken from (wikipedia/source.json): the article of that title
//   arXiv categories (arxiv/source.json): the English Wikipedia article named like the
//     category, else like its archive in arXiv's category taxonomy, else like that
//     name's head noun ("Quantitative Biology" → "Biology")
//   BioModels: its formulas are filed under "Systems biology" (src/biomodels/normalise.js)
//   → data/wikidata/disciplines.json :
//     { fields: { <label, lowercased>: { label, item, via, ddc: [{ code, item, path }], divisions: [..] } },
//       divisions: { <two digits>: { name, item } } }
//
// Usage: npm run fetch:disciplines

import { readFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"
import { canonicalJson, save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const data = f => resolve(DIR, "../../data", f)
const OUT = data("wikidata/disciplines.json")
const WIKIPEDIA = "https://en.wikipedia.org/w/api.php"
const WIKIDATA = "https://www.wikidata.org/w/api.php"
const PORTAL = "https://portal.mardi4nfdi.de/w/api.php"
const PORTAL_ENTITY = "https://portal.mardi4nfdi.de/entity/"
// Wikimedia asks automated clients for contact info in the User-Agent; the repo URL serves.
const UA = "formula-graph/0.1 (https://github.com/benjaminaaron/formula-graph)"
const STUDIED_BY = "P2579", UP = ["P279", "P361"], STEPS = 2
// Archive names in arXiv's category taxonomy (https://arxiv.org/category_taxonomy).
const ARCHIVE = {
    "physics": "Physics", "cond-mat": "Condensed matter physics", "q-bio": "Quantitative biology",
    "q-fin": "Quantitative finance", "econ": "Economics", "eess": "Electrical engineering",
    "math": "Mathematics", "cs": "Computer science", "stat": "Statistics",
}
const BIOMODELS_FIELD = "Systems biology"

const json = f => JSON.parse(readFileSync(data(f), "utf8"))
async function get(api, params) {
    const url = api + "?" + new URLSearchParams({ ...params, format: "json" })
    const d = await retry(async () => {
        const res = await fetch(url, { headers: { "User-Agent": UA } })
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
        const body = await res.json()
        if (body.error) throw new Error(`${body.error.code}: ${body.error.info}`)
        return body
    }, { label: api })
    await new Promise(r => setTimeout(r, 300))
    return d
}
const best = (entity, prop) => {
    const claims = (entity?.claims?.[prop] || []).filter(c => c.rank !== "deprecated")
    const rank = claims.some(c => c.rank === "preferred") ? "preferred" : "normal"
    return claims.filter(c => c.rank === rank).map(c => c.mainsnak.datavalue?.value).filter(v => v != null)
}
const entityCache = new Map()
async function entities(api, ids) {
    const missing = [...new Set(ids)].filter(id => !entityCache.has(api + id))
    for (let i = 0; i < missing.length; i += 50) {
        const d = await get(api, { action: "wbgetentities", ids: missing.slice(i, i + 50).join("|"), props: "claims|labels|sitelinks", languages: "en" })
        for (const [id, e] of Object.entries(d.entities)) entityCache.set(api + id, e.missing != null ? null : e)
    }
    return Object.fromEntries(ids.map(id => [id, entityCache.get(api + id)]))
}
// English Wikipedia titles → Wikidata items, following redirects.
async function itemsForTitles(titles) {
    const out = {}
    for (let i = 0; i < titles.length; i += 50) {
        const batch = titles.slice(i, i + 50)
        const d = await get(WIKIPEDIA, { action: "query", titles: batch.join("|"), redirects: 1, prop: "pageprops", ppprop: "wikibase_item" })
        const q = d.query || {}
        const hop = new Map([...(q.normalized || []), ...(q.redirects || [])].map(x => [x.from, x.to]))
        const byTitle = new Map(Object.values(q.pages || {}).filter(p => p.pageprops?.wikibase_item).map(p => [p.title, p.pageprops.wikibase_item]))
        for (const t of batch) {
            let cur = t
            for (let k = 0; k < 3 && hop.has(cur); k++) cur = hop.get(cur)
            if (byTitle.has(cur)) out[t] = { item: byTitle.get(cur), article: cur }
        }
    }
    return out
}
const sentence = s => s[0].toUpperCase() + s.slice(1).toLowerCase()

// ── which field labels, and how each finds its item ─────────────────────────
const fields = new Map() // lowercased label → { label, tries: [[via, title|item]] }
const want = (label, tries) => { const k = label.toLowerCase(); if (!fields.has(k)) fields.set(k, { label, tries }) }
const portalIds = new Map()
for (const f of Object.values(json("mathmoddb/fields.json"))) {
    if (!f.field || !f.fieldUri?.startsWith(PORTAL_ENTITY)) continue
    portalIds.set(f.field.toLowerCase(), f.fieldUri.slice(PORTAL_ENTITY.length))
    want(f.field, [["MaRDI portal P12", f.fieldUri.slice(PORTAL_ENTITY.length)], ["English Wikipedia article", f.field], ["English Wikipedia article", sentence(f.field)]])
}
for (const d of Object.values(json("wikidata/domains.json")))
    if (d.sidebar) want(d.sidebar, [["English Wikipedia article", d.sidebar], ["English Wikipedia article", sentence(d.sidebar)]])
for (const a of Object.values(json("wikipedia/source.json")))
    if (a.category) want(a.category, [["English Wikipedia article", a.category]])
for (const p of Object.values(json("arxiv/source.json"))) {
    const code = p.category.split(".")[0], archive = ARCHIVE[code]
    want(p.field, [["English Wikipedia article", p.field], ["English Wikipedia article", sentence(p.field)],
        ...(archive ? [[`arXiv archive ${code}`, archive], [`arXiv archive ${code}, head noun`, sentence(archive.split(" ").pop())]] : [])])
}
want(BIOMODELS_FIELD, [["English Wikipedia article", BIOMODELS_FIELD]])

// Portal research fields → Wikidata QIDs (P12).
const portal = await entities(PORTAL, [...new Set(portalIds.values())])
const portalQid = Object.fromEntries(Object.entries(portal).map(([id, e]) => [id, best(e, "P12")[0]]).filter(([, q]) => q))
const titles = [...new Set([...fields.values()].flatMap(f => f.tries.filter(([via]) => via !== "MaRDI portal P12").map(([, t]) => t)))]
const byTitle = await itemsForTitles(titles)

// The nearest items with a DDC number: the item itself, else breadth-first up P279/P361.
async function ddcOf(start) {
    let frontier = [[start, [start]]], seen = new Set([start])
    for (let step = 0; step <= STEPS && frontier.length; step++) {
        const es = await entities(WIKIDATA, frontier.map(([q]) => q))
        const found = frontier.flatMap(([q, path]) => best(es[q], "P1036").map(code => ({ code, item: q, path })))
        if (found.length) return found
        const next = []
        for (const [q, path] of frontier) {
            const studied = best(es[q], STUDIED_BY)
            for (const v of studied.length ? studied : UP.flatMap(p => best(es[q], p)))
                if (v.id && !seen.has(v.id)) { seen.add(v.id); next.push([v.id, [...path, v.id]]) }
        }
        frontier = next
    }
    return []
}
const division = code => /^\d{2}/.test(code) ? code.slice(0, 2) : null

const out = { fields: {}, divisions: {} }
for (const [key, f] of [...fields].sort()) {
    let entry = null
    for (const [via, t] of f.tries) {
        const hit = via === "MaRDI portal P12" ? (portalQid[t] && { item: portalQid[t] }) : byTitle[t]
        if (!hit) continue
        const ddc = await ddcOf(hit.item)
        entry = { label: f.label, item: hit.item, via: hit.article ? `${via}: ${hit.article}` : via, ddc }
        if (ddc.length) break
    }
    if (!entry) { out.fields[key] = { label: f.label, item: null, via: null, ddc: [], divisions: [] }; continue }
    entry.divisions = [...new Set(entry.ddc.map(d => division(d.code)).filter(Boolean))].sort()
    out.fields[key] = entry
}

// Division names: the most widely linked item carrying the division's own number (e.g. "530").
const divisions = [...new Set(Object.values(out.fields).flatMap(f => f.divisions))].sort()
const sparql = `SELECT ?ddc ?item ?itemLabel ?links WHERE {
  VALUES ?ddc { ${divisions.map(d => `"${d}0"`).join(" ")} }
  ?item wdt:P1036 ?ddc ; wikibase:sitelinks ?links .
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`
const rows = await retry(async () => {
    const res = await fetch("https://query.wikidata.org/sparql?query=" + encodeURIComponent(sparql), { headers: { "User-Agent": UA, Accept: "application/sparql-results+json" } })
    if (!res.ok) throw new Error(`HTTP ${res.status} from the Wikidata query service`)
    return (await res.json()).results.bindings
}, { label: "query.wikidata.org" })
for (const d of divisions) {
    const top = rows.filter(r => r.ddc.value === d + "0").sort((a, b) => +b.links.value - +a.links.value || a.item.value.localeCompare(b.item.value))[0]
    out.divisions[d] = top ? { name: top.itemLabel.value, item: top.item.value.split("/").pop() } : { name: `DDC ${d}0`, item: null }
}

const resolved = Object.values(out.fields).filter(f => f.divisions.length).length
const written = save(OUT, canonicalJson(out), {
    source: `${WIKIPEDIA} + ${WIKIDATA} + ${PORTAL} + https://query.wikidata.org/sparql`,
    query: `Field labels from mathmoddb/fields.json, wikidata/domains.json (sidebar), wikipedia/source.json (category), arxiv/source.json and BioModels' "${BIOMODELS_FIELD}" → Wikidata item (portal P12, or English Wikipedia article by title with redirects, or arXiv archive name) → best-rank P1036 (DDC) of the item, else of the nearest items up ${STUDIED_BY}, else ${UP.join("/")} (≤${STEPS} steps) → division = first two digits; division names:\n${sparql}`,
    count: `DDC divisions for ${resolved}/${fields.size} field labels, ${divisions.length} divisions`,
})
if (written) console.log(`✓ DDC divisions for ${resolved}/${fields.size} field labels (${divisions.length} divisions) → ${OUT}`)
for (const f of Object.values(out.fields)) if (!f.divisions.length) console.log(`  no DDC: ${f.label}${f.item ? ` (${f.item})` : ""}`)
