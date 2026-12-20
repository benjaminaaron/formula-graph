// Fetch the displayed equations of a reproducible sample of openly licensed arXiv
// papers, from arXiv's HTML versions (LaTeXML), where each formula keeps its TeX.
//
//   OAI-PMH, one category at a time, records with a datestamp in WINDOW
//   → papers whose PRIMARY category it is and whose licence lets us redistribute
//     what we extract under CC BY-SA 4.0 (CC BY 4.0, CC BY-SA 4.0, CC0)
//   → the first PER_CATEGORY of them by arXiv id that have an HTML version
//   → each displayed equation (a row of an align group joined from its cells)
//   → data/arxiv/source.json :
//       { <arXiv id>: { title, category, field, license, version, formulas: [{ tex, anchor }] } }
//
// arXiv asks automated clients for at most one request every three seconds; we
// keep to that for every request. Category names are OAI's own set names.
// Usage: npm run fetch:arxiv   (--check compares with the recorded snapshot;
//        --add fetches only the categories the snapshot lacks and keeps the rest as recorded)
import { existsSync, readFileSync } from "fs"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { canonicalJson, save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/arxiv/source.json")
const OAI = "https://oaipmh.arxiv.org/oai"
const UA = "formula-graph/0.1 (https://github.com/benjaminaaron/formula-graph)"
const WINDOW = { from: "2025-04-01", until: "2025-06-30" }
const PER_CATEGORY = 12
// Fields comparable to the other sources' models: physics, chemistry, biology,
// engineering and economics; and the two where algorithms are written as formulas,
// data structures and algorithms (running-time recurrences and closed forms) and
// numerical analysis (iterations, quadrature and error bounds).
const CATEGORIES = [
    "physics:physics:class-ph", "physics:physics:flu-dyn", "physics:cond-mat:stat-mech", "physics:physics:chem-ph",
    "q-bio:q-bio:PE", "q-bio:q-bio:MN", "eess:eess:SY", "econ:econ:TH", "q-fin:q-fin:MF",
    "cs:cs:DS", "math:math:NA",
]
const ADD = process.argv.includes("--add")
const LICENSES = new Map([
    ["http://creativecommons.org/licenses/by/4.0/", "CC BY 4.0"],
    ["http://creativecommons.org/licenses/by-sa/4.0/", "CC BY-SA 4.0"],
    ["http://creativecommons.org/publicdomain/zero/1.0/", "CC0 1.0"],
])

let last = 0
async function get(url) {
    const wait = last + 3000 - Date.now()
    if (wait > 0) await new Promise(r => setTimeout(r, wait))
    last = Date.now()
    const res = await fetch(url, { headers: { "User-Agent": UA }, redirect: "follow" })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
    return res.text()
}
const getRetry = url => retry(() => get(url), { label: url, delayMs: 10000 })
const unescape = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
const tag = (xml, t) => (new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(xml)?.[1] ?? "").trim()

// Displayed equations of one LaTeXML page. A single equation is one <math
// display="block">; an align group has a row per line and a cell per column, each
// cell its own <math>, so a row's TeX is its cells' joined. A multi-row group is
// kept together as an aligned environment for the pipeline to split.
export function extract(html) {
    const formulas = []
    for (const t of html.matchAll(/<table[^>]*class="ltx_equation(?:group)?[^"]*"[^>]*>([\s\S]*?)<\/table>/g)) {
        const anchor = /id="([^"]+)"/.exec(t[0])?.[1] ?? null
        const rows = [...t[1].matchAll(/<tr[^>]*class="[^"]*ltx_eqn_row[^"]*"[^>]*>([\s\S]*?)<\/tr>/g)].map(r =>
            [...r[1].matchAll(/<math[^>]*alttext="([^"]*)"/g)].map(m => unescape(m[1]).replace(/\\displaystyle\s*/g, "").trim()).join(" ").trim()
        ).filter(Boolean)
        if (!rows.length) continue
        formulas.push({ tex: rows.length > 1 ? `\\begin{aligned}${rows.join(" \\\\ ")}\\end{aligned}` : rows[0], anchor })
    }
    return formulas
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const sets = await getRetry(`${OAI}?verb=ListSets`)
    const setName = Object.fromEntries([...sets.matchAll(/<setSpec>([^<]*)<\/setSpec>\s*<setName>([^<]*)<\/setName>/g)].map(m => [m[1], unescape(m[2])]))

    const out = ADD && existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {}
    const recorded = new Set(Object.values(out).map(p => p.category))
    for (const set of CATEGORIES) {
        const [, archive, sub] = set.split(":")
        const code = `${archive}.${sub}` // physics:cond-mat:stat-mech → cond-mat.stat-mech
        if (recorded.has(code)) { console.log(`  ${code}: kept as recorded`); continue }
        const papers = []
        let url = `${OAI}?verb=ListRecords&metadataPrefix=arXiv&set=${set}&from=${WINDOW.from}&until=${WINDOW.until}`
        while (url) {
            const xml = await getRetry(url)
            for (const rec of xml.matchAll(/<record>([\s\S]*?)<\/record>/g)) {
                const r = rec[1], license = LICENSES.get(tag(r, "license"))
                const primary = tag(r, "categories").split(/\s+/)[0]
                if (license && primary === code) papers.push({ id: tag(r, "id"), title: unescape(tag(r, "title")).replace(/\s+/g, " "), license })
            }
            const token = /<resumptionToken[^>]*>([^<]+)<\/resumptionToken>/.exec(xml)?.[1]
            url = token ? `${OAI}?verb=ListRecords&resumptionToken=${encodeURIComponent(token)}` : null
        }
        papers.sort((a, b) => a.id < b.id ? -1 : 1)
        let kept = 0
        for (const p of papers) {
            if (kept === PER_CATEGORY) break
            const html = await getRetry(`https://arxiv.org/html/${p.id}`)
            if (!html) continue // no HTML version (LaTeXML could not convert the source)
            const version = new RegExp(`/abs/(${p.id.replace(".", "\\.")}v\\d+)`).exec(html)?.[1] ?? p.id
            const formulas = extract(html)
            if (!formulas.length) continue
            out[p.id] = { title: p.title, category: code, field: setName[set] || code, license: p.license, version, formulas }
            kept++
        }
        console.log(`  ${code}: ${kept} papers (of ${papers.length} openly licensed with this primary category)`)
    }

    const n = Object.values(out).reduce((s, p) => s + p.formulas.length, 0)
    const written = save(OUT, canonicalJson(out), {
        source: "https://arxiv.org (OAI-PMH + HTML)",
        query: `OAI ListRecords datestamp ${WINDOW.from}..${WINDOW.until}, sets ${CATEGORIES.join(", ")}; primary category; CC BY / BY-SA / CC0; first ${PER_CATEGORY} per category by id with an HTML version; display equations (alttext)${ADD ? `; categories already in the snapshot kept as recorded (--add), each paper pinned to its version` : ""}`,
        count: `${n} displayed equations from ${Object.keys(out).length} papers`,
    })
    if (written) console.log(`✓ ${n} displayed equations from ${Object.keys(out).length} papers → ${OUT}`)
}
