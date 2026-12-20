// Normalise the fetched MathModDB formulas (P989) into canonical ASTs, and
// attach the symbol→quantity-kind semantics from fetch-quantities.js.
//   data/mathmoddb/source.ttl (+ quantities.json) → data/mathmoddb/normalised.jsonl

import { turtleToDataset } from "@foerderfunke/sem-ops-utils"
import { processFormulas, report } from "../core/mathml-pipeline.js"
import { existsSync, readFileSync, writeFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"

const DIR = dirname(fileURLToPath(import.meta.url))
const IN = resolve(DIR, "../../data/mathmoddb/source.ttl")
const OUT = resolve(DIR, "../../data/mathmoddb/normalised.jsonl")
const QUANT = resolve(DIR, "../../data/mathmoddb/quantities.json")
const FIELDS = resolve(DIR, "../../data/mathmoddb/fields.json")
const DIRECT = "https://portal.mardi4nfdi.de/prop/direct/"
const ENT = "https://portal.mardi4nfdi.de/entity/"

// MathModDB's research-problem labels are sometimes parameter-estimation task
// strings rather than a topic — "linear parameter estimation (uni uni reaction …
// - Dixon model - steady state assumption)" or "estimation of crop water use".
// Prefer a cleaner label: pull the "<name> model" out of an estimation string,
// else fall back to the (cleaner) model name.
const modelIn = s => {
    const m = /(?:^|[-(])\s*([A-Za-z][^-()]*?\bmodel)\b/i.exec(s || "")
    return m ? m[1].trim() : null
}
const cleanProblem = ({ problem, model }) => {
    if (/parameter estimation/i.test(problem)) return modelIn(problem) || modelIn(model) || problem
    if (/^estimation of /i.test(problem) && model && !/estimation/i.test(model)) return model
    return problem
}

const ds = turtleToDataset(readFileSync(IN, "utf8"))
const labels = {}
const formulas = []
for (const q of ds) {
    if (q.predicate.value.endsWith("rdf-schema#label")) labels[q.subject.value] = q.object.value
    if (q.predicate.value === DIRECT + "P989") formulas.push({ subject: q.subject.value, mathml: q.object.value })
}
for (const f of formulas) { f.id = f.subject.replace(ENT, ""); f.label = labels[f.subject] || "" }

const { records, stats, failures } = processFormulas(formulas, "mathmoddb")

// Attach quantity kinds (varName → {qk, label}) and the research field per formula, if fetched.
const quantities = existsSync(QUANT) ? JSON.parse(readFileSync(QUANT, "utf8")) : {}
const fields = existsSync(FIELDS) ? JSON.parse(readFileSync(FIELDS, "utf8")) : {}
for (const r of records) {
    if (r.sourceItem && quantities[r.sourceItem]) r.quantities = quantities[r.sourceItem]
    // The research field is the formula's field; the problem (or model) is its context.
    const f = r.sourceItem && fields[r.sourceItem]
    if (f?.field) { r.field = f.field; r.fieldUri = f.fieldUri }
    if (f) { r.problem = cleanProblem(f); if (f.problemUri) r.problemUri = f.problemUri }
}
writeFileSync(OUT, records.map(r => JSON.stringify(r)).join("\n") + "\n")
report("mathmoddb", stats, failures, records)
console.log(`\n✓ Wrote ${records.length} records to ${OUT}`)
