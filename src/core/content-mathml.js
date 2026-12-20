// Content MathML → MathJSON. BioModels (SBML) states every formula as Content
// MathML: an explicit operator tree, so — unlike the presentation MathML of
// MathModDB and Wikidata — nothing has to be parsed or guessed. The result feeds
// the same normalise() as every other source.
//
// Calls to an SBML functionDefinition (a named rate law such as Henri–Michaelis–
// Menten) are inlined, so a kinetic law shows its real structure, not f(S, E).
import { DOMParser } from "@xmldom/xmldom"

const OPS = {
    plus: "Add", times: "Multiply", divide: "Divide", power: "Power",
    exp: "Exp", ln: "Ln", abs: "Abs", floor: "Floor", ceiling: "Ceil", factorial: "Factorial",
    sin: "Sin", cos: "Cos", tan: "Tan", sec: "Sec", csc: "Csc", cot: "Cot",
    sinh: "Sinh", cosh: "Cosh", tanh: "Tanh", sech: "Sech", csch: "Csch", coth: "Coth",
    arcsin: "Arcsin", arccos: "Arccos", arctan: "Arctan", arcsec: "Arcsec", arccsc: "Arccsc", arccot: "Arccot",
    arcsinh: "Arsinh", arccosh: "Arcosh", arctanh: "Artanh",
    eq: "Equal", neq: "NotEqual", gt: "Greater", lt: "Less", geq: "GreaterEqual", leq: "LessEqual",
    and: "And", or: "Or", xor: "Xor", not: "Not", implies: "Implies",
    max: "Max", min: "Min", rem: "Mod", quotient: "Quotient",
}
const CONSTANTS = { pi: "Pi", exponentiale: "ExponentialE", infinity: "PositiveInfinity", true: "True", false: "False", notanumber: "NaN" }
// SBML's csymbols: simulation time, delay(x, τ), Avogadro's number, rateOf(x).
const CSYMBOL = { time: "t", avogadro: "N_A", delay: "Delay", rateOf: "rateOf" }

const elements = node => [...(node.childNodes || [])].filter(c => c.nodeType === 1)
const name = node => node.localName || node.nodeName.replace(/^.*:/, "")
const text = node => (node.textContent || "").trim()

// A number: <cn> 2 </cn>, <cn type="e-notation">1<sep/>-3</cn>, <cn type="rational">1<sep/>3</cn>
function number(node) {
    const type = node.getAttribute("type") || "real"
    const parts = [...node.childNodes].filter(c => c.nodeType === 3).map(c => c.data.trim()).filter(Boolean)
    if (type === "e-notation") return Number(`${parts[0]}e${parts[1]}`)
    if (type === "rational") return ["Divide", Number(parts[0]), Number(parts[1])]
    const n = Number(text(node))
    return Number.isFinite(n) ? n : text(node)
}

// Replace bound variables by the call's arguments (functionDefinition inlining).
const substitute = (json, env) =>
    typeof json === "string" && json in env ? env[json]
        : Array.isArray(json) ? json.map(j => substitute(j, env)) : json

function convert(node, fns) {
    const tag = name(node)
    if (tag === "math" || tag === "semantics") return convert(elements(node)[0], fns)
    if (tag === "cn") return number(node)
    if (tag === "ci") return text(node)
    if (tag in CONSTANTS) return CONSTANTS[tag]
    if (tag === "csymbol") {
        const key = (node.getAttribute("definitionURL") || "").replace(/^.*\//, "")
        return CSYMBOL[key] ?? text(node)
    }
    if (tag === "piecewise") {
        const out = ["Which"]
        for (const p of elements(node)) {
            const [value, cond] = elements(p).map(c => convert(c, fns))
            if (name(p) === "piece") out.push(cond, value)
            else out.push("True", value) // <otherwise>
        }
        return out
    }
    if (tag === "lambda") { // a bare lambda: its body, with the bound variables as symbols
        const body = elements(node).filter(c => name(c) !== "bvar")
        return convert(body[0], fns)
    }
    if (tag !== "apply") throw new Error(`unsupported Content MathML element <${tag}>`)

    const [head, ...rest] = elements(node)
    const op = name(head)
    // Qualifiers belong to their operator: <degree> of a root, <logbase> of a log.
    const qualifier = q => rest.find(c => name(c) === q)
    const args = rest.filter(c => name(c) !== "degree" && name(c) !== "logbase").map(c => convert(c, fns))

    if (op === "ci") { // call of a user-defined function
        const f = fns[text(head)]
        if (!f) return ["Apply", text(head), ...args]
        const env = Object.fromEntries(f.params.map((p, i) => [p, args[i]]))
        return substitute(f.body, env)
    }
    if (op === "csymbol") {
        const s = convert(head, fns)
        if (s === "rateOf") return ["Derivative", args[0], "t"]
        return [s, ...args]
    }
    if (op === "minus") return args.length === 1 ? ["Negate", args[0]] : ["Add", args[0], ["Negate", args[1]]]
    if (op === "root") {
        const degree = qualifier("degree") ? convert(elements(qualifier("degree"))[0], fns) : 2
        return degree === 2 ? ["Sqrt", args[0]] : ["Root", args[0], degree]
    }
    if (op === "log") {
        const base = qualifier("logbase") ? convert(elements(qualifier("logbase"))[0], fns) : 10
        return base === 10 ? ["Log", args[0]] : ["Log", args[0], base]
    }
    if (op in OPS) return [OPS[op], ...args]
    throw new Error(`unsupported Content MathML operator <${op}>`)
}

const parser = new DOMParser({ onError: () => {} })
const parse = xml => parser.parseFromString(xml, "text/xml").documentElement

// A functionDefinition's lambda → { params, body } with nested calls already inlined.
export function lambda(xml, fns = {}) {
    const node = name(parse(xml)) === "math" ? elements(parse(xml))[0] : parse(xml)
    const lam = name(node) === "semantics" ? elements(node)[0] : node
    const params = elements(lam).filter(c => name(c) === "bvar").map(b => text(elements(b)[0]))
    const body = elements(lam).find(c => name(c) !== "bvar")
    return { params, body: convert(body, fns) }
}

// A <math> element (as XML text) → MathJSON, inlining calls to `fns`.
export const contentToMathJson = (xml, fns = {}) => convert(parse(xml), fns)
