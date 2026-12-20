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

// A repeated expression as one slot. Where an expression occurs twice or more in
// a subtree — the total P(t) + Q(t) in a Hill function of it, q/p in
// (1 − (q/p)^i)/(1 − (q/p)^N) — the subtree with every copy replaced by one new
// variable is that form in the expression: the Hill form in u = P(t) + Q(t), the
// ratio (1 − u^i)/(1 − u^N) in u = q/p. Yields { node, expr, span }: the subtree
// with the copies replaced by HOLE, the expression, and the size of the subtree
// it stands for.
// The expression is a compound of quantities: two or more leaves or operators,
// not a power or a negation of one. (A Hill function, x^n/(K^n + x^n), holds x^n
// twice; read in u = x^n it is Michaelis–Menten, every Hill function again.)
// A reciprocal power is a power of the reciprocal, 1/r^i = (1/r)^i, so that
// (1 − 1/r^i)/(1 − 1/r^N) is the ratio in u = 1/r.
export const HOLE = "\u2042"
const MAX_SPAN = 80
const treeSize = n => n.kind === "op" ? 1 + n.args.reduce((s, c) => s + treeSize(c), 0) : 1
const hasVariable = n => n.kind === "var" || (n.kind === "op" && n.args.some(hasVariable))
const leafCount = n => n.kind === "op" ? n.args.reduce((s, c) => s + leafCount(c), 0) : 1
const worthAHole = n => n.op !== "Power" && n.op !== "Negate" && hasVariable(n) && (leafCount(n) >= 2 || treeSize(n) - leafCount(n) >= 2)
const isOne = n => n.kind === "num" && Number(n.value) === 1
const reciprocal = n => n.kind !== "op" ? n
    : n.op === "Divide" && isOne(n.args[0]) && n.args[1]?.kind === "op" && n.args[1].op === "Power"
        ? { kind: "op", op: "Power", args: [{ kind: "op", op: "Divide", args: [n.args[0], reciprocal(n.args[1].args[0])] }, ...n.args[1].args.slice(1).map(reciprocal)] }
        : { ...n, args: n.args.map(reciprocal) }
function* holesIn(root, accept) {
    const text = new Map(), first = new Map(), count = new Map()
    const leafText = n => n.kind === "var" ? "v:" + n.name : n.kind + ":" + (n.value ?? n.name)
    const walk = n => {
        if (n.kind !== "op") return
        n.args.forEach(walk)
        const t = `(${n.op} ${n.args.map(c => c.kind === "op" ? text.get(c) : leafText(c)).join(" ")})`
        text.set(n, t)
        if (!worthAHole(n) || !accept(n)) return
        count.set(t, (count.get(t) || 0) + 1)
        if (!first.has(t)) first.set(t, n)
    }
    walk(root)
    for (const [e, k] of count) {
        if (k < 2) continue
        const copies = new Map()
        const tally = n => {
            if (n.kind !== "op") return 0
            const c = text.get(n) === e ? 1 : n.args.reduce((s, a) => s + tally(a), 0)
            copies.set(n, c)
            return c
        }
        tally(root)
        const replace = n => n.kind !== "op" ? n : text.get(n) === e ? { kind: "var", name: HOLE } : { ...n, args: n.args.map(replace) }
        for (const [S, c] of copies) {
            if (c < 2 || text.get(S) === e) continue
            const span = treeSize(S) // the rewritten reciprocal is as large as the original
            if (span <= MAX_SPAN) yield { node: replace(S), expr: first.get(e), span, at: S, root }
        }
    }
}
export function* holed(root) {
    yield* holesIn(root, () => true)
    const rewritten = reciprocal(root)
    // only the reciprocals the rewriting made: every other hole is found above
    const isReciprocal = n => n.op === "Divide" && isOne(n.args[0])
    if (JSON.stringify(rewritten) !== JSON.stringify(root)) yield* holesIn(rewritten, isReciprocal)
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
export const LETTER = i => LET[i] || `?${i}`
export const render = key => pretty(parse(key), 0, LETTER)
// The same shape as LaTeX, slots as letters, for typesetting (display only).
const toMathJson = n => n.op != null ? [n.op, ...n.args.map(toMathJson)]
    : /^\?\d+$/.test(n.atom) ? LETTER(+n.atom.slice(1))
        : /^-?\d/.test(n.atom) ? Number(n.atom) : n.atom
export const shapeLatex = key => latex(toMathJson(parse(key)))
// A canonical tree (normalise.js) as LaTeX, for an expression a slot stands for.
const treeMathJson = n => n.kind === "op" ? [n.op, ...n.args.map(treeMathJson)] : n.kind === "num" ? n.value : n.name
export const treeLatex = n => latex(treeMathJson(n))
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
        const add = ({ key, ops, leaves }, extra) => {
            if (ops < MIN_OPS || seen.has(key)) return
            seen.add(key)
            if (!motifs.has(key)) motifs.set(key, { ops, occ: [] })
            const sig = leaves.map(n => r.quantities?.[n]?.label || null)
            // Keep the SPECIFIC record: one item (id) can carry several formulas, so
            // looking a record back up by id alone would fetch the wrong variant.
            motifs.get(key).occ.push({
                label: r.label, family: family(r.label), source: r.source, id: r.id,
                field: r.field || null, latex: r.latex || null, sig, leaves, rec: r, ...extra,
            })
        }
        // at: the subtree that is the occurrence (root: the tree it is in, when
        // that is the formula read with reciprocal powers, see holed)
        for (const st of subtrees(r.canonical)) add(localize(st), { at: st })
        // Then the forms a repeated expression makes, where the formula is not
        // already an occurrence as written: via is the slot it fills and what it is.
        for (const h of holed(r.canonical)) {
            const c = canonical(h.node)
            add(c, { via: { slot: c.leaves.indexOf(HOLE), expr: h.expr }, span: h.span, at: h.at, ...(h.root !== r.canonical && { root: h.root }) })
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
