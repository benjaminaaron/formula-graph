// Shared by the Findings and Analogies pages: a shape's structure tree (inline
// SVG, drawn from its skeleton — no graph library needed for shapes this small)
// and an occurrence card (the real equation rendered with KaTeX, its symbols
// explained where the source says what they mean, how much of the equation the
// shape covers, where it comes from).
import { escapeHtml, symLatex, symUnicode, typeset } from "./symbols.js"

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

export function treeSVG(ast) {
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
export function astFromSkeleton(s) {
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
export function drawTreeOnOpen(d) {
    d.addEventListener("toggle", () => {
        if (!d.open) return
        const wrap = d.querySelector(".tree-wrap")
        if (wrap.__ast && !wrap.dataset.drawn) { wrap.innerHTML = treeSVG(wrap.__ast); wrap.dataset.drawn = "1" }
    })
}

// ── Card rendering ────────────────────────────────────────────────────────
export const linkHTML = (url, text) => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(text)}</a>`

export function occurrenceEl(o) {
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
    // The shape's slot that stands for an expression this equation repeats.
    const via = o.via
        ? `<p class="matched via">with <span class="math via-math"></span>, <span class="term" data-tip="${escapeHtml(`The equation has this expression more than once. Read as one quantity, ${o.via.slot}, the equation has the shape.`)}">an expression it repeats</span></p>`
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
            ${o.id ? `<a class="mini trace-link" href="formulas.html#${encodeURIComponent(`${o.source}/${o.id}`)}" title="Follow this equation through the pipeline">trace →</a>` : ""}
        </div>
        ${domains}
        ${o.latex ? `<div class="math" data-latex="1"></div>` : ""}
        ${matched}
        ${via}
        ${legend}`
    if (o.latex) el.querySelector(".math").dataset.tex = o.latex
    if (o.via) el.querySelector(".via-math").dataset.tex = `${o.via.slot} = ${o.via.latex}`
    return el
}

const hydrated = new WeakSet()
export function hydrate(occListEl) {
    if (hydrated.has(occListEl)) return
    hydrated.add(occListEl)
    occListEl.querySelectorAll(".math").forEach(m => typeset(m, m.dataset.tex))
    occListEl.querySelectorAll(".legend-sym").forEach(s => typeset(s, symLatex(s.dataset.sym)))
}
