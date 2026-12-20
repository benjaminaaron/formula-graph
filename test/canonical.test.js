import { test } from "node:test"
import assert from "node:assert/strict"
import { canonical, reorder, COMMUTATIVE } from "../src/core/canonical.js"
import { processTex } from "../src/core/mathml-pipeline.js"
import { localize, subtrees } from "../src/core/motifs-lib.js"

const v = name => ({ kind: "var", name })
const n = value => ({ kind: "num", value })
const op = (o, ...args) => ({ kind: "op", op: o, args })
const key = t => canonical(t).key

// Slow reference: every operand order of every commutative node, numbered by
// first appearance, smallest string wins. Two trees are the same shape exactly
// when their reference keys agree.
function reference(t) {
    const orders = function* (n) {
        if (n.kind !== "op") { yield n; return }
        const perms = COMMUTATIVE.has(n.op) ? permutations(n.args) : [n.args]
        for (const args of perms) yield* product(args.map(a => [...orders(a)]), n.op)
    }
    let best = null
    for (const t2 of orders(t)) {
        const slot = new Map()
        const s = (x => {
            const w = x => x.kind === "op" ? `(${x.op} ${x.args.map(w).join(" ")})`
                : x.kind === "num" ? String(x.value)
                : `?${slot.has(x.name) ? slot.get(x.name) : (slot.set(x.name, slot.size), slot.size - 1)}`
            return w(x)
        })(t2)
        if (best === null || s < best) best = s
    }
    return best
}
function* product(lists, o, i = 0, acc = []) {
    if (i === lists.length) { yield op(o, ...acc); return }
    for (const x of lists[i]) yield* product(lists, o, i + 1, [...acc, x])
}
function permutations(xs) {
    if (xs.length <= 1) return [xs]
    return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map(p => [x, ...p]))
}

// Small random trees over few names, so that equal-shaped operands and shared
// variables are common.
function rng(seed) { return () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 }
function randomTree(r, depth) {
    if (depth === 0 || r() < 0.3) return r() < 0.8 ? v("abcd"[Math.floor(r() * 4)]) : n(1 + Math.floor(r() * 2))
    const pick = r()
    if (pick < 0.35) return op("Add", ...Array.from({ length: 2 + Math.floor(r() * 2) }, () => randomTree(r, depth - 1)))
    if (pick < 0.7) return op("Multiply", ...Array.from({ length: 2 + Math.floor(r() * 2) }, () => randomTree(r, depth - 1)))
    if (pick < 0.85) return op("Power", randomTree(r, depth - 1), randomTree(r, depth - 1))
    return op("Divide", randomTree(r, depth - 1), randomTree(r, depth - 1))
}
function shuffled(t, r, names) {
    if (t.kind === "var") return v(names[t.name])
    if (t.kind !== "op") return t
    const args = t.args.map(a => shuffled(a, r, names))
    if (COMMUTATIVE.has(t.op)) for (let i = args.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1)); [args[i], args[j]] = [args[j], args[i]]
    }
    return op(t.op, ...args)
}
const size = t => t.kind === "op" ? 1 + t.args.reduce((s, a) => s + size(a), 0) : 1

test("written order and variable names do not change the key", () => {
    const r = rng(7)
    for (let i = 0; i < 400; i++) {
        const t = randomTree(r, 4)
        const names = Object.fromEntries([..."abcd"].map((x, k, all) => [x, all[(k + i) % 4] + "'"]))
        assert.equal(key(shuffled(t, r, names)), key(t))
    }
})

test("keys agree exactly when the brute-force reference agrees", () => {
    const r = rng(11)
    const trees = []
    while (trees.length < 300) { const t = randomTree(r, 3); if (size(t) <= 11) trees.push(t) }
    const byKey = new Map(), byRef = new Map()
    for (const t of trees) {
        const k = key(t), ref = reference(t)
        if (byKey.has(k)) assert.equal(byKey.get(k), ref, `same key, different shapes: ${k}`)
        else byKey.set(k, ref)
        if (byRef.has(ref)) assert.equal(byRef.get(ref), k, `same shape, different keys: ${ref}`)
        else byRef.set(ref, k)
    }
    assert.ok(byKey.size > 100)
})

test("reorder makes the tree's own first-appearance order the canonical key", () => {
    const r = rng(3)
    for (let i = 0; i < 100; i++) {
        const t = randomTree(r, 4)
        if (t.kind !== "op") continue
        const k = key(t), copy = JSON.parse(JSON.stringify(t))
        const slot = new Map()
        const w = x => x.kind === "op" ? `(${x.op} ${x.args.map(w).join(" ")})` : x.kind === "num" ? String(x.value)
            : `?${slot.has(x.name) ? slot.get(x.name) : (slot.set(x.name, slot.size), slot.size - 1)}`
        assert.equal(w(reorder(copy)), k)
    }
})

test("a repeated variable is not the same as two variables", () => {
    assert.notEqual(key(op("Divide", v("x"), v("x"))), key(op("Divide", v("x"), v("y"))))
    assert.notEqual(key(op("Multiply", v("x"), v("x"))), key(op("Multiply", v("x"), v("y"))))
    const xy = op("Add", v("x"), v("y"))
    assert.notEqual(key(op("Divide", v("x"), xy)), key(op("Divide", xy, v("x"))))
})

test("the Hill fraction gets one key however its sum is written", () => {
    const keyOf = tex => {
        const [rec] = processTex([{ id: "probe", tex, subject: "probe", label: "probe" }], "arxiv")
        assert.equal(rec.status, "ok", tex)
        return localize([...subtrees(rec.canonical)].find(n => n.op === "Divide")).key
    }
    const keys = ["x", "K"].flatMap(top => ["K^n+x^n", "x^n+K^n"].map(sum => keyOf(String.raw`\frac{\beta ${top}^n}{${sum}}`)))
    assert.equal(new Set(keys).size, 1)
    assert.equal(keyOf(String.raw`\frac{x y + x z}{2}`), keyOf(String.raw`\frac{x y + z x}{2}`))
})
