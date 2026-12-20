// Findings page: shared shapes ranked as analogies, one equation form in
// different disciplines (data/findings.json, built by src/core/build-motifs.js
// with src/core/findings.js), or by the first ranking, length × spread. Each
// card shows the shape, its disciplines and fields, the evidence that the
// dynamics differ, and on demand its structure tree and the real equations
// behind it, the pair that makes the case first (cards.js). With each, an LLM's
// reading of it (data/assessments/, published by src/tools/assess.js), which
// one toggle hides.
import { escapeHtml, typeset } from "./symbols.js"
import { astFromSkeleton, drawTreeOnOpen, hydrate, occurrenceEl } from "./cards.js"

const $ = id => document.getElementById(id)
let data = { findings: [] }
let readings = { kinds: {}, interest: {}, assessments: {} }
const NOTES = "fg-llm-notes" // localStorage: "off" hides the readings

const byRank = (a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || (a.spreadRank ?? Infinity) - (b.spreadRank ?? Infinity)
const SORTS = {
    score: byRank,
    spread: (a, b) => (a.spreadRank ?? Infinity) - (b.spreadRank ?? Infinity) || byRank(a, b),
    bits: (a, b) => b.bits - a.bits || byRank(a, b),
    disciplines: (a, b) => b.disciplineCount - a.disciplineCount || byRank(a, b),
    laws: (a, b) => b.lawCount - a.lawCount || byRank(a, b),
    interest: (a, b) => (readings.assessments[b.id]?.interest ?? 0) - (readings.assessments[a.id]?.interest ?? 0) || byRank(a, b),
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

// ── the LLM's reading ─────────────────────────────────────────────────────────
const SPARKLE = `<svg class="sparkle" viewBox="0 0 24 24" aria-hidden="true"><path class="big" d="M10 4C10.5 9 13.5 12 19 13C13.5 14 10.5 17 10 22C9.5 17 6.5 14 1 13C6.5 12 9.5 9 10 4Z"/><path class="small" d="M19 1C19.2 3.4 20.6 4.8 23 5C20.6 5.2 19.2 6.6 19 9C18.8 6.6 17.4 5.2 15 5C17.4 4.8 18.8 3.4 19 1Z"/></svg>`
const KIND_LABEL = { "analogy": "analogy", "same-model": "same model", "shared-maths": "shared maths", "generic": "generic", "artifact": "artifact" }
const PARTS = [["about", "What it is"], ["matters", "Why it may matter"], ["reason", "Why it shows up"], ["followUp", "To follow up"]]
// Confidence is in the kind, not in the finding: said so on the page.
const SURE = { high: "sure of the kind", medium: "fairly sure of the kind", low: "unsure of the kind" }
const interestTip = () => "How interesting researchers in these fields might find it, as the model judges it.\n\n" +
    [3, 2, 1].map(i => `${"●".repeat(i)}${"○".repeat(3 - i)}  ${readings.interest?.[i] || ""}.`).join("\n")
// claude-opus-5-5 → Claude Opus 5.5; other names as they are
const modelName = m => m.replace(/^claude-([a-z]+)-(\d+)-(\d+)$/, (_, f, a, b) => `Claude ${f[0].toUpperCase() + f.slice(1)} ${a}.${b}`)
const notesOn = () => $("ai-notes").checked

function readingHTML(f) {
    const a = readings.assessments[f.id]
    if (!a) return ""
    const moved = a.pair.join() !== f.pair.join()
    const tip = `Written by ${modelName(a.model)} on ${a.written} from this finding's shape and listed equations, not from the sources' text. It can be wrong.`
    return `
        <div class="ai-note kind-${a.kind}">
            <div class="ai-head">
                ${SPARKLE}
                <span class="ai-label term" data-tip="${escapeHtml(tip)}">LLM reading</span>
                <span class="ai-kind term" data-tip="${escapeHtml(readings.kinds[a.kind] || "")}">${KIND_LABEL[a.kind] || escapeHtml(a.kind)}</span>
                ${a.interest ? `<span class="ai-interest term" data-tip="${escapeHtml(interestTip())}" aria-label="interest ${a.interest} of 3">interest <span class="dots">${"●".repeat(a.interest)}<span class="off">${"●".repeat(3 - a.interest)}</span></span></span>` : ""}
                <span class="ai-meta term" data-tip="How sure the model is of the kind it gave, not how interesting the finding is.">${SURE[a.confidence] || escapeHtml(a.confidence)}</span>
                ${moved ? `<span class="ai-meta">· written for an earlier pair</span>` : ""}
            </div>
            <dl>${PARTS.map(([k, label]) => `<dt>${label}</dt><dd>${escapeHtml(a[k])}</dd>`).join("")}</dl>
        </div>`
}
const readingText = f => {
    const a = readings.assessments[f.id]
    return a ? [KIND_LABEL[a.kind], ...PARTS.map(([k]) => a[k])].join(" ").toLowerCase() : ""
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
        ${readingHTML(f)}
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
        f.occurrences.some(o => (o.formula || "").toLowerCase().includes(q) || (o.domain?.primary || "").toLowerCase().includes(q)) ||
        (notesOn() && readingText(f).includes(q))
    return data.findings.filter(hit).sort(SORTS[$("sort").value] || SORTS.score)
}

const listed = (f, sort) => sort === "spread" ? f.spreadRank != null : sort === "interest" ? f.rank != null || !!readings.assessments[f.id] : f.rank != null

function render() {
    const sort = $("sort").value
    // Sorted as analogies, only the shapes in two or more disciplines take part; by the LLM's interest, every one it read.
    const all = current().filter(f => listed(f, sort)), top = +$("top").value
    const shown = all.slice(0, top)
    const list = $("list")
    list.innerHTML = ""
    $("summary").textContent = all.length
        ? `Showing ${shown.length} of ${all.length} finding${all.length === 1 ? "" : "s"}${$("filter").value.trim() ? " that match" : ""}, ` +
          (sort === "spread"
              ? `the top of ${data.rules.spreadCandidates} shapes that recur across two or more fields.`
              : sort === "interest"
                  ? `as interesting to their fields as an LLM judged them, then by rank.`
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
    if (!listed(f, sort)) $("sort").value = f.rank != null ? "score" : "spread"
    $("filter").value = ""
    $("top").value = "100"
    render()
    const el = document.getElementById(`f-${id}`)
    if (!el) return
    el.querySelector(".occ-list").open = true
    el.scrollIntoView({ block: "start" })
}

function setNotes(on) {
    $("ai-notes").checked = on
    document.body.classList.toggle("no-llm-notes", !on)
}

async function init() {
    for (const id of ["filter", "sort", "top"]) $(id).addEventListener(id === "filter" ? "input" : "change", render)
    window.addEventListener("hashchange", openFromHash)
    setNotes(localStorage.getItem(NOTES) !== "off")
    $("ai-notes").addEventListener("change", e => {
        localStorage.setItem(NOTES, e.target.checked ? "on" : "off")
        setNotes(e.target.checked)
        if ($("filter").value.trim()) render() // the filter reads the notes only while they show
    })
    try {
        const base = import.meta.env.BASE_URL
        // The readings are optional: without them the page is as before.
        ;[data, readings] = await Promise.all([
            fetch(base + "findings.json").then(r => r.json()),
            fetch(base + "assessments.json").then(r => r.ok ? r.json() : readings).catch(() => readings),
        ])
        $("min-ops").textContent = NUMBER[data.rules.minOperators] || String(data.rules.minOperators)
        render()
        openFromHash()
    } catch (e) {
        $("list").innerHTML = `<p class="status err">Could not load findings: ${escapeHtml(e.message || e)}</p>`
    }
}

init()
