// Regression tests for LaTeX cleanup + canonicalisation. Run: npm test
// Each case pins a concrete parse problem found in the real sources.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createEngine, normaliseLatex, cleanLatex, mathmlToLatex, markIdentifiers } from "../src/core/mathml-pipeline.js"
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

// ── MathML-derived LaTeX: multi-letter identifiers ──────────────────────────
const fromMathml = mathml => skel(mathmlToLatex(mathml))

test("a MathML function name is a function, not a product of letters (sin ≠ s·i·n)", () => {
    const sk = fromMathml("<math><mi>θ</mi><mo>=</mo><mi>arctan</mi><mo>&#x2061;</mo><mfrac><mi>y</mi><mi>x</mi></mfrac></math>")
    assert.equal(sk, "(Equal ?0 (Arctan (Divide ?1 ?2)))")
    assert.match(fromMathml("<math><mi>sin</mi><mo>&#x2061;</mo><mi>x</mi></math>"), /^\(Sin /)
})

test("a multi-letter MathML identifier is one variable; separate identifiers stay separate", () => {
    assert.equal(fromMathml("<math><mi>Re</mi><mo>=</mo><mi>u</mi><mi>L</mi></math>"), "(Equal ?0 (Multiply ?1 ?2))")
    assert.equal(markIdentifiers("m g h"), "m g h")
})

test("subscript labels, text and TeX dimensions are not rewritten", () => {
    assert.equal(markIdentifiers("x_{max} = exp(x)"), "x_{max} = \\exp (x)")
    assert.equal(markIdentifiers("\\text{if max}"), "\\text{if max}")
    assert.equal(markIdentifiers("\\genfrac{}{}{0pt}{}{n}{k}"), "\\genfrac{}{}{0pt}{}{n}{k}")
})

test("MathML binomial coefficients become Binomial", () => {
    assert.match(skel(String.raw`\left( \genfrac{}{}{0pt}{}{n}{k} \right) x^{k}`), /\(Binomial \?0 \?1\)/)
})

test("\\max with bracketed arguments keeps them (CE would silently drop them)", () => {
    assert.equal(skel(String.raw`P = \max \left[0 , a\right]`), "(Equal ?0 (Max 0 ?1))")
    assert.equal(skel(String.raw`P = \max \{0, a\}`), "(Equal ?0 (Max 0 ?1))")
})

test("∞ is a constant: a sum to ∞ is not the same shape as a sum to n", () => {
    assert.notEqual(skel(String.raw`a = \sum_{k = 0}^{\infty} b_{k}`), skel(String.raw`a = \sum_{k = 0}^{n} b_{k}`))
    assert.match(skel(String.raw`a = \sum_{k = 0}^{\infty} b_{k}`), /Infinity/)
})

test("mathml-to-latex spacing: a spaced factorial and a dotted ellipsis parse", () => {
    assert.match(skel(String.raw`J = \frac{a}{k ! \Gamma \left(k + 1\right)}`), /Factorial/)
    skel(String.raw`S = E_{1} + E_{2} + . . . + E_{n}`)
})

test("primes written as superscripts parse: f^{'}(x) is a derivative, x^{′} keeps co-reference to x", () => {
    assert.equal(skel(String.raw`y^{'} = f^{'} \left(x\right)`), skel(String.raw`y' = f'(x)`))
    assert.match(skel(String.raw`d = x^{′} - x`), /\(Prime \?(\d)\).*\?\1\b|\?(\d)\b.*\(Prime \?\2\)/)
})

test("an integral over a primed variable is an integral, not a derivative of one", () => {
    const sk = skel(String.raw`W = \int_{0}^{t} f \left(t^{'}\right) d t^{'}`)
    assert.match(sk, /^\(Equal \?0 \(Integrate /)
})

test("x(0) is evaluation (an initial condition), not x times 0", () => {
    const sk = skel(String.raw`c_{S} \left(0\right) = c_{S_{0}}`)
    assert.equal(sk, "(Equal ?0 (Apply ?1 0))") // Equal's sides are ordered canonically
    assert.equal(render(sk), "a = b(0)")
})

test("thin spaces in native TeX are not factors: F = m\\,a is F = m a", () => {
    assert.equal(skel(String.raw`F = m\,a`), skel("F = m a"))
})

test("norm bars \\| keep their operand: \\|x\\| is Norm(x), not an unknown \\Vertx", () => {
    assert.match(skel(String.raw`a \leq \left\|x\right\|`), /Norm \?\d/)
})

test("e^x, \\mathrm{e}^x and \\exp x share one skeleton; e^2 stays a symbol squared", () => {
    const a = skel(String.raw`N = N_{0} e^{- \lambda t}`)
    assert.equal(a, skel(String.raw`N = N_{0} \mathrm{e}^{- \lambda t}`))
    assert.equal(a, skel(String.raw`N = N_{0} \exp\left(- \lambda t\right)`))
    assert.match(skel(String.raw`\alpha = \frac{e^{2}}{4 \pi \epsilon_{0} \hbar c}`), /\(Power \?\d 2\)/)
})
