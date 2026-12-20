// Dimensional analysis of a canonical formula. A symbol's dimension comes from what
// it stands for — the quantity its source names (rec.quantities), whose ISQ
// dimension the sources record (fetch-dimensions.js). Where every symbol of an
// equation has one, both sides can be compared: a mismatch points at a symbol
// assigned the wrong quantity, or a formula that is not what its label says.
//
// A dimension is a vector of exponents over the ISQ base quantities, kept as an
// object { L: 1, T: -1 }; {} is dimensionless.
export const BASE = ["L", "M", "T", "I", "Θ", "N", "J"]
const TEX_BASE = { L: "L", M: "M", T: "T", I: "I", Theta: "Θ", "\\Theta": "Θ", "Θ": "Θ", N: "N", J: "J" }

// "\mathsf{M} \mathsf{L}^{2} \mathsf{T}^{-2}" → { M: 1, L: 2, T: -2 }; null if unreadable.
export function parseDimension(tex) {
    const s = tex.replace(/\\(?:mathsf|mathrm|textsf|text|operatorname)\s*\{([^{}]*)\}/g, "$1").replace(/\\[,;:! ]|\\cdot|\\,|~/g, " ").trim()
    if (/^\(?1\)?$/.test(s) || s === "") return {}
    const dim = {}
    const re = /(\\?Theta|Θ|[LMTINJ])\s*(?:\^\s*(?:\{\s*([^{}]*(?:\{[^{}]*\}[^{}]*)*?)\s*\}|(-?\d+)))?/y
    let i = 0
    while (i < s.length) {
        if (/\s/.test(s[i])) { i++; continue }
        re.lastIndex = i
        const m = re.exec(s)
        if (!m) return null
        // Exponents: 2, -2, 1/2, \frac{1}{2}, -\frac{1}{2}
        const e = /^(-?)\s*(\d+)(?:\s*\/\s*(\d+))?$/.exec((m[2] ?? m[3] ?? "1").replace(/\\frac\s*\{(\d+)\}\s*\{(\d+)\}/, "$1/$2"))
        if (!e) return null
        const base = TEX_BASE[m[1]]
        dim[base] = (dim[base] || 0) + (e[1] ? -1 : 1) * +e[2] / (e[3] ? +e[3] : 1)
        i = re.lastIndex
    }
    return clean(dim)
}

const clean = d => Object.fromEntries(Object.entries(d).filter(([, n]) => Math.abs(n) > 1e-9))
// Zero has every dimension (∇·B = 0, x − x₀ = 0): ZERO matches anything, and a
// product with it stays zero.
const ZERO = Object.freeze({ zero: true })
const add = (a, b, k = 1) => {
    if (b === ZERO && k < 0) throw new Unknown("division by zero")
    if (a === ZERO || b === ZERO) return ZERO
    const r = { ...a }; for (const [x, n] of Object.entries(b)) r[x] = (r[x] || 0) + k * n; return clean(r)
}
const scale = (a, k) => a === ZERO ? ZERO : clean(Object.fromEntries(Object.entries(a).map(([x, n]) => [x, n * k])))
export const equal = (a, b) => {
    if (a === ZERO || b === ZERO) return true
    const k = new Set([...Object.keys(a), ...Object.keys(b)]); return [...k].every(x => Math.abs((a[x] || 0) - (b[x] || 0)) < 1e-9)
}
const NONE = {}

// { L: 1, T: -1 } → "L T⁻¹"; {} → "1" (dimensionless).
const SUP = { "-": "⁻", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", ".": "·", "/": "ᐟ" }
export function formatDimension(d) {
    if (d === ZERO) return "0"
    const exp = n => {
        if (Number.isInteger(n)) return String(n)
        const q = [2, 3, 4, 6].find(q => Math.abs(n * q - Math.round(n * q)) < 1e-9)
        return q ? `${Math.round(n * q)}/${q}` : String(+n.toFixed(3))
    }
    const parts = BASE.filter(b => d[b]).map(b => d[b] === 1 ? b : b + exp(d[b]).replace(/[-\d./]/g, c => SUP[c]))
    return parts.length ? parts.join(" ") : "1"
}

// Relations whose operands must share a dimension, functions whose argument must
// be dimensionless, and operators that keep their argument's dimension.
const SAME = new Set(["Equal", "NotEqual", "Less", "LessEqual", "Greater", "GreaterEqual", "Approx", "Add", "Subtract", "Max", "Min"])
const PURE = new Set(["Exp", "Ln", "Log", "Sin", "Cos", "Tan", "Cot", "Sec", "Csc", "Sinh", "Cosh", "Tanh", "Coth",
    "Arcsin", "Arccos", "Arctan", "Arsinh", "Arcosh", "Artanh", "Erf", "Erfc"])
const KEEP = new Set(["Negate", "Abs", "Delimiter", "Floor", "Ceil", "Round", "Conjugate", "Transpose", "Re", "Im"])

class Mismatch extends Error {
    constructor(op, dims) { super(`${op}: ${dims.map(formatDimension).join(" vs ")}`); this.op = op; this.dims = dims }
}
class Unknown extends Error {}

// The dimension of a canonical node, given each variable's. Throws Unknown when a
// variable or an operator cannot be resolved, Mismatch when operands disagree.
function dimOf(n, vars) {
    if (n.kind === "num") return n.value === 0 ? ZERO : NONE
    if (n.kind === "const") return NONE
    if (n.kind === "var") { if (!vars[n.name]) throw new Unknown(n.name); return vars[n.name] }
    if (n.kind !== "op") throw new Unknown(n.kind)
    const { op, args } = n
    if (op === "Multiply") return args.reduce((d, a) => add(d, dimOf(a, vars)), NONE)
    if (op === "Divide") return add(dimOf(args[0], vars), dimOf(args[1], vars), -1)
    if (op === "Sqrt") return scale(dimOf(args[0], vars), 1 / 2)
    if (op === "Root" && args[1]?.kind === "num") return scale(dimOf(args[0], vars), 1 / args[1].value)
    if (op === "Power") {
        const base = dimOf(args[0], vars)
        if (args[1]?.kind === "num") return scale(base, args[1].value)
        if (!equal(base, NONE)) {
            const ex = args[1]?.kind === "op" && args[1].op === "Negate" && args[1].args[0]?.kind === "num" ? -args[1].args[0].value : null
            if (ex != null) return scale(base, ex)
            throw new Unknown("Power")
        }
        if (!equal(dimOf(args[1], vars), NONE)) throw new Mismatch("exponent", [dimOf(args[1], vars), NONE])
        return NONE
    }
    if (op === "Derivative" || op === "PartialDerivative") {
        // (Derivative f x) or (Derivative f x n): df/dx — and dⁿf/dxⁿ.
        const order = args[2]?.kind === "num" ? args[2].value : 1
        return add(dimOf(args[0], vars), dimOf(args[1], vars), -order)
    }
    if (op === "Grad" || op === "Div" || op === "Curl") return add(dimOf(args[0], vars), { L: -1 })
    if (op === "Laplacian") return add(dimOf(args[0], vars), { L: -2 })
    if (SAME.has(op)) {
        // Operands share one dimension, which a sum carries — and so does a relation
        // nested in another, as in a chain E = hν = hc/λ.
        const ds = args.map(a => dimOf(a, vars))
        const known = ds.filter(d => d !== ZERO)
        if (!known.every(d => equal(d, known[0]))) throw new Mismatch(op, known)
        return known[0] ?? ZERO
    }
    if (PURE.has(op)) {
        for (const a of args) { const d = dimOf(a, vars); if (!equal(d, NONE)) throw new Mismatch(op, [d, NONE]) }
        return NONE
    }
    if (KEEP.has(op) && args.length === 1) return dimOf(args[0], vars)
    throw new Unknown(op)
}

// Check a record: rec.quantities maps its variables to quantity URIs; dimensions
// maps those URIs to TeX dimensions. Returns null when the formula cannot be checked
// (not a relation, or some symbol or operator has no known dimension), else
// { consistent, sides: [dimension text…], reason? }.
export function checkDimensions(rec, dimensions) {
    const c = rec.canonical
    if (rec.status !== "ok" || !c || c.kind !== "op" || !SAME.has(c.op) || ["Add", "Subtract", "Max", "Min"].includes(c.op)) return null
    // A formula of numbers alone (2 + 2 = 4) has nothing to check.
    const hasVar = n => n.kind === "var" || (n.kind === "op" && n.args.some(hasVar))
    if (!hasVar(c)) return null
    const vars = {}
    for (const [name, q] of Object.entries(rec.quantities || {})) {
        const tex = dimensions[q.qk]?.tex
        const d = tex != null ? parseDimension(tex) : null
        if (d) vars[name] = d
    }
    try {
        const sides = c.args.map(a => dimOf(a, vars))
        const known = sides.filter(d => d !== ZERO)
        const consistent = known.every(d => equal(d, known[0]))
        return { consistent, sides: sides.map(formatDimension) }
    } catch (e) {
        if (e instanceof Mismatch) return { consistent: false, sides: e.dims.map(formatDimension), reason: `inside ${e.op}` }
        if (e instanceof Unknown) return null
        throw e
    }
}
