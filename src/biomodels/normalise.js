// Normalise the BioModels formulas (Content MathML from SBML) into canonical ASTs.
//   data/biomodels/source.json.gz (+ sbo.json) → data/biomodels/normalised.jsonl
//
// Content MathML is already an operator tree, so it converts straight to MathJSON
// (no LaTeX parsing) and goes through the same normalise() as the other sources.
// Each SBML role becomes an equation:
//   kinetic law       v_R = f        (the rate of reaction R)
//   assignment rule   x = f
//   rate rule         dx/dt = f
//   algebraic rule    0 = f
// plus each named function definition (a rate law such as Henri–Michaelis–Menten),
// whose calls are inlined wherever a formula uses it.
//
// Symbol meanings are SBO quantity kinds, read off the SBML specification and the
// model's own annotations (see meaning() below).
import { existsSync, readFileSync, writeFileSync } from "fs"
import { gunzipSync } from "zlib"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { contentToMathJson, lambda } from "../core/content-mathml.js"
import { normalise } from "../core/normalise.js"
import { report } from "../core/mathml-pipeline.js"
import { latex } from "../core/mathjson-to-latex.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const IN = resolve(DIR, "../../data/biomodels/source.json.gz")
const SBO = resolve(DIR, "../../data/biomodels/sbo.json")
const OUT = resolve(DIR, "../../data/biomodels/normalised.jsonl")
const BASE = "https://www.biomodels.org/"

const models = JSON.parse(gunzipSync(readFileSync(IN)).toString("utf8"))
const sbo = existsSync(SBO) ? JSON.parse(readFileSync(SBO, "utf8")) : {}
const sboUri = t => `https://identifiers.org/${t}`

// What a symbol stands for, as a quantity KIND (an SBO term) — so the same kind of
// quantity in different models reads alike — plus, for a species, WHICH entity
// (its name and identity annotation). By the SBML specification a species symbol
// in math denotes its concentration (or its amount, with hasOnlySubstanceUnits),
// a compartment symbol its size (a volume in 3-D, an area in 2-D, a length in 1-D),
// and the time csymbol time; a parameter means what its SBO term says, if it has one.
const SIZE = { 3: "SBO:0000468", 2: "SBO:0000467", 1: "SBO:0000466" } // volume, area, length
const kind = (term, extra = {}) => ({ qk: sboUri(term), label: sbo[term] || term, ...extra })
function meaning(id, s) {
    if (id === "t") return kind("SBO:0000345") // time
    if (!s) return null
    if (s.type === "species") return kind(s.substance ? "SBO:0000361" : "SBO:0000196", { of: s.name || id, ...(s.is ? { is: s.is[0] } : {}) })
    if (s.type === "compartment") return SIZE[s.dims] ? kind(SIZE[s.dims], { of: s.name || id }) : null
    if (s.type === "reaction") return kind("SBO:0000612") // rate of reaction
    if (s.type === "parameter" && s.sbo && sbo[s.sbo]) return kind(s.sbo)
    return null
}

const records = []
const stats = { ok: 0, partial: 0, failed: 0 }
for (const [mid, m] of Object.entries(models)) {
    const url = BASE + mid
    // Inline function definitions in dependency order (a rate law may call another).
    const fns = {}
    for (let pass = 0; pass < 5; pass++)
        for (const [id, f] of Object.entries(m.functions)) {
            try { fns[id] = lambda(f.math, fns) } catch { /* reported below if used */ }
        }

    const items = [
        ...Object.entries(m.functions).map(([id, f]) => ({ role: "functionDefinition", target: id, fn: f })),
        ...m.formulas,
    ]
    items.forEach((f, i) => {
        const symbols = { ...m.symbols, ...(f.locals || {}) }
        const nameOf = id => symbols[id]?.name || id
        // Every model is an SBML (Systems Biology Markup Language) model: that is the field.
        // The model itself is named in the label, which makes each model one law family.
        const base = { id: `${mid}#${i}`, source: "biomodels", sourceItem: url, url, input: "content-mathml", original: f.math, field: "Systems biology", model: m.name, role: f.role }
        let label, lhs, rhs
        try {
            if (f.role === "functionDefinition") {
                label = `${m.name}: rate law ${f.fn.name || f.target}`
                rhs = fns[f.target]?.body ?? lambda(f.fn.math, fns).body
            } else {
                rhs = contentToMathJson(f.math, fns)
                if (f.role === "kineticLaw") {
                    lhs = `v_${f.target}`
                    label = `${m.name}: rate of ${nameOf(f.target)}`
                } else if (f.role === "assignmentRule") {
                    lhs = f.target
                    label = `${m.name}: ${nameOf(f.target)}`
                } else if (f.role === "rateRule") {
                    lhs = ["Derivative", f.target, "t"]
                    label = `${m.name}: rate of change of ${nameOf(f.target)}`
                } else {
                    lhs = 0
                    label = `${m.name}: algebraic rule`
                }
            }
        } catch (err) {
            stats.failed++
            records.push({ ...base, label: label || `${m.name}: ${f.role} ${f.target || ""}`.trim(), status: "failed", error: err.message })
            return
        }
        const mathjson = lhs === undefined ? rhs : ["Equal", lhs, rhs]
        const result = normalise(mathjson)
        stats[result.status] = (stats[result.status] || 0) + 1

        // Meanings of the symbols this formula uses (its left side included).
        const quantities = {}
        const walk = n => {
            if (n.kind === "op") return n.args.forEach(walk)
            if (n.kind !== "var") return
            const q = n.name === lhs && f.role === "kineticLaw" ? meaning(f.target, { type: "reaction" }) : meaning(n.name, symbols[n.name])
            if (q) quantities[n.name] = q
        }
        if (result.canonical) walk(result.canonical)

        records.push({
            ...base, label, latex: latex(mathjson), mathjson,
            status: result.status, type: result.type, skeleton: result.skeleton, shape: result.shape,
            structuralHash: result.structuralHash, varCount: result.varCount, canonical: result.canonical,
            ...(Object.keys(quantities).length ? { quantities } : {}),
        })
    })
}

writeFileSync(OUT, records.map(r => JSON.stringify(r)).join("\n") + "\n")
report("biomodels", stats, records.filter(r => r.status !== "ok"), records)
console.log(`\n✓ Wrote ${records.length} records from ${Object.keys(models).length} models to ${OUT}`)
