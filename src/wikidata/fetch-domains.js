// Fetch a scientific-domain label for each Wikidata formula from its English
// Wikipedia article — a TRACEABLE source, not inferred. Two signals, both taken
// verbatim off the page:
//   • the topic SIDEBAR title (the "Electromagnetism" box on Ampère's law) — the
//     single clean 1–2 word domain when the article has one (headline, shown bold);
//   • the article's visible CATEGORIES bar (Electrostatics · Magnetostatics · …) —
//     added as supporting tags. Every label links back to the page it came from.
//
//   QID ─(Wikidata sitelink)→ enwiki title ─(MediaWiki API)→ { sidebar, categories }
//   → data/wikidata/domains.json : { <QID>: { title, url, sidebar, categories } }
//
// Usage: npm run fetch:domains

import { turtleToDataset } from "@foerderfunke/sem-ops-utils"
import { readFileSync, writeFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"
import { canonicalJson, save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const IN = resolve(DIR, "../../data/wikidata/source.ttl")
const OUT = resolve(DIR, "../../data/wikidata/domains.json")
// Wikimedia asks automated clients for contact info in the User-Agent; the repo URL serves.
const UA = "formula-graph/0.1 (https://github.com/benjaminaaron/formula-graph)"

// Visible categories still include eponymous/maintenance leftovers; drop the ones
// that are clearly not a topic (stubs, tracking categories).
const JUNK = /(stubs?$|^Articles |^Wikipedia |^CS1 |^Use \w+ dates|^Short description|^Pages |^All )/i

// The API reports some failures (rate limiting, maxlag) as HTTP 200 with an
// "error" body: treat those as failures too, or a hiccup reads as "no sidebar".
const api = (host, params) => retry(async () => {
    const url = `https://${host}/w/api.php?` + new URLSearchParams({ ...params, format: "json" })
    const res = await fetch(url, { headers: { "User-Agent": UA } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const d = await res.json()
    if (d.error) throw new Error(`API error ${d.error.code}`)
    return d
}, { attempts: 3, delayMs: 1500, label: params.page || params.action, quiet: true })
const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n))
const stripTags = s => s.replace(/<[^>]+>/g, "").trim()

// Distinct QIDs straight from the fetched source — this runs right after
// fetch:wikidata, no normalise step needed first.
const DIRECT = "http://www.wikidata.org/prop/direct/"
const ENT = "http://www.wikidata.org/entity/"
const qids = [...new Set([...turtleToDataset(readFileSync(IN, "utf8"))]
    .filter(q => q.predicate.value === DIRECT + "P2534")
    .map(q => q.subject.value.replace(ENT, ""))
    .filter(q => /^Q\d+$/.test(q)))].sort()
console.log(`${qids.length} distinct QIDs`)

// 1. QID → enwiki article title (batched 50/call).
const titleOf = {}
for (const ids of chunk(qids, 50)) {
    const d = await api("www.wikidata.org", {
        action: "wbgetentities", ids: ids.join("|"), props: "sitelinks", sitefilter: "enwiki",
    })
    for (const [q, ent] of Object.entries(d.entities || {})) {
        const t = ent.sitelinks?.enwiki?.title
        if (t) titleOf[q] = t
    }
}
const titles = [...new Set(Object.values(titleOf))]
console.log(`${Object.keys(titleOf).length}/${qids.length} have an enwiki article`)

// 2. Visible categories per title (batched 50/call, follow continuation).
// The API normalises titles and follows redirects, so results come back keyed by
// the FINAL page title — map each original sitelink title to it before storing,
// or a redirected title would silently lose its categories.
const catsOf = {}
for (const ts of chunk(titles, 50)) {
    const byPage = {}, renamed = {}
    let cont = {}
    do {
        const d = await api("en.wikipedia.org", {
            action: "query", prop: "categories", titles: ts.join("|"),
            cllimit: "max", clshow: "!hidden", redirects: "1", ...cont,
        })
        for (const r of [...(d.query?.normalized || []), ...(d.query?.redirects || [])]) renamed[r.from] = r.to
        for (const pg of Object.values(d.query?.pages || {})) {
            const cats = (pg.categories || []).map(c => c.title.replace(/^Category:/, "")).filter(c => !JUNK.test(c))
            ;(byPage[pg.title] ||= []).push(...cats)
        }
        cont = d.continue ? { clcontinue: d.continue.clcontinue } : null
    } while (cont)
    for (const t of ts) {
        let final = t, hops = 0
        while (renamed[final] && hops++ < 5) final = renamed[final]
        if (byPage[final]?.length) catsOf[t] = byPage[final]
    }
}

// 3. Topic-sidebar title per page (one parse call each; modest concurrency).
// A thrown request is NOT the same as "no sidebar" — record throwers and retry
// them sequentially, so a transient hiccup never masquerades as a missing domain.
const sidebarOf = {}
const sidebar = async t => {
    const d = await api("en.wikipedia.org", { action: "parse", page: t, prop: "text", section: "0", redirects: "1" })
    const html = d.parse?.text?.["*"] || ""
    const m = html.match(/class="sidebar-title[^"]*"[^>]*>(.*?)<\/(?:th|caption|div|span)/s)
    sidebarOf[t] = m ? stripTags(m[1]) || null : null
}
let failed = []
for (let i = 0; i < titles.length; i += 5) {
    const batch = titles.slice(i, i + 5)
    await Promise.all(batch.map(t => sidebar(t).catch(() => failed.push(t))))
    if ((i + 5) % 100 === 0) console.log(`  sidebar ${Math.min(i + 5, titles.length)}/${titles.length}`)
}
// One sequential retry pass over the transient failures. Anything still failing
// aborts the fetch: a partial snapshot would silently drop domains.
for (const t of failed) await retry(() => sidebar(t), { attempts: 5, delayMs: 5000, label: t })
if (failed.length) console.log(`  retried ${failed.length} transient failures`)

// 4. Assemble, keyed by QID, with the page URL as the traceable evidence link.
const out = {}
for (const q of qids) {
    const t = titleOf[q]
    if (!t) continue
    out[q] = {
        title: t,
        url: "https://en.wikipedia.org/wiki/" + encodeURIComponent(t.replace(/ /g, "_")),
        sidebar: sidebarOf[t] || null,
        categories: [...new Set(catsOf[t] || [])].sort(),
    }
}
const written = save(OUT, canonicalJson(out), {
    source: "https://www.wikidata.org/w/api.php + https://en.wikipedia.org/w/api.php",
    query: `wikidata: action=wbgetentities props=sitelinks sitefilter=enwiki (QIDs from source.ttl)
        enwiki: action=query prop=categories clshow=!hidden redirects=1
        enwiki: action=parse prop=text section=0 redirects=1 (topic sidebar title)`,
    count: `${Object.keys(out).length} formulas with an English Wikipedia article`,
})
if (!written) process.exit(0)
const withSidebar = Object.values(out).filter(o => o.sidebar).length
const withAny = Object.values(out).filter(o => o.sidebar || o.categories.length).length
console.log(`✓ ${Object.keys(out).length} formulas → ${OUT}`)
console.log(`  ${withSidebar} have a topic sidebar, ${withAny} have a sidebar or categories`)
