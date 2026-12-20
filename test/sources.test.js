// Regression tests for the TeX and Content MathML routes the newer sources take
// (Wikipedia, arXiv, ARQMath, BioModels) and for splitting one displayed formula into
// its statements. Run: npm test
import { test } from "node:test"
import assert from "node:assert/strict"
import { cleanLatex, conditionalBars, prepareTex, processTex, splitRelations, splitSystems } from "../src/core/mathml-pipeline.js"
import { texToMathml } from "../src/core/tex-to-mathml.js"
import { contentToMathJson, lambda } from "../src/core/content-mathml.js"
import { latex } from "../src/core/mathjson-to-latex.js"
import { extract as wikipediaFormulas } from "../src/wikipedia/fetch.js"
import { normalise } from "../src/core/normalise.js"

test("side-by-side relations split; a lone relation and fenced commas do not", () => {
    assert.deepEqual(splitRelations(String.raw`I = \frac{V}{R} \quad \text{or}\quad V = IR`), [String.raw`I = \frac{V}{R}`, "V = IR"])
    assert.deepEqual(splitRelations(String.raw`a = b, \quad c = d`), ["a = b", "c = d"])
    assert.deepEqual(splitRelations(String.raw`x = 1 \qquad (1)`), [String.raw`x = 1 \qquad (1)`])
    assert.deepEqual(splitRelations(String.raw`f = \left( a, \quad b \right) = c`), [String.raw`f = \left( a, \quad b \right) = c`])
})

test("a derivation's continuation rows take the first row's left side", () => {
    assert.deepEqual(splitSystems(String.raw`\begin{align}(x-y)^2 &= (x-y)(x-y) \\ &= x^2 - 2xy + y^2\end{align}`),
        ["(x-y)^2  = (x-y)(x-y)", "(x-y)^2 = x^2 - 2xy + y^2"])
    // …or the whole first row, when it is a bare expression being transformed
    assert.deepEqual(splitSystems(String.raw`\begin{aligned} a + b \\ &= c \end{aligned}`), ["a + b = c"])
})

test("an environment inside a larger formula is a value, not a system", () => {
    const piecewise = String.raw`f(x) = \begin{cases} x & x \ge 0 \\ -x & x < 0 \end{cases}`
    assert.deepEqual(splitSystems(piecewise), [piecewise])
    assert.deepEqual(splitSystems(String.raw`\left\{\begin{matrix} a = b \\ c = d \end{matrix}\right.`), ["a = b", "c = d"])
})

test("top-level line breaks separate rows; those inside a matrix or fraction do not", () => {
    assert.deepEqual(splitSystems(String.raw`P^2 = P \\ P Q = 0`), ["P^2 = P", "P Q = 0"])
    const matrix = String.raw`a = \begin{pmatrix} 1 \\ 2 \end{pmatrix}`
    assert.deepEqual(splitSystems(matrix), [matrix])
})

test("annotated relations and braces reduce to what they annotate", () => {
    assert.equal(cleanLatex(String.raw`k \overset{{}_{\mathrm{def}}}{=} a`).replace(/\s+/g, " "), "k = a")
    assert.equal(cleanLatex(String.raw`n = \underbrace{x + y}_{k}`), "n = {x + y}")
    assert.equal(cleanLatex(String.raw`\Beta(m, n)`), "B(m, n)")
    assert.equal(cleanLatex(String.raw`A_{\text{r}} + x_\text{max}`), String.raw`A_{\mathrm{r}} + x_\mathrm{max}`)
})

test("MathJax converts texvc shorthands and rejects undefined macros", () => {
    assert.match(texToMathml(String.raw`x \in \R`), /double-struck/)
    assert.match(texToMathml(String.raw`\Beta(m, n)`), /<mi>B<\/mi>/)
    assert.throws(() => texToMathml(String.raw`\foo x`), /Undefined control sequence/)
})

test("a TeX formula parses through MathJax, and sentence punctuation is dropped", () => {
    const [r] = processTex([{ id: "t", label: "t", tex: String.raw`J = \sigma E,` }], "test")
    assert.equal(r.status, "ok")
    assert.equal(r.input, "tex-mathjax")
    assert.equal(r.skeleton, "(Equal ?0 (Multiply ?1 ?2))")
})

test("Wikipedia: displayed formulas only, TeX decoded from the HTML attribute", () => {
    const span = (attrs, tex) => `<span typeof="mw:Extension/math" data-mw='{"name":"math","attrs":${attrs},"body":{"extsrc":"${tex}"}}'></span>`
    const html = `<h2 id="Law">The law</h2><p>${span('{"display":"block"}', "y&apos;&apos; = -y")}</p>` +
        `<p>where ${span("{}", "y")} is</p><dl><dd>${span("{}", "a &amp;lt; b")}</dd></dl>`
    assert.deepEqual(wikipediaFormulas(html), [{ tex: "y'' = -y", section: "The law" }, { tex: "a &lt; b", section: "The law" }])
    // A heading with a template (its data-mw holds "<sup>") and TemplateStyles is its text.
    const heading = `<h2 id="x">Basis for <span typeof="mw:Transclusion" data-mw='{"parts":[{"template":{"params":{"1":{"wt":"<sup>2</sup>"}}}}]}' id="mwAVk"/>L<sup>2</sup></h2>` +
        `<style>.mw-parser-output .texhtml{font-family:serif}</style><span typeof="mw:Extension/math" data-mw='{"body":{"extsrc":"x=1"},"attrs":{"display":"block"}}'></span>`
    assert.deepEqual(wikipediaFormulas(heading), [{ tex: "x=1", section: "Basis for L2" }])
})

test("Content MathML: rate laws inline their function definitions", () => {
    const fn = lambda(`<math><lambda><bvar><ci>V</ci></bvar><bvar><ci>S</ci></bvar><bvar><ci>K</ci></bvar>
        <apply><divide/><apply><times/><ci>V</ci><ci>S</ci></apply><apply><plus/><ci>K</ci><ci>S</ci></apply></apply></lambda></math>`, {})
    const law = contentToMathJson(`<math><apply><times/><ci>cell</ci><apply><ci>MM</ci><ci>Vm</ci><ci>Glc</ci><ci>Km</ci></apply></apply></math>`, { MM: fn })
    assert.deepEqual(law, ["Multiply", "cell", ["Divide", ["Multiply", "Vm", "Glc"], ["Add", "Km", "Glc"]]])
    assert.equal(normalise(["Equal", "v", law]).skeleton, "(Equal ?0 (Multiply ?1 (Divide (Multiply ?2 ?3) (Add ?4 ?2))))")
})

test("Content MathML: time, piecewise and unary minus", () => {
    const t = `<csymbol encoding="text" definitionURL="http://www.sbml.org/sbml/symbols/time">t</csymbol>`
    assert.equal(contentToMathJson(`<math>${t}</math>`, {}), "t")
    assert.deepEqual(contentToMathJson(`<math><apply><minus/><ci>x</ci></apply></math>`, {}), ["Negate", "x"])
    assert.deepEqual(contentToMathJson(`<math><piecewise><piece><cn>0</cn><apply><lt/>${t}<cn>10</cn></apply></piece><otherwise><ci>k</ci></otherwise></piecewise></math>`, {}),
        ["Which", ["Less", "t", 10], 0, "True", "k"])
})

test("a lone bar in a bracket group is a conditional; absolute values and sized bars stay", () => {
    assert.equal(conditionalBars("p(x|y) = 1"), "p(x \\mid y) = 1")
    assert.equal(conditionalBars("P_{t|s}"), "P_{t \\mid s}")
    assert.equal(conditionalBars("\\mathbb{E}\\Big[X\\Big|Y\\Big]"), "\\mathbb{E}\\Big[X \\mid Y\\Big]")
    for (const tex of ["(|x| + 1) = |y|", "|x| = 1", "\\| x \\| = 1", "\\max\\left(\\left.\\|v\\| \\right| v\\in K\\right)"])
        assert.equal(conditionalBars(tex), tex)
    const [row] = processTex([{ id: "c", label: "c", tex: "p(x|y) = \\frac{p(x, y)}{p(y)}" }], "test")
    assert.equal(row.status, "ok")
    assert.match(row.skeleton, /Given/)
    // A closing \} without an opener (\left. … \right\}) neither crashes nor pairs bars across it.
    assert.equal(conditionalBars("\\left. f \\right\\} = |a|"), "\\left. f \\right\\} = |a|")
    assert.equal(processTex([{ id: "u", label: "u", tex: "\\left. f \\right\\} = |a|" }], "test").length, 1)
})

test("TeX preparation: definitions, line-break hints, styling and trailing quantifiers", () => {
    assert.equal(prepareTex("a := b"), "a = b")
    assert.equal(prepareTex("Q \\coloneq P"), "Q = P")
    assert.equal(prepareTex("a = b \\penalty 0 + \\allowbreak c"), "a = b   +   c")
    assert.equal(prepareTex("\\bm{\\mu}_{\\textsc{i}}"), "\\boldsymbol{\\mu}_{\\text{i}}")
    // Bold and italic letters are symbols, not text: F = ma keeps its variables.
    assert.equal(prepareTex("\\textbf{F} = m \\textit{a}"), "\\textbf{F} = m \\mathit{a}")
    const [bold] = processTex([{ id: "b", label: "b", tex: "\\textbf{F} = m \\textbf{a}" }], "test")
    assert.equal(bold.skeleton, "(Equal ?0 (Multiply ?1 ?2))")
    assert.equal(prepareTex("a_{c} = |E| \\quad \\forall c \\in C"), "a_{c} = |E|")
    assert.equal(prepareTex("\\forall x \\in A: x > 0"), "\\forall x \\in A: x > 0") // a leading quantifier is the statement
})

test("an expression broken across lines is one row", () => {
    assert.deepEqual(splitSystems("\\begin{aligned} x = A \\times \\\\ B + C \\\\ y = 2 \\end{aligned}"), ["x = A \\times B + C", "y = 2"])
    assert.deepEqual(splitSystems("\\begin{aligned} x &= a \\\\ &+ b \\end{aligned}").map(r => r.replace(/\s+/g, " ")), ["x = a + b"])
    // …but a row that starts with a sign and states its own relation is the next equation.
    assert.deepEqual(splitSystems("\\begin{aligned} x + y &= 1 \\\\ -x + y &= 3 \\end{aligned}").map(r => r.replace(/\s+/g, " ")), ["x + y = 1", "-x + y = 3"])
})

test("MathJSON prints back to LaTeX in SBML's naming", () => {
    assert.equal(latex(["Equal", ["Derivative", "X", "t"], ["Add", ["Multiply", "k", "S"], ["Negate", ["Multiply", "kd", "X"]]]]),
        "\\frac{dX}{dt} = k \\cdot S - \\mathrm{kd} \\cdot X")
    assert.equal(latex(["Add", "a", -2]), "a - 2")
    // Signs as usually written: a product carries its negated factors' sign in
    // front, and a sum starts with a positive term.
    assert.equal(latex(["Add", ["Negate", ["Exp", ["Multiply", "k", ["Negate", "t"]]]], 1]), "1 - e^{-k \\cdot t}")
    assert.equal(latex(["Add", "a", ["Multiply", "b", ["Negate", "c"]]]), "a - b \\cdot c")
    assert.equal(latex(["Multiply", ["Negate", "a"], ["Negate", "b"]]), "a \\cdot b")
    assert.equal(latex(["Power", ["Add", "a", "b"], 2]), "\\left(a + b\\right)^{2}")
    assert.equal(latex("k_tl"), "k_{\\mathrm{tl}}")
    assert.equal(latex(["Which", ["Less", "t", 10], 0, "True", "k"]), "\\begin{cases} 0 & \\text{if } t < 10 \\\\ k & \\text{otherwise} \\end{cases}")
})
