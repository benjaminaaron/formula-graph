// Analogies page: the project's core purpose, browsable. Loads the precomputed
// cross-field matches (data/analogies.json). Each row is one structural shape; the
// tree of that shared structure is drawn once (from its skeleton), and the list of
// real equations that share it is collapsed by default. Expand a row and every
// occurrence shows its actual formula (rendered with KaTeX) and a legend explaining
// each symbol. The tree is inline SVG — no graph library needed for shapes this small.
import katex from "katex"
import "katex/dist/katex.min.css"

const $ = id => document.getElementById(id)
const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))
let analogies = []

const SORTS = {
    crossfield: (a, b) => b.quantityDiversity - a.quantityDiversity || b.occurrences.length - a.occurrences.length,
    equations: (a, b) => b.occurrences.length - a.occurrences.length || b.quantityDiversity - a.quantityDiversity,
    domains: (a, b) => b.fieldCount - a.fieldCount || b.quantityDiversity - a.quantityDiversity,
    shape: (a, b) => b.opCount - a.opCount || b.quantityDiversity - a.quantityDiversity,
    weight: (a, b) => (b.opCount * b.occurrences.length) - (a.opCount * a.occurrences.length) || b.quantityDiversity - a.quantityDiversity,
    fragment: (a, b) => a.avgCoverage - b.avgCoverage || b.opCount - a.opCount,
    bigfragment: (a, b) => b.avgCoverage - a.avgCoverage || b.opCount - a.opCount,
}

// ── Symbol prettifying ────────────────────────────────────────────────────
// Canonical names spell greek out (sigma, epsilon_0). Map them back to glyphs:
// to LaTeX for KaTeX (the legend), to unicode for the SVG tree.
const GREEK = {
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
function symLatex(name) {
    const [head, sub] = splitSym(name)
    const h = GREEK[head] ? "\\" + head : (GREEK[head.toLowerCase()] ? "\\" + head.toLowerCase() : head)
    return sub ? `${h}_{${sub}}` : h
}
// name → unicode (e.g. "epsilon_0" → "ε₀") for the compact SVG tree labels.
function symUnicode(name) {
    const [head, sub] = splitSym(name)
    const h = GREEK[head] || GREEK[head.toLowerCase()] || head
    if (!sub) return h
    return h + (/^\d+$/.test(sub) ? [...sub].map(d => SUB[d]).join("") : "_" + sub)
}

// ── Formula rendering (KaTeX, bundled) ────────────────────────────────────
function typeset(el, latex, display = false) {
    try { katex.render(latex, el, { throwOnError: false, displayMode: display, output: "html" }) }
    catch { el.textContent = latex }
}

// ── Little formula tree, as inline SVG ────────────────────────────────────
const OP_GLYPH = {
    Equal: "=", NotEqual: "≠", Approx: "≈", Less: "<", LessEqual: "≤", Greater: ">", GreaterEqual: "≥",
    Proportional: "∝", Similar: "∼", Given: "|",
    Add: "+", Subtract: "−", Multiply: "×", Divide: "÷", Power: "xⁿ", Sqrt: "√",
    Negate: "−", Grad: "∇", Div: "∇·", Curl: "∇×", Laplacian: "∇²", Abs: "|·|",
    Integrate: "∫", Sum: "Σ", Product: "Π", Derivative: "d/dx", PartialDerivative: "∂",
    Dot: "·", Cross: "×", Transpose: "ᵀ", ConjugateTranspose: "†",
    Sin: "sin", Cos: "cos", Tan: "tan", Exp: "exp", Ln: "ln", Log: "log",
    Apply: "f(x)", Binomial: "(ⁿₖ)", Factorial: "n!", Prime: "′", Max: "max", Min: "min",
}
const CONST_GLYPH = { Pi: "π", ExponentialE: "e", ImaginaryUnit: "i", Infinity: "∞" }

const nodeLabel = n =>
    n.op != null ? (OP_GLYPH[n.op] || n.op)
        : n.num != null ? String(n.num)
            : n.const != null ? (CONST_GLYPH[n.const] || n.const)
                : symUnicode(n.var)
const isLeaf = n => n.op == null

// Assign x by leaf order, y by depth; parents centre over their children.
function layout(node) {
    let leaf = 0
    const place = (n, depth) => {
        const kids = (n.kids || []).map(k => place(k, depth + 1))
        const x = kids.length ? (kids[0].x + kids[kids.length - 1].x) / 2 : leaf++
        return { n, depth, x, kids }
    }
    return place(node, 0)
}

function treeSVG(ast) {
    const root = layout(ast)
    const COL = 62, ROW = 60, W = 48, H = 28
    let leaves = 0, maxDepth = 0
    const nodes = [], edges = []
    const visit = (p, parent) => {
        maxDepth = Math.max(maxDepth, p.depth)
        if (!p.n.kids || !p.n.kids.length) leaves++
        const cx = p.x * COL + COL / 2, cy = p.depth * ROW + ROW / 2
        if (parent) edges.push([parent.cx, parent.cy + H / 2, cx, cy - H / 2])
        const me = { cx, cy, label: nodeLabel(p.n), leaf: isLeaf(p.n) }
        nodes.push(me)
        p.kids.forEach(k => visit(k, me))
    }
    visit(root, null)
    const width = Math.max(leaves, 1) * COL, height = (maxDepth + 1) * ROW
    const parts = [`<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" class="tree" role="img">`]
    for (const [x1, y1, x2, y2] of edges)
        parts.push(`<path class="tree-edge" d="M${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}"/>`)
    for (const nd of nodes) {
        parts.push(`<rect class="tree-box ${nd.leaf ? "leaf" : "op"}" x="${nd.cx - W / 2}" y="${nd.cy - H / 2}" width="${W}" height="${H}" rx="8"/>`)
        parts.push(`<text class="tree-label" x="${nd.cx}" y="${nd.cy}">${escapeHtml(nd.label)}</text>`)
    }
    parts.push("</svg>")
    return parts.join("")
}

// Parse a motif skeleton — "(Equal ?0 (Divide ?1 ?2))" — into the same node form,
// slots shown as letters (a, b, c…) since the tree is the SHARED structure.
const LET = "abcdefghijklmnopqrstuvwxyz"
const LETTER = i => LET[i] || ("?" + i)
function astFromSkeleton(s) {
    let i = 0
    const node = () => {
        if (s[i] === "(") {
            i++
            let j = i; while (s[j] !== " ") j++
            const op = s.slice(i, j); i = j + 1
            const kids = []
            while (s[i] !== ")") { kids.push(node()); if (s[i] === " ") i++ }
            i++
            return { op, kids }
        }
        let j = i; while (j < s.length && s[j] !== " " && s[j] !== ")") j++
        const tok = s.slice(i, j); i = j
        if (tok[0] === "?") return { var: LETTER(+tok.slice(1)) }
        if (/^-?\d/.test(tok)) return { num: tok }
        return { const: tok }
    }
    return node()
}

// Draw a details' tree the first time it opens (keeps the initial DOM light).
function drawTreeOnOpen(d) {
    d.addEventListener("toggle", () => {
        if (!d.open) return
        const wrap = d.querySelector(".tree-wrap")
        if (wrap.__ast && !wrap.dataset.drawn) { wrap.innerHTML = treeSVG(wrap.__ast); wrap.dataset.drawn = "1" }
    })
}

// ── Card rendering ────────────────────────────────────────────────────────
const linkHTML = (url, text) => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(text)}</a>`

function occurrenceEl(o) {
    const el = document.createElement("div")
    el.className = "occ"
    const legend = o.variables.length
        ? `<ul class="legend">${o.variables.map(v =>
            `<li><span class="legend-sym" data-sym="${escapeHtml(v.sym)}"></span><span class="legend-name">${escapeHtml(v.label)}</span></li>`).join("")}</ul>`
        : `<p class="legend-none">The source records no symbol meanings for this equation.</p>`
    // How much of the whole equation this shape spans — and, when it's only a part
    // and we know the quantities, which sub-expression matched.
    const partial = o.coverage != null && o.coverage < 100
    const cover = o.coverage != null
        ? `<span class="cover term" data-tip="${escapeHtml(o.coverage === 100
            ? "This shape is the whole equation — 100% of its structure."
            : `This shape spans ${o.coverage}% of the equation's structure; the rest is the surrounding formula.`)}">${o.coverage === 100 ? "whole equation" : o.coverage + "% matched"}</span>`
        : ""
    const matched = (partial && o.signature)
        ? `<p class="matched">matched part: <span class="matched-sig">${escapeHtml(o.signature)}</span></p>`
        : ""
    // Wikipedia-sourced domain: the topic-sidebar title as the bold headline, the
    // article's category bar as supporting tags, all traceable to the linked page.
    const dom = o.domain
    const domains = dom && (dom.primary || dom.tags.length)
        ? `<div class="domains">
            ${dom.primary ? `<span class="wp-domain">${escapeHtml(dom.primary)}</span>` : ""}
            ${dom.tags.filter(t => t !== dom.primary).map(t => `<span class="wp-topic">${escapeHtml(t)}</span>`).join("")}
            <a class="wp-src" href="${escapeHtml(dom.url)}" target="_blank" rel="noopener" title="Domain read verbatim from this Wikipedia article">Wikipedia ↗</a>
           </div>`
        : ""
    el.innerHTML = `
        <div class="occ-head">
            <span class="pill pill-${o.source}">${o.source}</span>
            ${linkHTML(o.url, o.formula)}${o.field ? `<span class="dom">${escapeHtml(o.field)}</span>` : ""}
            ${cover}
        </div>
        ${domains}
        ${o.latex ? `<div class="math" data-latex="1"></div>` : ""}
        ${matched}
        ${legend}`
    if (o.latex) el.querySelector(".math").dataset.tex = o.latex
    return el
}

let hydrated = new WeakSet()
function hydrate(occListEl) {
    if (hydrated.has(occListEl)) return
    hydrated.add(occListEl)
    occListEl.querySelectorAll(".math").forEach(m => typeset(m, m.dataset.tex))
    occListEl.querySelectorAll(".legend-sym").forEach(s => typeset(s, symLatex(s.dataset.sym)))
}

function cardEl(a) {
    const el = document.createElement("div")
    el.className = "analogy"
    const n = a.occurrences.length
    const fields = a.fieldCount ? ` · ${a.fieldCount} field${a.fieldCount === 1 ? "" : "s"}` : ""
    // Headline count = what's actually listed. If the shape recurs in more equations
    // (near-identical restatements), a tooltip on the count says so — no silent mismatch.
    const more = a.totalEquations > n
        ? ` data-tip="${escapeHtml(`${n} distinct equations shown — the shape recurs across ${a.totalEquations} in total; near-identical restatements are collapsed.`)}"`
        : ""
    const explore = "query.html?shape=" + encodeURIComponent(a.shape)
    // The shape chip itself is the toggle for the structure tree (a <details>
    // whose <summary> is the head row); the query link sits outside it so it never
    // toggles the tree.
    el.innerHTML = `
        <div class="head-row">
            <details class="shape-tree">
                <summary>
                    <span class="fx">${escapeHtml(a.shape)}</span>
                    <span class="caret" aria-hidden="true">▸</span>
                    <span class="muted"><span class="count${more ? " term" : ""}"${more}>${n} equation${n === 1 ? "" : "s"}</span>${fields}</span>
                </summary>
                <div class="tree-wrap"></div>
            </details>
            <a class="mini" href="${explore}">query →</a>
        </div>
        <details class="occ-list">
            <summary>Show the ${n} equation${n === 1 ? "" : "s"}</summary>
            <div class="occ-body"></div>
        </details>`
    const treeDetails = el.querySelector(".shape-tree")
    treeDetails.querySelector(".tree-wrap").__ast = astFromSkeleton(a.skeleton)
    drawTreeOnOpen(treeDetails)
    const body = el.querySelector(".occ-body")
    a.occurrences.forEach(o => body.append(occurrenceEl(o)))
    el.querySelector(".occ-list").addEventListener("toggle", e => { if (e.target.open) hydrate(body) })
    return el
}

function render(items) {
    const list = $("list")
    list.innerHTML = ""
    hydrated = new WeakSet()
    if (!items.length) { list.innerHTML = `<p class="muted">Nothing matches that filter.</p>`; return }
    items.forEach(a => list.append(cardEl(a)))
}

function current() {
    const q = $("filter").value.trim().toLowerCase()
    const sorted = [...analogies].sort(SORTS[$("sort").value] || SORTS.crossfield)
    if (!q) return sorted
    const hit = o =>
        o.formula.toLowerCase().includes(q) ||
        (o.field || "").toLowerCase().includes(q) ||
        (o.domain?.primary || "").toLowerCase().includes(q) ||
        (o.domain?.tags || []).some(t => t.toLowerCase().includes(q)) ||
        (o.signature || "").toLowerCase().includes(q) ||
        o.variables.some(v => v.label.toLowerCase().includes(q))
    return sorted
        .map(a => a.shape.toLowerCase().includes(q) ? a : { ...a, occurrences: a.occurrences.filter(hit) })
        .filter(a => a.shape.toLowerCase().includes(q) || a.occurrences.length)
}

const refresh = () => render(current())

async function init() {
    $("filter").addEventListener("input", refresh)
    $("sort").addEventListener("change", refresh)
    const helpBtn = $("sort-help"), helpPanel = $("sort-help-panel")
    helpBtn.addEventListener("click", () => {
        const show = helpPanel.hidden
        helpPanel.hidden = !show
        helpBtn.setAttribute("aria-expanded", String(show))
    })
    try {
        const url = import.meta.env.BASE_URL + "analogies.json"
        analogies = await (await fetch(url)).json()
        refresh()
    } catch (e) {
        $("list").innerHTML = `<p class="status err">Could not load analogies: ${escapeHtml(e.message || e)}</p>`
    }
}

init()
