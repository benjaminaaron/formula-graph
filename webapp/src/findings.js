// Findings page: shared shapes ranked as analogies, one equation form in
// different disciplines (data/findings.json, built by src/core/build-motifs.js
// with src/core/findings.js), or by the first ranking, length × spread. Each
// card shows the shape, its disciplines and fields, the evidence that the
// dynamics differ, and on demand its structure tree and the real equations
// behind it, the pair that makes the case first (cards.js).
import { escapeHtml, typeset } from "./symbols.js"
import { astFromSkeleton, drawTreeOnOpen, hydrate, occurrenceEl } from "./cards.js"

const $ = id => document.getElementById(id)
let data = { findings: [] }

const byRank = (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || (a.spreadRank ?? Infinity) - (b.spreadRank ?? Infinity)
const SORTS = {
    score: byRank,
    spread: (a, b) => (a.spreadRank ?? Infinity) - (b.spreadRank ?? Infinity) || byRank(a, b),
    bits: (a, b) => b.bits - a.bits || byRank(a, b),
    disciplines: (a, b) => b.disciplineCount - a.disciplineCount || byRank(a, b),
    laws: (a, b) => b.lawCount - a.lawCount || byRank(a, b),
}
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`
const NUMBER = ["zero", "one", "two", "three", "four", "five", "six"]
const letter = i => i < 26 ? String.fromCharCode(97 + i) : `s${i}`
const percent = x => `${Math.round(x * 100)}%`

const chips = (fields, cls = "") => fields.map(x =>
    `<span class="field-chip ${cls}">${escapeHtml(x.name)}<span class="n">${plural(x.laws, "law")}</span></span>`).join("")

function disciplinesHTML(f) {
    const groups = f.disciplines.map(d => `
        <div class="discipline" title="Dewey Decimal ${d.divisions.map(x => x + "x").join(", ")}">
            <span class="discipline-name">${escapeHtml(d.name)}</span>${chips(d.fields)}
        </div>`).join("")
    const math = f.mathematics.length ? `
        <div class="discipline aside" title="Mathematics studies the form itself; it is not counted as a discipline the form models">
            <span class="discipline-name">Mathematics</span>${chips(f.mathematics)}
        </div>` : ""
    const unplaced = f.unplaced.length ? `
        <div class="discipline aside" title="No Dewey Decimal class found for these fields; not counted">
            <span class="discipline-name">Unplaced</span>${chips(f.unplaced)}
        </div>` : ""
    return `<div class="disciplines">${groups}${math}${unplaced}</div>`
}

function evidenceHTML(f) {
    const parts = []
    if (f.rank != null) parts.push(`<span class="evidence term" data-tip="For the two equations in different disciplines that this shape covers best: the geometric mean of the share of each equation it spans.">${f.coverage >= 0.995 ? "the whole of both equations" : `${percent(f.coverage)} of both equations`}</span>`)
    if (f.quantities === "different") parts.push(`<span class="evidence good term" data-tip="Both equations say what their symbols stand for, and different quantities fill the same roles: different dynamics in one form.">different quantities in the same roles</span>`)
    if (f.quantities === "same") parts.push(`<span class="evidence warn term" data-tip="Both equations say what their symbols stand for, and the same quantities fill the same roles: likely one model carried from one field to another, not an analogy.">same quantities in the same roles</span>`)
    const roles = f.roles ? `
        <details class="roles"><summary>Compare the roles</summary>
            <table><thead><tr><th>slot</th><th>${escapeHtml(f.roles.a)}</th><th>${escapeHtml(f.roles.b)}</th><th></th></tr></thead><tbody>
            ${f.roles.slots.map((r, i) => `<tr><td class="slot">${letter(i)}</td><td>${escapeHtml(r.a ?? "—")}</td><td>${escapeHtml(r.b ?? "—")}</td>
                <td class="verdict">${r.same === true ? "same" : r.same === false ? "differs" : ""}</td></tr>`).join("")}
            </tbody></table>
        </details>` : ""
    return parts.length || roles ? `<div class="evidence-row">${parts.join("")}</div>${roles}` : ""
}

function cardEl(f) {
    const el = document.createElement("div")
    el.className = "analogy finding"
    el.id = `f-${f.id}`
    const n = f.occurrences.length
    const q = { same: "½", different: "1¼" }[f.quantities] ?? "1"
    const tip = f.rank != null
        ? `${f.bits} bits × log2(1 + ${f.disciplineCount} disciplines) × (½ + ½ · ${f.coverage}) × ${q} = ${f.score}`
        : `In fewer than two disciplines: ranked by spread only (${f.opCount} operators × log2(1 + ${f.fieldCount} fields) = ${f.spread})`
    el.innerHTML = `
        <div class="head-row">
            <a class="rank" href="#f-${f.id}" title="Link to this finding">${f.rank != null ? "#" + f.rank : "·"}</a>
            <details class="shape-tree">
                <summary>
                    <span class="fx shape-tex" title="${escapeHtml(f.shape)}">${escapeHtml(f.shape)}</span>
                    <span class="caret" aria-hidden="true">▸</span>
                    <span class="muted">${Math.round(f.bits)} bits · ${plural(f.disciplineCount, "discipline")} · ${plural(f.fieldCount, "field")} · ${plural(f.lawCount, "law")}</span>
                    ${f.sources.map(s => `<span class="pill pill-${s}">${s}</span>`).join("")}
                </summary>
                <div class="tree-wrap"></div>
            </details>
            <span class="score term" data-tip="${escapeHtml(tip)}">${(f.rank != null ? f.score : f.spread).toFixed(1)}</span>
        </div>
        ${disciplinesHTML(f)}
        ${evidenceHTML(f)}
        ${n >= 2 ? `<p class="compare-link"><a href="compare.html?f=${f.id}">Compare the pair side by side, slot by slot →</a></p>` : ""}
        <details class="occ-list">
            <summary>Show ${n === 1 ? "the equation" : `${n} of its equations, the pair that makes the case first`}</summary>
            <div class="occ-body"></div>
        </details>`
    if (f.latex) typeset(el.querySelector(".shape-tex"), "\\displaystyle " + f.latex)
    const tree = el.querySelector(".shape-tree")
    tree.querySelector(".tree-wrap").__ast = astFromSkeleton(f.skeleton)
    drawTreeOnOpen(tree)
    const body = el.querySelector(".occ-body")
    const pair = new Set(f.pair)
    f.occurrences.forEach(o => {
        const occ = occurrenceEl(o)
        if (pair.has(`${o.source}:${o.id}`)) occ.classList.add("in-pair")
        body.append(occ)
    })
    el.querySelector(".occ-list").addEventListener("toggle", e => { if (e.target.open) hydrate(body) })
    return el
}

function current() {
    const q = $("filter").value.trim().toLowerCase()
    const hit = f => !q ||
        f.shape.toLowerCase().includes(q) ||
        f.fields.some(x => x.name.toLowerCase().includes(q)) ||
        f.disciplines.some(x => x.name.toLowerCase().includes(q)) ||
        f.sources.some(s => s.includes(q)) ||
        f.occurrences.some(o => (o.formula || "").toLowerCase().includes(q) || (o.domain?.primary || "").toLowerCase().includes(q))
    return data.findings.filter(hit).sort(SORTS[$("sort").value] || SORTS.score)
}

function render() {
    const sort = $("sort").value
    // Sorted as analogies, only the shapes in two or more disciplines take part.
    const all = current().filter(f => sort === "spread" ? f.spreadRank != null : f.rank != null), top = +$("top").value
    const shown = all.slice(0, top)
    const list = $("list")
    list.innerHTML = ""
    $("summary").textContent = all.length
        ? `Showing ${shown.length} of ${all.length} finding${all.length === 1 ? "" : "s"}${$("filter").value.trim() ? " that match" : ""}, ` +
          (sort === "spread"
              ? `the top of ${data.rules.spreadCandidates} shapes that recur across two or more fields.`
              : `the top of ${data.rules.candidates} shapes that recur across two or more disciplines.`)
        : ""
    if (!shown.length) { list.innerHTML = `<p class="muted">Nothing matches that filter.</p>`; return }
    shown.forEach(f => list.append(cardEl(f)))
}

// #f-<id> (from the Story page or a shared link; ids stay the same across
// rebuilds while the shape does), or an older #finding-<rank>: show it, open
// its equations.
function openFromHash() {
    const legacy = /^#finding-(\d+)$/.exec(location.hash)
    const id = legacy ? data.findings.find(f => f.rank === +legacy[1])?.id : (/^#f-([0-9a-f]+)$/.exec(location.hash) || [])[1]
    const f = id && data.findings.find(x => x.id === id)
    if (!f) return
    const sort = $("sort").value
    if ((sort === "spread" ? f.spreadRank : f.rank) == null) $("sort").value = f.rank != null ? "score" : "spread"
    $("filter").value = ""
    $("top").value = "100"
    render()
    const el = document.getElementById(`f-${id}`)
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
