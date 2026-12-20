// Fetch every manually curated model from BioModels (https://www.biomodels.org/),
// the EBI repository of mathematical models of biological systems (CC0).
// Each model is an SBML file whose formulas are Content MathML: kinetic laws
// (the rate of each reaction), assignment rules (x = f), rate rules (dx/dt = f)
// and algebraic rules (0 = f), plus named function definitions (rate laws).
//
// Only what the pipeline needs is kept: the formulas, the symbols they use (with
// their names, SBO terms and identity annotations), and each SBML file's SHA-256,
// so the original download can be verified. Initial assignments, events and
// constraints are left out — they set up a simulation rather than state a law.
//
//   search (curated) → files listing → main SBML file → extract
//   → data/biomodels/source.json.gz : { <BIOMD id>: { name, file, sha256, symbols, functions, formulas } }
//     (gzipped: ~30 MB of JSON, 3 MB on disk)
//
// Downloads are cached in .cache/biomodels/ (gitignored), so changing what is
// extracted doesn't mean downloading a thousand models again; --refresh and
// --check bypass the cache and ask the server.
//
// Usage: npm run fetch:biomodels   (--refresh to re-download, --check to compare)
import { createHash } from "crypto"
import { gzipSync } from "zlib"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs"
import { DOMParser, XMLSerializer } from "@xmldom/xmldom"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { canonicalJson, save } from "../core/provenance.js"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const OUT = resolve(ROOT, "data/biomodels/source.json.gz")
const CACHE = resolve(ROOT, ".cache/biomodels")
const FRESH = process.argv.includes("--refresh") || process.argv.includes("--check")
const BASE = "https://www.biomodels.org"
const UA = "formula-graph/0.1 (https://github.com/benjaminaaron/formula-graph)"
const SEARCH = `${BASE}/search?query=curationstatus:%22Manually%20curated%22&sort=id-asc&format=json`

async function get(url, as = "json") {
    for (let attempt = 0; ; attempt++) {
        try {
            const res = await fetch(url, { headers: { "User-Agent": UA, Accept: as === "json" ? "application/json" : "*/*" }, signal: AbortSignal.timeout(180_000) })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            return as === "json" ? await res.json() : Buffer.from(await res.arrayBuffer())
        } catch (e) {
            if (attempt >= 4) throw new Error(`${e.message} for ${url}`)
            await new Promise(r => setTimeout(r, 3000 * (attempt + 1)))
        }
    }
}

// A cached GET: the cache file name is the URL path, made safe.
async function cached(url, as) {
    const f = resolve(CACHE, url.replace(BASE + "/", "").replace(/[^A-Za-z0-9._-]+/g, "_"))
    if (!FRESH && existsSync(f)) return as === "json" ? JSON.parse(readFileSync(f, "utf8")) : readFileSync(f)
    const body = await get(url, as)
    mkdirSync(CACHE, { recursive: true })
    writeFileSync(f, as === "json" ? JSON.stringify(body) : body)
    return body
}

// ── SBML extraction ─────────────────────────────────────────────────────────
const els = (node, tag) => [...node.getElementsByTagName(tag)]
const kids = node => [...(node?.childNodes || [])].filter(c => c.nodeType === 1)
const child = (node, tag) => kids(node).find(c => (c.localName || c.nodeName) === tag)
const attr = (node, a) => node.getAttribute(a) || undefined
const serializer = new XMLSerializer()
// The <math> element, minus whitespace and semantic annotations (often large).
const mathXml = node => {
    for (const a of [...els(node, "annotation"), ...els(node, "annotation-xml")]) a.parentNode.removeChild(a)
    return serializer.serializeToString(node).replace(/>\s+</g, "><").replace(/<ci>\s*(.*?)\s*<\/ci>/g, "<ci>$1</ci>")
}
// Identity annotations (bqbiol:is): e.g. a species *is* ChEBI:15422 (ATP).
const identities = node => els(node, "bqbiol:is").flatMap(is => els(is, "rdf:li").map(li => li.getAttribute("rdf:resource"))).filter(Boolean)

function extract(xml) {
    const doc = new DOMParser({ onError: () => {} }).parseFromString(xml, "text/xml")
    const model = els(doc, "model")[0]
    const symbols = {}, functions = {}, formulas = []
    const sym = (n, type, extra = {}) => {
        const id = attr(n, "id")
        if (id) symbols[id] = { type, name: attr(n, "name"), sbo: attr(n, "sboTerm"), ...extra }
    }
    // A compartment's size is a volume in 3-D (SBML Level 1–2's default), an area in 2-D.
    const level = Number(attr(els(doc, "sbml")[0], "level")) || undefined
    for (const c of els(model, "compartment")) sym(c, "compartment", { dims: attr(c, "spatialDimensions") ?? (level && level < 3 ? "3" : undefined) })
    for (const s of els(model, "species")) sym(s, "species", {
        substance: attr(s, "hasOnlySubstanceUnits") === "true" || undefined,
        is: identities(s).length ? identities(s) : undefined,
    })
    for (const p of els(child(model, "listOfParameters") || model, "parameter")) if (p.parentNode?.parentNode === model) sym(p, "parameter")
    for (const f of els(model, "functionDefinition")) {
        const math = child(f, "math")
        if (math) functions[attr(f, "id")] = { name: attr(f, "name"), math: mathXml(math) }
    }
    for (const r of els(model, "reaction")) {
        sym(r, "reaction")
        const law = child(r, "kineticLaw"), math = law && child(law, "math")
        if (!math) continue
        const locals = {}
        for (const p of [...els(law, "parameter"), ...els(law, "localParameter")])
            locals[attr(p, "id")] = { type: "parameter", name: attr(p, "name"), sbo: attr(p, "sboTerm") }
        formulas.push({ role: "kineticLaw", target: attr(r, "id"), sbo: attr(law, "sboTerm"), math: mathXml(math), locals: Object.keys(locals).length ? locals : undefined })
    }
    for (const role of ["assignmentRule", "rateRule", "algebraicRule"])
        for (const rule of els(model, role)) {
            const math = child(rule, "math")
            if (math) formulas.push({ role, target: attr(rule, "variable"), sbo: attr(rule, "sboTerm"), math: mathXml(math) })
        }
    return { name: attr(model, "name") || attr(model, "id"), symbols, functions, formulas }
}

// ── fetch ───────────────────────────────────────────────────────────────────
const ids = []
for (let offset = 0; ; offset += 100) {
    const page = await cached(`${SEARCH}&numResults=100&offset=${offset}`, "json") // ~1 min per page
    ids.push(...page.models.map(m => m.id))
    if (offset + 100 >= page.matches) break
}
ids.sort()
console.log(`${ids.length} curated models`)

const models = {}, failed = []
let next = 0
async function worker() {
    while (next < ids.length) {
        const id = ids[next++]
        try {
            const files = await cached(`${BASE}/model/files/${id}?format=json`, "json")
            const file = files.main?.[0]?.name
            if (!file) throw new Error("no main file")
            // A few curated entries are not SBML (e.g. a trained ONNX network): skip without downloading.
            if (!/\.(xml|sbml)$/i.test(file)) throw new Error(`main file ${file} is not SBML`)
            const bytes = await cached(`${BASE}/model/download/${id}?filename=${encodeURIComponent(file)}`, "bytes")
            const m = extract(bytes.toString("utf8"))
            models[id] = { ...m, file, sha256: createHash("sha256").update(bytes).digest("hex") }
        } catch (e) { failed.push(`${id}: ${e.message}`) }
        if ((next % 50) === 0) console.log(`  ${next}/${ids.length}`)
    }
}
await Promise.all(Array.from({ length: 6 }, worker)) // six requests at a time: the server answers slowly, not under load
if (failed.length) console.log(`  ${failed.length} models failed:\n    ${failed.join("\n    ")}`)

const n = Object.values(models).reduce((s, m) => s + m.formulas.length, 0)
const written = save(OUT, gzipSync(canonicalJson(models), { level: 9 }), {
    source: BASE,
    query: `search: curationstatus:"Manually curated" (sorted by id) → /model/files/<id> → /model/download/<id>?filename=<main SBML file>;
        kept: kineticLaw, assignmentRule, rateRule, algebraicRule math; functionDefinitions; compartment/species/parameter/reaction names, sboTerm, bqbiol:is`,
    count: `${n} formulas from ${Object.keys(models).length} curated models${failed.length ? ` (${failed.length} failed)` : ""}`,
})
if (written) console.log(`✓ ${n} formulas from ${Object.keys(models).length} models → ${OUT}`)
