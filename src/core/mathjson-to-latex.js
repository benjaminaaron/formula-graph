// MathJSON → LaTeX, for display only, covering the heads Content MathML produces
// (content-mathml.js). Compute Engine can serialise MathJSON too, but at ~10 ms a
// formula — and slower as its symbol table grows — which is hours for BioModels.
// Symbols follow SBML naming: k_cat → k_{\mathrm{cat}}, Glc → \mathrm{Glc}.
const GREEK = new Set(["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda",
    "mu", "nu", "xi", "pi", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega",
    "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Upsilon", "Phi", "Psi", "Omega"])
const FUNCS = { Sin: "\\sin", Cos: "\\cos", Tan: "\\tan", Cot: "\\cot", Sec: "\\sec", Csc: "\\csc",
    Sinh: "\\sinh", Cosh: "\\cosh", Tanh: "\\tanh", Coth: "\\coth", Ln: "\\ln", Max: "\\max", Min: "\\min",
    Arcsin: "\\arcsin", Arccos: "\\arccos", Arctan: "\\arctan" }
const RELATIONS = { Equal: "=", NotEqual: "\\ne", Less: "<", Greater: ">", LessEqual: "\\le", GreaterEqual: "\\ge",
    And: "\\land", Or: "\\lor", Xor: "\\veebar", Implies: "\\Rightarrow" }
const CONSTANTS = { Pi: "\\pi", ExponentialE: "e", PositiveInfinity: "\\infty", True: "\\text{true}", False: "\\text{false}", NaN: "\\text{NaN}" }

const text = s => s.replace(/[_&%$#{}]/g, c => "\\" + c)
function symbol(name) {
    if (CONSTANTS[name]) return CONSTANTS[name]
    if (/^[A-Za-z]$/.test(name)) return name
    if (GREEK.has(name)) return "\\" + name
    const sub = /^([A-Za-z]+)_(.+)$/.exec(name)
    if (sub) return `${symbol(sub[1])}_{${/^[A-Za-z0-9]$/.test(sub[2]) ? sub[2] : `\\mathrm{${text(sub[2])}}`}}`
    return `\\mathrm{${text(name)}}`
}

const PREC = { Equal: 1, NotEqual: 1, Less: 1, Greater: 1, LessEqual: 1, GreaterEqual: 1, And: 0, Or: 0, Xor: 0, Implies: 0,
    Add: 2, Negate: 3, Multiply: 3, Divide: 4, Power: 5 }
const prec = n => Array.isArray(n) ? PREC[n[0]] ?? 6 : typeof n === "number" && n < 0 ? 3 : 6
const wrap = (n, min) => prec(n) < min ? `\\left(${latex(n)}\\right)` : latex(n)
const args = a => a.map(latex).join(", ")

export function latex(n) {
    if (typeof n === "number") return Number.isInteger(n) ? String(n) : String(n).replace(/e([+-]?\d+)$/, "\\times 10^{$1}")
    if (typeof n === "string") return symbol(n)
    if (!Array.isArray(n)) return String(n)
    const [h, ...a] = n
    if (RELATIONS[h]) return a.map(x => wrap(x, PREC[h] + 1)).join(` ${RELATIONS[h]} `)
    switch (h) {
        case "Add": return a.map((x, i) => i === 0 ? wrap(x, 2)
            : Array.isArray(x) && x[0] === "Negate" ? `- ${wrap(x[1], 3)}`
            : typeof x === "number" && x < 0 ? `- ${latex(-x)}` : `+ ${wrap(x, 2)}`).join(" ")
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
