// Shared definition of a structural MOTIF — a recurring subtree shape — used by
// both the CLI report (tools/motifs.js) and the RDF builder (build-motifs.js),
// so the two never drift on what counts as a motif.
//
// Two ideas make it work: (1) LOCAL slot renumbering per subtree, so the same
// shape collides regardless of where it sits in its parent formula (the stored
// per-node fg:hash bakes in formula-wide slot numbers and misses this); and
// (2) a law FAMILY, so a motif's reach is measured across DIFFERENT laws, not
// across MathModDB's ~hundreds of near-identical enzyme-kinetics restatements.

import { createHash } from "crypto"
import { latex } from "./mathjson-to-latex.js"
import { canonical } from "./canonical.js"

const MIN_OPS = 2 // a motif needs at least two operators to be a shape worth naming

// Must match ast-to-rdf.js's sanitize so motif→formula URIs line up.
export const sanitize = id => id.replace(/[^A-Za-z0-9_-]/g, "_")
export const stableId = key => createHash("sha256").update(key).digest("hex").slice(0, 12)

// Law family: label stripped of variant-distinguishing qualifiers.
export const family = label => label.toLowerCase().split(/[(:,]| for /)[0].trim()

// Local S-expression of a subtree: slots numbered by first appearance within the
// subtree (co-reference kept), with commutative operands in canonical order, so
// the same shape collides regardless of where it sits, how its variables are
// named or in which order its sums and products were written. Returns key,
// operator count, the leaf name at each local slot (to read quantity kinds off
// the occurrence) and whether the key is exact (see canonical.js).
export function localize(node) {
    if (node.kind === "op") return canonical(node)
    const leaf = node.kind === "num" ? String(node.value) : node.kind === "const" ? node.name : "?0"
    return { key: leaf, ops: 0, leaves: node.kind === "var" ? [node.name] : [], exact: true }
}

export function* subtrees(node) {
    if (node.kind !== "op") return
    yield node
    for (const c of node.args) yield* subtrees(c)
}

// Operator classification — tells a real shape from glue or notation.
export const CONTENT = new Set(["Divide", "Power", "Sqrt", "Sum", "Product", "Integrate",
    "Derivative", "PartialDerivative", "Grad", "Div", "Curl", "Laplacian", "Sin",
    "Cos", "Tan", "Exp", "Log", "Ln", "Abs", "ConjugateTranspose", "Transpose", "Dot", "Cross"])
export const NOTATION = new Set(["Delimiter", "Sequence", "Tuple"])

export function opInfo(n) {
    const set = new Set()
    let top = null, equals = 0
    const walk = (x, isTop) => {
        if (x.atom) return
        if (isTop) top = x.op
        if (x.op === "Equal") equals++
        set.add(x.op)
        x.args.forEach(a => walk(a, false))
    }
    walk(n, true)
    return { top, set, equals }
}

// Worth enshrining as a shape: a complete relation, or something carrying real
// mathematical content, and not a doubly-nested equation (a parse artifact).
export const persistable = d => d.info.equals <= 1 &&
    (d.info.top === "Equal" || [...d.info.set].some(o => CONTENT.has(o)))
// Stricter, for display: also drop bare notation wrappers.
export const meaningful = d => persistable(d) && ![...d.info.set].some(o => NOTATION.has(o))

// ── Readable rendering: (Equal ?0 (Multiply ?1 ?2)) -> a = b · c ──────────────
const RELATIONS = {
    Equal: "=", NotEqual: "≠", Approx: "≈", Less: "<", LessEqual: "≤", Greater: ">",
    GreaterEqual: "≥", Proportional: "∝", Similar: "∼", Given: "|",
}
const PREC = { ...Object.fromEntries(Object.keys(RELATIONS).map(r => [r, 1])), Add: 2, Subtract: 2, Multiply: 3, Divide: 3, Power: 4 }
const INFIX = { ...RELATIONS, Add: "+", Subtract: "−", Multiply: "·", Divide: "/" }
// Vector calculus reads as a prefix glyph: ∇a, ∇·a, ∇×a, ∇²a.
const PREFIX = { Grad: "∇", Div: "∇·", Curl: "∇×", Laplacian: "∇²" }
const LET = "abcdefghijklmnopqrstuvwxyz"
const GLYPH = { Pi: "π", ExponentialE: "e", ImaginaryUnit: "i", Infinity: "∞" }

export function parse(s) {
    let i = 0
    const node = () => {
        if (s[i] === "(") {
            i++
            let j = i; while (j < s.length && s[j] !== " " && s[j] !== ")") j++
            const op = s.slice(i, j); i = s[j] === " " ? j + 1 : j
            const args = []
            // Partial parses can leave empty operands: "(Negate )".
            while (i < s.length && s[i] !== ")") { args.push(node()); if (s[i] === " ") i++ }
            i++
            return { op, args }
        }
        let j = i; while (j < s.length && s[j] !== " " && s[j] !== ")") j++
        const tok = s.slice(i, j); i = j
        return { atom: tok }
    }
    return node()
}

// slot(i) resolves local slot i to a display string — a letter by default, or a
// caller-supplied label (e.g. the quantity kind that fills it in a given formula).
function pretty(n, parent, slot) {
    if (!n) return "?" // an operand a partial parse left out
    if (n.atom) {
        if (n.atom[0] === "?") return slot(+n.atom.slice(1))
        return GLYPH[n.atom] || n.atom
    }
    const { op, args } = n
    if (op === "Sqrt") return "√(" + pretty(args[0], 0, slot) + ")"
    if (op === "Negate") return "−" + pretty(args[0], 5, slot)
    if (PREFIX[op] && args.length === 1) return PREFIX[op] + pretty(args[0], 5, slot)
    if (op === "Apply" && args.length >= 2) return `${pretty(args[0], 5, slot)}(${args.slice(1).map(a => pretty(a, 0, slot)).join(", ")})`
    if (op === "Derivative" && args.length === 2) { // db/dc; anything longer than a letter gets parentheses
        const d = a => { const s = pretty(a, 5, slot); return [...s].length > 1 ? `d(${s})` : `d${s}` }
        return `${d(args[0])}/${d(args[1])}`
    }
    if (op === "Power") return pretty(args[0], 5, slot) + "^" + pretty(args[1], 5, slot)
    if (INFIX[op]) {
        const p = PREC[op]
        const s = args.map(a => pretty(a, p, slot)).join(` ${INFIX[op]} `)
        return p < parent ? `(${s})` : s
    }
    return `${op}(${args.map(a => pretty(a, 0, slot)).join(", ")})`
}
const LETTER = i => LET[i] || `?${i}`
export const render = key => pretty(parse(key), 0, LETTER)
// The same shape as LaTeX, slots as letters, for typesetting (display only).
const toMathJson = n => n.op != null ? [n.op, ...n.args.map(toMathJson)]
    : /^\?\d+$/.test(n.atom) ? LETTER(+n.atom.slice(1))
        : /^-?\d/.test(n.atom) ? Number(n.atom) : n.atom
export const shapeLatex = key => latex(toMathJson(parse(key)))
// Render a motif with each slot replaced by a label (falls back to letters).
export const renderWith = (key, labels) =>
    pretty(parse(key), 0, i => (labels[i] != null ? labels[i] : LETTER(i)))

// Walk all formulas, collect every subtree motif, and digest each: which law
// families it spans, one example occurrence per family (preferring a fully
// quantity-labelled one), sources, and operator info.
export function computeMotifs(records) {
    const motifs = new Map()
    for (const r of records) {
        if (r.status !== "ok" || !r.canonical) continue
        const seen = new Set() // one occurrence per motif per formula
        for (const st of subtrees(r.canonical)) {
            const { key, ops, leaves } = localize(st)
            if (ops < MIN_OPS || seen.has(key)) continue
            seen.add(key)
            if (!motifs.has(key)) motifs.set(key, { ops, occ: [] })
            const sig = leaves.map(n => r.quantities?.[n]?.label || null)
            // Keep the SPECIFIC record: one item (id) can carry several formulas, so
            // looking a record back up by id alone would fetch the wrong variant.
            motifs.get(key).occ.push({
                label: r.label, family: family(r.label), source: r.source, id: r.id,
                field: r.field || null, latex: r.latex || null, sig, leaves, rec: r,
            })
        }
    }
    const out = []
    for (const [key, m] of motifs) {
        const byFamily = new Map()
        for (const o of m.occ) {
            const cur = byFamily.get(o.family)
            if (!cur || (!cur.sig.every(Boolean) && o.sig.every(Boolean))) byFamily.set(o.family, o)
        }
        out.push({
            key, id: stableId(key), ops: m.ops, occ: m.occ, byFamily,
            families: byFamily.size, sources: new Set(m.occ.map(o => o.source)),
            info: opInfo(parse(key)),
        })
    }
    return out
}
