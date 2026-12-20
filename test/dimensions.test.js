// Dimensional checks: reading ISQ dimensions from the sources' TeX, and comparing
// the sides of an equation through the canonical tree. Run: npm test
import { test } from "node:test"
import assert from "node:assert/strict"
import { checkDimensions, formatDimension, parseDimension } from "../src/core/dimensions.js"
import { normalise } from "../src/core/normalise.js"

test("ISQ dimensions read from the sources' TeX", () => {
    assert.deepEqual(parseDimension("\\mathsf{M} \\mathsf{L} \\mathsf{T}^{-2}"), { M: 1, L: 1, T: -2 })
    assert.deepEqual(parseDimension("\\mathsf{L}^{2}\\mathsf{M}^{1}\\mathsf{T}^{-2}"), { L: 2, M: 1, T: -2 })
    assert.deepEqual(parseDimension("\\mathsf{\\Theta}^{-1}"), { "Θ": -1 })
    assert.deepEqual(parseDimension("1"), {})
    assert.deepEqual(parseDimension("\\mathsf{L}^{\\frac{1}{2}}"), { L: 0.5 })
    assert.equal(parseDimension("\\mathsf{X}"), null)
    assert.equal(formatDimension({ L: -0.5, T: 1 }), "L⁻¹ᐟ² T")
    assert.equal(formatDimension({}), "1")
})

// A record as the normalisers write it, with each symbol's quantity.
const DIMS = {
    force: { tex: "\\mathsf{M} \\mathsf{L} \\mathsf{T}^{-2}" }, mass: { tex: "\\mathsf{M}" },
    acceleration: { tex: "\\mathsf{L} \\mathsf{T}^{-2}" }, speed: { tex: "\\mathsf{L} \\mathsf{T}^{-1}" },
    time: { tex: "\\mathsf{T}" }, energy: { tex: "\\mathsf{L}^{2} \\mathsf{M} \\mathsf{T}^{-2}" },
    planck: { tex: "\\mathsf{L}^2 \\mathsf{M} \\mathsf{T}^{-1}" }, frequency: { tex: "\\mathsf{T}^{-1}" },
    length: { tex: "\\mathsf{L}" }, field: { tex: "\\mathsf{M} \\mathsf{T}^{-2} \\mathsf{I}^{-1}" },
}
const rec = (mathjson, quantities) => {
    const r = normalise(mathjson)
    return { status: r.status, canonical: r.canonical, quantities: Object.fromEntries(Object.entries(quantities).map(([v, qk]) => [v, { qk }])) }
}

test("an equation whose sides agree is consistent; one that mixes them is not", () => {
    assert.deepEqual(checkDimensions(rec(["Equal", "F", ["Multiply", "m", "a"]], { F: "force", m: "mass", a: "acceleration" }), DIMS),
        { consistent: true, sides: ["L M T⁻²", "L M T⁻²"] })
    assert.equal(checkDimensions(rec(["Equal", "F", ["Multiply", "m", "v"]], { F: "force", m: "mass", v: "speed" }), DIMS).consistent, false)
    const sum = checkDimensions(rec(["Equal", "F", ["Add", "m", "a"]], { F: "force", m: "mass", a: "acceleration" }), DIMS)
    assert.equal(sum.consistent, false)
    assert.equal(sum.reason, "inside Add")
})

test("derivatives, chains and zero", () => {
    assert.equal(checkDimensions(rec(["Equal", "a", ["Derivative", "v", "t"]], { a: "acceleration", v: "speed", t: "time" }), DIMS)?.consistent, true)
    // E = hν = hc/λ: Compute Engine nests the chain
    assert.equal(checkDimensions(rec(["Equal", "E", ["Equal", ["Multiply", "h", "nu"], ["Divide", ["Multiply", "h", "c"], "lambda"]]],
        { E: "energy", h: "planck", nu: "frequency", c: "speed", lambda: "length" }), DIMS)?.consistent, true)
    assert.equal(checkDimensions(rec(["Equal", ["Multiply", "B", "x"], 0], { B: "field", x: "length" }), DIMS)?.consistent, true)
})

test("a formula with a symbol of unknown dimension is not checked", () => {
    assert.equal(checkDimensions(rec(["Equal", "F", ["Multiply", "m", "a"]], { F: "force", m: "mass" }), DIMS), null)
    assert.equal(checkDimensions(rec(["Multiply", "m", "a"], { m: "mass", a: "acceleration" }), DIMS), null) // not a relation
    assert.equal(checkDimensions(rec(["Equal", ["Add", 2, 2], 4], {}), DIMS), null) // nothing to check
})
