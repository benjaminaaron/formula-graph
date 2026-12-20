// Fetch the names of the Systems Biology Ontology (SBO) terms. SBML models tag
// their parameters and rate laws with SBO terms — SBO:0000027 is "Michaelis
// constant" — which gives BioModels symbols a traceable meaning.
//   → data/biomodels/sbo.json : { "SBO:0000027": "Michaelis constant", … }
//
// Usage: npm run fetch:sbo
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { canonicalJson, save } from "../core/provenance.js"

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/biomodels/sbo.json")
const URL = "https://raw.githubusercontent.com/EBI-BioModels/SBO/master/SBO_OBO.obo"
const UA = "formula-graph/0.1 (https://github.com/benjaminaaron/formula-graph)"

const res = await fetch(URL, { headers: { "User-Agent": UA } })
if (!res.ok) throw new Error(`HTTP ${res.status} for ${URL}`)
const names = {}
for (const term of (await res.text()).split(/\n\[Term\]\n/).slice(1)) {
    const id = /^id: (SBO:\d+)$/m.exec(term)?.[1], name = /^name: (.+)$/m.exec(term)?.[1]
    if (id && name) names[id] = name.trim()
}
if (save(OUT, canonicalJson(names), { source: URL, query: "OBO [Term] stanzas: id → name", count: `${Object.keys(names).length} SBO terms` }))
    console.log(`✓ ${Object.keys(names).length} SBO terms → ${OUT}`)
