// Regression tests for LaTeX cleanup + canonicalisation. Run: npm test
// Each case pins a concrete parse problem found in the real sources.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createEngine, normaliseLatex, cleanLatex } from "../src/core/mathml-pipeline.js"
import { toCanonical } from "../src/core/normalise.js"
import { render } from "../src/core/motifs-lib.js"

const ce = createEngine()
const skel = latex => {
    const r = normaliseLatex(ce, latex)
    assert.equal(r.status, "ok", `parse error in ${latex}: ${JSON.stringify(r.mathjson)}`)
    return r.skeleton
}

test("∇ mid-product is the gradient operator, not a variable (Fick ≡ Fourier)", () => {
    const fick = skel(String.raw`F = - \alpha \nabla u`)
    const fourier = skel(String.raw`q = - \gamma \nabla T`)
    assert.equal(fick, "(Equal ?0 (Multiply (Grad ?1) (Negate ?2)))")
    assert.equal(fick, fourier)
    assert.equal(render(fick), "a = ∇b · −c")
})

test("∇· and ∇² become divergence and Laplacian", () => {
    assert.match(skel(String.raw`\nabla \cdot J = 0`), /\(Div \?0\)/)
    assert.match(skel(String.raw`\nabla^{2} \phi = 0`), /\(Laplacian \?0\)/)
})

test("Dirac operators take only their next factor: |a⟩⟨b| = Ket(a)·Bra(b)", () => {
    const n = toCanonical(["InvisibleOperator", "Ket", ["Delimiter", "a"], "Bra", ["Delimiter", "b"]])
    assert.equal(n.op, "Multiply")
    assert.deepEqual(n.args.map(a => a.op).sort(), ["Bra", "Ket"])
})

test("MathJax split fences \\left(\\right. … \\left.\\right) are re-paired", () => {
    const latex = String.raw`\varphi = e^{- \left(\right. z - \mu \left.\right)^{2}}`
    assert.ok(!cleanLatex(latex).includes("\\right."))
    skel(latex) // parses without an Error node
})

test("\\underset with nested braces becomes a subscripted big operator", () => {
    assert.match(skel(String.raw`F = \frac{a}{\underset{j^{'}}{\sum} w_{j^{'}}}`), /\(Sum /)
    assert.equal(cleanLatex(String.raw`\underset{i}{max} a_{i}`), String.raw`\max_{i} a_{i}`)
})

test("relations CE lacks parse into named operators", () => {
    assert.match(skel(String.raw`a \neq b + c`), /^\(NotEqual /)
    assert.match(skel(String.raw`F \propto \nabla \rho`), /^\(Proportional /)
    assert.match(skel(String.raw`D \sim P`), /^\(Similar /)
})

test("commutative operands are ordered: F = ma and F = am share a skeleton", () => {
    assert.equal(skel("F = m a"), skel("F = a m"))
    assert.equal(skel("F = m a"), skel("m a = F"))
})

test("co-reference is kept: a = b/c differs from a = b/b", () => {
    assert.notEqual(skel(String.raw`a = \frac{b}{c}`), skel(String.raw`a = \frac{b}{b}`))
})
