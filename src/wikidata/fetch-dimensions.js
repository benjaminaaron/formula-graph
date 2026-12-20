// Fetch the ISQ dimension of every quantity the formulas' symbols stand for, so
// equations can be checked dimensionally (src/core/dimensions.js). Both sources
// record dimensions as TeX on the quantity's own item:
//   MathModDB quantity kinds (data/mathmoddb/quantities.json): the MaRDI portal's
//     ISQ dimension (P1212); where it has none, the Wikidata item the quantity
//     kind is linked to (P12) and that item's ISQ dimension (P4020).
//   Wikidata items (data/wikidata/quantities.json): ISQ dimension (P4020).
//   → data/wikidata/dimensions.json : { <quantity URI>: { tex, from } }
//
// Usage: npm run fetch:dimensions

import { readFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"
import { canonicalJson, save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const data = f => resolve(DIR, "../../data", f)
const OUT = data("wikidata/dimensions.json")
const PORTAL = "https://portal.mardi4nfdi.de/w/api.php"
const WIKIDATA = "https://www.wikidata.org/w/api.php"
const PORTAL_ENTITY = "https://portal.mardi4nfdi.de/entity/"
const WIKIDATA_ENTITY = "http://www.wikidata.org/entity/"
// Wikimedia asks automated clients for contact info in the User-Agent; the repo URL serves.
const UA = "formula-graph/0.1 (https://github.com/benjaminaaron/formula-graph)"

// Every quantity URI a symbol of either source stands for.
const uris = file => Object.values(JSON.parse(readFileSync(data(file), "utf8")))
    .flatMap(syms => Object.values(syms).map(q => q.qk))
const portalIds = [...new Set(uris("mathmoddb/quantities.json").filter(u => u.startsWith(PORTAL_ENTITY)).map(u => u.slice(PORTAL_ENTITY.length)))].sort()
const wikidataIds = [...new Set(uris("wikidata/quantities.json").filter(u => u.startsWith(WIKIDATA_ENTITY)).map(u => u.slice(WIKIDATA_ENTITY.length)))]

// Best-rank values of a property, like the query service's truthy wdt: values.
const best = (entity, prop) => {
    const claims = (entity.claims?.[prop] || []).filter(c => c.rank !== "deprecated")
    const rank = claims.some(c => c.rank === "preferred") ? "preferred" : "normal"
    return claims.filter(c => c.rank === rank).map(c => c.mainsnak.datavalue?.value).filter(v => v != null)
}

async function entities(api, ids) {
    const out = {}
    for (let i = 0; i < ids.length; i += 50) {
        const url = api + "?" + new URLSearchParams({ action: "wbgetentities", ids: ids.slice(i, i + 50).join("|"), props: "claims", format: "json" })
        const d = await retry(async () => {
            const res = await fetch(url, { headers: { "User-Agent": UA } })
            if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
            const json = await res.json()
            if (json.error) throw new Error(`${json.error.code}: ${json.error.info}`)
            return json
        }, { label: api })
        Object.assign(out, d.entities)
        await new Promise(r => setTimeout(r, 300))
    }
    return out
}

const out = {}
const portal = await entities(PORTAL, portalIds)
const viaWikidata = {} // portal id → Wikidata QID, for quantity kinds without a dimension of their own
for (const id of portalIds) {
    const e = portal[id]
    if (!e || e.missing != null) continue
    const tex = best(e, "P1212")[0]
    if (tex) out[PORTAL_ENTITY + id] = { tex, from: "MaRDI portal P1212" }
    else { const q = best(e, "P12")[0]; if (q) viaWikidata[id] = q }
}

const wd = await entities(WIKIDATA, [...new Set([...wikidataIds, ...Object.values(viaWikidata)])].sort((a, b) => +a.slice(1) - +b.slice(1)))
const dimOf = q => wd[q] && wd[q].missing == null ? best(wd[q], "P4020")[0] : undefined
for (const q of wikidataIds) { const tex = dimOf(q); if (tex) out[WIKIDATA_ENTITY + q] = { tex, from: "Wikidata P4020" } }
for (const [id, q] of Object.entries(viaWikidata)) { const tex = dimOf(q); if (tex) out[PORTAL_ENTITY + id] = { tex, from: `Wikidata P4020 of ${q} (via P12)` } }

const fromPortal = Object.keys(out).filter(u => u.startsWith(PORTAL_ENTITY)).length
const written = save(OUT, canonicalJson(out), {
    source: `${PORTAL} + ${WIKIDATA}`,
    query: "action=wbgetentities props=claims: MathModDB quantity kinds (quantities.json) → best-rank P1212, else P12 → Wikidata P4020; Wikidata symbol items (quantities.json) → best-rank P4020",
    count: `ISQ dimensions for ${fromPortal}/${portalIds.length} MathModDB quantity kinds and ${Object.keys(out).length - fromPortal}/${wikidataIds.length} Wikidata items`,
})
if (written) console.log(`✓ ISQ dimensions for ${fromPortal}/${portalIds.length} MathModDB quantity kinds, ${Object.keys(out).length - fromPortal}/${wikidataIds.length} Wikidata items → ${OUT}`)
