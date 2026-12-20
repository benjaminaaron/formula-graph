// A repeated expression as one slot: an equation that holds an expression twice
// or more has the shape that expression makes as one quantity, so the Hill form
// in a total P(t) + Q(t) meets the Hill form in a ligand L.
import { test } from "node:test"
import assert from "node:assert/strict"
import { processTex } from "../src/core/mathml-pipeline.js"
import { computeMotifs, holed, render, treeLatex } from "../src/core/motifs-lib.js"

const parse = (...rows) => {
    const log = console.log
    console.log = () => {}
    try { return processTex(rows.map(([id, tex]) => ({ id, label: id, tex })), "test") } finally { console.log = log }
}
// The shape two equations share, the largest, with what each slot stands for.
const shared = recs => {
    const d = computeMotifs(recs).filter(m => m.families >= 2).sort((a, b) => b.ops - a.ops)[0]
    return d && { shape: render(d.key), via: Object.fromEntries(d.occ.map(o => [o.id, o.via ? treeLatex(o.via.expr) : null])) }
}

test("the Hill form in a repeated sum is the Hill form", () => {
    const s = shared(parse(["total", String.raw`y = \frac{(P(t)+Q(t))^n}{K^n + (P(t)+Q(t))^n}`], ["binding", String.raw`\theta = \frac{L^n}{K^n + L^n}`]))
    assert.equal(s.shape, "a = b^c / (d^c + b^c)")
    assert.equal(s.via.binding, null)
    assert.match(s.via.total, /P\\left\(t\\right\)/)
})

test("a ratio of powers of one base: 1/r^i is a power of 1/r", () => {
    const s = shared(parse(["moran", String.raw`\rho = \frac{1 - \frac{1}{r^{i}}}{1 - \frac{1}{r^{N}}}`], ["pathmap", String.raw`w = \frac{1 - (z/r)^n}{1 - (z/r)^m}`]))
    assert.equal(s.shape, "a = (−b^c + 1) / (−b^d + 1)")
    assert.deepEqual(s.via, { moran: String.raw`\frac{1}{r}`, pathmap: String.raw`\frac{z}{r}` })
})

test("a repeated power or negation of one quantity is no hole: every Hill form would be Michaelis–Menten in x^n", () => {
    const [hill] = parse(["hill", String.raw`\theta = \frac{L^n}{K^n + L^n}`])
    assert.deepEqual([...holed(hill.canonical)], [])
    const [sign] = parse(["sign", String.raw`y = \frac{-x}{1 - x}`])
    assert.deepEqual([...holed(sign.canonical)], [])
})
