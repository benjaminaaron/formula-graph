// Findings page: the shared shapes ranked by length × spread across fields
// (data/findings.json, built by src/core/build-motifs.js with src/core/findings.js).
// Each card shows the shape, its fields at a glance, and on demand its structure
// tree and the real equations behind it (cards.js).
import { escapeHtml, typeset } from "./symbols.js"
import { astFromSkeleton, drawTreeOnOpen, hydrate, occurrenceEl } from "./cards.js"

const $ = id => document.getElementById(id)
let data = { findings: [] }

const SORTS = {
    score: (a, b) => a.rank - b.rank,
    ops: (a, b) => b.opCount - a.opCount || a.rank - b.rank,
    fields: (a, b) => b.fieldCount - a.fieldCount || a.rank - b.rank,
    laws: (a, b) => b.lawCount - a.lawCount || a.rank - b.rank,
}
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`
const NUMBER = ["zero", "one", "two", "three", "four", "five", "six"]

function cardEl(f) {
    const el = document.createElement("div")
    el.className = "analogy finding"
    el.id = `finding-${f.rank}`
    const n = f.occurrences.length
    const tip = `${f.opCount} operators × log2(1 + ${f.fieldCount} fields) = ${f.score}`
    el.innerHTML = `
        <div class="head-row">
            <a class="rank" href="#finding-${f.rank}" title="Link to this finding">#${f.rank}</a>
            <details class="shape-tree">
                <summary>
                    <span class="fx shape-tex" title="${escapeHtml(f.shape)}">${escapeHtml(f.shape)}</span>
                    <span class="caret" aria-hidden="true">▸</span>
                    <span class="muted">${plural(f.opCount, "operator")} · ${plural(f.fieldCount, "field")} · ${plural(f.lawCount, "law")}</span>
                    ${f.sources.map(s => `<span class="pill pill-${s}">${s}</span>`).join("")}
                </summary>
                <div class="tree-wrap"></div>
            </details>
            <span class="score term" data-tip="${escapeHtml(tip)}">${f.score.toFixed(1)}</span>
        </div>
        <div class="field-chips">${f.fields.map(x =>
            `<span class="field-chip">${escapeHtml(x.name)}<span class="n">${plural(x.laws, "law")}</span></span>`).join("")}</div>
        <details class="occ-list">
            <summary>Show ${n === 1 ? "the equation" : `${n} of its equations, one field at a time`}</summary>
            <div class="occ-body"></div>
        </details>`
    if (f.latex) typeset(el.querySelector(".shape-tex"), "\\displaystyle " + f.latex)
    const tree = el.querySelector(".shape-tree")
    tree.querySelector(".tree-wrap").__ast = astFromSkeleton(f.skeleton)
    drawTreeOnOpen(tree)
    const body = el.querySelector(".occ-body")
    f.occurrences.forEach(o => body.append(occurrenceEl(o)))
    el.querySelector(".occ-list").addEventListener("toggle", e => { if (e.target.open) hydrate(body) })
    return el
}

function current() {
    const q = $("filter").value.trim().toLowerCase()
    const hit = f => !q ||
        f.shape.toLowerCase().includes(q) ||
        f.fields.some(x => x.name.toLowerCase().includes(q)) ||
        f.sources.some(s => s.includes(q)) ||
        f.occurrences.some(o => (o.formula || "").toLowerCase().includes(q) || (o.domain?.primary || "").toLowerCase().includes(q))
    return data.findings.filter(hit).sort(SORTS[$("sort").value] || SORTS.score)
}

function render() {
    const all = current(), top = +$("top").value
    const shown = all.slice(0, top)
    const list = $("list")
    list.innerHTML = ""
    $("summary").textContent = all.length
        ? `Showing ${shown.length} of ${all.length} finding${all.length === 1 ? "" : "s"}${$("filter").value.trim() ? " that match" : ""}, ` +
          `from ${data.rules.candidates} shapes that recur across two or more fields.`
        : ""
    if (!shown.length) { list.innerHTML = `<p class="muted">Nothing matches that filter.</p>`; return }
    shown.forEach(f => list.append(cardEl(f)))
}

// #finding-7 (from the Story page or a shared link): show it, open its equations.
function openFromHash() {
    const m = /^#finding-(\d+)$/.exec(location.hash)
    if (!m) return
    if (+m[1] > +$("top").value) { $("top").value = "100"; render() }
    const el = document.getElementById(`finding-${m[1]}`)
    if (!el) return
    el.querySelector(".occ-list").open = true
    el.scrollIntoView({ block: "start" })
}

async function init() {
    for (const id of ["filter", "sort", "top"]) $(id).addEventListener(id === "filter" ? "input" : "change", render)
    window.addEventListener("hashchange", openFromHash)
    try {
        data = await (await fetch(import.meta.env.BASE_URL + "findings.json")).json()
        $("min-ops").textContent = NUMBER[data.rules.minOperators] || String(data.rules.minOperators)
        render()
        openFromHash()
    } catch (e) {
        $("list").innerHTML = `<p class="status err">Could not load findings: ${escapeHtml(e.message || e)}</p>`
    }
}

init()
