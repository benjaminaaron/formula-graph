// Formulas page: every formula of every source, filterable, each traceable through
// the pipeline. browse/catalogue.json (one compact row per formula) drives the
// list, the filters and "same shape"; a formula's full record sits in its source's
// page file (browse/<source>/<n>.json), fetched when it is opened or exported.
import { escapeHtml, symLatex, typeset } from "./symbols.js"

const $ = id => document.getElementById(id)
const BASE = import.meta.env.BASE_URL + "browse/"
const PER_VIEW = 50        // formulas per list page
const EXPORT_FULL = 2000   // up to this many, an export carries full records

let cat = null             // the catalogue
let rows = []              // its rows, decoded
let shown = []             // rows passing the filters
let view = 0               // list page
const state = { q: "", type: "", status: "", dims: "", sources: new Set(), shape: null, field: null }
const pages = new Map()    // "<source>/<page>" → Promise of that page's records

// How a source's input reached LaTeX (record.input).
const INPUT = {
    "mathml": "Presentation MathML as the source publishes it, converted to LaTeX.",
    "tex-mathjax": "TeX, converted to MathML with MathJax (as Wikimedia renders formulas), then to LaTeX.",
    "tex": "TeX, parsed directly — MathJax's route left an error, this one did not.",
    "content-mathml": "Content MathML from the SBML model: already an operator tree, read straight into MathJSON (the LaTeX below is printed from it).",
    "composition": "A Wikifunctions composition: a tree of function calls, already an operator tree. Calls of arithmetic and elementary functions are those operations; calls of other functions are inlined from their own implementations. The function's value is f.",
    "javascript": "A Wikifunctions implementation in JavaScript whose body is one arithmetic expression (after any assignments), read into MathJSON. The function's value is f.",
    "python": "A Wikifunctions implementation in Python whose body is one arithmetic expression (after any assignments), read into MathJSON. The function's value is f.",
}
const STATUS = {
    ok: "Parsed cleanly.",
    partial: "Parsed, but part of it could not be read: an Error node remains in the tree. It is listed for review (data/review.jsonl).",
    failed: "Could not be parsed.",
}

const decode = c => c.rows.map(([id, s, label, type, status, field, shape, n, input, dims]) => {
    const f = c.fields[field] ?? null
    return {
        id, source: c.sources[s], label, type: c.types[type] ?? null, status: c.statuses[status] ?? null,
        field: f, shape, n, input: c.inputs[input] ?? null, dims: c.dimensions?.[dims] ?? null,
        hay: `${label}\n${id}\n${f ?? ""}`.toLowerCase(),
    }
})

// ── Records, fetched by page ──────────────────────────────────────────────
function record(r) {
    const p = Math.floor(r.n / cat.pageSize), key = `${r.source}/${p}`
    if (!pages.has(key)) {
        const req = fetch(`${BASE}${key}.json`).then(res => {
            if (!res.ok) throw new Error(`HTTP ${res.status} for ${key}`)
            return res.json()
        })
        req.catch(() => pages.delete(key)) // let a later click retry
        pages.set(key, req)
    }
    return pages.get(key).then(list => list[r.n % cat.pageSize])
}

// ── Filters and URL state ─────────────────────────────────────────────────
function applyFilters() {
    const terms = state.q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    shown = rows.filter(r =>
        (!state.sources.size || state.sources.has(r.source)) &&
        (!state.type || r.type === state.type) &&
        (!state.status || r.status === state.status) &&
        (!state.dims || (state.dims === "checked" ? r.dims != null : r.dims === state.dims)) &&
        (state.shape == null || r.shape === state.shape) &&
        (state.field == null || r.field === state.field) &&
        terms.every(t => r.hay.includes(t)))
}

function writeUrl(hash = location.hash) {
    const p = new URLSearchParams()
    if (state.q) p.set("q", state.q)
    if (state.type) p.set("type", state.type)
    if (state.status) p.set("status", state.status)
    if (state.dims) p.set("dims", state.dims)
    if (state.sources.size) p.set("src", [...state.sources].join(","))
    if (state.shape != null) p.set("shape", cat.shapes[state.shape].skeleton)
    if (state.field != null) p.set("field", state.field)
    const qs = p.toString()
    history.replaceState(null, "", `${location.pathname}${qs ? "?" + qs : ""}${hash}`)
}

function readUrl() {
    const p = new URLSearchParams(location.search)
    state.q = p.get("q") || ""
    state.type = p.get("type") || ""
    state.status = p.get("status") || ""
    state.dims = p.get("dims") || ""
    state.sources = new Set((p.get("src") || "").split(",").filter(s => cat.sources.includes(s)))
    const sk = p.get("shape"), i = sk ? cat.shapes.findIndex(s => s.skeleton === sk) : -1
    state.shape = i >= 0 ? i : null
    state.field = p.get("field")
    $("q").value = state.q
    $("type").value = state.type
    $("status").value = state.status
    $("dims").value = state.dims
}

function update({ keepView = false } = {}) {
    applyFilters()
    if (!keepView) view = 0
    writeUrl(keepView ? location.hash : "")
    renderSources()
    renderChips()
    renderList()
}

// ── Controls ──────────────────────────────────────────────────────────────
function renderSources() {
    const counts = {}
    for (const r of rows) counts[r.source] = (counts[r.source] || 0) + 1
    $("sources").classList.toggle("some", state.sources.size > 0)
    $("sources").innerHTML = cat.sources.map(s => {
        const on = state.sources.has(s)
        return `<button type="button" class="src-btn pill-${s}${on ? " on" : ""}" data-src="${s}" aria-pressed="${on}"
            title="${escapeHtml(cat.sourceInfo[s].name)} — ${escapeHtml(cat.sourceInfo[s].license)}">${s} <span>${counts[s].toLocaleString("en")}</span></button>`
    }).join("")
}

function renderChips() {
    const chips = []
    if (state.shape != null) chips.push(["shape", `same shape: ${cat.shapes[state.shape].text}`])
    if (state.field != null) chips.push(["field", `field: ${state.field}`])
    $("chips").innerHTML = chips.map(([k, text]) =>
        `<button type="button" class="chip" data-chip="${k}" title="Remove this filter">${escapeHtml(text)} <span aria-hidden="true">×</span></button>`).join("")
}

function renderSummary() {
    const st = {}
    for (const r of shown) st[r.status] = (st[r.status] || 0) + 1
    const parts = Object.entries(st).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n.toLocaleString("en")} ${k}`)
    $("summary").textContent = `${shown.length.toLocaleString("en")} of ${rows.length.toLocaleString("en")} formulas` + (parts.length ? ` · ${parts.join(" · ")}` : "")
    const btn = $("export")
    btn.disabled = !shown.length
    btn.textContent = `Export ${shown.length.toLocaleString("en")} as JSON`
    btn.title = shown.length <= EXPORT_FULL
        ? "Download the full records of the formulas listed — their input, LaTeX, MathJSON, shape and symbol meanings."
        : `Over ${EXPORT_FULL.toLocaleString("en")} formulas: the download lists them (id, source, name, type, status, field, shape) without the full records. Narrow the filters for full records.`
}

// ── The list ──────────────────────────────────────────────────────────────
function rowEl(r) {
    const el = document.createElement("div")
    el.className = "frow"
    const shape = r.shape >= 0 ? cat.shapes[r.shape] : null
    el.innerHTML = `
        <button class="frow-head" type="button" aria-expanded="false">
            <span class="pill pill-${r.source}">${r.source}</span>
            <span class="flabel">${escapeHtml(r.label)}</span>
            <span class="fmeta">${r.status !== "ok" ? `<span class="st st-${r.status}">${r.status}</span> ` : ""}${escapeHtml(r.type || "")}</span>
            <code class="fshape" title="${shape ? escapeHtml(shape.text) : ""}">${shape ? escapeHtml(shape.text) : ""}</code>
        </button>
        <div class="trace" hidden></div>`
    const head = el.querySelector(".frow-head"), trace = el.querySelector(".trace")
    head.addEventListener("click", () => toggle(r, head, trace))
    return el
}

function renderList() {
    renderSummary()
    const list = $("list")
    list.innerHTML = ""
    if (!shown.length) { list.innerHTML = `<p class="muted">No formula matches these filters.</p>`; $("pager").innerHTML = ""; return }
    shown.slice(view * PER_VIEW, (view + 1) * PER_VIEW).forEach(r => list.append(rowEl(r)))
    renderPager()
}

function renderPager() {
    const last = Math.ceil(shown.length / PER_VIEW) - 1
    if (last <= 0) { $("pager").innerHTML = ""; return }
    const btn = (to, text, label) => `<button type="button" data-view="${to}" ${to < 0 || to > last || to === view ? "disabled" : ""} aria-label="${label}">${text}</button>`
    $("pager").innerHTML = `${btn(0, "«", "First page")}${btn(view - 1, "‹ previous", "Previous page")}
        <span>page ${(view + 1).toLocaleString("en")} of ${(last + 1).toLocaleString("en")}</span>
        ${btn(view + 1, "next ›", "Next page")}${btn(last, "»", "Last page")}`
}

// ── The trace ─────────────────────────────────────────────────────────────
async function toggle(r, head, trace, scroll = false) {
    const open = trace.hidden
    trace.hidden = !open
    head.setAttribute("aria-expanded", String(open))
    if (!open) { writeUrl(""); return }
    writeUrl(`#${encodeURIComponent(`${r.source}/${r.id}`)}`)
    if (!trace.dataset.done) {
        trace.innerHTML = `<p class="status">Loading…</p>`
        try {
            const rec = await record(r)
            trace.innerHTML = traceHTML(r, rec)
            hydrate(trace, rec)
            trace.dataset.done = "1"
        } catch (e) {
            trace.innerHTML = `<p class="status err">Could not load this formula: ${escapeHtml(e.message || e)}</p>`
        }
    }
    if (scroll) head.scrollIntoView({ block: "start" })
}

const link = (url, text) => url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(text)}</a>` : escapeHtml(text)
const stage = (title, body) => `<li class="stage"><h4>${title}</h4>${body}</li>`
const pre = (text, summary) => text.length > 500 || summary
    ? `<details class="raw"><summary>${escapeHtml(summary || "show")} <span class="muted">(${text.length.toLocaleString("en")} characters)</span></summary><pre>${escapeHtml(text)}</pre></details>`
    : `<pre>${escapeHtml(text)}</pre>`

function traceHTML(r, rec) {
    const info = cat.sourceInfo[r.source]
    // 1. Where it comes from
    const about = [
        rec.field && `field: <b>${link(rec.fieldUrl, rec.field)}</b>`,
        rec.problem && `problem: ${escapeHtml(rec.problem)}`,
        rec.category && `category ${escapeHtml(rec.category)}`,
        rec.model && `model: ${escapeHtml(rec.model)}`,
        rec.role && `as ${escapeHtml(rec.role)}`,
    ].filter(Boolean).join(" · ")
    const tags = rec.domain?.tags?.length
        ? `<div class="domains">${rec.domain.tags.slice(0, 12).map(t => `<span class="wp-topic">${escapeHtml(t)}</span>`).join("")}
            ${rec.domain.url ? `<a class="wp-src" href="${escapeHtml(rec.domain.url)}" target="_blank" rel="noopener">Wikipedia ↗</a>` : ""}</div>` : ""
    const source = `<p>${link(rec.url, rec.label || rec.id)} <span class="muted">— ${escapeHtml(info.name)}, ${escapeHtml(rec.license || info.license)}</span></p>
        ${about ? `<p class="muted">${about}</p>` : ""}${tags}
        <p class="muted mono small">id ${escapeHtml(rec.id)}${rec.sourceItem && rec.sourceItem !== rec.url ? ` · ${link(rec.sourceItem, "source item")}` : ""}</p>`

    // 2. What came in, 3. the LaTeX, 4. the parse
    const impl = rec.implementation
        ? `<p class="muted small">implementation ${link(rec.implementation.url, rec.implementation.id)}${rec.inlined?.length ? ` · inlines ${rec.inlined.map(c => link(`https://www.wikifunctions.org/view/en/${c.id}`, c.label)).join(", ")}` : ""}</p>`
        : ""
    const input = `<p class="muted">${escapeHtml(INPUT[rec.input] || "")}</p>${impl}${rec.original ? pre(rec.original, rec.original.length > 500 ? "the input" : null) : `<p class="muted">Not recorded.</p>`}`
    const latex = rec.latex ? `<div class="math" data-display="1"></div>${pre(rec.latex, "LaTeX source")}` : `<p class="muted">None — the input could not be turned into LaTeX.</p>`
    const parse = `<p>${escapeHtml(STATUS[rec.status] || rec.status)}${rec.error ? ` <span class="err-text">${escapeHtml(rec.error)}</span>` : ""}</p>
        ${rec.mathjson ? pre(JSON.stringify(rec.mathjson), "MathJSON") : ""}`

    // 5. Its canonical shape
    const shape = rec.shape
        ? `<p><code class="fx">${escapeHtml(rec.shape)}</code>${rec.type ? ` <span class="muted">· ${escapeHtml(rec.type)}</span>` : ""}</p>
           <p class="muted small">Variables become slots (a, b, c…) in order of appearance; a repeated variable keeps its slot.</p>
           ${pre(rec.skeleton, "skeleton")}`
        : `<p class="muted">No shape: the formula did not parse.</p>`

    // 6. What its symbols stand for
    const meanings = rec.meanings.length
        ? `<ul class="legend">${rec.meanings.map(m => `<li><span class="legend-sym" data-sym="${escapeHtml(m.sym)}"></span><span class="legend-name">${m.uri ? link(m.uri, m.label) : escapeHtml(m.label)}</span>${m.dimension ? `<span class="dim" title="ISQ dimension, as ${escapeHtml(m.dimensionFrom || "the source")} records it">${escapeHtml(m.dimension)}</span>` : ""}</li>`).join("")}</ul>`
        : `<p class="legend-none">The source records no symbol meanings for this formula.</p>`

    // 7. What it connects to
    const links = []
    if (r.shape >= 0) {
        const same = rows.filter(x => x.shape === r.shape && x !== r)
        const by = {}
        for (const x of same) by[x.source] = (by[x.source] || 0) + 1
        links.push(`<p>${same.length.toLocaleString("en")} other formula${same.length === 1 ? " has" : "s have"} exactly this shape
            <span class="muted">(${Object.entries(by).map(([s, n]) => `${s} ${n.toLocaleString("en")}`).join(", ")})</span>
            <button type="button" class="mini-btn" data-same="${r.shape}">list them</button></p>`)
    } else if (rec.shape) links.push(`<p class="muted">No other formula has exactly this shape.</p>`)
    if (rec.analogies.length) links.push(`<p>In the cross-field analogies ${rec.analogies.map(s => `<a class="fx fx-link" href="analogies.html?q=${encodeURIComponent(s)}">${escapeHtml(s)}</a>`).join(" ")}</p>`)
    if (rec.sameAs) {
        const q = rec.sameAs.replace(/^wikidata:/, "")
        links.push(`<p>The same law as Wikidata's ${link(`https://www.wikidata.org/wiki/${q}`, q)} <span class="muted">(owl:sameAs in the graph)</span></p>`)
    }
    if (rec.field) links.push(`<p><button type="button" class="mini-btn" data-field="${escapeHtml(rec.field)}">list every formula in ${escapeHtml(rec.field)}</button></p>`)

    return `<ol class="stages">
        ${stage("Source", source)}
        ${stage("Input", input)}
        ${stage("LaTeX", latex)}
        ${stage("Parse", parse)}
        ${stage("Canonical shape", shape)}
        ${stage("Symbol meanings", meanings)}
        ${stage("Dimensions", dimensions(rec))}
        ${stage("Connections", links.join(""))}
    </ol>`
}

// Whether the sides of the formula agree in dimension, from its symbols' quantities.
function dimensions(rec) {
    const d = rec.dimensions
    if (d?.consistent) return `<p>The sides agree: <span class="dim">${d.sides.map(escapeHtml).join("</span> = <span class=\"dim\">")}</span></p>`
    if (d) return `<p><span class="err-text">The sides disagree</span>${d.reason ? ` (${escapeHtml(d.reason)})` : ""}:
        <span class="dim">${d.sides.map(escapeHtml).join("</span> vs <span class=\"dim\">")}</span></p>
        <p class="muted small">A symbol may stand for a different quantity than the source records, or the formula is
        written for another system of units than its quantities' ISQ dimensions assume.</p>`
    return `<p class="muted">Not checked: ${rec.status !== "ok" ? "the formula did not parse cleanly" : !rec.meanings.length ? "no symbol meanings are recorded"
        : "it is not a relation, or not every symbol has a quantity with a recorded ISQ dimension"}.</p>`
}

function hydrate(el, rec) {
    const m = el.querySelector(".math")
    if (m && rec.latex) typeset(m, rec.latex, true)
    el.querySelectorAll(".legend-sym").forEach(s => typeset(s, symLatex(s.dataset.sym)))
}

// ── Export ────────────────────────────────────────────────────────────────
async function exportJson() {
    const btn = $("export"), label = btn.textContent
    btn.disabled = true
    btn.textContent = "Preparing…"
    try {
        const full = shown.length <= EXPORT_FULL
        const formulas = full
            ? await Promise.all(shown.map(r => record(r).then(rec => ({ source: r.source, ...rec, license: rec.license || cat.sourceInfo[r.source].license }))))
            : shown.map(r => ({ id: r.id, source: r.source, label: r.label, type: r.type, status: r.status, field: r.field, skeleton: r.shape >= 0 ? cat.shapes[r.shape].skeleton : null }))
        const filters = Object.fromEntries(new URLSearchParams(location.search))
        const blob = new Blob([JSON.stringify({ filters, count: formulas.length, fullRecords: full, formulas }, null, 1)], { type: "application/json" })
        const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "formulas.json" })
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } catch (e) {
        $("summary").textContent = `Export failed: ${e.message || e}`
    } finally {
        btn.disabled = false
        btn.textContent = label
    }
}

// ── Start ─────────────────────────────────────────────────────────────────
function openFromHash() {
    const key = decodeURIComponent(location.hash.slice(1))
    if (!key) return
    let i = shown.findIndex(r => `${r.source}/${r.id}` === key)
    if (i < 0) { // not under the current filters: clear them
        Object.assign(state, { q: "", type: "", status: "", dims: "", sources: new Set(), shape: null, field: null })
        $("q").value = $("type").value = $("status").value = $("dims").value = ""
        applyFilters(); renderSources(); renderChips()
        i = shown.findIndex(r => `${r.source}/${r.id}` === key)
        if (i < 0) return
    }
    view = Math.floor(i / PER_VIEW)
    renderList()
    const el = $("list").children[i % PER_VIEW]
    toggle(shown[i], el.querySelector(".frow-head"), el.querySelector(".trace"), true)
}

async function init() {
    try {
        cat = await (await fetch(BASE + "catalogue.json")).json()
    } catch (e) {
        $("summary").innerHTML = `<span class="err">Could not load the catalogue: ${escapeHtml(e.message || e)}</span>`
        return
    }
    rows = decode(cat)
    const freq = {}
    for (const r of rows) if (r.type) freq[r.type] = (freq[r.type] || 0) + 1
    $("type").insertAdjacentHTML("beforeend", Object.entries(freq).sort((a, b) => b[1] - a[1])
        .map(([t, n]) => `<option value="${escapeHtml(t)}">${escapeHtml(t)} (${n.toLocaleString("en")})</option>`).join(""))
    $("status").insertAdjacentHTML("beforeend", cat.statuses.map(s => `<option value="${s}">${s}</option>`).join(""))
    const dimCount = v => rows.filter(r => v === "checked" ? r.dims != null : r.dims === v).length.toLocaleString("en")
    $("dims").insertAdjacentHTML("beforeend", ["checked", ...(cat.dimensions || [])].map(v =>
        `<option value="${v}">${v} (${dimCount(v)})</option>`).join(""))
    readUrl()

    let timer
    $("q").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { state.q = $("q").value; update() }, 150) })
    $("type").addEventListener("change", () => { state.type = $("type").value; update() })
    $("status").addEventListener("change", () => { state.status = $("status").value; update() })
    $("dims").addEventListener("change", () => { state.dims = $("dims").value; update() })
    $("sources").addEventListener("click", e => {
        const b = e.target.closest("[data-src]")
        if (!b) return
        const s = b.dataset.src
        state.sources.has(s) ? state.sources.delete(s) : state.sources.add(s)
        update()
    })
    $("chips").addEventListener("click", e => {
        const b = e.target.closest("[data-chip]")
        if (b) { state[b.dataset.chip] = null; update() }
    })
    $("pager").addEventListener("click", e => {
        const b = e.target.closest("[data-view]")
        if (!b) return
        view = +b.dataset.view
        writeUrl("")
        renderList()
        $("summary").scrollIntoView({ block: "start" })
    })
    $("list").addEventListener("click", e => {
        const same = e.target.closest("[data-same]"), field = e.target.closest("[data-field]")
        if (same) { state.shape = +same.dataset.same; update(); $("summary").scrollIntoView({ block: "start" }) }
        if (field) { state.field = field.dataset.field; update(); $("summary").scrollIntoView({ block: "start" }) }
    })
    $("export").addEventListener("click", exportJson)
    window.addEventListener("hashchange", openFromHash)

    applyFilters()
    renderSources()
    renderChips()
    renderList()
    openFromHash()
}

init()
