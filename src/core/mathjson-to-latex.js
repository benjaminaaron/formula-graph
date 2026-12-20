// MathJSON → LaTeX, for display only, covering the heads Content MathML produces
// (content-mathml.js) and those of the canonical shapes (motifs-lib.js shapeLatex). Compute Engine can serialise MathJSON too, but at ~10 ms a
// formula — and slower as its symbol table grows — which is hours for BioModels.
// Symbols follow SBML naming: k_cat → k_{\mathrm{cat}}, Glc → \mathrm{Glc}.
const GREEK = new Set(["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda",
    "mu", "nu", "xi", "pi", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega",
    "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Upsilon", "Phi", "Psi", "Omega"])
const FUNCS = { Sin: "\\sin", Cos: "\\cos", Tan: "\\tan", Cot: "\\cot", Sec: "\\sec", Csc: "\\csc",
    Sinh: "\\sinh", Cosh: "\\cosh", Tanh: "\\tanh", Coth: "\\coth", Ln: "\\ln", Max: "\\max", Min: "\\min",
    Arcsin: "\\arcsin", Arccos: "\\arccos", Arctan: "\\arctan" }
const RELATIONS = { Equal: "=", NotEqual: "\\ne", Less: "<", Greater: ">", LessEqual: "\\le", GreaterEqual: "\\ge",
    Approx: "\\approx", Similar: "\\sim", Proportional: "\\propto", Given: "\\mid", And: "\\land", Or: "\\lor", Xor: "\\veebar", Implies: "\\Rightarrow" }
const CONSTANTS = { Pi: "\\pi", ExponentialE: "e", PositiveInfinity: "\\infty", True: "\\text{true}", False: "\\text{false}", NaN: "\\text{NaN}" }

// Inside \mathrm a space must be written to show (a symbol named by a label: "base length").
const text = s => s.replace(/[_&%$#{}]/g, c => "\\" + c).replace(/~/g, "{\\sim}").replace(/\^/g, "\\wedge ").replace(/ /g, "\\ ")
function symbol(name) {
    if (CONSTANTS[name]) return CONSTANTS[name]
    // Compute Engine quotes a name it can't read as one identifier and keeps a
    // collapsed space as "<space>": 'K_i<space>c' is K_ic (as the web app shows it)
    if (/^'|'$|<space>/.test(name)) return symbol(name.replace(/^'+|'+$/g, "").replace(/<space>/g, ""))
    if (/^Δ./.test(name)) return `\\Delta ${symbol(name.slice(1))}` // an increment, Δx
    if (/^[A-Za-z]$/.test(name)) return name
    if (GREEK.has(name)) return "\\" + name
    const sub = /^([A-Za-z]+)_(.+)$/.exec(name)
    if (sub) return `${symbol(sub[1])}_{${/^[A-Za-z0-9]$/.test(sub[2]) ? sub[2] : `\\mathrm{${text(sub[2])}}`}}`
    return `\\mathrm{${text(name)}}`
}

const PREC = { Equal: 1, NotEqual: 1, Less: 1, Greater: 1, LessEqual: 1, GreaterEqual: 1, Approx: 1, Similar: 1, Proportional: 1, Given: 1, And: 0, Or: 0, Xor: 0, Implies: 0,
    Add: 2, Negate: 3, Multiply: 3, Divide: 4, Power: 5 }
// Display only: ["Color", "#rrggbb", x] is x in that colour (the comparison view
// colours each slot of a shape); its precedence and sign are x's.
const isColor = n => Array.isArray(n) && n[0] === "Color"
const paint = (c, s) => c ? `{\\color{${c}}${s}}` : s
const prec = n => isColor(n) ? prec(n[2]) : Array.isArray(n) ? PREC[n[0]] ?? 6 : typeof n === "number" && n < 0 ? 3 : 6
const wrap = (n, min) => prec(n) < min ? `\\left(${latex(n)}\\right)` : latex(n)
const args = a => a.map(latex).join(", ")
const isNegative = x => isColor(x) ? isNegative(x[2]) : (Array.isArray(x) && x[0] === "Negate") || (typeof x === "number" && x < 0)
const negated = f => isColor(f) ? ["Color", f[1], negated(f[2])] : Array.isArray(f) ? f[1] : -f
// A product with negated factors as its sign in front: b·(−c) → −(b·c).
const signed = x => {
    if (!Array.isArray(x) || x[0] !== "Multiply" || !x.slice(1).some(isNegative)) return x
    const factors = x.slice(1), odd = factors.filter(isNegative).length % 2 === 1
    const product = ["Multiply", ...factors.map(f => isNegative(f) ? negated(f) : f)]
    return odd ? ["Negate", product] : product
}
// A term of a sum: "+ x" or "− x", the sign outside a colour.
const term = x => {
    const c = isColor(x) ? x[1] : null, y = c ? x[2] : x
    if (Array.isArray(y) && y[0] === "Negate") return `- ${paint(c, wrap(y[1], 3))}`
    if (typeof y === "number" && y < 0) return `- ${paint(c, latex(-y))}`
    return `+ ${paint(c, wrap(y, 2))}`
}

export function latex(n) {
    if (typeof n === "number") return Number.isInteger(n) ? String(n) : String(n).replace(/e([+-]?\d+)$/, "\\times 10^{$1}")
    if (typeof n === "string") return symbol(n)
    if (!Array.isArray(n)) return String(n)
    const [h, ...a] = n
    if (h === "Color") return paint(a[0], latex(a[1]))
    if (RELATIONS[h]) return a.map(x => wrap(x, PREC[h] + 1)).join(` ${RELATIONS[h]} `)
    // As usually written: a product carries the sign of its negated factors in
    // front (b·(−c) is −b·c), and a sum starts with a positive term (1 − e^x).
    if (h === "Multiply" && a.some(isNegative)) return latex(signed(n))
    if (h === "Add" && a.some(x => signed(x) !== x)) return latex(["Add", ...a.map(signed)])
    if (h === "Add" && isNegative(a[0]) && a.some(x => !isNegative(x))) {
        const i = a.findIndex(x => !isNegative(x))
        return latex(["Add", a[i], ...a.filter((_, k) => k !== i)])
    }
    switch (h) {
        case "Add": return a.map((x, i) => i === 0 ? wrap(x, 2) : term(x)).join(" ")
        case "Negate": return `-${wrap(a[0], 3)}`
        case "Multiply": return a.map(x => wrap(x, 3)).join(" \\cdot ")
        case "Divide": return `\\frac{${latex(a[0])}}{${latex(a[1])}}`
        case "Power": return `${wrap(a[0], 6)}^{${latex(a[1])}}`
        case "Sqrt": return `\\sqrt{${latex(a[0])}}`
        case "Root": return `\\sqrt[${latex(a[1])}]{${latex(a[0])}}`
        case "Exp": return `e^{${latex(a[0])}}`
        case "Log": return a.length > 1 ? `\\log_{${latex(a[1])}}\\left(${latex(a[0])}\\right)` : `\\log\\left(${latex(a[0])}\\right)`
        case "Abs": return `\\left|${latex(a[0])}\\right|`
        case "Floor": return `\\lfloor ${latex(a[0])} \\rfloor`
        case "Ceil": return `\\lceil ${latex(a[0])} \\rceil`
        case "Factorial": return `${wrap(a[0], 6)}!`
        case "Not": return `\\lnot ${wrap(a[0], 6)}`
        case "Mod": return `${wrap(a[0], 4)} \\bmod ${wrap(a[1], 4)}`
        case "PartialDerivative": return `\\frac{\\partial ${wrap(a[0], 6)}}{${a.slice(1).map(x => `\\partial ${latex(x)}`).join(" \\, ")}}`
        case "Grad": return `\\nabla ${wrap(a[0], 6)}`
        case "Div": return `\\nabla \\cdot ${wrap(a[0], 6)}`
        case "Curl": return `\\nabla \\times ${wrap(a[0], 6)}`
        case "Laplacian": return `\\nabla^2 ${wrap(a[0], 6)}`
        case "Norm": return `\\left\\| ${latex(a[0])} \\right\\|`
        case "Transpose": return `${wrap(a[0], 6)}^{\\top}`
        case "Prime": return `${wrap(a[0], 6)}'`
        case "Tuple": return `\\left(${args(a)}\\right)`
        case "Sum": case "Product": case "Integrate": {
            // Bounds as Compute Engine writes them: (Tuple index lower upper), or (Tuple index).
            const [v, lo, hi] = Array.isArray(a[1]) && a[1][0] === "Tuple" ? a[1].slice(1) : [a[1]]
            const big = { Sum: "\\sum", Product: "\\prod", Integrate: "\\int" }[h]
            const limits = h === "Integrate"
                ? `${lo != null ? `_{${latex(lo)}}` : ""}${hi != null ? `^{${latex(hi)}}` : ""}`
                : `${v != null ? `_{${latex(v)}${lo != null ? ` = ${latex(lo)}` : ""}}` : ""}${hi != null ? `^{${latex(hi)}}` : ""}`
            return `${big}${limits} ${wrap(a[0], 3)}${h === "Integrate" && v != null ? ` \\, d${latex(v)}` : ""}`
        }
        case "Derivative": return `\\frac{d${latex(a[0]).length > 1 ? "\\," : ""}${latex(a[0])}}{d${latex(a[1] ?? "t")}}`
        case "Apply": return `${latex(a[0])}\\left(${args(a.slice(1))}\\right)`
        case "Which": {
            const rows = []
            for (let i = 0; i < a.length; i += 2) rows.push(`${latex(a[i + 1])} & ${a[i] === "True" ? "\\text{otherwise}" : `\\text{if } ${latex(a[i])}`}`)
            return `\\begin{cases} ${rows.join(" \\\\ ")} \\end{cases}`
        }
    }
    if (FUNCS[h]) return `${FUNCS[h]}\\left(${args(a)}\\right)`
    return `\\operatorname{${text(h)}}\\left(${args(a)}\\right)`
}
