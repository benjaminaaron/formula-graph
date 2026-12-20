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
import { LETTER, computeMotifs, persistable, render, renderWith, sanitize, parse, shapeLatex, stableId, treeLatex } from "./motifs-lib.js"
import { MIN_DISCIPLINES, MIN_FIELDS, MIN_OPS, QUANTITY_FACTOR, SCORE, SPREAD, assess, descriptionLength, fieldOf, isArtifact, isCondition, pickOccurrences, rankFindings } from "./findings.js"
import { FG, FGD } from "./ast-to-rdf.js"
import { latex } from "./mathjson-to-latex.js"
import { readFileSync, writeFileSync } from "fs"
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
        coverage: fmNodes ? Math.min(100, Math.round((o.span ?? motifNodes) / fmNodes * 100)) : null,
        // The slot a repeated expression fills, and the expression: b = P(t) + Q(t).
        via: o.via ? { slot: LETTER(o.via.slot), latex: treeLatex(o.via.expr) } : null,
    }
}

// Each shape is also scored as an analogy, one form carrying different dynamics in
// different disciplines (findings.js), for both the Analogies and Findings pages.
const json = f => JSON.parse(readFileSync(resolve(DIR, "../../data", f), "utf8"))
const disciplines = json("wikidata/disciplines.json"), dimensions = json("wikidata/dimensions.json")
const length = descriptionLength(recs)
const context = { disciplines, dimensions, bits: length.bits }
const round = x => Math.round(x * 100) / 100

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

    const assessed = isArtifact(d.key) || isCondition(d.key) ? null : assess(d, context)
    analogies.push({
        shape: render(d.key),
        skeleton: d.key,
        latex: shapeLatex(d.key),
        // As an analogy: different dynamics in different disciplines (findings.js).
        score: assessed ? round(assessed.score) : 0,
        bits: round(assessed?.bits ?? length.bits(d.key)),
        disciplineCount: assessed?.groups.length ?? 0,
        disciplines: assessed?.groups.map(g => g.name).sort((a, b) => a.localeCompare(b, "en")) ?? [],
        quantities: assessed?.quantities?.verdict ?? null,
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
// Default order: the analogy score; other orders are applied in the webapp.
analogies.sort((a, b) => b.score - a.score || b.quantityDiversity - a.quantityDiversity || b.entryCount - a.entryCount)
writeFileSync(resolve(DIR, "../../data/analogies.json"), JSON.stringify(analogies, null, 1))
console.log(`✓ ${analogies.length} cross-field analogies → data/analogies.json`)

// Findings for the webapp: shapes ranked as analogies, one equation form in
// different disciplines (see findings.js), and by the first ranking, length ×
// spread across fields. Both top lists are written, so the page can sort either
// way. Unlike an analogy card, a finding needs no symbol meanings, so the
// sources that record none (Wikipedia, arXiv) count in full.
const FINDINGS = 100
const byScore = rankFindings(motifs, context, "score"), bySpread = rankFindings(motifs, context, "spread")
const rankIn = list => new Map(list.map((c, i) => [c.d.key, i + 1]))
const scoreRank = rankIn(byScore), spreadRank = rankIn(bySpread)
// A shape in both lists is shown as ranked by score (with the pair that ranking gave it).
const chosen = [...new Map([...bySpread.slice(0, FINDINGS), ...byScore.slice(0, FINDINGS)].map(c => [c.d.key, c])).values()]
const occurrenceOf = (o, c) => ({ ...enrich(o, c.d.key, skelNodes(parse(c.d.key))), field: fieldOf(o.rec) })
const findings = chosen.map(c => ({
    id: stableId(c.d.key),
    rank: scoreRank.get(c.d.key) ?? null,
    spreadRank: spreadRank.get(c.d.key) ?? null,
    shape: render(c.d.key),
    latex: shapeLatex(c.d.key),
    skeleton: c.d.key,
    score: round(c.score),
    spread: round(c.spread),
    bits: round(c.bits),
    opCount: c.d.ops,
    fieldCount: c.fields.size,
    disciplineCount: c.groups.length,
    lawCount: c.laws.size,
    coverage: round(c.coverage),
    quantities: c.quantities?.verdict ?? null,
    sources: [...c.d.sources].sort(),
    disciplines: c.groups
        .map(g => ({ name: g.name, divisions: [...g.divisions].sort(), fields: g.fields.map(f => ({ name: f.name, laws: f.laws.size })).sort((a, b) => b.laws - a.laws || a.name.localeCompare(b.name, "en")) }))
        .sort((a, b) => b.fields.reduce((s, f) => s + f.laws, 0) - a.fields.reduce((s, f) => s + f.laws, 0) || a.name.localeCompare(b.name, "en")),
    mathematics: c.math.map(f => ({ name: f.name, laws: f.laws.size })),
    unplaced: c.unplaced.map(f => ({ name: f.name, laws: f.laws.size })),
    fields: [...c.fields.values()]
        .sort((a, b) => b.laws.size - a.laws.size || a.name.localeCompare(b.name, "en"))
        .map(f => ({ name: f.name, laws: f.laws.size })),
    // The two equations that make the case, and their symbols compared role by role.
    pair: c.pair.map(o => `${o.source}:${o.id}`),
    roles: c.quantities ? {
        a: `${c.quantities.pair[0].source}:${c.quantities.pair[0].id}`, b: `${c.quantities.pair[1].source}:${c.quantities.pair[1].id}`,
        slots: c.quantities.slots,
    } : null,
    occurrences: pickOccurrences(c).map(o => occurrenceOf(o, c)),
})).sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.spreadRank - b.spreadRank)
// The comparison view (webapp compare.html): each equation of a finding as read,
// the occurrence of the shape in full colour, each slot in its own colour (the
// same in every equation), the rest of the equation grey; and what fills each
// slot. Written apart from findings.json, which the Findings page loads whole.
const PALETTE = ["#d1495b", "#2e86ab", "#3c9d5d", "#e08e0b", "#7b5ea7", "#c2185b", "#00838f", "#8d6e63", "#5c6bc0", "#689f38"]
const GREY = "#9ca3af"
const colour = i => PALETTE[i % PALETTE.length]
const tree = n => n.kind === "op" ? [n.op, ...n.args.map(tree)] : n.kind === "num" ? n.value : n.name
const text = n => n.kind === "op" ? `(${n.op} ${n.args.map(text).join(" ")})` : `${n.kind}:${n.value ?? n.name}`
function markedLatex(o) {
    const root = o.root || o.rec?.canonical
    if (!root || !o.at) return null
    const path = new Set()
    const find = n => (n === o.at || (n.kind === "op" && n.args.some(find))) && path.add(n)
    if (!find(root)) return null
    const slot = new Map(o.leaves.map((name, i) => [name, i]))
    const via = o.via && text(o.via.expr)
    const inside = n => via && n.kind === "op" && text(n) === via ? ["Color", colour(o.via.slot), tree(n)]
        : n.kind === "var" && slot.has(n.name) ? ["Color", colour(slot.get(n.name)), n.name]
            : n.kind === "op" ? [n.op, ...n.args.map(inside)] : tree(n)
    const outside = n => n === o.at ? inside(n) : path.has(n) ? [n.op, ...n.args.map(outside)] : ["Color", GREY, tree(n)]
    return latex(outside(root))
}
const slotsOf = o => o.leaves.map((name, i) => {
    if (o.via?.slot === i) return { hole: treeLatex(o.via.expr) }
    const q = o.rec?.quantities?.[name]
    return { sym: name, label: q?.label ? (q.of ? `${q.label} (${q.of})` : q.label) : null, qk: q?.qk ?? null }
})
const colouredShape = key => {
    const mj = n => n.op != null ? [n.op, ...n.args.map(mj)] : /^\?\d+$/.test(n.atom) ? ["Color", colour(+n.atom.slice(1)), LETTER(+n.atom.slice(1))] : /^-?\d/.test(n.atom) ? Number(n.atom) : n.atom
    return latex(mj(parse(key)))
}
const compare = { palette: PALETTE, grey: GREY, findings: {} }
for (const c of chosen) compare.findings[stableId(c.d.key)] = {
    shape: colouredShape(c.d.key),
    occurrences: Object.fromEntries(pickOccurrences(c).map(o => [`${o.source}:${o.id}`, { marked: markedLatex(o), slots: slotsOf(o) }])),
}
writeFileSync(resolve(DIR, "../../data/compare.json"), JSON.stringify(compare))

writeFileSync(resolve(DIR, "../../data/findings.json"), JSON.stringify({
    score: SCORE,
    spread: SPREAD,
    rules: {
        minOperators: MIN_OPS, minFields: MIN_FIELDS, minDisciplines: MIN_DISCIPLINES, quantityFactor: QUANTITY_FACTOR,
        fields: "as each source states them: MathModDB research field, Wikipedia topic sidebar (Wikipedia and Wikidata formulas) or the Wikipedia category an article was taken from, arXiv category, BioModels; Math Stack Exchange is a venue, not a field",
        disciplines: "the Dewey Decimal division of each field's Wikidata item (data/wikidata/disciplines.json); overlapping divisions are one discipline; mathematics (51) and fields without a division are not counted",
        bits: length.common,
        candidates: byScore.length,
        spreadCandidates: bySpread.length,
    },
    disciplines: disciplines.divisions,
    findings,
}, null, 1))
console.log(`✓ ${findings.length} findings (${byScore.length} ranked as analogies, ${bySpread.length} by spread) → data/findings.json  (top: ${findings.slice(0, 3).map(f => f.shape).join(" · ")})`)
