// TeX → presentation MathML with MathJax, run locally — the same conversion
// Wikimedia applies before Wikidata and Wikipedia serve their formulas as MathML.
// TeX sources (Wikipedia, arXiv, ARQMath) go through it so they take the pipeline's
// MathML route, which parses better than handing raw TeX to Compute Engine;
// MathJax smooths out authoring variety such as {a \over b} or \frac A{\sin x}.
import { mathjax } from "mathjax-full/js/mathjax.js"
import { TeX } from "mathjax-full/js/input/tex.js"
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js"
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js"
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js"
import { SerializedMmlVisitor } from "mathjax-full/js/core/MmlTree/SerializedMmlVisitor.js"
import { STATE } from "mathjax-full/js/core/MathItem.js"

// Wikipedia's texvc dialect adds shorthands that standard TeX lacks.
const TEXVC = {
    R: "\\mathbb{R}", N: "\\mathbb{N}", Z: "\\mathbb{Z}", Q: "\\mathbb{Q}", C: "\\mathbb{C}", H: "\\mathbb{H}",
    reals: "\\mathbb{R}", Reals: "\\mathbb{R}", natnums: "\\mathbb{N}", Complex: "\\mathbb{C}", integers: "\\mathbb{Z}",
    sdot: "\\cdot", and: "\\land", or: "\\lor", part: "\\partial", bold: "\\mathbf", Bbb: "\\mathbb",
    sgn: "\\operatorname{sgn}", arccot: "\\operatorname{arccot}", arcsec: "\\operatorname{arcsec}", arccsc: "\\operatorname{arccsc}",
    sech: "\\operatorname{sech}", csch: "\\operatorname{csch}", infin: "\\infty", isin: "\\in", empty: "\\emptyset",
    Alpha: "A", Beta: "B", Epsilon: "E", Zeta: "Z", Eta: "H", Iota: "I", Kappa: "K", Mu: "M", Nu: "N", Omicron: "O", Rho: "P", Tau: "T", Chi: "X",
    bm: ["\\boldsymbol{#1}", 1],
    larr: "\\leftarrow", rarr: "\\rightarrow", lrarr: "\\leftrightarrow", Larr: "\\Leftarrow", Rarr: "\\Rightarrow", Lrarr: "\\Leftrightarrow",
}

const adaptor = liteAdaptor()
RegisterHTMLHandler(adaptor)
// Without "noundefined", an unknown macro is a TeX error (→ the direct route)
// rather than being typeset as its own name in red.
const doc = mathjax.document("", { InputJax: new TeX({ packages: AllPackages.filter(p => p !== "bussproofs" && p !== "noundefined"), macros: TEXVC }) })
const visitor = new SerializedMmlVisitor()

// Returns MathML, or throws if MathJax reports a TeX error (an <merror> node).
export function texToMathml(tex, display = true) {
    const mml = visitor.visitTree(doc.convert(tex, { display, end: STATE.CONVERT }))
    if (mml.includes("<merror")) {
        const msg = /data-mjx-error="([^"]*)"/.exec(mml)?.[1] || "TeX error"
        throw new Error(msg)
    }
    return mml
}
