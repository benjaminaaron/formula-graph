// Findings: the shared shapes most worth a look, ranked as analogies, one
// equation form carrying different dynamics in different disciplines.
//
// Recurring across fields is not enough on its own. A model reused where its
// mechanism recurs (Hill binding in enzyme kinetics and in systems biology) is
// one dynamic in two fields; an identity (tanh written out) recurs wherever it
// is used; a short generic form (a = b·c + d·e) recurs because it says little.
// So:
//
//   score = bits × log2(1 + disciplines) × (½ + ½·coverage) × quantities
//
// bits: how much the shape says, its description length given the whole corpus:
//   each operator, new variable, repeated variable and constant costs −log2 of
//   its share of all formula tokens. + and × are everywhere and cost little;
//   powers, exponentials, literal constants and a variable used again (the same
//   quantity in two places) cost more. A function of plain variables, x(t), costs
//   what x costs: its arguments say what x depends on, not what it does, so
//   y(t) = c(t) + i(t) says no more than y = c + i.
// disciplines: in how many disciplines the shape occurs, outside mathematics.
//   A field is what the source itself states (MathModDB's research field, the
//   English Wikipedia topic sidebar or the category an article was taken from,
//   the arXiv category, systems biology for BioModels); its discipline is the Dewey Decimal division of the field's
//   Wikidata item (data/wikidata/disciplines.json): enzyme kinetics and systems
//   biology are both 57, life sciences. Fields whose divisions overlap count as
//   one discipline. Mathematics (51) is where a form is studied rather than a
//   dynamic it models, and a field without a division cannot be placed: both are
//   shown but not counted. A shape needs two disciplines.
// coverage: how much of both equations the shape is, for the pair of
//   occurrences in different disciplines it covers best (the geometric mean of
//   the two shares): 1 when the two equations have the same form throughout.
// quantities: where both equations of a pair in different disciplines say what
//   their symbols stand for (MathModDB, Wikidata, BioModels' SBO terms), the
//   slots are compared role by role (keys are canonical, so a slot is a role).
//   The same quantities in the same roles are the same dynamic carried over
//   (× ½); different quantities confirm different dynamics (× 1¼); otherwise × 1.
//
// The first ranking, operators × log2(1 + fields), stays available as "spread".

import { parse } from "./motifs-lib.js"
import { canonical } from "./canonical.js"
import { parseDimension, formatDimension } from "./dimensions.js"

export const MIN_OPS = 4
export const MIN_FIELDS = 2
export const MIN_DISCIPLINES = 2
export const SCORE = "bits × log2(1 + disciplines) × (½ + ½·coverage) × quantities"
export const SPREAD = "operators × log2(1 + fields)"
export const QUANTITY_FACTOR = { same: 0.5, different: 1.25 }
export const MATHEMATICS = "51"

export const fieldOf = r => r.source === "arqmath" ? null : (r.field || r.domain?.primary || null)
const fieldKey = name => name.toLowerCase().trim()
const display = name => name[0].toUpperCase() + name.slice(1)

// Parse artifacts, not structure: f(b, c) read as a product with a tuple
// (Delimiter, Sequence), unparsed parts (Error), layout (List, Matrix), and a
// derivative operator without its operand — "\frac{\partial}{\partial x} f"
// read as ∂x/∂x times f.
export const isArtifact = key =>
    /\((Delimiter|Sequence|Error|List|Matrix) /.test(key) || /\((?:Partial)?Derivative (\?\d+) \1[ )]/.test(key)

// An initial or boundary condition, x(0) = x₀ or ẋ(0) = v₀: it fixes a value, it
// describes no dynamic, so it is not scored as an analogy (its rare parts would rank it high).
export const isCondition = key => /^\(Equal \?\d+ \(Apply (\?\d+|\(Derivative [^=]*\)) -?[\d.]+\)\)$/.test(key)

export const spread = (ops, fields) => ops * Math.log2(1 + fields)
export const score = (bits, disciplines, coverage = 1, quantities = null) =>
    disciplines < MIN_DISCIPLINES ? 0
        : bits * Math.log2(1 + disciplines) * (0.5 + 0.5 * coverage) * (QUANTITY_FACTOR[quantities] ?? 1)

// ── description length ────────────────────────────────────────────────────────
// Token frequencies over every parsed formula → bits(key), plus the costs of
// the common tokens (for the page to explain). Unseen tokens get add-one counts.
export function descriptionLength(records) {
    const count = new Map()
    let total = 0
    const tok = t => { count.set(t, (count.get(t) || 0) + 1); total++ }
    for (const r of records) {
        if (r.status !== "ok" || !r.canonical) continue
        const seen = new Set()
        const walk = n => {
            if (n.kind === "op" && n.op === "Apply" && n.args.slice(1).every(a => a.kind === "var")) walk(n.args[0])
            else if (n.kind === "op") { tok("op:" + n.op); n.args.forEach(walk) }
            else if (n.kind === "var") { tok(seen.has(n.name) ? "var:repeat" : "var:new"); seen.add(n.name) }
            else tok(n.kind === "num" ? "num:" + n.value : "const:" + n.name)
        }
        walk(r.canonical)
    }
    const cost = t => -Math.log2(((count.get(t) || 0) + 1) / (total + 1))
    const bits = key => {
        const seen = new Set()
        let b = 0
        const walk = n => {
            if (n.op === "Apply" && n.args.slice(1).every(a => /^\?\d+$/.test(a.atom))) walk(n.args[0])
            else if (n.args) { b += cost("op:" + n.op); n.args.forEach(walk) }
            else if (/^\?\d+$/.test(n.atom)) { b += cost(seen.has(n.atom) ? "var:repeat" : "var:new"); seen.add(n.atom) }
            else b += cost((/^-?\d/.test(n.atom) ? "num:" : "const:") + n.atom)
        }
        walk(parse(key))
        return b
    }
    const common = Object.fromEntries([...count].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([t]) => [t, Math.round(cost(t) * 10) / 10]))
    return { bits, common }
}

// ── coverage ──────────────────────────────────────────────────────────────────
const size = n => n.kind === "op" ? 1 + n.args.reduce((s, c) => s + size(c), 0) : 1
const sizes = new WeakMap()
const formulaSize = rec => {
    if (!rec?.canonical) return null
    if (!sizes.has(rec)) sizes.set(rec, size(rec.canonical))
    return sizes.get(rec)
}
const keySize = n => n.args ? 1 + n.args.reduce((s, c) => s + keySize(c), 0) : 1
// Share of the occurrence's equation that the shape spans (1 if unknown). Where a
// slot stands for a repeated expression, the shape spans all it stands for.
const coverageOf = (o, shapeSize) => { const n = formulaSize(o.rec); return n ? Math.min(1, (o.span ?? shapeSize) / n) : 1 }

// ── quantities, role by role ──────────────────────────────────────────────────
const dimensionOf = (qk, dimensions) => {
    const tex = dimensions[qk]?.tex
    const d = tex && parseDimension(tex)
    return d ? formatDimension(d) : null
}
const vocabulary = qk => qk.replace(/[^/#:]*$/, "")
// true: the same quantity; false: a different one; null: cannot tell (no
// meaning recorded, or two vocabularies with no dimension to compare).
export function sameQuantity(a, b, dimensions = {}) {
    if (!a?.qk || !b?.qk) return null
    if (a.qk === b.qk) return true
    const da = dimensionOf(a.qk, dimensions), db = dimensionOf(b.qk, dimensions)
    if (da && db && da !== db) return false
    return vocabulary(a.qk) === vocabulary(b.qk) ? false : null
}
const quantityAt = (o, i) => o.rec?.quantities?.[o.leaves?.[i]] || null
// "same", "different" or null for two occurrences of one shape, with the slots.
export function compareRoles(a, b, dimensions = {}) {
    const n = Math.max(a.leaves?.length || 0, b.leaves?.length || 0)
    const slots = Array.from({ length: n }, (_, i) => {
        const qa = quantityAt(a, i), qb = quantityAt(b, i)
        return { a: qa?.label ?? null, b: qb?.label ?? null, same: sameQuantity(qa, qb, dimensions) }
    })
    const known = slots.filter(s => s.same !== null)
    if (known.length < 2) return null
    const differ = known.filter(s => !s.same).length
    // Interchangeable slots (the factors of a·b) may hold the same quantities in
    // another order: the same multiset of quantities in fully described slots is
    // the same dynamic.
    const all = o => Array.from({ length: n }, (_, i) => quantityAt(o, i)?.qk)
    const qa = all(a), qb = all(b)
    const sameSet = qa.every(Boolean) && qb.every(Boolean) && [...qa].sort().join("|") === [...qb].sort().join("|")
    const verdict = differ === 0 || sameSet ? "same" : 2 * differ >= known.length ? "different" : null
    return verdict && { verdict, slots }
}

// ── disciplines ───────────────────────────────────────────────────────────────
// Group a shape's fields into disciplines: fields whose DDC divisions overlap
// are one discipline; a field without a division is its own; mathematics apart,
// and no bridge: Analysis of algorithms (computer science and mathematics) and a
// field of physics and mathematics are two disciplines.
function disciplinesOf(fields, table) {
    const groups = [], math = [], unplaced = []
    const divisionsOf = key => table.fields?.[key]?.divisions || []
    for (const [key, f] of fields) {
        const divs = divisionsOf(key)
        if (!divs.length) { unplaced.push(f); continue }
        if (divs.every(d => d === MATHEMATICS)) { math.push(f); continue }
        const overlapping = groups.filter(g => divs.some(d => d !== MATHEMATICS && g.divisions.has(d)))
        const merged = { divisions: new Set(divs), fields: [f] }
        for (const g of overlapping) { g.divisions.forEach(d => merged.divisions.add(d)); merged.fields.push(...g.fields); groups.splice(groups.indexOf(g), 1) }
        groups.push(merged)
    }
    for (const g of groups) {
        g.name = [...g.divisions].sort().map(d => table.divisions?.[d]?.name || `DDC ${d}0`).map(display).join(" / ")
        g.occ = g.fields.flatMap(f => f.occ)
    }
    return { groups, math, unplaced }
}

// ── ranking ───────────────────────────────────────────────────────────────────
// Each candidate: the motif, its fields (name, occurrences, laws), laws,
// disciplines, mathematics fields, the best pair across disciplines with its
// coverage, the quantity comparison, and both scores.
// Without a corpus to measure bits against (bits: descriptionLength(…).bits),
// a shape's length is its operator count.
export function candidatesOf(motifs, context = {}) {
    return motifs.filter(d => d.ops >= MIN_OPS && !isArtifact(d.key)).map(d => assess(d, context)).filter(Boolean)
}

// One shape assessed as an analogy: its fields grouped into disciplines, the best
// pair across disciplines and how much of each it covers, the roles compared,
// and the score. Null for a shape in fewer than two fields.
export function assess(d, { disciplines: table = {}, dimensions = {}, bits = null } = {}) {
    {
        const fields = new Map()
        for (const o of d.occ) {
            const name = fieldOf(o.rec || o)
            if (!name) continue
            const k = fieldKey(name)
            if (!fields.has(k)) fields.set(k, { name: display(name), occ: [], laws: new Set() })
            fields.get(k).occ.push(o)
            fields.get(k).laws.add(o.family)
        }
        if (fields.size < MIN_FIELDS) return null
        const { groups, math, unplaced } = disciplinesOf(fields, table)
        const shapeSize = keySize(parse(d.key))
        // The best-covered occurrence of each discipline; the two best make the pair.
        const best = groups.map(g => g.occ.map(o => [coverageOf(o, shapeSize), o]).sort((x, y) => y[0] - x[0])[0])
            .sort((x, y) => y[0] - x[0])
        const coverage = best.length >= 2 ? Math.sqrt(best[0][0] * best[1][0]) : 0
        // Every pair across two disciplines (each one's five best-covered equations), best first.
        const tops = groups.map(g => g.occ.map(o => [coverageOf(o, shapeSize), o]).sort((x, y) => y[0] - x[0]).slice(0, 5))
        const pairs = tops.flatMap((a, i) => tops.slice(i + 1).flatMap(b => a.flatMap(([ca, oa]) => b.map(([cb, ob]) =>
            ({ pair: ca >= cb ? [oa, ob] : [ob, oa], coverage: Math.sqrt(ca * cb) }))))).sort((x, y) => y.coverage - x.coverage)
        // Quantities: pairs across disciplines whose slots say what they are.
        let quantities = null
        const described = groups.map(g => g.occ.filter(o => o.leaves?.some((_, i) => quantityAt(o, i)?.qk)).slice(0, 10))
        for (let i = 0; i < described.length && quantities?.verdict !== "different"; i++)
            for (let j = i + 1; j < described.length && quantities?.verdict !== "different"; j++)
                for (const a of described[i]) for (const b of described[j]) {
                    const c = compareRoles(a, b, dimensions)
                    if (c && (!quantities || c.verdict === "different")) quantities = { ...c, pair: [a, b] }
                    if (quantities?.verdict === "different") break
                }
        const pair = quantities?.verdict === "different" ? quantities.pair : best.length >= 2 ? [best[0][1], best[1][1]] : []
        const length = bits ? bits(d.key) : d.ops
        return {
            d, fields, laws: new Set(d.occ.map(o => o.family)), groups, math, unplaced, coverage, quantities, pair, pairs, bits: length,
            score: score(length, groups.length, coverage, quantities?.verdict),
            spread: spread(d.ops, fields.size),
        }
    }
}

// Keys of every subtree of a shape, to tell whether one shape contains another.
const leaf = atom => /^\?\d+$/.test(atom) ? { kind: "var", name: atom } : /^-?\d/.test(atom) ? { kind: "num", value: atom } : { kind: "const", name: atom }
const toNode = n => n.args ? { kind: "op", op: n.op, args: n.args.map(toNode) } : leaf(n.atom)
const subkeys = new Map()
function partsOf(key) {
    if (!subkeys.has(key)) {
        const keys = new Set(), walk = n => { if (n.kind !== "op") return; keys.add(canonical(n).key); n.args.forEach(walk) }
        walk(toNode(parse(key)))
        subkeys.set(key, keys)
    }
    return subkeys.get(key)
}

// Candidates ranked by "score" (analogies; shapes in fewer than two disciplines
// left out) or "spread". A shape is not listed again beside a better-ranked one
// that contains it and already spans its fields and nearly all its laws: it is
// then a part recurring in the same equations. A whole is never hidden by its part.
// Ranked as analogies, one pair of laws makes one case, shown once: by the largest
// shape the two equations share, which says the most about them. A smaller shape
// on the same pair (1 − e^(−x) inside a·(1 − e^(−x)), or a²/2b² beside −a²/2b²)
// shows its next-best pair across disciplines and is scored on it; with no other
// pair it is the same case again, and is left out.
const order = by => (a, b) => b[by] - a[by] || b.laws.size - a.laws.size || b.d.sources.size - a.d.sources.size
    || (a.d.key < b.d.key ? -1 : a.d.key > b.d.key ? 1 : 0)
const pairKey = pair => pair.map(o => o.family).sort().join("\n")
function ownPairs(candidates) {
    const taken = new Set(), out = []
    for (const c of [...candidates].sort((a, b) => b.bits - a.bits || order("score")(a, b))) {
        if (c.pair.length && c.quantities?.verdict !== "different") {
            const own = c.pairs.find(p => !taken.has(pairKey(p.pair)))
            if (!own) continue
            if (pairKey(own.pair) !== pairKey(c.pair))
                Object.assign(c, { pair: own.pair, coverage: own.coverage, score: score(c.bits, c.groups.length, own.coverage, c.quantities?.verdict) })
        }
        if (c.pair.length) taken.add(pairKey(c.pair))
        out.push(c)
    }
    return out
}
export function rankFindings(motifs, context = {}, by = "score") {
    let ranked = candidatesOf(motifs, context).filter(c => c[by] > 0)
    if (by === "score") ranked = ownPairs(ranked)
    ranked.sort(order(by))
    const kept = []
    for (const c of ranked) {
        const within = kept.find(k => partsOf(k.d.key).has(c.d.key) &&
            [...c.fields.keys()].every(f => k.fields.has(f)) &&
            [...c.laws].filter(l => !k.laws.has(l)).length <= 0.25 * c.laws.size)
        if (!within) kept.push(c)
    }
    return kept
}

// The equations to show for a finding: the pair that makes the case first, then
// each discipline in turn gives its next equation from a law not shown yet,
// then the mathematics and unplaced fields, then the equations without a field
// (Math Stack Exchange, Wikipedia pages without a topic sidebar).
export function pickOccurrences(c, max = 12) {
    const unfielded = c.d.occ.filter(o => !fieldOf(o.rec || o))
    const queues = [...c.groups.map(g => [...g.occ]), [...c.math, ...c.unplaced].flatMap(f => f.occ), unfielded]
    const out = [], shown = new Set()
    for (const o of c.pair) if (out.length < max && !shown.has(o.family)) { shown.add(o.family); out.push(o) }
    for (let progress = true; progress && out.length < max;) {
        progress = false
        for (const q of queues) {
            if (out.length >= max) break
            const i = q.findIndex(o => !shown.has(o.family))
            if (i < 0) continue
            const [o] = q.splice(i, 1)
            shown.add(o.family)
            out.push(o)
            progress = true
        }
    }
    return out
}
