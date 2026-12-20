// Shared by the pages that show formulas: symbol names to LaTeX and unicode,
// KaTeX typesetting, HTML escaping.
import katex from "katex"
import "katex/dist/katex.min.css"

export const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))

// ── Symbol prettifying ────────────────────────────────────────────────────
// Canonical names spell greek out (sigma, epsilon_0). Map them back to glyphs:
// to LaTeX for KaTeX (the legend), to unicode for the SVG tree.
export const GREEK = {
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", zeta: "ζ", eta: "η",
    theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", omicron: "ο",
    pi: "π", rho: "ρ", sigma: "σ", tau: "τ", upsilon: "υ", phi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ",
    Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω", nabla: "∇", partial: "∂", hbar: "ℏ", infinity: "∞",
}
const SUB = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉" }

// Some source symbols carry canonicalisation noise — surrounding quotes and a
// literal "<space>" token from collapsed subscripts (e.g. 'K_i<space>c' → K_ic).
const cleanName = s => String(s).replace(/^'+|'+$/g, "").replace(/<space>/g, "")
const splitSym = name => { const [head, ...rest] = cleanName(name).split("_"); return [head, rest.join("_")] }

// name → LaTeX (e.g. "epsilon_0" → "\epsilon_{0}") for KaTeX-rendered legend symbols.
// Constants keep their canonical names (Pi is π, not a capital Π).
const CONSTANT_LATEX = { Pi: "\\pi", ExponentialE: "e", ImaginaryUnit: "i" }
export function symLatex(name) {
    if (CONSTANT_LATEX[name]) return CONSTANT_LATEX[name]
    const [head, sub] = splitSym(name)
    const h = GREEK[head] ? "\\" + head : (GREEK[head.toLowerCase()] ? "\\" + head.toLowerCase() : head)
    return sub ? `${h}_{${sub}}` : h
}
// name → unicode (e.g. "epsilon_0" → "ε₀") for the compact SVG tree labels.
export function symUnicode(name) {
    const [head, sub] = splitSym(name)
    const h = GREEK[head] || GREEK[head.toLowerCase()] || head
    if (!sub) return h
    return h + (/^\d+$/.test(sub) ? [...sub].map(d => SUB[d]).join("") : "_" + sub)
}

// ── Formula rendering (KaTeX, bundled) ────────────────────────────────────
export function typeset(el, latex, display = false) {
    try { katex.render(latex, el, { throwOnError: false, displayMode: display, output: "html" }) }
    catch { el.textContent = latex }
}

