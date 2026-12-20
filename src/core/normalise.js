// Normalise raw MathJSON (from Compute Engine) into a canonical, typed AST for
// structural comparison. Source-agnostic: LaTeX (Wikidata) and MathML→LaTeX
// (MathModDB) both arrive here as MathJSON.
//
// Canonical node kinds:
//   { kind: "op",    op: "Multiply", args: [ … ], hash }   internal / operator
//   { kind: "var",   name: "sigma", slot: 0, hash }         free symbol (slot = abstraction)
//   { kind: "num",   value: 2, hash }                        numeric literal
//   { kind: "const", name: "Pi", hash }                      true mathematical constant
//
// Returns a `skeleton` (variable-abstracted S-expr, the comparison key), a
// `structuralHash`, per-node Merkle `hash`es (for subtree indexing), and a
// `status` (ok | partial | empty). "partial" = the parser left an Error node.

import { createHash } from "crypto"
import { COMMUTATIVE, reorder } from "./canonical.js"

const OP_RENAME = { InvisibleOperator: "Multiply", Equivalent: "Equal", Assign: "Equal" }

// Genuine math constants kept as constants; everything else Compute Engine calls
// a "constant" (e.g. letter G → CatalanConstant) is a domain variable — downgrade.
const REAL_CONSTANTS = new Set(["Pi", "ExponentialE", "ImaginaryUnit", "Infinity", "True", "False"])
// CE spells \infty as PositiveInfinity; it is the constant ∞, not a free symbol.
const CONST_ALIAS = { PositiveInfinity: "Infinity" }
const CONST_TO_GLYPH = { CatalanConstant: "G", GoldenRatio: "φ", EulerGamma: "γ" }

const STYLE_WRAPPERS = new Set(["Hat", "Vec", "OverBar", "Overline", "Bar", "Tilde", "OverArrow", "OverRightArrow", "Underline", "Underbar"])
const DIFF_SYMS = new Set(["d", "partial", "PartialDifferentialD", "differentialD", "∂"])
// Prefix operator symbols injected by the driver's LaTeX preprocessing
// (vector calculus + Dirac bra-ket): a leading InvisibleOperator factor.
const NABLA_OPS = { Grad: "Grad", Div: "Div", Curl: "Curl", Laplacian: "Laplacian", Braket: "Braket", Bra: "Bra", Ket: "Ket" }

const FLATTEN = new Set(["Add", "Multiply", "And", "Or"])

export function containsError(node) {
    if (Array.isArray(node)) return node[0] === "Error" || node.some(containsError)
    if (node && typeof node === "object") return Object.values(node).some(containsError)
    return false
}

const isDict = n => n && typeof n === "object" && !Array.isArray(n)
const isNode = (n, head) => Array.isArray(n) && n[0] === head

// Render a subscript / index expression to a compact identifier suffix so that
// c_{S2}, k_{-1}, H_0 each become ONE variable name rather than an operation.
function flattenSub(node) {
    if (typeof node === "number") return String(node)
    if (typeof node === "string") return node
    if (isDict(node)) return String(node.num ?? node.sym ?? node.str ?? "")
    if (Array.isArray(node)) {
        const [h, ...a] = node
        if (h === "Negate") return "-" + flattenSub(a[0])
        if (h === "Subtract") return flattenSub(a[0]) + "-" + flattenSub(a[1])
        if (h === "Add") return a.map(flattenSub).join("+")
        return a.map(flattenSub).join("")
    }
    return String(node)
}

const symName = node => (typeof node === "string" ? node : isDict(node) ? String(node.sym ?? "") : flattenSub(node))

function classifySymbol(raw) {
    raw = CONST_ALIAS[raw] ?? raw
    if (REAL_CONSTANTS.has(raw)) return { kind: "const", name: raw }
    if (raw in CONST_TO_GLYPH) return { kind: "var", name: CONST_TO_GLYPH[raw] }
    return { kind: "var", name: raw }
}

// Is `node` a differential factor (d, ∂, or a PartialDerivative node)?
const isDiffFactor = n => (typeof n === "string" && DIFF_SYMS.has(n)) || isNode(n, "PartialDerivative")

// Match a product whose leading factor is a differential:  d·f / ∂·f  → f
function matchDiff(node) {
    if (!Array.isArray(node)) return null
    const [h, ...factors] = node
    if ((h !== "InvisibleOperator" && h !== "Multiply") || factors.length < 2) return null
    if (!isDiffFactor(factors[0])) return null
    const rest = factors.slice(1)
    return { expr: rest.length === 1 ? rest[0] : ["InvisibleOperator", ...rest] }
}

// Divide(d·f, d·x) → Derivative(f, x).
function tryDerivative(head, args) {
    if (head !== "Divide") return null
    const num = matchDiff(args[0]), den = matchDiff(args[1])
    if (num && den) return { kind: "op", op: "Derivative", args: [toCanonical(num.expr), toCanonical(den.expr)] }
    return null
}

// ∂_t u  =  InvisibleOp(PartialDerivative(_, t, _), u)  → Derivative(u, t)
function tryPartialProduct(args) {
    const pd = args[0]
    if (!isNode(pd, "PartialDerivative")) return null
    const wrt = pd[2] // the variable slot; "Nothing" when absent
    if (wrt === "Nothing" || wrt == null) return null
    const rest = args.slice(1)
    const operand = rest.length === 1 ? rest[0] : ["InvisibleOperator", ...rest]
    return { kind: "op", op: "Derivative", args: [toCanonical(operand), toCanonical(wrt)] }
}

// A vector-calculus operator inside a product applies to the factors on its
// right:  InvisibleOp(−α, Grad, u)  →  Multiply(−α, Grad(u))   (Fick: F = −α∇u).
// It need not be the first factor — treating a mid-product ∇ as a plain
// variable would turn the gradient into a "quantity" slot.
// Dirac operators come from function-call syntax — Ket(ψ) — so they take only
// the next factor:  |a⟩⟨b| = Ket(a)·Bra(b), not Ket(a·Bra(b)).
const DIRAC = new Set(["Braket", "Bra", "Ket"])
function tryNabla(args) {
    const i = args.findIndex(a => typeof a === "string" && a in NABLA_OPS)
    if (i < 0 || i === args.length - 1) return null
    const op = NABLA_OPS[args[i]]
    const takes = DIRAC.has(op) ? args.slice(i + 1, i + 2) : args.slice(i + 1)
    const operand = takes.length === 1 ? takes[0] : ["InvisibleOperator", ...takes]
    const applied = { kind: "op", op, args: [toCanonical(operand)] }
    const after = args.slice(i + 1 + takes.length)
    if (i === 0 && !after.length) return applied
    // Remaining factors (left of the operator, or right of a Dirac operand) may
    // themselves contain operators — recurse through the product.
    const tail = after.length ? [toCanonical(after.length === 1 ? after[0] : ["InvisibleOperator", ...after])] : []
    return finishCanonical("Multiply", [...args.slice(0, i).map(toCanonical), applied, ...tail])
}

// ── raw MathJSON → canonical AST ──────────────────────────────────────────────
export function toCanonical(node) {
    if (typeof node === "number") return { kind: "num", value: node }
    if (typeof node === "string") return classifySymbol(node)
    if (isDict(node)) {
        if ("num" in node) return { kind: "num", value: Number(node.num) }
        if ("sym" in node) return classifySymbol(String(node.sym))
        if ("str" in node) return { kind: "var", name: String(node.str) }
    }
    if (Array.isArray(node)) {
        let [h, ...args] = node
        if (typeof h !== "string") return { kind: "op", op: "Apply", args: node.map(toCanonical) }
        if (STYLE_WRAPPERS.has(h)) return toCanonical(args[0])
        if (h === "Delimiter" && args.length === 1) return toCanonical(args[0]) // strip grouping parens
        if (h === "Subscript") return classifySymbol(symName(args[0]) + "_" + flattenSub(args[1]))
        // CE reads the prime of a primed integration variable (∫ f(x') dx') as the
        // derivative of the whole integral; there is no derivative there.
        if (h === "Derivative" && args.length === 1 && Array.isArray(args[0]) && args[0][0] === "Integrate") return toCanonical(args[0])
        const deriv = tryDerivative(h, args)
        if (deriv) return deriv
        // e^x, \mathrm{e}^x and \exp x are one function. A plain "e" with a numeric
        // exponent stays a symbol: e² is far more often the elementary charge squared.
        if (h === "Power" && (args[0] === "ExponentialE" || (args[0] === "e" && !isNum(args[1]))))
            return { kind: "op", op: "Exp", args: [toCanonical(args[1])] }
        if (h === "InvisibleOperator" || h === "Multiply") {
            // Thin spaces (\, \: \; \!) in native TeX are typography, not factors.
            // \quad (18) is kept: it separates a formula from its condition.
            args = evaluations(args.filter(a => !(isNode(a, "HorizontalSpacing") && Math.abs(a[1]) < 18)))
            if (args.length === 1) return toCanonical(args[0])
            return tryNabla(args) || tryPartialProduct(args) || finishOp(h, args)
        }
        return finishOp(h, args)
    }
    return { kind: "var", name: String(node) }
}

// x(0): a symbol directly followed by a parenthesised number is evaluation — an
// initial condition — not multiplication by that number. → ["Apply", x, 0]
const isNum = n => typeof n === "number" || (isDict(n) && "num" in n)
const isSym = n => typeof n === "string" || isNode(n, "Subscript")
function evaluations(args) {
    const out = []
    for (let i = 0; i < args.length; i++) {
        const a = args[i], b = args[i + 1]
        if (isSym(a) && isNode(b, "Delimiter") && b.length === 2 && isNum(b[1])) { out.push(["Apply", a, b[1]]); i++ }
        else out.push(a)
    }
    return out
}

const finishOp = (h, args) => finishCanonical(OP_RENAME[h] || h, args.map(toCanonical))

// Flatten nested associative ops and sort commutative arguments (already canonical).
function finishCanonical(h, cArgs) {
    if (FLATTEN.has(h)) cArgs = cArgs.flatMap(c => (c.kind === "op" && c.op === h ? c.args : [c]))
    if (COMMUTATIVE.has(h)) cArgs = cArgs.slice().sort((a, b) => shapeSkeleton(a).localeCompare(shapeSkeleton(b)))
    return { kind: "op", op: h, args: cArgs }
}

// ── skeletons ─────────────────────────────────────────────────────────────────
function shapeSkeleton(n) {
    if (n.kind === "op") return `(${n.op} ${n.args.map(shapeSkeleton).join(" ")})`
    if (n.kind === "num") return String(n.value)
    if (n.kind === "const") return n.name
    return "?"
}

function slotSkeleton(n) {
    if (n.kind === "op") return `(${n.op} ${n.args.map(slotSkeleton).join(" ")})`
    if (n.kind === "num") return String(n.value)
    if (n.kind === "const") return n.name
    return `?${n.slot}`
}

function assignSlots(root) {
    const map = new Map()
    const walk = n => {
        if (n.kind === "var") { if (!map.has(n.name)) map.set(n.name, map.size); n.slot = map.get(n.name) }
        else if (n.kind === "op") n.args.forEach(walk)
    }
    walk(root)
    return map.size
}

const sha = s => createHash("sha256").update(s).digest("hex").slice(0, 16)

// Per-node Merkle hash of the slot skeleton — enables subtree indexing.
function annotateHashes(node) {
    if (node.kind === "op") node.args.forEach(annotateHashes)
    node.hash = sha(slotSkeleton(node))
    return node
}

// What kind of statement a formula makes, read off its outermost operator.
const RELATION_TYPE = {
    Equal: "equation",
    Less: "inequality", LessEqual: "inequality", Greater: "inequality", GreaterEqual: "inequality", NotEqual: "inequality",
    Approx: "approximation", Proportional: "proportionality",
    Element: "set relation", NotElement: "set relation", Subset: "set relation", SubsetEqual: "set relation",
    Implies: "logical statement", Equivalent: "logical statement", And: "logical statement", Or: "logical statement",
    ForAll: "logical statement", Exists: "logical statement",
}
export function formulaType(node) {
    if (node.kind !== "op") return "expression"
    if (RELATION_TYPE[node.op]) return RELATION_TYPE[node.op]
    // Several relations side by side (a system, or a formula with its conditions).
    if ((node.op === "Sequence" || node.op === "Delimiter") && node.args.some(a => formulaType(a) !== "expression")) return "system"
    return "expression"
}

// ── public entry ──────────────────────────────────────────────────────────────
export function normalise(mathjson) {
    if (mathjson === null || mathjson === undefined) return { status: "empty" }
    // Canonical operand order: the same formula written with its sums or products
    // in another order, or with other variable names, gets the same skeleton and hash.
    const canonical = reorder(toCanonical(mathjson))
    const varCount = assignSlots(canonical)
    annotateHashes(canonical)
    const skeleton = slotSkeleton(canonical)
    return {
        status: containsError(mathjson) ? "partial" : "ok",
        canonical,
        skeleton,
        shape: shapeSkeleton(canonical),
        structuralHash: canonical.hash,
        type: formulaType(canonical),
        varCount,
    }
}
