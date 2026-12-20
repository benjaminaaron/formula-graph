// Fetch the displayed formulas of the English Wikipedia articles our Wikidata
// formulas link to (fetch:domains) — each article carries the law's main formula
// plus the derivations, special cases and related laws around it.
//
//   titles from data/wikidata/domains.json
//   ─(REST API, Parsoid HTML)→ each <math> with its original TeX (data-mw)
//   → data/wikipedia/source.json :
//       { <title>: { qid, revision, formulas: [{ tex, section }] } }
//
// A formula counts as displayed if it is set as a block (display="block") or is the
// sole content of an indented line (wikitext ":<math>…</math>"). Inline math is
// left out: in running text it is mostly a variable mention ("where R is …").
// Article text is CC BY-SA 4.0; each record keeps its article and revision.
//
// Usage: npm run fetch:wikipedia

import { readFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"
import { canonicalJson, save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const IN = resolve(DIR, "../../data/wikidata/domains.json")
const OUT = resolve(DIR, "../../data/wikipedia/source.json")
const API = "https://en.wikipedia.org/api/rest_v1/page/html/"
const UA = "formula-graph/0.1 (https://github.com/benjaminaaron/formula-graph)"

// HTML attribute escaping, decoded once (&amp; last, so "&amp;lt;" stays "&lt;").
const ENTITIES = { quot: '"', apos: "'", lt: "<", gt: ">", nbsp: "\u00a0" }
const unescape = s => s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(quot|apos|lt|gt|nbsp);/g, (_, e) => ENTITIES[e])
    .replace(/&amp;/g, "&")
const text = s => unescape(s.replace(/<[^>]+>/g, "")).trim()

// Displayed formulas of one Parsoid page, in reading order, with their section.
export function extract(html) {
    const headings = [...html.matchAll(/<h([2-4])[^>]*>([\s\S]*?)<\/h\1>/g)].map(m => ({ at: m.index, title: text(m[2]) }))
    const formulas = []
    for (const m of html.matchAll(/<(span|math|img)\b[^>]*typeof="mw:Extension\/math"[^>]*>/g)) {
        const tag = m[0]
        const dm = /data-mw='([^']*)'/.exec(tag) || /data-mw="([^"]*)"/.exec(tag)
        if (!dm) continue
        const mw = JSON.parse(unescape(dm[1]))
        const tex = mw.body?.extsrc?.trim()
        if (!tex) continue
        const block = mw.attrs?.display === "block"
        const indented = /<dd[^>]*>\s*$/.test(html.slice(Math.max(0, m.index - 120), m.index))
        if (!block && !indented) continue
        let section = ""
        for (const h of headings) if (h.at < m.index) section = h.title; else break
        formulas.push({ tex, ...(section ? { section } : {}) })
    }
    return formulas
}

async function page(path) {
    return retry(async () => {
        const res = await fetch(API + path + "?redirect=true", { headers: { "User-Agent": UA } })
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`)
        return { revision: Number(res.headers.get("content-revision-id")), html: await res.text() }
    }, { label: decodeURIComponent(path) })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const domains = JSON.parse(readFileSync(IN, "utf8"))
    const articles = new Map() // title → { qid, path } (first QID by sorted id if several link one article)
    for (const [qid, d] of Object.entries(domains).sort(([a], [b]) => a < b ? -1 : 1)) {
        if (d.url && !articles.has(d.title)) articles.set(d.title, { qid, path: d.url.split("/wiki/")[1] })
    }

    const out = {}, queue = [...articles], failed = []
    let done = 0
    // Two workers, a short pause between requests: polite to Wikimedia's REST API.
    await Promise.all([0, 1].map(async () => {
        for (let next; (next = queue.shift());) {
            const [title, { qid, path }] = next
            try {
                const { revision, html } = await page(path)
                const formulas = extract(html)
                if (formulas.length) out[title] = { qid, revision, formulas }
            } catch { failed.push(next) }
            if (++done % 100 === 0) console.log(`  ${done}/${articles.size} articles`)
            await new Promise(r => setTimeout(r, 200))
        }
    }))
    // One slow sequential pass over the rate-limited stragglers; a snapshot missing
    // articles would differ from run to run, so anything still failing aborts.
    if (failed.length) console.log(`  retrying ${failed.length} rate-limited articles slowly`)
    for (const [title, { qid, path }] of failed) {
        await new Promise(r => setTimeout(r, 3000))
        const { revision, html } = await retry(() => page(path), { attempts: 5, delayMs: 10000, label: title })
        const formulas = extract(html)
        if (formulas.length) out[title] = { qid, revision, formulas }
    }

    const n = Object.values(out).reduce((s, a) => s + a.formulas.length, 0)
    const written = save(OUT, canonicalJson(out), {
        source: API,
        query: "Parsoid HTML of the English Wikipedia articles in data/wikidata/domains.json; display=block or indented <math>, TeX from data-mw",
        count: `${n} displayed formulas from ${Object.keys(out).length} articles`,
    })
    if (written) console.log(`✓ ${n} displayed formulas from ${Object.keys(out).length}/${articles.size} articles → ${OUT}`)
}
