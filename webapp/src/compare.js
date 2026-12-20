// Compare page: two equations of one finding side by side (compare.html?f=<finding
// id>&a=<source:id>&b=<source:id>; a and b default to the pair that makes the
// case). Each equation is shown as its source gives it and as it was read, the
// shared shape in colour, slot by slot (data/compare.json, built with the
// findings by src/core/build-motifs.js), with a table of what fills each slot.
import { escapeHtml, symLatex, typeset } from "./symbols.js"
import { linkHTML } from "./cards.js"

const $ = id => document.getElementById(id)
const params = new URLSearchParams(location.search)
const keyOf = o => `${o.source}:${o.id}`
const letter = i => i < 26 ? String.fromCharCode(97 + i) : `s${i}`
const letterIndex = l => l.charCodeAt(0) - 97
let finding, marks, palette, shapeLatex

function sideHTML(o, m, side) {
    const cover = o.coverage == null ? "" : o.coverage === 100 ? "whole equation" : `${o.coverage}% matched`
    return `
        <div class="compare-side occ">
            <div class="occ-head">
                <span class="side-tag">${side}</span>
                <span class="pill pill-${o.source}">${o.source}</span>
                ${linkHTML(o.url, o.formula)}${o.field ? `<span class="dom">${escapeHtml(o.field)}</span>` : ""}
                ${cover ? `<span class="cover">${cover}</span>` : ""}
                <a class="mini trace-link" href="formulas.html#${encodeURIComponent(`${o.source}/${o.id}`)}" title="Follow this equation through the pipeline">trace →</a>
            </div>
            <p class="cap">as written</p>
            <div class="math written"></div>
            <p class="cap">as read, the shared shape in colour</p>
            <div class="math marked"></div>
            ${o.via ? `<p class="matched via">with <span class="via-math"></span>, an expression the equation repeats, as one quantity</p>` : ""}
        </div>`
}

function slotRows(a, b, ma, mb) {
    const n = Math.max(ma?.slots.length || 0, mb?.slots.length || 0)
    const cell = s => s ? `<span class="slot-sym" data-tex="${escapeHtml(s.hole ?? symLatex(s.sym))}"></span>${s.label ? ` <span class="legend-name">${escapeHtml(s.label)}</span>` : ""}` : `<span class="muted">—</span>`
    const verdict = (x, y) => !x?.qk || !y?.qk ? "" : x.qk === y.qk ? "same quantity" : "different"
    return Array.from({ length: n }, (_, i) => {
        const x = ma?.slots[i], y = mb?.slots[i]
        return `<tr>
            <td><span class="slot-letter" style="color:${palette[i % palette.length]}">${letter(i)}</span></td>
            <td>${cell(x)}</td><td>${cell(y)}</td><td class="muted">${verdict(x, y)}</td>
        </tr>`
    }).join("")
}

function render() {
    const a = finding.occurrences.find(o => keyOf(o) === $("pick-a").value)
    const b = finding.occurrences.find(o => keyOf(o) === $("pick-b").value)
    const ma = marks[keyOf(a)], mb = marks[keyOf(b)]
    params.set("a", keyOf(a)); params.set("b", keyOf(b))
    history.replaceState(null, "", `?${params}`)
    $("sides").innerHTML = sideHTML(a, ma, "left") + sideHTML(b, mb, "right")
    const sides = $("sides").querySelectorAll(".compare-side")
    ;[[a, ma], [b, mb]].forEach(([o, m], i) => {
        if (o.latex) typeset(sides[i].querySelector(".written"), o.latex, true)
        if (m?.marked) typeset(sides[i].querySelector(".marked"), m.marked, true)
        if (o.via) typeset(sides[i].querySelector(".via-math"), `{\\color{${palette[letterIndex(o.via.slot) % palette.length]}}${o.via.slot}} = ${o.via.latex}`)
    })
    $("slots").innerHTML = `
        <h2>Slot by slot</h2>
        <table class="roles compare-slots">
            <thead><tr><th>slot</th><th>left</th><th>right</th><th></th></tr></thead>
            <tbody>${slotRows(a, b, ma, mb)}</tbody>
        </table>
        <p class="muted">A symbol's meaning is shown where the source records one (MathModDB, Wikidata, BioModels).</p>`
    $("slots").querySelectorAll(".slot-sym").forEach(s => typeset(s, s.dataset.tex))
    $("export").onclick = () => {
        const out = {
            finding: { id: finding.id, shape: finding.shape, skeleton: finding.skeleton, score: finding.score, disciplines: finding.disciplines.map(d => d.name) },
            left: { ...a, read: ma }, right: { ...b, read: mb },
        }
        const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" }))
        Object.assign(document.createElement("a"), { href: url, download: `compare-${finding.id}.json` }).click()
        URL.revokeObjectURL(url)
    }
}

async function init() {
    const base = import.meta.env.BASE_URL
    try {
        const [findings, compare] = await Promise.all(["findings.json", "compare.json"].map(async f => (await fetch(base + f)).json()))
        finding = findings.findings.find(f => f.id === params.get("f")) ?? findings.findings[0]
        marks = compare.findings[finding.id]?.occurrences || {}
        shapeLatex = compare.findings[finding.id]?.shape || finding.latex
        palette = compare.palette
    } catch (e) {
        $("finding").innerHTML = `<p class="status err">Could not load the comparison: ${escapeHtml(e.message || e)}</p>`
        return
    }
    $("back").href = `findings.html#f-${finding.id}`
    $("finding").innerHTML = `
        <div class="analogy finding compare-head">
            <div class="head-row">
                <span class="rank">${finding.rank != null ? "#" + finding.rank : "·"}</span>
                <span class="fx shape-tex"></span>
                <span class="muted">${finding.disciplines.map(d => escapeHtml(d.name)).join(" · ")}</span>
            </div>
        </div>`
    typeset($("finding").querySelector(".shape-tex"), "\\displaystyle " + shapeLatex)
    const options = finding.occurrences.map(o => `<option value="${escapeHtml(keyOf(o))}">${escapeHtml(`${o.formula}${o.field ? ` — ${o.field}` : ""}`)}</option>`).join("")
    $("pick-a").innerHTML = $("pick-b").innerHTML = options
    const has = k => finding.occurrences.some(o => keyOf(o) === k)
    const [pa, pb] = finding.pair.length >= 2 ? finding.pair : finding.occurrences.slice(0, 2).map(keyOf)
    $("pick-a").value = has(params.get("a")) ? params.get("a") : pa
    $("pick-b").value = has(params.get("b")) ? params.get("b") : pb ?? pa
    for (const id of ["pick-a", "pick-b"]) $(id).addEventListener("change", render)
    render()
}

init()
