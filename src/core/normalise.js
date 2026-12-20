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
const REAL_CONSTANTS = new Set(["Pi", "ExponentialE", "ImaginaryUnit", "Infinity", "True", "False", "Ellipsis"])
// CE spells \infty as PositiveInfinity; it is the constant ∞, not a free symbol. The
// ellipsis of a + b + … is "and so on", not one more quantity: it matches only an ellipsis.
const CONST_ALIAS = { PositiveInfinity: "Infinity", ContinuationPlaceholder: "Ellipsis" }
const CONST_TO_GLYPH = { CatalanConstant: "G", GoldenRatio: "φ", EulerGamma: "γ" }

const STYLE_WRAPPERS = new Set(["Hat", "Vec", "Overline", "Bar", "Tilde", "OverArrow", "OverRightArrow", "Underline", "Underbar"])
// Accents Compute Engine keeps as operators (x̂, x̃, x̄ as the mean): a quantity of their own.
// \overline{x} (OverBar) is x̄ as \bar{x} (Mean) is: a mean, a conjugate or a closure, never x.
const ACCENTED = /^(OverHat|OverTilde|Mean|OverBar)$/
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

// dⁿ⁻¹f/dxⁿ⁻¹, a derivative of symbolic order → Derivative(f, x, n − 1); with no
// f, d^k/dx^k is the operator, applied to what follows it (tryDiffOperator).
const symbolicOrder = n => isNode(n, "Power") && typeof n[1] === "string" && DIFF_SYMS.has(n[1]) && !isNum(n[2]) ? n[2] : null
function symbolicDerivative(div) {
    if (!isNode(div, "Divide")) return null
    const num = factorsOf(div[1]), den = factorsOf(div[2], true), order = symbolicOrder(num[0])
    if (order == null || den.length !== 2 || diffOrder(den[0]) !== 1 || !isNode(den[1], "Power") || !isSym(den[1][1]) ||
        JSON.stringify(den[1][2]) !== JSON.stringify(order)) return null
    const rest = num.slice(1)
    return { f: rest.length === 0 ? null : rest.length === 1 ? rest[0] : ["InvisibleOperator", ...rest], x: den[1][1], order }
}
const nthDerivative = (f, { x, order }) => ({ kind: "op", op: "Derivative", args: [toCanonical(f), toCanonical(x), toCanonical(order)] })

// Divide(d·f, d·x) → Derivative(f, x); Divide(d²·f, d·x²) → Derivative(Derivative(f, x), x).
function tryDerivative(head, args) {
    if (head !== "Divide") return null
    const symbolic = symbolicDerivative(["Divide", ...args])
    if (symbolic?.f) return nthDerivative(symbolic.f, symbolic)
    const num = matchDiff(args[0]), vars = matchDenominator(args[1])
    if (num && vars && vars.length === num.order) return derivative(num.expr, vars)
    return null
}
// The operator d/dt (∂²/∂x², −∂/∂t) in a product applies to the factors on its right.
const isDiffOperator = a => isNode(a, "Divide") && diffOrder(a[1]) && matchDenominator(a[2])?.length === diffOrder(a[1])
const isSymbolicOperator = a => symbolicDerivative(a) && !symbolicDerivative(a).f
function tryDiffOperator(args) {
    const isOp = a => isDiffOperator(a) || isSymbolicOperator(a)
    const i = args.findIndex(a => isOp(a) || (isNode(a, "Negate") && isOp(a[1])))
    if (i < 0 || i === args.length - 1) return null
    const negated = isNode(args[i], "Negate"), operator = negated ? args[i][1] : args[i]
    const rest = args.slice(i + 1), operand = rest.length === 1 ? rest[0] : ["InvisibleOperator", ...rest]
    let applied = isSymbolicOperator(operator) ? nthDerivative(operand, symbolicDerivative(operator)) : derivative(operand, matchDenominator(operator[2]))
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
// −∇Φ is the negated gradient; ⟨A⟩² squares the bracket, as it reads (the bracket
// comes back as Braket followed by (A)²).
const opName = a => typeof a === "string" && a in NABLA_OPS ? a : isNode(a, "Negate") && typeof a[1] === "string" && a[1] in NABLA_OPS ? a[1] : null
function tryNabla(args) {
    const i = args.findIndex(opName)
    if (i < 0 || i === args.length - 1) return null
    const op = NABLA_OPS[opName(args[i])], negated = isNode(args[i], "Negate")
    const takes = DIRAC.has(op) ? args.slice(i + 1, i + 2) : args.slice(i + 1)
    const operand = takes.length === 1 ? takes[0] : ["InvisibleOperator", ...takes]
    const squared = DIRAC.has(op) && isNode(operand, "Power") && isNode(operand[1], "Delimiter") && operand[1].length === 2
    let applied = squared ? { kind: "op", op: "Power", args: [{ kind: "op", op, args: [toCanonical(operand[1][1])] }, toCanonical(operand[2])] }
        : { kind: "op", op, args: [toCanonical(operand)] }
    if (negated) applied = { kind: "op", op: "Negate", args: [applied] }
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
        if (h === "OverBar") h = "Mean"
        // Compute Engine records how a bracket was drawn as a quoted string, "'(,)'" or
        // "'['": typography, not a quantity of the formula.
        if (h === "Delimiter" && args.length === 2 && isStyle(args[1])) args = args.slice(0, 1)
        if (h === "Delimiter" && args.length === 1) return toCanonical(args[0]) // strip grouping parens
        // [a + b] is grouping too: Compute Engine reads square brackets as a list.
        if (h === "List" && args.length === 1 && !isNode(args[0], "List") && !isNode(args[0], "Sequence")) return toCanonical(args[0])
        // ŷᵢ is the accent on yᵢ, as ŷ is on y: the estimate is not the quantity (ŷᵢ − yᵢ)
        if (h === "Subscript" && Array.isArray(args[0]) && ACCENTED.test(args[0][0]) && args[0].length === 2 && isSym(args[0][1]))
            return toCanonical([args[0][0], ["Subscript", args[0][1], args[1]]])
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
            args = evaluations(infix(args.filter(a => !(isNode(a, "HorizontalSpacing") && Math.abs(a[1]) < 18))))
            if (args.length === 1) return toCanonical(args[0])
            return tryNabla(args) || tryPartialProduct(args) || tryDiffOperator(args) || finishOp(h, args)
        }
        return finishOp(h, args)
    }
    return { kind: "var", name: String(node) }
}

// v × B between vectors and f ∗ g between functions (marked in cleanLatex) bind
// their two neighbours: q v × B = q·(v × B).
const INFIX = new Set(["Cross", "Convolve"])
function infix(args) {
    for (let i; (i = args.findIndex((a, k) => INFIX.has(a) && k > 0 && k < args.length - 1)) >= 0;)
        args = [...args.slice(0, i - 1), [args[i], args[i - 1], args[i + 1]], ...args.slice(i + 2)]
    return args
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
// An argument is a symbol or number, a primed or hatted symbol (H′, x̂), or itself a
// call: f(k(t)) is f of k(t) — a product would need no parentheses round k(t).
const isCall = a => (isNode(a, "InvisibleOperator") && a.length === 3 && isSym(a[1]) && !!argumentsOf(a[2])) ||
    (Array.isArray(a) && typeof a[0] === "string" && isVariableHead(a[0]) && !KNOWN_HEADS.has(a[0]) && a.length > 1 && a.slice(1).every(plainArg))
const plainArg = a => isSym(a) || isNum(a) || isCall(a) ||
    ((isNode(a, "Prime") || STYLE_WRAPPERS.has(a?.[0]) || /^Over[A-Z]/.test(a?.[0])) && isSym(a[1])) ||
    (isNode(a, "Given") && a.slice(1).every(plainArg))
function argumentsOf(d) {
    const items = bracketed(d)
    return items?.length && items.every(plainArg) ? items : null
}
// A shifted argument: δ(r − rᵢ), v(t − tⱼ), s(t + Δt) — a variable moved by an
// instance or an increment of itself is where a function is evaluated, not a factor.
const symKey = n => typeof n === "string" ? n : isNode(n, "Subscript") ? symName(n[1]) + "_" + flattenSub(n[2]) : null
const isIncrement = (d, x) => (isNode(d, "InvisibleOperator") && d.length === 3 && d[1] === "Delta" && d[2] === x) || d === "Δ" + x
function shiftOf(d) {
    const items = bracketed(d)
    if (items?.length !== 1 || !isNode(items[0], "Add") || items[0].length !== 3) return null
    const [, x, y] = items[0], by = isNode(y, "Negate") ? y[1] : y
    return isSym(x) && (symKey(by)?.startsWith(symKey(x) + "_") || isIncrement(by, x)) ? items : null
}
const ASYMPTOTIC = new Set(["Theta", "Omega"])
const functionOnly = a => typeof a === "string" && applied.has(a) && !bare.has(a)
function evaluations(args) {
    const out = []
    for (let i = 0; i < args.length; i++) {
        const a = args[i], b = args[i + 1], plain = argumentsOf(b), items = bracketed(b)
        if (plain && isSym(a)) { out.push(["Apply", a, ...plain]); i++ }
        // V̄(q), q̃(θ), Q̂(s, a): an accented function, called
        else if (plain && Array.isArray(a) && ACCENTED.test(a[0]) && a.length === 2 && isSym(a[1])) { out.push(["Apply", a, ...plain]); i++ }
        else if (isSym(a) && shiftOf(b)) { out.push(["Apply", a, ...shiftOf(b)]); i++ }
        // fᵢ(S)²: the call, squared
        else if (isSym(a) && isNode(b, "Power") && argumentsOf(b[1])) { out.push(["Power", ["Apply", a, ...argumentsOf(b[1])], b[2]]); i++ }
        // ψ²(t) is ψ(t)², as sin²x is (sin x)²; c^k(H) calls the function c^k
        else if (plain && isNode(a, "Power") && isSym(a[1])) {
            out.push(isNum(a[2]) ? ["Power", ["Apply", a[1], ...plain], a[2]] : ["Apply", `${symKey(a[1]) ?? symName(a[1])}^${flattenSub(a[2])}`, ...plain]); i++
        }
        // (f ∗ g)(x)
        else if (plain && isNode(a, "Delimiter") && a.length === 2 && Array.isArray(a[1]) && a[1].some(x => INFIX.has(x))) { out.push(["Apply", a, ...plain]); i++ }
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

// ── superscripts that are not powers ──────────────────────────────────────────
// Typeset mathematics puts labels, indices and orders where exponents go, and
// Compute Engine reads every one as a power. readNotation makes them part of
// the symbol's name (x^(l) is one quantity, as x_l is) or, for a transpose, the
// operation. Only for formulas typeset as LaTeX or presentation MathML: content
// MathML (BioModels) and code (Wikifunctions) say outright what is a power.
//   x^{(n)}, f^{[i]}        a bracketed superscript: an order, a sequence index, a label
//   P^{\mathrm{st}}, x^{eq}  a word: a label (stationary, equilibrium), as is an upright letter
//   A^{\mathsf T}           the transpose
//   ℙ^θ, 𝔼^ℚ               over a double-struck letter: the measure
//   R^γ_{βγδ}, g^{αβ}      a tensor index: up and down on the same symbol, or Greek letters in a row
//   S_0^i + I_0^i = N^i     i or j over several symbols, in no sum, nowhere else, and none of
//                           them raised to anything else (1/r^i over 1/r^N is a power): whose it is
//   x_1^{eq}, m_a^{eq}      one run of letters over several symbols: a label they share
//   R_t^b − R_t^l, s_k^i     one subscripted symbol with several single letters over it,
//                           and nothing else: which one it is
//   θ_i^{t+Δt} = θ̄_i^t      a time step over a symbol: t over any symbol of the formula is the time
//   u_j^{n+1} = u_j^n − …   time levels: the same symbol at n + 1 and at n, on a grid (subscripted)
//                           or beside a Δt, makes n, n ± 1, n + ½ over that symbol levels
// It also reads LAI_i, RWT, MTTF — three or more capitals in a row, none of them used
// on its own anywhere else in the formula — as one name, an acronym: (A + UCV)⁻¹,
// with A, C and V also alone, stays a product of matrices.
const GREEK = new Set(("alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi " +
    "omicron pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega EulerGamma GoldenRatio").split(" "))
const isBase = n => typeof n === "string" ? !REAL_CONSTANTS.has(n) && !(n in CONST_ALIAS) && n !== "ExponentialE" && n !== "e"
    : (isNode(n, "Subscript") && isBase(n[1])) || (Array.isArray(n) && STYLE_WRAPPERS.has(n[0]) && isBase(n[1])) || /^Over[A-Z]/.test(n?.[0]) && isBase(n[1])
const baseName = n => typeof n === "string" ? n : isNode(n, "Subscript") ? symName(n[1]) + "_" + flattenSub(n[2]) : Array.isArray(n) && n.length > 1 ? baseName(n[1]) : String(n?.sym ?? n)
const baseRoot = n => typeof n === "string" ? n.split("_")[0] : Array.isArray(n) && n.length > 1 ? baseRoot(n[1]) : String(n?.sym ?? n)
const letters = n => typeof n === "string" ? [n] : isNode(n, "InvisibleOperator") && n.slice(1).every(a => typeof a === "string") ? n.slice(1) : null
const supName = s => isNode(s, "Delimiter") ? `(${flattenSub(s[1])})` : isNode(s, "List") ? `[${s.slice(1).map(flattenSub).join(",")}]` : flattenSub(s)
const isWord = s => typeof s === "string" && (/^[a-z]{2,}$/.test(s) || /^[A-Z]{2,}$/.test(s)) && !GREEK.has(s)
const TRANSPOSE = new Set(["True", "T_upright", "T_sansserif", "top", "intercal"]) // CE reads \mathsf{T} as True

const capital = a => (typeof a === "string" && /^[A-Z]$/.test(a)) || a === "CatalanConstant" // CE reads G as Catalan's constant
// EC₅₀, IC₅₀, LD₅₀: a capital before a capital marked 50 is the half-maximal dose's name, not a product
const fifty = a => (typeof a === "string" && /^[A-Z]_50$/.test(a)) || (isNode(a, "Subscript") && capital(a[1]) && String(a[2]?.num ?? a[2]) === "50")
function halfMaximal(args) {
    const out = []
    for (let i = 0; i < args.length; i++) {
        const a = args[i], b = args[i + 1], c = isNode(b, "Power") ? b[1] : b
        if (!(lead(a) && fifty(c))) { out.push(a); continue }
        const name = `${lead(a)}${tail(c)}_50`, named = isNode(b, "Power") ? ["Power", name, b[2]] : name
        out.push(isNode(a, "Negate") ? ["Negate", named] : named); i++
    }
    return out
}
const letterOf = a => a === "CatalanConstant" ? "G" : a
// A factor's capital: plain (A), negated as a run's first (−R W T), subscripted as its last (I_i, Compute Engine's "I_i").
const lead = a => capital(a) ? letterOf(a) : isNode(a, "Negate") && capital(a[1]) ? letterOf(a[1]) : null
const tail = a => capital(a) ? letterOf(a) : isNode(a, "Subscript") && capital(a[1]) ? letterOf(a[1]) : typeof a === "string" && /^[A-Z]_./.test(a) ? a[0] : null
// Maximal runs of three or more capitals in a product's factors: [start, end).
function capitalRuns(args) {
    const runs = []
    for (let i = 0; i < args.length;) {
        if (!lead(args[i])) { i++; continue }
        let j = i + 1
        while (j < args.length && capital(args[j])) j++
        if (j < args.length && !capital(args[j]) && tail(args[j])) j++
        if (j - i >= 3) runs.push([i, j])
        i = j
    }
    return runs
}
function acronymOf(run) {
    const first = run[0], last = run.at(-1)
    const name = [lead(first), ...run.slice(1).map(tail)].join("")
    const sub = isNode(last, "Subscript") ? last[2] : typeof last === "string" && /^[A-Z]_./.test(last) ? last.slice(2) : null
    const node = sub == null ? name : ["Subscript", name, sub]
    return isNode(first, "Negate") ? ["Negate", node] : node
}
export function readNotation(mathjson) {
    // What the formula's subscripts carry, per symbol: R_{βγδ} → R: β, γ, δ
    const down = new Map(), bound = new Set(), elsewhere = new Set(), runs = new Map(), basesOf = new Map(), supsOf = new Map(), steps = new Set()
    // "root|n" from u_j^{n+1} (levels) or u^{n+1} (gridless, levels only beside a Δt); at: "root|n" from u^n
    const levels = new Set(), gridded = new Set(), at = new Set()
    let increment = false
    const add = (map, k, v) => map.set(k, (map.get(k) || new Set()).add(v))
    const note = (root, n) => { for (const l of [n].flat(Infinity)) if (typeof l === "string") down.set(root, (down.get(root) || new Set()).add(l)) }
    const alone = new Set() // capitals used on their own
    const scan = (n, place) => {
        if ((isNode(n, "InvisibleOperator") && n.some((x, i) => x === "Delta" && typeof n[i + 1] === "string")) || (typeof n === "string" && n.startsWith("Δ"))) increment = true
        if (typeof n === "string" && tail(n)) alone.add(tail(n))
        if (isNode(n, "Subscript") && capital(n[1])) alone.add(letterOf(n[1]))
        if (isNode(n, "InvisibleOperator")) {
            const runs = capitalRuns(n.slice(1)), inRun = new Set()
            for (const [i, j] of runs) for (let k = i; k < j; k++) inRun.add(k)
            n.slice(1).forEach((a, k) => inRun.has(k) ? null : scan(a, place))
            return
        }
        if (typeof n === "string") { // x_1, as Compute Engine names it
            if (n.includes("_")) note(n.split("_")[0], n.split("_").slice(1))
            if (place === "free") elsewhere.add(n)
            return
        }
        if (!Array.isArray(n)) return
        const [h, ...a] = n
        if (h === "Subscript") { note(baseRoot(a[0]), a[1]); scan(a[0], place); return scan(a[1], "sub") }
        if (h === "Tuple" && typeof a[0] === "string") bound.add(a[0])
        if (h === "Power" && isBase(a[0])) {
            const run = letters(a[1])
            if (run && run.length >= 2) add(runs, run.join(" "), baseName(a[0]))
            add(basesOf, JSON.stringify(a[1]), baseName(a[0])); add(supsOf, baseName(a[0]), JSON.stringify(a[1]))
            if (isNode(a[1], "Add") && a[1].length === 3 && typeof a[1][1] === "string" && isIncrement(a[1][2], a[1][1])) steps.add(a[1][1])
            if (typeof a[1] === "string") at.add(`${baseRoot(a[0])}|${a[1]}`)
            if (isNode(a[1], "Add") && a[1].length === 3 && typeof a[1][1] === "string" && a[1][2] === 1)
                ((isNode(a[0], "Subscript") || (typeof a[0] === "string" && a[0].includes("_"))) ? levels : gridded).add(`${baseRoot(a[0])}|${a[1][1]}`)
            scan(a[0], place); return scan(a[1], "sup")
        }
        a.forEach(x => scan(x, place))
    }
    scan(mathjson, "free")
    const label = (base, sup) => {
        if (isNode(sup, "Delimiter") || isNode(sup, "List")) return true
        if (isWord(sup) || (typeof sup === "string" && /_(upright|doublestruck|fraktur|calligraphic)$/.test(sup))) return true
        if (typeof base === "string" && base.endsWith("_doublestruck") || isNode(base, "Subscript") && String(base[1]).endsWith("_doublestruck")) return !isNum(sup)
        if (isNode(sup, "Add") && sup.length === 3 && steps.has(sup[1]) && isIncrement(sup[2], sup[1])) return true // θ^{t+Δt}
        // u_j^{n+1}, u_{j+1}^n, u^{n−1}, u^{n+½}: time levels of a scheme
        const level = l => { const k = `${baseRoot(base)}|${l}`; return typeof l === "string" && at.has(k) && (levels.has(k) || (increment && gridded.has(k))) }
        if (level(sup) || (isNode(sup, "Add") && sup.length === 3 && level(sup[1]) && (isNum(sup[2]) || isNode(sup[2], "Negate") || isNode(sup[2], "Divide") || isNode(sup[2], "Rational") || sup[2] === "Half"))) return true
        const run = letters(sup)
        if (!run) return false
        if (run.length === 1 && steps.has(run[0])) return true // θ̄^t beside θ^{t+Δt}
        // R_t^b − R_t^l: a subscripted symbol raised only to single letters, two or more of them
        const sups = isBase(base) ? [...(supsOf.get(baseName(base)) || [])].map(x => letters(JSON.parse(x))) : []
        if (run.length === 1 && (isNode(base, "Subscript") || (typeof base === "string" && base.includes("_"))) &&
            sups.length >= 2 && sups.every(r => r?.length === 1)) return true
        // R^γ_{βγδ} (Compute Engine may have run the subscript into the name: R_betagammadelta)
        const subs = [...(down.get(baseRoot(base)) || [])], greek = l => l === "EulerGamma" ? "gamma" : l === "GoldenRatio" ? "phi" : l
        const indexed = l => subs.some(s => s === l || (GREEK.has(l) && s.includes(greek(l))))
        if ((isNode(base, "Subscript") || (typeof base === "string" && base.includes("_"))) && run.every(indexed)) return true
        if (run.length >= 2 && run.every(l => GREEK.has(l))) return true // g^{αβ}
        if (run.length === 1 && (run[0] === "i" || run[0] === "j")) {
            const bases = basesOf.get(JSON.stringify(sup)) || new Set()
            return !bound.has(run[0]) && !elsewhere.has(run[0]) && bases.size >= 2 && [...bases].every(b => supsOf.get(b).size === 1)
        }
        if (run.length >= 2 && run.every(l => /^[a-z]$/i.test(l))) return run.length >= 3 || (runs.get(run.join(" "))?.size ?? 0) >= 2
        return false
    }
    const acronym = run => [lead(run[0]), ...run.slice(1).map(tail)].every(l => !alone.has(l))
    const rewrite = n => {
        if (!Array.isArray(n)) return n
        if (isNode(n, "InvisibleOperator")) {
            let args = halfMaximal(n.slice(1))
            for (const [i, j] of capitalRuns(args).reverse()) {
                const run = args.slice(i, j)
                if (!acronym(run)) continue
                args = [...args.slice(0, i), acronymOf(run), ...args.slice(j)]
            }
            if (args.length === 1) return rewrite(args[0])
            n = ["InvisibleOperator", ...args]
        }
        if (n[0] === "Power" && n.length === 3 && n[1] !== "ExponentialE" && n[1] !== "e") {
            const [, base, sup] = n
            if (TRANSPOSE.has(sup)) return ["Transpose", rewrite(base)]
            if (label(base, sup)) return isBase(base) ? `${baseName(base)}^${supName(sup)}` : ["Superscript", rewrite(base), sup]
        }
        return n.map((x, i) => (i === 0 ? x : rewrite(x)))
    }
    return rewrite(mathjson)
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
        // −u(x) and u′(x) apply u as u(x) does; so does F ∗ G, a convolution of functions
        const name = typeof a === "string" ? a : (isNode(a, "Negate") || isNode(a, "Prime")) && typeof a[1] === "string" ? a[1] : null
        if (product && name && (rest[i - 1] === "Convolve" || rest[i + 1] === "Convolve")) applied.add(name)
        else if (product && name && (argumentsOf(rest[i + 1]) || bracketed(rest[i + 1])?.length > 1 || shiftOf(rest[i + 1]))) applied.add(name)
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
