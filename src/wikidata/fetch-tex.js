// Fetch the ORIGINAL TeX of each Wikidata formula. Wikidata stores P2534 values as
// TeX, but the query service only exports the MathJax-rendered MathML. The MathML
// route parses better overall (MathJax smooths authoring variety such as
// {a \over b}, \hbox or \frac A{\sin\alpha}), yet the two routes fail on different
// formulas, so normalise:wikidata retries an item from its TeX when its MathML
// leaves a parse error.
//
//   QIDs from source.ttl ─(wbgetentities, claims)→ best-rank P2534 values
//   → data/wikidata/tex.json : { <QID>: [<TeX>, …] }
//
// Usage: npm run fetch:wikidata-tex

import { readFileSync, writeFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"
import { canonicalJson, save } from "../core/provenance.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const IN = resolve(DIR, "../../data/wikidata/source.ttl")
const OUT = resolve(DIR, "../../data/wikidata/tex.json")
const API = "https://www.wikidata.org/w/api.php"
// Wikimedia asks automated clients for contact info in the User-Agent; the repo URL serves.
const UA = "formula-graph/0.1 (https://github.com/benjaminaaron/formula-graph)"

const qids = [...new Set([...readFileSync(IN, "utf8").matchAll(/wd:(Q\d+)\s/g)].map(m => m[1]))]

async function get(params) {
    const url = API + "?" + new URLSearchParams({ ...params, format: "json" })
    for (let attempt = 0; ; attempt++) {
        const res = await fetch(url, { headers: { "User-Agent": UA } })
        if (res.ok) return res.json()
        if (attempt >= 4) throw new Error(`HTTP ${res.status} for ${url}`)
        await new Promise(r => setTimeout(r, 5000 * (attempt + 1))) // back off (429 = rate limited)
    }
}

const out = {}
for (let i = 0; i < qids.length; i += 50) {
    const d = await get({ action: "wbgetentities", ids: qids.slice(i, i + 50).join("|"), props: "claims" })
    for (const [q, e] of Object.entries(d.entities)) {
        // Best rank, like the query service's truthy wdt: values: preferred if any, else normal.
        const claims = e.claims?.P2534 || []
        const best = claims.some(c => c.rank === "preferred") ? "preferred" : "normal"
        const tex = claims.filter(c => c.rank === best).map(c => c.mainsnak.datavalue?.value).filter(Boolean)
        if (tex.length) out[q] = tex
    }
    await new Promise(r => setTimeout(r, 300))
}

const n = Object.values(out).reduce((s, t) => s + t.length, 0)
const written = save(OUT, canonicalJson(out), {
    source: API,
    query: "action=wbgetentities props=claims (QIDs from source.ttl); best-rank P2534 mainsnak values",
    count: `${n} TeX formulas for ${Object.keys(out).length} items`,
})
if (!written) process.exit(0)
console.log(`✓ ${n} TeX formulas for ${Object.keys(out).length}/${qids.length} items → ${OUT}`)
