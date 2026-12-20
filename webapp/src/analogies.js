// Analogies page: the project's core purpose, browsable. Loads the precomputed
// cross-field matches (data/analogies.json). Each row is one structural shape; the
// tree of that shared structure is drawn once (from its skeleton), and the list of
// real equations that share it is collapsed by default. Expand a row and every
// occurrence shows its actual formula and a legend explaining each symbol (cards.js).
import { escapeHtml } from "./symbols.js"
import { astFromSkeleton, drawTreeOnOpen, hydrate, occurrenceEl } from "./cards.js"

const $ = id => document.getElementById(id)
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
    const q = new URLSearchParams(location.search).get("q") // e.g. from a formula's trace
    if (q) $("filter").value = q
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
