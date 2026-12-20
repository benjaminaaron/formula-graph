// Shared source-agnostic pipeline: a list of MathML formulas → normalized records.
// Used by both mathmoddb/normalise.js (P989) and wikidata/normalise.js (P2534),
// since WDQS and the MaRDI portal both expose formulas as MathJax MathML.
//   MathML →(mathml-to-latex + cleanLatex)→ LaTeX →(split systems)→ per-equation
//         →(Compute Engine)→ MathJSON →(normalise)→ canonical AST record

import { ComputeEngine } from "@cortex-js/compute-engine"
import { MathMLToLaTeX } from "mathml-to-latex"
import { normalise, readNotation, toCanonical } from "./normalise.js"
import { texToMathml } from "./tex-to-mathml.js"

// Relations Compute Engine's LaTeX dictionary lacks. Registered as infix
// operators so they parse into named nodes instead of Error placeholders.
const EXTRA_LATEX = [
    { name: "Proportional", latexTrigger: ["\\propto"], kind: "infix", precedence: 245 },
    { name: "Similar", latexTrigger: ["\\sim"], kind: "infix", precedence: 245 },
    { name: "Given", latexTrigger: ["\\mid"], kind: "infix", precedence: 241 },
    { name: "Binomial", latexTrigger: ["\\binom"], kind: "expression",
      parse: p => ["Binomial", p.parseGroup() ?? "Nothing", p.parseGroup() ?? "Nothing"] },
]
// One engine configuration for formulas AND symbols, so both parse identically.
export function createEngine() {
    const ce = new ComputeEngine()
    ce.latexDictionary = [...ce.latexDictionary, ...EXTRA_LATEX]
    return ce
}

// Read a balanced {…} group starting at s[i] === "{"; returns [inner, indexAfter].
function group(s, i) {
    if (s[i] !== "{") return null
    let depth = 0
    for (let j = i; j < s.length; j++) {
        if (s[j] === "\\") { j++; continue }
        if (s[j] === "{") depth++
        else if (s[j] === "}" && --depth === 0) return [s.slice(i + 1, j), j + 1]
    }
    return null
}

// \underset{below}{op} → op_{below} for big operators and limits (mathml-to-latex
// emits MathML's munder this way). Balanced braces, so `j^{'}` below is fine.
const BIG_OP = /^\s*\\(sum|prod|coprod|int|iint|iiint|oint|bigcup|bigcap|bigoplus|bigotimes)\s*$/
const LIMIT_OP = /^\s*(max|min|sup|inf|lim|arg\s*max|arg\s*min|m a x|m i n)\s*$/
function underset(latex) {
    let out = "", i = 0
    for (let k; (k = latex.indexOf("\\underset", i)) >= 0;) {
        const below = group(latex, k + 9), op = below && group(latex, below[1])
        if (!op) break
        const big = BIG_OP.exec(op[0]), lim = LIMIT_OP.exec(op[0])
        out += latex.slice(i, k) + (big ? `\\${big[1]}_{${below[0]}}`
            : lim ? `\\${lim[1].replace(/\s/g, "")}_{${below[0]}}`
                : `{${op[0]}}_{${below[0]}}`)
        i = op[1]
    }
    return out + latex.slice(i)
}

// mathml-to-latex writes ONE multi-letter MathML identifier as an unspaced run
// (<mi>sin</mi> → "sin", <mi>Re</mi> → "Re") but separate identifiers spaced
// ("m g h"). Compute Engine reads any bare run as a product of letters (s·i·n),
// so mark the runs: known functions become commands (\sin → Sin), any other
// word one upright symbol (\mathrm{Re} → "Re"). Only for MathML-derived LaTeX —
// in hand-written TeX "ab" does mean a·b. Subscript labels (x_{max}) and the
// arguments of text/font commands are left alone.
const FUNCTIONS = new Set(("sin cos tan cot sec csc sinh cosh tanh coth arcsin arccos arctan " +
    "exp ln log lg gcd lcm max min sup inf arg").split(" "))
// Elementary functions set as text, \text{tanh}(βm): the function Compute Engine knows as \tanh.
const ELEMENTARY = "sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|coth|arcsin|arccos|arctan|exp|ln|log|lg"
// lim with its subscript (\mathrm{lim}_{…}, from MathML {\mathrm{lim}}_{…}) is a limit, which
// Compute Engine reads as \lim with \to. After underset(), which writes \underset{…}{lim} so.
const limits = latex => latex
    .replace(/(?:\{\s*)?\\(?:mathrm|operatorname|text)\s*\{\s*lim\s*\}(?:\s*\})?\s*(?=_)/g, "\\lim")
    .replace(/(\\lim\s*_\s*\{[^{}]*?)\\(?:long)?rightarrow(?![a-zA-Z])/g, "$1\\to ")
const VERBATIM_ARG = /^\\(text\w*|mathrm|mathbf|mathit|mathsf|mathtt|mathcal|mathbb|mathfrak|boldsymbol|operatorname|begin|end)$/
export function markIdentifiers(latex) {
    let out = "", i = 0
    const stack = [] // per open brace: { verbatim, begin }
    let pending = false // the next "{" opens a verbatim group ("begin" for \begin)
    while (i < latex.length) {
        const c = latex[i]
        if (c === "\\") { // copy a whole command; note if its argument is verbatim
            const m = /^\\([A-Za-z]+|.)/.exec(latex.slice(i))
            out += m[0]; i += m[0].length
            pending = m[0] === "\\begin" ? "begin" : VERBATIM_ARG.test(m[0])
            continue
        }
        if (c === "{") {
            const sub = /[_]\s*$/.test(out)
            stack.push({ verbatim: !!pending || sub || !!stack.at(-1)?.verbatim, begin: pending === "begin" })
            pending = false
            out += c; i++
            continue
        }
        if (c === "}") { // \begin{array}{lcr}: the column spec after the name is verbatim too
            pending = stack.pop()?.begin && latex[i + 1] === "{"
            out += c; i++
            continue
        }
        if (c === "_" && /[A-Za-z]/.test(latex[i + 1] || "")) { out += c + latex[i + 1]; i += 2; continue } // x_m
        const run = /^[A-Za-z]{2,}/.exec(latex.slice(i))
        if (run && !stack.at(-1)?.verbatim && !/\d$/.test(out)) { // "0pt" is a TeX dimension
            out += FUNCTIONS.has(run[0]) ? `\\${run[0]} ` : `\\mathrm{${run[0]}}`
            i += run[0].length
            continue
        }
        if (!/\s/.test(c)) pending = false
        out += c; i++
    }
    return out
}

// \genfrac{}{}{0pt}{}{a}{b} is MathML's stacked layout: inside ( ) a binomial
// coefficient, otherwise stacked conditions (under a sum) → "a, b". MathJax sizes
// a binomial's parentheses, which come back as \left(\right. … \left.\right).
function genfrac(latex) {
    let out = "", i = 0
    for (let k; (k = latex.indexOf("\\genfrac{}{}{0pt}{}", i)) >= 0;) {
        const top = group(latex, k + 19), bot = top && group(latex, top[1])
        if (!bot) break
        const open = /\\left\s*\(\s*(?:\\right\s*\.\s*)?$/.exec(latex.slice(i, k)), close = /^\s*(?:\\left\s*\.\s*)?\\right\s*\)/.exec(latex.slice(bot[1]))
        if (open && close) {
            out += latex.slice(i, k - open[0].length) + `\\binom{${top[0]}}{${bot[0]}}`
            i = bot[1] + close[0].length
        } else {
            out += latex.slice(i, k) + `${top[0]}, ${bot[0]}`
            i = bot[1]
        }
    }
    return out + latex.slice(i)
}

// Compute Engine silently DROPS the arguments of \max, \min, \sup and \inf when
// they come in [ ] or { } — "\max\{0, a\}" parses to an empty Max, no error.
// Rewrite those argument brackets to parentheses, matching \left…\right depth.
const EXTREMUM_OPEN = { "\\left[": ["\\left", /^\\right\s*\]/], "\\left\\{": ["\\left", /^\\right\s*\\\}/], "[": ["[", /^\]/], "\\{": ["\\{", /^\\\}/] }
function extremumArgs(latex) {
    const re = /\\(max|min|sup|inf)\s*(\\left\s*\[|\\left\s*\\\{|\[|\\\{)/g
    let out = "", i = 0
    for (let m; (m = re.exec(latex));) {
        const [opener, closer] = EXTREMUM_OPEN[m[2].replace(/\s+/g, "")]
        const sized = opener === "\\left", start = m.index + m[0].length
        // Find the matching close: count openers of the same kind (sized: any \left/\right).
        let depth = 1, j = start
        for (; j < latex.length; j++) {
            const rest = latex.slice(j)
            if (sized ? rest.startsWith("\\left") : rest.startsWith(opener)) depth++
            else if (sized ? rest.startsWith("\\right") : closer.test(rest)) { if (--depth === 0) break }
        }
        const after = depth === 0 && closer.exec(latex.slice(j))
        if (!after) continue // unbalanced or mismatched — leave it to the parser
        out += latex.slice(i, m.index) + `\\${m[1]}${sized ? "\\left(" : "("}` +
            extremumArgs(latex.slice(start, j)) + (sized ? "\\right)" : ")")
        i = j + after[0].length
        re.lastIndex = i
    }
    return out + latex.slice(i)
}

// Compute Engine can't parse several constructs that mathml-to-latex emits.
// Rewrite them at the LaTeX level (structure-preserving) before parsing:
//   - accents \overset{̂}{H} → {H}  (styling, irrelevant)
//   - vector calculus \nabla·/×/²/  → single operator symbols we recognise later
//   - \underset{k}{\sum} → \sum_{k};  \genfrac → \binom or a list (see genfrac)
//   - MathJax fences split across rows: \left(\right. … \left.\right) → \left( … \right)
//   - spellings CE lacks: \neq → \ne,  \| → \Vert,  \hdots and ". . ." → \ldots,
//     \textrm → \text,  "k !" → "k!" (CE reads a spaced ! as a missing operand),
//     primes as superscripts f^{'} / f^{′} → f' (CE reads only the bare prime)
//   - Dirac bra-ket ⟨ψ|H|ψ⟩ → Braket(ψ, H, ψ)
//   - Newton's dots, ẋ and ẍ (\dot, or an over-dot accent from MathML), are time
//     derivatives: → dx/dt, d²x/dt² (before accents are dropped as styling)
//   - a mixed partial ∂²u/∂x∂y: Compute Engine reads only the first ∂ of the
//     denominator, so each ∂x is braced: {∂x}{∂y}
const FENCE = String.raw`(\\[{}|]|\\[lr]?[vV]ert|[()[\]|])`
const BAL = String.raw`\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}` // a brace group, 3 levels deep
const RELATION_CMD = /^(=|<|>|\\(le|ge|leq|geq|approx|equiv|sim|simeq|cong|ne|neq|to|rightarrow|Rightarrow|propto))$/
// texvc's capital Greek letters that look Latin: \Beta is a B.
const LATIN_GREEK = { Alpha: "A", Beta: "B", Epsilon: "E", Zeta: "Z", Eta: "H", Iota: "I", Kappa: "K", Mu: "M", Nu: "N", Omicron: "O", Rho: "P", Tau: "T", Chi: "X" }
const DOTS = { "˙": 1, "̇": 1, ".": 1, "\\cdot": 1, "¨": 2, "̈": 2, "..": 2, "\\cdot\\cdot": 2, "⃛": 3, "...": 3, "\\cdot\\cdot\\cdot": 3 }
const DOT_CMD = { dot: 1, ddot: 2, dddot: 3 }
const ORDER = n => n === 1 ? "" : `^{${n}}`
function newtonDots(latex) {
    const operand = String.raw`(${BAL}|\\[A-Za-z]+|[A-Za-z])(\s*_\s*(?:${BAL}|[A-Za-z0-9]))?`
    // What is differentiated by (∂L/∂q̇: the velocity q̇) is a variable of its own,
    // named as Compute Engine names \mathrm{\dot q}: q_dot.
    const leibniz = (n, x, sub, at, s) => /(?:\\partial|\bd)\s*$/.test(s.slice(0, at))
        ? String.raw`${x.replace(/^\{\s*([^{}]*?)\s*\}$/, "$1")}_{\mathrm{${"d".repeat(n - 1)}dot}}${sub || ""}`
        : String.raw`{\frac{d${ORDER(n)} ${x}${sub || ""}}{d t${ORDER(n)}}}`
    return latex
        .replace(new RegExp(String.raw`\\overset\s*\{\s*(˙|̇|\.|¨|̈|\.\.|⃛|\.\.\.|(?:\\cdot\s*){1,3})\s*\}\s*` + operand, "g"), (m, dots, x, sub, at, s) => leibniz(DOTS[dots.replace(/\s+/g, "")], x, sub, at, s))
        .replace(new RegExp(String.raw`\\(dot|ddot|dddot)(?![a-zA-Z])\s*` + operand, "g"), (m, cmd, x, sub, at, s) => leibniz(DOT_CMD[cmd], x, sub, at, s))
}
// In a fraction's denominator holding several ∂: brace each ∂x, ∂x², ∂x_i.
function mixedPartials(latex) {
    return latex.replace(new RegExp(String.raw`(\\frac\s*${BAL}\s*)(${BAL})`, "g"), (m, num, den) =>
        (den.match(/\\partial(?![a-zA-Z])/g) || []).length < 2 ? m
            : num + den.replace(/\\partial(?![a-zA-Z])\s*((?:\\[A-Za-z]+|[A-Za-z])(?:\s*_\s*(?:\{[^{}]*\}|[A-Za-z0-9]))?(?:\s*\^\s*(?:\{[^{}]*\}|[0-9]))?)/g, "{\\partial $1}"))
}
// Compute Engine silently drops an absolute value \left|x\right| that follows a
// capital, C \left|e\right|^{2} → C², and |a| + C|b| → |a| + C; it reads the
// same bars as \lvert x\rvert. Only a \left| closed by its own \right| around
// something is one: the empty \left|\right| is how a norm's ‖ comes back from
// MathML, and Compute Engine takes most of a minute over an empty \lvert\rvert.
function absBars(latex) {
    const stack = [], swap = []
    for (const m of latex.matchAll(/\\(left|right)(?![a-zA-Z])\s*(\\[a-zA-Z]+|\\.|.)/g)) {
        if (m[1] === "left") { stack.push(m); continue }
        const open = stack.pop()
        if (open && open[2] === "|" && m[2] === "|" && latex.slice(open.index + open[0].length, m.index).trim())
            swap.push([open, "\\lvert "], [m, "\\rvert "])
    }
    let out = latex
    for (const [m, by] of swap.sort(([a], [b]) => b.index - a.index)) out = out.slice(0, m.index) + by + out.slice(m.index + m[0].length)
    return out
}
export function cleanLatex(latex) {
    return limits(absBars(braket(extremumArgs(underset(genfrac(mixedPartials(newtonDots(latex))
        // a relation with a note over it (\overset{def}{=}, \stackrel{!}{=}) is the relation
        .replace(new RegExp(String.raw`\\(?:overset|stackrel)\s*${BAL}\s*\{\s*([^{}]*?)\s*\}`, "g"), (m, rel) => RELATION_CMD.test(rel) ? ` ${rel} ` : m)
        // braces annotating a term (\underbrace{x+y}_{n}) are the term
        .replace(new RegExp(String.raw`\\(?:underbrace|overbrace)\s*(${BAL})\s*(?:[_^]\s*(?:${BAL}|\\?[^\s{}]))?`, "g"), "$1")
        .replace(/\\(Alpha|Beta|Epsilon|Zeta|Eta|Iota|Kappa|Mu|Nu|Omicron|Rho|Tau|Chi)(?![a-zA-Z])/g, (_, g) => LATIN_GREEK[g])
        .replace(/\\[vd]dots(?![a-zA-Z])/g, "\\ldots")
        // Compute Engine reads \text in a subscript as a broken identifier; \mathrm works
        .replace(/([_^]\s*)\\text\{/g, "$1\\mathrm{")
        .replace(/([_^]\s*\{[^{}]*?)\\text\{/g, "$1\\mathrm{")
        .replace(/\\textbf\{|\\boldsymbol\{|\\bm\{/g, "\\mathbf{")
        // MathML's accents come back as \overset; read them as TeX writes them, as the TeX route
        // does: s̃ beside s is another quantity, not s (other decorations are dropped below)
        .replace(/\\overset\s*\{\s*\\sim\s*\}/g, "\\tilde")
        .replace(/\\overset\s*\{\s*\\(?:rightarrow|to)\s*\}/g, "\\vec")
        .replace(/\\overset\s*\{\s*[―¯‾]\s*\}/g, "\\overline")
        .replace(/\\(bar|overline|hat|vec)\s*\{\s*\\tilde\s*\{([^{}]*)\}\s*\}/g, "\\$1{$2}") // Compute Engine reads no accent on an accent
        .replace(/\\overset\{[^{}]*\}/g, "")
        .replace(/[̀-ͯ⃐-⃿]/g, "")
        // ∇², ∇²ₓ, ∇ₓ²: the Laplacian; ∇ₓ: the gradient (in x)
        .replace(/\\nabla\s*(?:_\s*(?:\{[^{}]*\}|\\[A-Za-z]+|[A-Za-z]))?\s*\^\s*\{?\s*2\s*\}?(?:\s*_\s*(?:\{[^{}]*\}|\\[A-Za-z]+|[A-Za-z]))?/g, "\\operatorname{Laplacian}")
        .replace(/\\nabla\s*_\s*(?:\{[^{}]*\}|\\[A-Za-z]+|[A-Za-z])/g, "\\nabla")
        .replace(/\\nabla\s*\\cdot/g, "\\operatorname{Div}")
        .replace(/\\nabla\s*\\times/g, "\\operatorname{Curl}")
        .replace(/\\nabla/g, "\\operatorname{Grad}")
        // × between vectors is their cross product (q v × B), not a product of numbers
        .replace(/(\\mathbf\{[^{}]*\}|\\vec\s*\{[^{}]*\}|\\vec\s*\\?[A-Za-z]+)\s*\\times\s*(?=\\mathbf\{|\\vec(?![a-z]))/g, "$1 \\operatorname{Cross} ")
        // (f ∗ g)(x): the convolution of f and g, evaluated at x
        .replace(/(\\left\s*\(|\()\s*([A-Za-z]|\\[A-Za-z]+)\s*(?:\*|\\ast(?![a-z]))\s*([A-Za-z]|\\[A-Za-z]+)\s*(\\right\s*\)|\))(?=\s*(?:\\left\s*\(|\())/g, "$1$2 \\operatorname{Convolve} $3$4")
        .replace(/\\ast(?![a-z])/g, "*")
        .replace(new RegExp(String.raw`(?<![_^]\s*\{?\s*)\\(?:mathrm|operatorname|text)\s*\{\s*(${ELEMENTARY})\s*\}`, "g"), "\\$1 ")
        .replace(/ℓ/g, "\\ell ")))
        .replace(new RegExp(String.raw`\\left\s*${FENCE}\s*\\right\.`, "g"), "\\left$1")
        .replace(new RegExp(String.raw`\\left\.\s*\\right\s*${FENCE}`, "g"), "\\right$1")
        .replace(/\\neq\b/g, "\\ne")
        .replace(/\\\|/g, "\\Vert ") // the space keeps "\|x" from becoming the command \Vertx
        .replace(/\\hdots/g, "\\ldots")
        .replace(/\.\s*\.\s*\./g, "\\ldots")
        .replace(/\s+!(?!=)/g, "!")
        .replace(/\^\s*\{\s*([′″‴']+)\s*\}/g, (_, p) => p.replace(/′/g, "'").replace(/″/g, "''").replace(/‴/g, "'''"))
        .replace(/\\textrm\{\s*\}/g, " ")
        .replace(/\\textrm\{/g, "\\text{")))))
}

// Dirac notation → function-call form Compute Engine can parse. The bars | that
// separate a bra-ket confuse CE (it reads them as absolute value), so within
// ⟨…⟩ we split on | into parts and emit Braket(part, …); loose kets/bras become
// Ket/Bra. normalise.js turns Braket/Bra/Ket into operator nodes.
function braket(latex) {
    if (!/\\langle|\\rangle/.test(latex)) return latex
    const bars = s => s.replace(/\\left\|/g, "|").replace(/\\right\|/g, "|")
    return latex
        .replace(/\\langle([\s\S]*?)\\rangle/g, (_, inner) => {
            const parts = bars(inner).split("|").map(s => s.trim()).filter(Boolean)
            return `\\operatorname{Braket}(${parts.join(",")})`
        })
        .replace(/\\left\|([\s\S]*?)\\rangle/g, (_, x) => `\\operatorname{Ket}(${bars(x).replace(/\|/g, "").trim()})`)
        // MathJax sometimes closes the operator before a ket instead: H\right| ψ ⟩
        .replace(/\\right\|\s*([^|{}]*?)\\rangle/g, (_, x) => `\\operatorname{Ket}(${x.trim()})`)
        .replace(/\\langle([\s\S]*?)\\right\|/g, (_, x) => `\\operatorname{Bra}(${x.trim()})`)
}

// An alignment environment that IS the whole formula — a system of equations
// (matrix/cases/array from MathML) or a derivation (align, aligned, eqnarray…) —
// is several statements: one LaTeX row each, & alignment dropped. A derivation's
// continuation rows ("&= …") take the first row's left side, so "(x−y)² &= …
// \\ &= x² − 2xy + y²" yields (x−y)² = x² − 2xy + y². An environment inside a
// larger formula (f(x) = \begin{cases}…) is a value, not a system: left whole.
const ENVS = String.raw`matrix|cases|array|aligned|alignedat|align\*?|alignat\*?|eqnarray\*?|gather\*?|gathered|split|multline\*?|pmatrix|bmatrix`
const RELATION_START = /^\s*(=|<|>|\\[lg]eq?(slant)?(?![a-zA-Z])|\\neq?(?![a-zA-Z])|\\approx|\\equiv|\\sim(eq)?(?![a-zA-Z])|\\cong|\\propto|\\[lg]t(?![a-zA-Z])|\\to(?![a-zA-Z])|\\rightarrow|\\Rightarrow|\\iff|\\implies)/
// Where a row's first relation outside any group is (−1 if none): the = of
// "+ λ Σ_{h ∈ S} v_h = 0" counts, the ∈ in its subscript does not.
function relationAt(row) {
    let depth = 0
    for (let i = 0; i < row.length; i++) {
        const c = row[i]
        if (c === "{") depth++
        else if (c === "}") depth--
        else if (depth === 0 && row[i - 1] !== "\\" && RELATION_START.test(row.slice(i))) return i
    }
    return -1
}
function leftSide(row) {
    const i = relationAt(row)
    return i < 0 ? null : row.slice(0, i).trim() || null
}
// Top-level line breaks outside any environment ("a = b \\ c = d", common in
// hand-written TeX) separate rows just like an alignment environment's.
function topLevelRows(latex) {
    const rows = []
    let depth = 0, start = 0
    for (let i = 0; i < latex.length; i++) {
        const c = latex[i]
        if (c === "{") depth++
        else if (c === "}") depth--
        else if (latex.startsWith("\\begin{", i)) depth++
        else if (latex.startsWith("\\end{", i)) depth--
        else if (depth === 0 && latex.startsWith("\\\\", i)) { rows.push(latex.slice(start, i)); start = i + 2; i++ }
    }
    return rows.length ? [...rows, latex.slice(start)] : null
}
export function splitSystems(latex) {
    const m = latex.match(new RegExp(String.raw`\\begin\{(${ENVS})\}([\s\S]*?)\\end\{\1\}`))
    if (!m) {
        const rows = topLevelRows(latex)
        return rows && RELATION.test(latex) ? splitSystems(`\\begin{aligned}${rows.join("\\\\")}\\end{aligned}`) : [latex]
    }
    if (!RELATION.test(m[2])) return [latex]
    const outside = (latex.slice(0, m.index) + latex.slice(m.index + m[0].length))
        .replace(/\\left\s*(\\\{|\.)|\\right\s*(\\\}|\.)|\\[,;:! ]|\\q?quad|[\s.,;{}]/g, "")
    if (outside) return [latex]
    const cases = m[1] === "cases"
    let rows = m[2]
        .replace(/^\s*\{[lcr|]*\}/, "")
        .split(/\\\\(?:\s*\[[^\]]*\])?/)
        .map(r => r.replace(/\\(?:nonumber|notag)(?![a-zA-Z])|\\tag\*?\{[^{}]*\}/g, "").replace(/&/g, " ").trim())
        .filter(Boolean)
    // The left side is the first row's, or the whole first row when it is a bare
    // expression that the following rows transform ("& expr \\ &= … \\ &= …").
    // A long expression broken across lines ("… \times \\ & \cdot …") is one row: a row
    // that ends on an operator joins the next, and a row that starts with one joins the
    // previous unless it states a relation of its own ("-x + y = 3": the next equation).
    if (!cases) rows = rows.reduce((acc, r) => {
        const prev = acc[acc.length - 1]
        const continues = /^([+\-*\/]|\\(times|cdot|pm|mp|ldots|cdots))/.test(r) && relationAt(r) < 0
        if (prev !== undefined && (continues || /([+\-*\/]|\\(times|cdot|pm|mp))\s*$/.test(prev)))
            acc[acc.length - 1] = `${prev} ${r}`
        else acc.push(r)
        return acc
    }, [])
    const lhs = cases ? null : RELATION.test(rows[0]) ? leftSide(rows[0]) : rows[0].replace(/^\{\}\s*|\\q?quad/g, "").trim()
    if (lhs) rows = rows.map((r, i) => i > 0 && RELATION_START.test(r) ? `${lhs} ${r}` : r)
    // cases rows pair a value with its condition, so only rows with "=" are equations
    rows = rows.filter(r => cases ? r.includes("=") : RELATION.test(r))
    return rows.length ? rows : [latex]
}

// Several relations set side by side in one displayed formula — "I = V/R \quad
// \text{or} \quad V = IR", "x = 1,\ y = 2" — are separate statements. Split at
// top-level spacing and connective words when at least two parts are relations;
// parts without a relation (an equation number, "for all x") are dropped.
const RELATION = /=|<|>|\\[lg]eq?\b|\\n?eq?\b|\\approx|\\equiv|\\sim|\\propto|\\[lg]t\b|\\in\b|\\subset/
const SEPARATOR = /^(,?\s*(\\q?quad|\\[ ;]|\\hspace\{[^}]*\})\s*)+|^,?\s*\\(?:text|mbox|mathrm)\{\s*(?:,?\s*(?:or|and|where|with|for|if|i\.e\.|resp\.|hence|thus|so|then|equivalently)\s*,?\s*)+\}\s*/
export function splitRelations(latex) {
    const parts = []
    let depth = 0, start = 0
    for (let i = 0; i < latex.length; i++) {
        const c = latex[i]
        if (c === "{") depth++
        else if (c === "}") depth--
        else if (latex.startsWith("\\left", i) && !/[a-z]/i.test(latex[i + 5] || "")) depth++
        else if (latex.startsWith("\\right", i) && !/[a-z]/i.test(latex[i + 6] || "")) depth--
        else if (latex.startsWith("\\begin{", i)) depth++
        else if (latex.startsWith("\\end{", i)) depth--
        else if (latex.startsWith("\\\\", i)) { i++; continue } // a row break, not "\ "
        if (depth !== 0 || (c !== "," && c !== "\\")) continue
        const m = SEPARATOR.exec(latex.slice(i))
        if (!m) continue
        parts.push(latex.slice(start, i)); start = i + m[0].length; i = start - 1
    }
    parts.push(latex.slice(start))
    const relations = parts.map(p => p.trim()).filter(p => RELATION.test(p))
    return relations.length >= 2 ? relations : [latex]
}

// One LaTeX equation → MathJSON → canonical record fields. Shared by every
// source; MathML sources reach it via mathml-to-latex, TeX sources directly.
export function normaliseLatex(ce, latex) {
    const mathjson = ce.parse(cleanLatex(latex), { canonical: false }).json
    return { mathjson, ...normalise(readNotation(mathjson)) }
}

// MathML → LaTeX with multi-letter identifiers marked (see markIdentifiers).
export const mathmlToLatex = mathml => markIdentifiers(MathMLToLaTeX.convert(mathml))

// A symbol's MathML (as stored in "in defining formula" statements) → the same
// canonical variable name the formula's own parse produces, so symbol meanings
// join onto formula variables exactly. null if it isn't a single symbol.
export function symbolName(ce, mathml) {
    try {
        const node = toCanonical(readNotation(ce.parse(cleanLatex(mathmlToLatex(mathml)), { canonical: false }).json))
        return node.kind === "var" || node.kind === "const" ? node.name : null
    } catch { return null }
}

// formulas: [{ id, label, subject, mathml }]  →  { records, stats, failures }
// One engine for the whole run: creating one per call is slow.
let sharedEngine
const engine = () => sharedEngine ??= createEngine()

// Sentence punctuation after a displayed formula ("V = IR.") is prose, not math.
const TRAILING_PUNCTUATION = /(\s|\\[,;:!]|\\q?quad|~)*[.,;](\s|\\[,;:!]|\\q?quad|~)*$/

export function processFormulas(formulas, source) {
    const ce = engine()
    const records = []
    const failures = []
    const stats = { ok: 0, partial: 0, failed: 0 }

    for (const f of formulas) {
        let rows
        try {
            // Native TeX (f.latex) skips the MathML conversion and its identifier marking.
            rows = splitSystems(cleanLatex(f.latex ?? mathmlToLatex(f.mathml))).flatMap(splitRelations)
        } catch (err) {
            stats.failed++
            failures.push({ ...f, error: err.message })
            records.push({ id: f.id, label: f.label, source, sourceItem: f.subject, original: f.original ?? f.latex ?? f.mathml, status: "failed", error: err.message })
            continue
        }
        rows = rows.map(r => r.replace(TRAILING_PUNCTUATION, "")).filter(r => r.trim())
        rows.forEach((latex, i) => {
            const id = rows.length > 1 ? `${f.id}#${i}` : f.id
            let mathjson, result
            try {
                mathjson = ce.parse(latex, { canonical: false }).json
                result = normalise(readNotation(mathjson))
            } catch (err) {
                stats.failed++
                failures.push({ ...f, error: err.message })
                records.push({ id, label: f.label, source, sourceItem: f.subject, original: f.original ?? f.latex ?? f.mathml, status: "failed", error: err.message })
                return
            }
            stats[result.status] ??= 0
            stats[result.status]++
            if (result.status === "partial") failures.push({ ...f, latex })
            records.push({
                id, label: f.label, source, sourceItem: f.subject, input: f.input ?? (f.latex != null ? "tex" : "mathml"),
                original: f.original ?? f.latex ?? f.mathml, // as the source gave it, for tracing a record back
                latex, mathjson,
                status: result.status, type: result.type, skeleton: result.skeleton, shape: result.shape,
                structuralHash: result.structuralHash, varCount: result.varCount,
                canonical: result.canonical,
            })
        })
    }
    return { records, stats, failures }
}

// TeX sources (Wikipedia, arXiv, ARQMath, Wikidata's fallback): convert with MathJax
// and take the MathML route, which parses better; if that leaves a parse error,
// parse the TeX directly — the two routes fail on different formulas — and keep
// whichever parses every row. Each item: { id, label, subject, tex }.
// A bar that is the only one inside its bracket group is a conditional "given"
// (p(x|y), E[X|Y], P_{t|s}), not half of an absolute value: make it \mid, which
// both MathJax and Compute Engine read as Given. Two bars in a group (|x| + 1) stay.
const OPEN = { "(": ")", "[": "]", "{": "}" }
export function conditionalBars(tex) {
    const stack = [{ close: null, bars: [] }] // per open group: its top-level bars
    const at = []                             // bars to rewrite: [position, length]
    for (let i = 0; i < tex.length; i++) {
        const c = tex[i]
        if (c === "\\") {
            const cmd = /^\\([a-zA-Z]+|.?)/.exec(tex.slice(i))[0]
            if (/^\\(left|right)$/.test(cmd) && tex[i + cmd.length] === "|") { i += cmd.length; continue } // a sized delimiter
            if (cmd === "\\{") { stack.push({ close: "\\}", bars: [] }); i += 1; continue }
            if (cmd === "\\}") { // closes only a group \{ opened: \left. … \right\} has no opener
                if (stack.length > 1 && stack[stack.length - 1].close === "\\}") { const g = stack.pop(); if (g.bars.length === 1) at.push(g.bars[0]) }
                i += 1; continue
            }
            if (cmd === "\\|") { i += 1; continue } // a norm bar
            if (/^\\(big|Big|bigg|Bigg)[lrm]?$|^\\middle$/.test(cmd) && tex[i + cmd.length] === "|") {
                stack[stack.length - 1].bars.push([i, cmd.length + 1]); i += cmd.length; continue
            }
            i += cmd.length - 1
            continue
        }
        if (OPEN[c]) stack.push({ close: OPEN[c], bars: [] })
        else if (stack.length > 1 && c === stack[stack.length - 1].close) { const g = stack.pop(); if (g.bars.length === 1) at.push(g.bars[0]) }
        else if (c === "|") stack[stack.length - 1].bars.push([i, 1])
    }
    let out = tex
    for (const [i, len] of at.sort((a, b) => b[0] - a[0])) out = out.slice(0, i) + " \\mid " + out.slice(i + len)
    return out
}

// TeX-level cleanup for TeX sources, before either route.
// A relation qualified "… \forall i ∈ [N]" states the relation; the quantifier is
// its domain, like a "for" clause (see splitRelations) — dropped when trailing.
const trailingForall = tex => {
    const m = /(?:,|\\[,;:! ]|\\q?quad|~|\s|\\text\{\s*\})*\\forall(?![a-zA-Z])[^=]*$/.exec(tex)
    return m && RELATION.test(tex.slice(0, m.index)) ? tex.slice(0, m.index) : tex
}
export const prepareTex = tex => trailingForall(conditionalBars(tex))
    .replace(/:=|=:|\\coloneqq?(?![a-zA-Z])|\\eqqcolon/g, "=")  // a definition states an equality
    .replace(/\\mathbbm\s*\{/g, "\\mathbb{")
    .replace(/\\penalty\s*-?\d*|\\allowbreak|\\nobreak/g, " ")  // LaTeXML line-breaking hints
    .replace(/\\bm\s*\{/g, "\\boldsymbol{")
    .replace(/\\textit\s*\{/g, "\\mathit{")                     // \textbf is left to cleanLatex (→ \mathbf)
    .replace(/\\text(?:sc|sf|tt|up|normal|md)\s*\{/g, "\\text{")
    .replace(/\\(?:underline|uline)\s*\{/g, "{")

export function processTex(items, source) {
    const isOk = r => r.status === "ok"
    const records = []
    for (const { tex: raw, ...item } of items) {
        let tex = raw
        try { tex = prepareTex(raw) } catch { /* keep the TeX as given: one odd formula must not stop a source */ }
        let viaMathJax = null
        try { viaMathJax = processFormulas([{ ...item, original: raw, mathml: texToMathml(tex), input: "tex-mathjax" }], source).records }
        catch { /* MathJax rejected the TeX: fall through to the direct route */ }
        if (viaMathJax?.length && viaMathJax.every(isOk)) { records.push(...viaMathJax); continue }
        const direct = processFormulas([{ ...item, original: raw, latex: tex, input: "tex" }], source).records
        records.push(...(viaMathJax?.length && !(direct.length && direct.every(isOk)) ? viaMathJax : direct))
    }
    return records
}

export function report(source, stats, failures, records) {
    const total = Object.values(stats).reduce((s, n) => s + n, 0) // normalise() can add buckets beyond ok/partial/failed (e.g. "empty")
    const pct = n => ((100 * n) / total).toFixed(1) + "%"
    console.log(`\n[${source}] ${total} formulas`)
    console.log(`  ok      ${String(stats.ok).padStart(4)}  ${pct(stats.ok)}`)
    console.log(`  partial ${String(stats.partial).padStart(4)}  ${pct(stats.partial)}   (parsed but left an Error node)`)
    console.log(`  failed  ${String(stats.failed).padStart(4)}  ${pct(stats.failed)}   (MathML→LaTeX or parse threw)`)
    for (const [k, n] of Object.entries(stats))
        if (k !== "ok" && k !== "partial" && k !== "failed") console.log(`  ${k.padEnd(7)} ${String(n).padStart(4)}  ${pct(n)}`)

    // How well symbol meanings join onto the parsed variables.
    const ok = records.filter(r => r.status === "ok")
    let vars = 0, known = 0
    const walk = (n, q, seen) => {
        if (n.kind === "op") return n.args.forEach(c => walk(c, q, seen))
        if (n.kind !== "var" || seen.has(n.name)) return
        seen.add(n.name); vars++
        if (q?.[n.name]) known++
    }
    for (const r of ok) walk(r.canonical, r.quantities, new Set())
    const withMeaning = ok.filter(r => r.quantities).length
    console.log(`  symbol meanings: ${withMeaning}/${ok.length} parsed formulas; ${known}/${vars} variables (${(100 * known / (vars || 1)).toFixed(0)}%) know what they stand for`)

    const byHash = new Map()
    for (const r of records) if (r.status === "ok") (byHash.get(r.structuralHash) ?? byHash.set(r.structuralHash, []).get(r.structuralHash)).push(r)
    const groups = [...byHash.values()].filter(g => g.length > 1).sort((a, b) => b.length - a.length)
    console.log(`\n  ${groups.length} structural-hash groups with ≥2 formulas. Top:`)
    for (const g of groups.slice(0, 6)) {
        console.log(`    ${g[0].skeleton.slice(0, 70)}  (${g.length})`)
        for (const r of g.slice(0, 4)) console.log(`       - ${r.label.slice(0, 55)}`)
    }
}
