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

// The order of a differential: d or ∂ is 1, d² or ∂² is 2 …; 0 for anything else.
// (Compute Engine reads ∂ as PartialDerivative(Nothing, Nothing, order); ∂_t, with
// its variable in the subscript, is the operator handled by tryPartialProduct.)
function diffOrder(n) {
    if (typeof n === "string" && DIFF_SYMS.has(n)) return 1
    if (isNode(n, "PartialDerivative")) return n[1] === "Nothing" && n[2] === "Nothing" ? (Number.isInteger(n[3]) ? n[3] : 1) : 0
    if (isNode(n, "Power") && typeof n[1] === "string" && DIFF_SYMS.has(n[1]) && Number.isInteger(n[2]) && n[2] > 0) return n[2]
    return 0
}
const factorsOf = (n, delimiters = false) =>
    isNode(n, "InvisibleOperator") || isNode(n, "Multiply") ? n.slice(1).flatMap(f => factorsOf(f, delimiters))
        : isNode(n, "HorizontalSpacing") ? []
            : delimiters && isNode(n, "Delimiter") && n.length === 2 ? factorsOf(n[1], delimiters) : [n]

// A numerator d·f, d²·f, ∂²·f → { order, expr: f }
function matchDiff(node) {
    const factors = factorsOf(node)
    if (factors.length < 2) return null
    const order = diffOrder(factors[0])
    if (!order) return null
    const rest = factors.slice(1)
    return { order, expr: rest.length === 1 ? rest[0] : ["InvisibleOperator", ...rest] }
}
// A denominator d·t², ∂x·∂y, ∂x²·∂y → the variables, one per order: [t, t], [x, y], [x, x, y]
function matchDenominator(node) {
    const factors = factorsOf(node, true), vars = []
    for (let i = 0; i < factors.length; i += 2) {
        if (diffOrder(factors[i]) !== 1) return null
        const v = factors[i + 1]
        if (isSym(v)) vars.push(v)
        else if (isNode(v, "Power") && isSym(v[1]) && Number.isInteger(v[2]) && v[2] > 0 && v[2] <= 4) vars.push(...Array(v[2]).fill(v[1]))
        else return null
    }
    return vars.length ? vars : null
}
// f differentiated by each variable in turn: ∂²u/∂x∂y → Derivative(Derivative(u, x), y).
// A function written with its argument, x(t), differentiated by that argument is
// dx/dt: Derivative(x, t), as Leibniz's and Newton's notations write it.
function derivative(f, vars) {
    let d = toCanonical(f)
    for (const v of vars) {
        const x = toCanonical(v)
        if (d.kind === "op" && d.op === "Apply" && d.args.length === 2 && d.args[1].kind === "var" && x.kind === "var" && d.args[1].name === x.name) d = d.args[0]
        d = { kind: "op", op: "Derivative", args: [d, x] }
    }
    return d
}

// Divide(d·f, d·x) → Derivative(f, x); Divide(d²·f, d·x²) → Derivative(Derivative(f, x), x).
function tryDerivative(head, args) {
    if (head !== "Divide") return null
    const num = matchDiff(args[0]), vars = matchDenominator(args[1])
    if (num && vars && vars.length === num.order) return derivative(num.expr, vars)
    return null
}
// The operator d/dt (∂²/∂x², −∂/∂t) in a product applies to the factors on its right.
const isDiffOperator = a => isNode(a, "Divide") && diffOrder(a[1]) && matchDenominator(a[2])?.length === diffOrder(a[1])
function tryDiffOperator(args) {
    const i = args.findIndex(a => isDiffOperator(a) || (isNode(a, "Negate") && isDiffOperator(a[1])))
    if (i < 0 || i === args.length - 1) return null
    const negated = isNode(args[i], "Negate"), operator = negated ? args[i][1] : args[i]
    const rest = args.slice(i + 1)
    let applied = derivative(rest.length === 1 ? rest[0] : ["InvisibleOperator", ...rest], matchDenominator(operator[2]))
    if (negated) applied = finishCanonical("Negate", [applied])
    return i === 0 ? applied : finishCanonical("Multiply", [...args.slice(0, i).map(toCanonical), applied])
}
// Compute Engine's D(f, x, …). It reads "d/dt x = −kx" as d/dt of the whole
// equation; the derivative is of the left side.
const RELATIONS = new Set(["Equal", "Less", "LessEqual", "Greater", "GreaterEqual", "NotEqual", "Approx"])
function dOperator([f, ...vars]) {
    if (isNode(f, "Delimiter") && f.length === 2) f = f[1]
    if (Array.isArray(f) && RELATIONS.has(f[0])) return finishOp(f[0], [["D", f[1], ...vars], ...f.slice(2)])
    return derivative(f, vars)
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
        // Compute Engine records how a bracket was drawn as a quoted string, "'(,)'" or
        // "'['": typography, not a quantity of the formula.
        if (h === "Delimiter" && args.length === 2 && isStyle(args[1])) args = args.slice(0, 1)
        if (h === "Delimiter" && args.length === 1) return toCanonical(args[0]) // strip grouping parens
        // [a + b] is grouping too: Compute Engine reads square brackets as a list.
        if (h === "List" && args.length === 1 && !isNode(args[0], "List") && !isNode(args[0], "Sequence")) return toCanonical(args[0])
        if (h === "Subscript") return classifySymbol(symName(args[0]) + "_" + flattenSub(args[1]))
        // CE reads the prime of a primed integration variable (∫ f(x') dx') as the
        // derivative of the whole integral; there is no derivative there.
        if (h === "Derivative" && args.length === 1 && Array.isArray(args[0]) && args[0][0] === "Integrate") return toCanonical(args[0])
        const deriv = tryDerivative(h, args)
        if (deriv) return deriv
        if (h === "D" && args.length >= 2) return dOperator(args)
        // N(t): Compute Engine's own N is numeric evaluation, so it writes ["Predicate", "N", "t"]
        if (h === "Predicate" && typeof args[0] === "string" && args.length >= 2) return applyOrMultiply(args[0], args.slice(1))
        if (isVariableHead(h)) return applyOrMultiply(h, args)
        // e^x, \mathrm{e}^x and \exp x are one function. A plain "e" with a numeric
        // exponent stays a symbol: e² is far more often the elementary charge squared.
        if (h === "Power" && (args[0] === "ExponentialE" || (args[0] === "e" && !isNum(args[1]))))
            return { kind: "op", op: "Exp", args: [toCanonical(args[1])] }
        if (h === "InvisibleOperator" || h === "Multiply") {
            // Thin spaces (\, \: \; \!) in native TeX are typography, not factors.
            // \quad (18) is kept: it separates a formula from its condition.
            args = evaluations(args.filter(a => !(isNode(a, "HorizontalSpacing") && Math.abs(a[1]) < 18)))
            if (args.length === 1) return toCanonical(args[0])
            return tryNabla(args) || tryPartialProduct(args) || tryDiffOperator(args) || finishOp(h, args)
        }
        return finishOp(h, args)
    }
    return { kind: "var", name: String(node) }
}

// Function application. A symbol directly followed by parentheses holding only
// symbols or numbers is a function of them, not a product: x(t), ψ(x), f(x, y),
// p(x|y), and x(0), evaluation at a point — an initial condition. A product is
// written without the parentheses (ab, not a(b)); a(b + c) stays a product.
// Parentheses holding several expressions are a function's arguments wherever
// they follow a symbol, f(t + h/2, y + hk/2): there is no product with a list.
// Θ(n²) and Ω(n log n) are applied like the O(n log n) Compute Engine reads as one.
// → ["Apply", x, t]. Δx, Δt — an increment — is one quantity, not Δ times x.
const isNum = n => typeof n === "number" || (isDict(n) && "num" in n)
const isSym = n => (typeof n === "string" && !REAL_CONSTANTS.has(n) && !(n in CONST_ALIAS) && !(n in NABLA_OPS) && !DIFF_SYMS.has(n)) || isNode(n, "Subscript")
const isStyle = s => typeof s === "string" && /^'.*'$/.test(s)
const bracketed = d => isNode(d, "Delimiter") && (d.length === 2 || (d.length === 3 && typeof d[2] === "string"))
    ? (isNode(d[1], "Sequence") ? d[1].slice(1) : [d[1]]) : null
function argumentsOf(d) {
    const items = bracketed(d)
    const plain = a => isSym(a) || isNum(a) || (isNode(a, "Given") && a.slice(1).every(isSym))
    return items?.length && items.every(plain) ? items : null
}
const ASYMPTOTIC = new Set(["Theta", "Omega"])
const functionOnly = a => typeof a === "string" && applied.has(a) && !bare.has(a)
function evaluations(args) {
    const out = []
    for (let i = 0; i < args.length; i++) {
        const a = args[i], b = args[i + 1], plain = argumentsOf(b), items = bracketed(b)
        if (plain && isSym(a)) { out.push(["Apply", a, ...plain]); i++ }
        // f(x + 1), where f is a function everywhere else in the formula; f(a + b, c); Θ(n²)
        else if (isSym(a) && items?.length && (functionOnly(a) || items.length > 1 || (ASYMPTOTIC.has(a) && !bare.has(a)))) { out.push(["Apply", a, ...items]); i++ }
        // a derivative at its own variable, ẋ(t) = dx/dt (t), is the derivative; at a point, ẋ(0), it is evaluated there
        else if (plain && isNode(a, "Divide") && matchDiff(a[1]) && matchDenominator(a[2])) {
            const vars = matchDenominator(a[2])
            out.push(plain.length === 1 && plain[0] === vars[vars.length - 1] ? a : ["Apply", a, ...plain]); i++
        }
        else if (plain && isNode(a, "Negate") && isSym(a[1])) { out.push(["Negate", ["Apply", a[1], ...plain]]); i++ }
        else if (a === "Delta" && isSym(b)) { out.push("Δ" + symName(b)); i++ }
        else out.push(a)
    }
    return out
}
// Compute Engine also reads some f(x) as a call of a function named f: ["f", "x"].
// Its own operators are capitalised words (Sin, Divide); a head that is a letter,
// a lower-case or subscripted name, or a Greek capital is a function the formula
// names — a variable, applied. (D is Compute Engine's derivative; Gamma its Γ function.)
const GREEK_CAPITALS = new Set(["Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Upsilon", "Phi", "Psi", "Omega"])
const isVariableHead = h => h !== "D" && h !== "N" &&
    (!/^[A-Z][a-z][A-Za-z0-9]*$/.test(h) || GREEK_CAPITALS.has(h) || h in CONST_TO_GLYPH)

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
// How a formula uses each symbol: on its own (bare), or as a function's name
// (applied: followed by its arguments, f(x), or read as a call by Compute
// Engine). A symbol followed by a bracket of a compound is a function of it when
// the formula applies it elsewhere and never uses it bare — f(x + 1) = 2 f(x) —
// and a quantity times the bracket when it stands alone too: Compute Engine
// reads r S(1 − S/K) as S of the bracket, but S/K shows S is a quantity.
let bare = new Set(), applied = new Set()
function symbolUse(n) {
    if (typeof n === "string") return bare.add(n)
    if (!Array.isArray(n)) return
    const [h, ...rest] = n
    if (h === "Predicate" && typeof rest[0] === "string") { applied.add(rest[0]); return rest.slice(1).forEach(symbolUse) }
    if (typeof h === "string" && isVariableHead(h) && !KNOWN_HEADS.has(h)) applied.add(h)
    const product = h === "InvisibleOperator" || h === "Multiply"
    rest.forEach((a, i) => {
        if (product && typeof a === "string" && (argumentsOf(rest[i + 1]) || bracketed(rest[i + 1])?.length > 1)) applied.add(a)
        else if (!(product && typeof a === "string" && isNode(rest[i + 1], "Delimiter"))) symbolUse(a) // f(x + 1) on its own says neither
    })
}
// Heads that are notation, not a named function (see toCanonical).
const KNOWN_HEADS = new Set(["Delimiter", "Sequence", "Subscript", "Superscript", "Error", "LatexString", "Tuple", "List"])
// Head h applied to args, both as Compute Engine gave them.
const applyOrMultiply = (h, args) => bare.has(h) && !args.every(a => isSym(a) || isNum(a))
    ? finishOp("Multiply", [h, ...args])
    : { kind: "op", op: "Apply", args: [classifySymbol(h), ...args.map(toCanonical)] }

export function normalise(mathjson) {
    if (mathjson === null || mathjson === undefined) return { status: "empty" }
    bare = new Set(); applied = new Set()
    symbolUse(mathjson)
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
