// Persist shared structural motifs as first-class nodes in the graph, so the
// cross-domain analogies the CLI report surfaces become QUERYABLE in the unified
// store instead of living only in a script's output.
//
//   fgd:motif-<hash>  a fg:Motif ;
//       rdfs:label "a = b / c" ;          # readable form
//       fg:skeleton "(Equal ?0 (Divide ?1 ?2))" ;
//       fg:opCount 2 ; fg:lawCount 26 ;   # reach across DISTINCT laws
//       fg:occursIn fgd:mathmoddb-Q…, fgd:wikidata-Q… .
//
// With the variables already carrying fg:quantityKind, a motif + its formulas is
// a dimensional analogy in one join: same shape, the quantities each slot means.
//   node src/core/build-motifs.js  →  data/motifs.ttl

import { newStore, storeToTurtle, getRdf } from "@foerderfunke/sem-ops-utils"
import { computeMotifs, persistable, render, renderWith, sanitize, parse, shapeLatex } from "./motifs-lib.js"
import { MIN_FIELDS, MIN_OPS, SCORE, fieldOf, pickOccurrences, rankFindings } from "./findings.js"
import { FG, FGD } from "./ast-to-rdf.js"
import { writeFileSync } from "fs"
import { SITE_SOURCES, loadRecords, webUrl as recordUrl } from "./sources.js"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"

const DIR = dirname(fileURLToPath(import.meta.url))
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
const RDFS = "http://www.w3.org/2000/01/rdf-schema#"
const XSD = "http://www.w3.org/2001/XMLSchema#"

const recs = loadRecords()

// Keep motifs that bridge ≥2 distinct laws and are real shapes (not glue/notation).
const persisted = records => computeMotifs(records).filter(d => d.families >= 2 && persistable(d))
    .sort((a, b) => b.families - a.families || b.ops - a.ops)
const motifs = persisted(recs)

const rdf = getRdf()
const nn = uri => rdf.namedNode(uri)
const str = s => rdf.literal(String(s))
const int = n => rdf.literal(String(n), nn(XSD + "integer"))

// The motif layer as Turtle. Written twice: over every source (motifs.ttl, for the
// full graph) and over the curated sources the web app loads (motifs-site.ttl), so
// each graph's lawCount and fg:occursIn agree with the formulas it contains.
async function writeLayer(list, file) {
    const store = newStore()
    const add = (s, p, o) => store.addQuad(rdf.quad(nn(s), nn(p), o))
    for (const d of list) {
        const M = FGD + "motif-" + d.id
        add(M, RDF + "type", nn(FG + "Motif"))
        add(M, RDFS + "label", str(render(d.key)))
        add(M, FG + "skeleton", str(d.key))
        add(M, FG + "opCount", int(d.ops))
        add(M, FG + "lawCount", int(d.families))
        const forms = new Set(d.occ.map(o => FGD + o.source + "-" + sanitize(o.id)))
        for (const f of forms) add(M, FG + "occursIn", nn(f))
    }
    writeFileSync(resolve(DIR, "../../data", file), await storeToTurtle(store, { fg: FG, fgd: FGD }))
    return store.size
}
console.log(`✓ ${motifs.length} shared motifs → data/motifs.ttl (${await writeLayer(motifs, "motifs.ttl")} triples)`)
const site = persisted(recs.filter(r => SITE_SOURCES.includes(r.source)))
console.log(`  ${site.length} among the site's sources (${SITE_SOURCES.join(", ")}) → data/motifs-site.ttl (${await writeLayer(site, "motifs-site.ttl")} triples)`)
console.log(`  top reach: ${motifs.slice(0, 3).map(d => `${render(d.key)} (${d.families})`).join(", ")}`)

// Cross-field analogies for the webapp: a shape whose slots are filled by
// genuinely DIFFERENT quantities in different named equations. Every occurrence
// carries the ACTUAL equation — its LaTeX (rendered in the browser) and a legend
// explaining each symbol (from the quantity kinds). The shared structure is drawn
// once per shape from its skeleton, not per equation. Fillings are deduped by
// their dimensional signature so we list distinct physics, not variants.
// Human-facing page of an occurrence (see sources.js).
const webUrl = o => recordUrl(o.rec || o)

// AST node counts (operators + operands) — coverage = how much of the whole
// equation the matched subtree spans. The matched subtree is shape-congruent to
// the motif skeleton, so its node count is a property of the motif; the formula's
// is counted from its canonical tree. Whole-formula matches come out at 100%.
const nodeCount = n => 1 + (n.kind === "op" ? n.args.reduce((s, c) => s + nodeCount(c), 0) : 0)
const skelNodes = node => 1 + (node.args ? node.args.reduce((s, c) => s + skelNodes(c), 0) : 0)

// Ordered distinct leaf symbols of a formula, each with its quantity kind if known.
const legendOf = rec => {
    const q = rec.quantities || {}, seen = new Set(), out = []
    const walk = n => {
        if (n.kind === "op") return n.args.forEach(walk)
        if (n.kind !== "var" && n.kind !== "const") return
        if (seen.has(n.name)) return
        seen.add(n.name)
        // A kind that names its entity (BioModels: concentration of ATP) says which.
        if (q[n.name]?.label) out.push({ sym: n.name, label: q[n.name].of ? `${q[n.name].label} (${q[n.name].of})` : q[n.name].label })
    }
    walk(rec.canonical)
    return out
}
// Enrich a single occurrence into a self-contained, renderable entry.
const enrich = (o, motifKey, motifNodes) => {
    const rec = o.rec // the exact record this occurrence came from (not an id lookup)
    const fmNodes = rec?.canonical ? nodeCount(rec.canonical) : null
    return {
        formula: o.label, source: o.source, id: o.id, field: o.field, url: webUrl(o),
        latex: rec?.latex || o.latex || null,
        signature: o.sig?.every(Boolean) ? renderWith(motifKey, o.sig) : null,
        variables: rec ? legendOf(rec) : [],
        // Wikipedia-sourced domain (Wikidata equations): { primary, tags, url }.
        domain: rec?.domain || null,
        // Percent of the whole equation this shape spans (100% = it IS the equation).
        coverage: fmNodes ? Math.round(motifNodes / fmNodes * 100) : null,
    }
}

const analogies = []
for (const d of motifs) {
    // Fillings whose every slot has a known meaning (MathModDB or Wikidata),
    // deduped by DIMENSIONAL signature: for a result form (a = …) the left slot is
    // just the named result, so "X = rate/rate" for many enzyme variants collapses
    // to one; genuinely different right-hand physics stays. MathModDB comes first
    // in d.occ, so on a tie its (richer) record is the one kept.
    const bySig = new Map()
    for (const o of d.occ) {
        if (!o.sig.length || !o.sig.every(Boolean)) continue
        // …as a multiset: interchangeable slots (the factors of S·V·k) can take
        // their quantities in either order, which must not count as different physics.
        const dimKey = [...(d.info.top === "Equal" ? o.sig.slice(1) : o.sig)].sort().join(" · ")
        if (!bySig.has(dimKey)) bySig.set(dimKey, o)
    }
    if (bySig.size < 2) continue // needs ≥2 distinct physics to be an analogy
    // …from different fields: fillings that all sit in one known field (the isotherms
    // of wastewater treatment, the mass-action variants of systems biology) restate
    // one theory, not an analogy across fields. An unknown field gets the benefit of the doubt.
    const fieldsOf = [...bySig.values()].map(o => o.field || o.rec?.domain?.primary || null)
    if (!fieldsOf.includes(null) && new Set(fieldsOf).size === 1) continue

    // Equations without full symbol meanings can't be deduped by signature —
    // keep them by name; each still renders its real equation.
    const named = new Set([...bySig.values()].map(o => o.label)), wd = []
    for (const o of d.occ) {
        if (named.has(o.label) || o.sig.every(Boolean)) continue
        named.add(o.label)
        wd.push(o)
    }

    // One flat, deduped list of the actual equations behind this shape. Its length
    // IS the headline count, so what the card says matches what it lists.
    const motifNodes = skelNodes(parse(d.key))
    // The curated sources come first; any other source adds at most 4 fillings, so
    // 40k BioModels rate laws can't crowd one shape with near-identical variants.
    const perSource = {}
    const capped = o => SITE_SOURCES.includes(o.source) || (perSource[o.source] = (perSource[o.source] || 0) + 1) <= 4
    const shown = [...bySig.values()].filter(capped).slice(0, 12)
    const occurrences = [...shown, ...wd.filter(capped).slice(0, 8)].map(o => enrich(o, d.key, motifNodes))
    // Per-shape average coverage: low = this shape tends to be a small fragment of
    // much larger equations; 100 = it tends to be the whole equation.
    const covs = occurrences.map(o => o.coverage).filter(c => c != null)
    const avgCoverage = covs.length ? Math.round(covs.reduce((s, c) => s + c, 0) / covs.length) : 100

    // Distinct quantity kinds across all fillings = how much different physics this
    // one shape stands in for. High when a shape spans real fields (a=b/c: permittivity,
    // viscosity, momentum, stress…); low when one field restates it (enzyme kinetics
    // reuses the same few quantities), which structural size alone can't tell apart.
    const quantityDiversity = new Set(
        d.occ.filter(o => o.sig.every(Boolean)).flatMap(o => o.sig)
    ).size

    analogies.push({
        shape: render(d.key),
        skeleton: d.key,
        opCount: d.ops,                                            // structural size
        entryCount: bySig.size,                                    // distinct physics fillings
        quantityDiversity,                                         // distinct quantities across fillings
        avgCoverage,                                               // mean % of the equation the shape spans
        totalEquations: new Set(d.occ.map(o => o.source + ":" + o.id)).size, // every distinct equation, restatements included
        fieldCount: new Set(d.occ.map(o => o.field).filter(Boolean)).size,  // distinct domains
        fields: [...new Set(d.occ.map(o => o.field).filter(Boolean))].slice(0, 20),
        occurrences,
    })
}
// Default order: "most interesting" = the shape standing in for the widest range
// of different physics. Other orders are applied in the webapp.
analogies.sort((a, b) => b.quantityDiversity - a.quantityDiversity || b.entryCount - a.entryCount)
writeFileSync(resolve(DIR, "../../data/analogies.json"), JSON.stringify(analogies, null, 1))
console.log(`✓ ${analogies.length} cross-field analogies → data/analogies.json`)

// Findings for the webapp: the longest shapes shared across the most fields,
// ranked (see findings.js). Unlike an analogy, a finding needs no symbol
// meanings, so the sources that record none (Wikipedia, arXiv) count in full.
const FINDINGS = 100
const ranked = rankFindings(motifs)
const findings = ranked.slice(0, FINDINGS).map((c, i) => ({
    rank: i + 1,
    shape: render(c.d.key),
    latex: shapeLatex(c.d.key),
    skeleton: c.d.key,
    score: Math.round(c.score * 100) / 100,
    opCount: c.d.ops,
    fieldCount: c.fields.size,
    lawCount: c.laws.size,
    sources: [...c.d.sources].sort(),
    fields: [...c.fields.values()]
        .sort((a, b) => b.laws.size - a.laws.size || a.name.localeCompare(b.name, "en"))
        .map(f => ({ name: f.name, laws: f.laws.size })),
    occurrences: pickOccurrences(c).map(o => ({ ...enrich(o, c.d.key, skelNodes(parse(c.d.key))), field: fieldOf(o.rec) })),
}))
writeFileSync(resolve(DIR, "../../data/findings.json"), JSON.stringify({
    score: SCORE,
    rules: {
        minOperators: MIN_OPS, minFields: MIN_FIELDS,
        fields: "as each source states them: MathModDB research field, Wikipedia topic sidebar (Wikipedia and Wikidata formulas), arXiv category, BioModels; Math Stack Exchange is a venue, not a field",
        candidates: ranked.length,
    },
    findings,
}, null, 1))
console.log(`✓ ${findings.length} findings of ${ranked.length} ranked → data/findings.json  (top: ${findings.slice(0, 3).map(f => f.shape).join(" · ")})`)
