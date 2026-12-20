// Read a Wikifunctions function as an equation: f = <its body>, its arguments
// named by their labels (Kinetic energy: f = 1/2 · mass · velocity²). The body
// comes from the function's first implementation that is a closed formula:
//   a composition — a tree of calls, already an operator tree. A call of an
//     arithmetic or elementary function (OPS below) is that operation; a call of
//     any other function is inlined from its own implementation;
//   code — a JavaScript or Python function whose body is assignments and one
//     return of an arithmetic expression (Math.sqrt, math.log, ** …).
// A function that branches, loops, or works on lists, strings or digits is not a
// closed formula: read() throws, saying why.
const ENGLISH = "Z1002"
const NATURAL = "Z13518", INTEGER = "Z16683", RATIONAL = "Z19677", FLOAT64 = "Z20838"

const fnOf = (source, z) => source.functions[z]?.object
export const labelOf = labels => {
    const all = (labels?.Z12K1 || []).filter(x => typeof x === "object")
    return (all.find(x => x.Z11K1 === ENGLISH) || all[0])?.Z11K2?.trim() || null
}
export const nameOf = (source, z) => labelOf(fnOf(source, z)?.Z2K3) || z
const implementationsOf = (source, z) => (fnOf(source, z)?.Z2K2?.Z8K4 || []).slice(1).filter(i => typeof i === "string")
    .map(i => ({ zid: i, object: source.implementations[i]?.object?.Z2K2 })).filter(i => i.object)

// ── the operations: Wikifunctions functions that ARE an arithmetic or elementary operation
const neg = x => ["Negate", x]
const minus = ([x, y]) => ["Add", x, neg(y)]
const fn1 = head => ([x]) => [head, x]
const OPS = {
    Z20849: a => ["Add", ...a], Z13521: a => ["Add", ...a], Z19679: a => ["Add", ...a], Z16693: a => ["Add", ...a], // add (float64, natural, rational, integer)
    Z21031: minus, Z19699: minus, Z17111: minus, Z17315: minus,           // subtract (float64, rational, integer, natural as integer)
    Z13569: minus, // subtract natural numbers with floor of 0 (a − b where b ≤ a)
    Z21032: a => ["Multiply", ...a], Z13539: a => ["Multiply", ...a], Z19706: a => ["Multiply", ...a], Z17120: a => ["Multiply", ...a],
    Z27826: a => ["Multiply", ...a], // multiply (float64, natural, rational, integer, natural by integer)
    Z21033: ([x, y]) => ["Divide", x, y], Z19708: ([x, y]) => ["Divide", x, y], // divide (float64, rational)
    Z13546: ([x, y]) => ["Floor", ["Divide", x, y]], // divide natural numbers: the integral portion
    Z21028: ([x, y]) => ["Power", x, y], Z12665: ([x, y]) => ["Power", x, y], Z13647: ([x, y]) => ["Power", x, y], Z19953: ([x, y]) => ["Power", x, y], // exponentiation
    Z31135: ([x]) => ["Power", x, 2], Z13663: ([x]) => ["Power", x, 2],   // square of float64, n^2
    Z13644: ([x]) => ["Power", 2, x], Z24517: ([x]) => ["Power", 10, x],  // 2^n, 10^n
    Z22318: fn1("Sqrt"), Z24081: fn1("Sqrt"),                             // square root (float64, rational)
    Z21006: ([x]) => ["Root", x, 3], Z22600: ([x, n]) => ["Root", x, n], // cube root, nth root
    Z21775: fn1("Negate"), Z17186: fn1("Negate"), Z19694: fn1("Negate"), // negate (float64, integer, rational)
    Z22605: ([x]) => ["Divide", 1, x], Z19711: ([x]) => ["Divide", 1, x], // multiplicative inverse (float64, rational)
    Z21001: fn1("Exp"), Z21003: fn1("Ln"),                                // e^x, natural logarithm
    Z21005: ([x]) => ["Log", x, 10], Z21004: ([x]) => ["Log", x, 2], Z21037: ([x, b]) => ["Log", x, b], // log base 10, 2, any
    Z16463: fn1("Sin"), Z12473: fn1("Cos"), Z16475: fn1("Tan"), Z20954: fn1("Cot"), Z20955: fn1("Sec"), Z20956: fn1("Csc"),
    Z12505: fn1("Arcsin"), Z12497: fn1("Arccos"), Z20959: fn1("Arctan"), Z20960: fn1("Arccot"), Z20961: fn1("Arcsec"), Z20962: fn1("Arccsc"),
    Z20963: fn1("Sinh"), Z20964: fn1("Cosh"), Z20965: fn1("Tanh"), Z20966: fn1("Coth"), Z20967: fn1("Sech"), Z20968: fn1("Csch"),
    Z12509: fn1("Arsinh"), Z12500: fn1("Arcosh"), Z20971: fn1("Artanh"), Z20972: fn1("Arcoth"), Z20973: fn1("Arsech"), Z20974: fn1("Arcsch"),
    Z21041: fn1("Abs"), Z17144: fn1("Abs"),                               // absolute value (float64, integer)
    Z34780: fn1("Sign"), Z13667: fn1("Factorial"), Z13848: ([n, k]) => ["Binomial", n, k],
    Z20841: fn1("Floor"), Z21043: fn1("Ceil"), Z15111: ([x]) => ["Floor", ["Divide", x, 2]], // floor, ceiling, floor(n/2)
    Z13551: ([x, y]) => ["Mod", x, y], Z22236: ([x, y]) => ["Mod", x, y], Z13612: ([x, y]) => ["GCD", x, y],
    Z21007: fn1("Erf"), Z21008: fn1("Erfc"), Z21009: fn1("Gamma"),
    Z15107: ([x]) => ["Multiply", 2, x], Z15108: ([x]) => ["Add", ["Multiply", 2, x], 1], // double, 2n + 1
    Z13578: ([x]) => ["Add", x, 1], Z31111: ([x]) => ["Add", x, 1],       // increment
    Z13582: ([x]) => ["Add", x, -1], Z31116: ([x]) => ["Add", x, -1],     // decrement (natural: for n ≥ 1)
    Z21013: ([x]) => ["Multiply", x, ["Divide", "Pi", 180]], Z21012: ([x]) => ["Multiply", x, ["Divide", 180, "Pi"]], // degrees ↔ radians
}
// Conversions between the number types leave the value as it is.
const SAME = new Set(["Z20854", "Z20937", "Z20936", "Z17101", "Z21071", "Z21653", "Z19744", "Z801"])
// Control flow: a function that uses one is not a closed formula.
const CONTROL = { Z802: "a condition (If)", Z13846: "a condition (If)", Z17192: "a condition (If)", Z31490: "a condition (If)",
    Z19565: "a condition (If)", Z19601: "a condition (If)", Z850: "error handling", Z851: "error handling", Z20305: "error handling" }

// ── number values: literals, or built from parts that are themselves expressions ──
// (a rational whose numerator is an argument: { sign: positive, numerator: x, denominator: 1 })
const SIGNS = { Z16660: 1, Z16661: 0, Z16662: -1 }
function signOf(s) {
    const z = typeof s === "string" ? s : s?.Z1K1 === "Z16659" ? s.Z16659K1 : null
    if (!(z in SIGNS)) throw new Error("a sign computed from the arguments")
    return SIGNS[z]
}
function digits(n) {
    const d = typeof n.Z13518K1 === "string" ? n.Z13518K1 : n.Z13518K1?.Z6K1
    if (!/^\d+$/.test(d ?? "")) throw new Error("a natural number built from parts")
    return Number(d)
}
const signed = (s, v) => s === 0 ? 0 : s > 0 ? v : typeof v === "number" ? -v : neg(v)
function number(n, env, ctx) {
    const part = x => translate(x, env, ctx)
    switch (n.Z1K1) {
        case NATURAL: return digits(n)
        case INTEGER: return signed(signOf(n.Z16683K1), part(n.Z16683K2))
        case RATIONAL: {
            const p = part(n.Z19677K2), q = part(n.Z19677K3)
            return signed(signOf(n.Z19677K1), q === 1 ? p : ["Divide", p, q])
        }
        case FLOAT64: { // sign × (1 + mantissa / 2⁵²) × 2^exponent, or a special value
            const special = typeof n.Z20838K4 === "string" ? n.Z20838K4 : n.Z20838K4?.Z20825K1
            if (special === "Z20829") return 0 // positive zero
            if (special !== "Z20837") throw new Error("a special float value, or one built from parts")
            const s = signOf(n.Z20838K1), e = part(n.Z20838K2), m = part(n.Z20838K3)
            if (typeof e !== "number" || typeof m !== "number") throw new Error("a float built from parts")
            return s === 0 ? 0 : s * (1 + m / 2 ** 52) * 2 ** e
        }
    }
}

// ── compositions ──
const TYPES = { Z40: "Boolean", Z6: "string", Z86: "code point", Z881: "list", Z16659: "sign" }
const argKeys = (node, f) => Object.keys(node).filter(k => k.startsWith(f + "K") || /^K\d+$/.test(k))
    .sort((a, b) => Number(a.split("K").pop()) - Number(b.split("K").pop()))
function translate(node, env, ctx) {
    if (typeof node === "string") throw new Error(`a function or object passed as a value`)
    if (Array.isArray(node)) throw new Error("a list")
    const type = node.Z1K1
    if (type === "Z18") { // argument reference
        const k = typeof node.Z18K1 === "string" ? node.Z18K1 : node.Z18K1?.Z6K1
        if (!(k in env)) throw new Error(`an unknown argument ${k}`)
        return env[k]
    }
    if ([NATURAL, INTEGER, RATIONAL, FLOAT64].includes(type)) return number(node, env, ctx)
    if (type === "Z7") {
        const f = node.Z7K1
        if (typeof f !== "string") throw new Error("a call of a computed function")
        if (CONTROL[f]) throw new Error(CONTROL[f])
        const args = argKeys(node, f).map(k => translate(node[k], env, ctx))
        if (SAME.has(f)) return args[0]
        if (OPS[f]) return OPS[f](args)
        return inline(f, args, ctx)
    }
    throw new Error(`a ${TYPES[type] || "non-number"} value`)
}
function inline(f, args, ctx) {
    if (ctx.stack.includes(f)) throw new Error(`recursion through “${nameOf(ctx.source, f)}” (${f})`)
    if (ctx.stack.length > 8) throw new Error("calls nested too deep")
    if (!fnOf(ctx.source, f)) throw new Error(`a call of ${f}, which was not fetched`)
    ctx.calls.add(f)
    const params = fnOf(ctx.source, f).Z2K2.Z8K1.slice(1).map(a => a.Z17K2)
    return body(f, Object.fromEntries(params.map((k, i) => [k, args[i]])), { ...ctx, stack: [...ctx.stack, f] }).mathjson
}

// The first implementation of f that reads as a closed formula: compositions first.
function body(f, env, ctx) {
    const impls = implementationsOf(ctx.source, f)
    const ordered = [...impls.filter(i => i.object.Z14K2), ...impls.filter(i => i.object.Z14K3)]
    const errors = []
    for (const im of ordered) {
        try {
            const mathjson = im.object.Z14K2 ? translate(im.object.Z14K2, env, ctx) : fromCode(im.object.Z14K3, fnOf(ctx.source, f).Z2K2.Z8K1.slice(1).map(a => a.Z17K1), env)
            return { mathjson, implementation: im }
        } catch (e) { errors.push(e.message) }
    }
    if (!impls.length) throw new Error(`“${nameOf(ctx.source, f)}” (${f}) has no implementation`)
    if (!ordered.length) throw new Error(`“${nameOf(ctx.source, f)}” (${f}) is built in`)
    throw new Error(errors[0])
}

// ── code: assignments and one return of an arithmetic expression ──
const CALLS = {
    sqrt: ([x]) => ["Sqrt", x], cbrt: ([x]) => ["Root", x, 3], pow: ([x, y, m]) => m === undefined ? ["Power", x, y] : ["Mod", ["Power", x, y], m], // Python's pow(b, e, m) is modular
    exp: ([x]) => ["Exp", x], expm1: ([x]) => ["Add", ["Exp", x], -1],
    log: ([x, b]) => b === undefined ? ["Ln", x] : ["Log", x, b], log10: ([x]) => ["Log", x, 10], log2: ([x]) => ["Log", x, 2], log1p: ([x]) => ["Ln", ["Add", 1, x]],
    sin: ([x]) => ["Sin", x], cos: ([x]) => ["Cos", x], tan: ([x]) => ["Tan", x],
    asin: ([x]) => ["Arcsin", x], acos: ([x]) => ["Arccos", x], atan: ([x]) => ["Arctan", x],
    sinh: ([x]) => ["Sinh", x], cosh: ([x]) => ["Cosh", x], tanh: ([x]) => ["Tanh", x],
    asinh: ([x]) => ["Arsinh", x], acosh: ([x]) => ["Arcosh", x], atanh: ([x]) => ["Artanh", x],
    abs: ([x]) => ["Abs", x], fabs: ([x]) => ["Abs", x], floor: ([x]) => ["Floor", x], ceil: ([x]) => ["Ceil", x],
    hypot: ([x, y]) => ["Sqrt", ["Add", ["Power", x, 2], ["Power", y, 2]]],
    factorial: ([x]) => ["Factorial", x], comb: ([n, k]) => ["Binomial", n, k], gamma: ([x]) => ["Gamma", x],
    erf: ([x]) => ["Erf", x], erfc: ([x]) => ["Erfc", x],
    radians: ([x]) => ["Multiply", x, ["Divide", "Pi", 180]], degrees: ([x]) => ["Multiply", x, ["Divide", 180, "Pi"]],
    max: a => ["Max", ...a], min: a => ["Min", ...a],
    // conversions between number types
    Number: ([x]) => x, BigInt: ([x]) => x, float: ([x]) => x, Fraction: ([x]) => x, parseFloat: ([x]) => x, parseInt: ([x]) => x,
}
const CONSTANTS = { PI: "Pi", pi: "Pi", E: "ExponentialE", e: "ExponentialE" }
const TOKEN = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?n?|\.\d+(?:[eE][+-]?\d+)?)|([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)|(\*\*|\/\/|[-+*/%(),]))/y

export function fromCode(code, types, env) {
    const python = code.Z16K1 === "Z610"
    if (!python && code.Z16K1 !== "Z600") throw new Error("code in another language")
    const text = code.Z16K2.replace(/\r/g, "")
    let lines
    if (python) {
        const all = text.split("\n"), at = all.findIndex(l => /^\s*def\s+Z\d+\s*\(/.test(l))
        if (at < 0) throw new Error("code without a function definition")
        lines = all.slice(at + 1).map(l => l.replace(/#.*$/, ""))
    } else {
        const m = /function\s+Z\d+\s*\([^)]*\)\s*\{([\s\S]*)\}\s*$/.exec(text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""))
        if (!m) throw new Error("code without a function definition")
        lines = m[1].split(/[;\n]/)
    }
    if (lines.some(l => /["'`]/.test(l))) throw new Error("code with strings")
    // Statements, a line continued while brackets are open or it ends in an operator.
    const statements = []
    let open = ""
    for (const l of lines) {
        open += (open ? " " : "") + l.trim()
        const depth = (open.match(/\(/g) || []).length - (open.match(/\)/g) || []).length
        if (depth > 0 || /[-+*/%,(=]$/.test(open)) continue
        if (open) statements.push(open)
        open = ""
    }
    if (open) statements.push(open)
    // Integer division: JavaScript divides the BigInts of natural numbers and integers.
    const bigint = !python && types.every(t => t === NATURAL || t === INTEGER)
    const scope = { ...env }
    for (const st of statements) {
        if (/^(import\s+math|from\s+math\s+import\s+[\w\s,*]+|use strict)$/.test(st)) continue
        let m
        if ((m = /^return\b\s*(.*)$/.exec(st))) return expression(m[1], scope, python, bigint)
        if ((m = /^(?:(?:const|let|var)\s+)?([A-Za-z_$][\w$]*)\s*=\s*([^=].*)$/.exec(st))) { scope[m[1]] = expression(m[2], scope, python, bigint); continue }
        throw new Error(`code with ${/^(if|for|while|try|switch|elif|else)\b/.test(st) ? "a" : "the"} statement “${st.split(/[\s(]/)[0]}”`)
    }
    throw new Error("code without a return")
}

function expression(src, scope, python, bigint) {
    const tokens = [], end = src.trimEnd().length
    for (let at = 0; at < end;) {
        TOKEN.lastIndex = at
        const m = TOKEN.exec(src)
        if (!m) throw new Error(`code with “${src.slice(at).trim()[0]}”`)
        tokens.push(m[1] ? { num: m[1] } : m[2] ? { name: m[2] } : { op: m[3] })
        at = TOKEN.lastIndex
    }
    let i = 0
    const peek = () => tokens[i]?.op, next = () => tokens[i++]
    const expect = op => { if (next()?.op !== op) throw new Error(`code that does not parse (${op} expected)`) }
    function primary() {
        const t = next()
        if (!t) throw new Error("code with an incomplete expression")
        if (t.num) return Number(t.num.replace(/n$/, ""))
        if (t.op === "(") { const e = sum(); expect(")"); return e }
        if (t.name) {
            const name = t.name.replace(/^(Math|math)\./, "")
            if (peek() === "(") {
                next()
                const args = []
                if (peek() !== ")") do args.push(sum()); while (peek() === "," && next())
                expect(")")
                if (!CALLS[name]) throw new Error(`code that calls ${t.name}`)
                return CALLS[name](t.name === "parseInt" ? args.slice(0, 1) : args)
            }
            if (t.name in scope) return scope[t.name]
            if (CONSTANTS[name] && (name !== t.name || python)) return CONSTANTS[name] // Math.PI, math.pi, or pi imported from math
            throw new Error(`code with the unknown name ${t.name}`)
        }
        throw new Error(`code with “${t.op}” out of place`)
    }
    function power() { const base = primary(); if (peek() === "**") { next(); return ["Power", base, unary()] } return base }
    function unary() {
        if (peek() === "-") { next(); const x = unary(); return typeof x === "number" ? -x : neg(x) }
        if (peek() === "+") { next(); return unary() }
        return power()
    }
    function product() {
        let l = unary()
        while (["*", "/", "//", "%"].includes(peek())) {
            const op = next().op, r = unary()
            l = op === "*" ? ["Multiply", l, r] : op === "%" ? ["Mod", l, r]
                : op === "//" || bigint ? ["Floor", ["Divide", l, r]] : ["Divide", l, r]
        }
        return l
    }
    function sum() {
        let l = product()
        while (peek() === "+" || peek() === "-") { const op = next().op, r = product(); l = op === "+" ? ["Add", l, r] : ["Add", l, neg(r)] }
        return l
    }
    const e = sum()
    if (i < tokens.length) throw new Error(`code with “${tokens[i].op || tokens[i].name || tokens[i].num}” out of place`)
    return e
}

// ── a function as an equation ──
// The arithmetic and elementary functions themselves (add, sine, …) are the
// vocabulary formulas are written in, not formulas.
export const isOperation = z => Boolean(OPS[z]) || SAME.has(z)

// → { mathjson: ["Equal", "f", body], implementation: { zid, object }, calls: [inlined zids] }
export function read(source, z) {
    const params = fnOf(source, z).Z2K2.Z8K1.slice(1)
    const used = new Set()
    const names = params.map((a, i) => {
        let n = (labelOf(a.Z17K3) || `x${i + 1}`).replace(/\s+/g, " ")
        if (used.has(n)) n = `${n} ${i + 1}`
        used.add(n)
        return n
    })
    const env = Object.fromEntries(params.map((a, i) => [a.Z17K2, names[i]]))
    const ctx = { source, stack: [z], calls: new Set() }
    const { mathjson: rhs, implementation } = body(z, env, ctx)
    const mentions = x => Array.isArray(x) ? x.some(mentions) : names.includes(x)
    if (JSON.stringify(rhs).includes("null")) throw new Error("a value that is not a number")
    if (!mentions(rhs)) throw Object.assign(new Error("the value does not depend on the arguments"), { constant: true })
    return { mathjson: ["Equal", used.has("f") ? "y" : "f", rhs], implementation, calls: [...ctx.calls] }
}
