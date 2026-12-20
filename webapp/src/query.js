// Explore page: load the whole knowledge graph into an in-browser RDF store and
// run SPARQL against it with sem-ops-utils (Comunica under the hood). No backend.
import { storeFromTurtles } from "@foerderfunke/sem-ops-utils/core"
import { sparqlSelect } from "@foerderfunke/sem-ops-utils/sparql"

const PREFIXES = `PREFIX fg: <https://formula-graph.org/vocab#>
PREFIX fgd: <https://formula-graph.org/data#>
PREFIX mathmoddb: <https://mardi4nfdi.de/mathmoddb#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX owl: <http://www.w3.org/2002/07/owl#>`

// Example questions → the SPARQL that answers them (prefixes prepended at run).
const EXAMPLES = [
    {
        label: "Universal shapes",
        q: `SELECT ?shape ?laws WHERE {
  ?m a fg:Motif ; rdfs:label ?shape ; fg:lawCount ?laws .
} ORDER BY DESC(?laws) LIMIT 20`,
    },
    {
        label: "a = b / c across fields",
        q: `# One shape, different physics — read each formula's quantity kinds.
SELECT ?formula (GROUP_CONCAT(?qk; separator=" / ") AS ?quantities) WHERE {
  ?m rdfs:label "a = b / c" ; fg:occursIn ?f .
  ?f rdfs:label ?formula .
  ?v fg:inFormula ?f ; fg:quantityKind ?k . ?k rdfs:label ?qk .
} GROUP BY ?f ?formula LIMIT 25`,
    },
    {
        label: "Structural twins of Ohm's law",
        q: `# Formulae with the exact same skeleton as J = σE.
SELECT ?law WHERE {
  fgd:mathmoddb-Q6674255 fg:structuralHash ?h .
  ?f fg:structuralHash ?h ; rdfs:label ?law .
  FILTER(?f != fgd:mathmoddb-Q6674255)
} LIMIT 25`,
    },
    {
        label: "The divergence (∇·) family",
        q: `# Every law built on a divergence operator.
SELECT DISTINCT ?law WHERE {
  ?n a fg:Operation ; fg:op "Div" ; fg:inFormula ?f .
  ?f rdfs:label ?law .
} LIMIT 25`,
    },
    {
        label: "Same law in both sources",
        q: `# Cross-source identity links (deduplication by shared Wikidata QID).
SELECT ?mathmoddb ?wikidata WHERE {
  ?a owl:sameAs ?b ; rdfs:label ?mathmoddb .
  ?b rdfs:label ?wikidata .
} LIMIT 25`,
    },
    {
        label: "Motifs a formula shares",
        q: `# Which shapes does the de Broglie wavelength participate in, and how far do they reach?
SELECT ?shape ?laws WHERE {
  ?f rdfs:label "de Broglie wavelength" .
  ?m fg:occursIn ?f ; rdfs:label ?shape ; fg:lawCount ?laws .
} ORDER BY DESC(?laws)`,
    },
    {
        label: "Formulae by field",
        q: `# How many formulae sit in each MathModDB research field, and in how many of its research problems?
SELECT ?field (COUNT(DISTINCT ?f) AS ?formulae) (COUNT(DISTINCT ?problem) AS ?problems) WHERE {
  ?f a fg:Formula ; fg:field ?field .
  OPTIONAL { ?f fg:problem ?problem }
} GROUP BY ?field ORDER BY DESC(?formulae) LIMIT 25`,
    },
    {
        label: "Tagged Electromagnetism",
        q: `# Equations whose English Wikipedia article carries the Electromagnetism topic
# sidebar (fg:domain is read verbatim off the page linked as rdfs:seeAlso).
SELECT ?law ?article WHERE {
  ?f fg:domain "Electromagnetism" ; rdfs:label ?law ; rdfs:seeAlso ?article .
} LIMIT 25`,
    },
]

const $ = id => document.getElementById(id)
const ta = () => $("query")
const hl = () => $("query-hl")
const statusEl = () => $("status")
let store = null

function setStatus(msg, isErr = false) {
    statusEl().textContent = msg
    statusEl().className = "status" + (isErr ? " err" : "")
}

// Keep the highlighted layer behind the textarea in sync.
function updateHighlight() {
    const code = hl()
    code.textContent = ta().value + "\n"
    if (window.Prism?.languages?.sparql) window.Prism.highlightElement(code)
    syncScroll()
}
function syncScroll() { hl().scrollTop = ta().scrollTop }
function setQuery(text) { ta().value = text; updateHighlight() }

const escapeHtml = s => String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]))
const tip = (word, text) => `<span class="term" data-tip="${escapeHtml(text)}">${word}</span>`

async function count(where, distinct) {
    try {
        const what = distinct ? `DISTINCT ${distinct}` : "*"
        const r = await sparqlSelect(`${PREFIXES}\nSELECT (COUNT(${what}) AS ?n) WHERE { ${where} }`, [store])
        return Number(r[0]?.n ?? 0)
    } catch { return 0 }
}

async function renderSummary() {
    const [formulae, motifs, kinds, links] = await Promise.all([
        count("?f a fg:Formula ."),
        count("?m a fg:Motif ."),
        count("?v fg:quantityKind ?k .", "?k"),
        count("?a owl:sameAs ?b ."),
    ])
    const n = x => `<b>${x.toLocaleString()}</b>`
    $("summary").innerHTML =
        `For now the graph draws on two public sources: ${n(formulae)} ` +
        `${tip("formulae", "Central scientific equations, each normalised to a typed syntax tree.")} ` +
        `normalised into ${n(store.size)} ${tip("triples", "Subject–predicate–object statements — the graph's data model.")}, ` +
        `with ${n(motifs)} shared ${tip("motifs", "Subtree shapes that recur across different formulae.")}, ` +
        `${n(kinds)} ${tip("quantity kinds", "What a symbol stands for, e.g. electrical conductivity — read from MathModDB and Wikidata.")}, ` +
        `and ${n(links)} cross-source ${tip("identity links", "owl:sameAs links joining the same law across both sources.")}.`
}

function renderExamples() {
    $("examples").innerHTML = ""
    for (const ex of EXAMPLES) {
        const b = document.createElement("button")
        b.textContent = ex.label
        b.onclick = () => { setQuery(ex.q); runQuery() }
        $("examples").append(b)
    }
}

function renderTable(rows) {
    const table = $("result")
    if (!rows.length) { table.innerHTML = ""; return }
    const cols = [...new Set(rows.flatMap(Object.keys))]
    const head = `<thead><tr>${cols.map(c => `<th>${c}</th>`).join("")}</tr></thead>`
    const body = rows.map(r =>
        `<tr>${cols.map(c => {
            const v = r[c] ?? ""
            const wrap = v.length > 30 ? " class=\"wrap-cell\"" : ""
            return `<td${wrap}>${escapeHtml(v)}</td>`
        }).join("")}</tr>`).join("")
    table.innerHTML = head + `<tbody>${body}</tbody>`
}

async function runQuery() {
    if (!store) return
    const raw = ta().value.trim()
    if (!raw) return
    $("run").disabled = true
    setStatus("Running…")
    const t0 = performance.now()
    try {
        const rows = await sparqlSelect(`${PREFIXES}\n${raw}`, [store])
        renderTable(rows)
        const ms = Math.round(performance.now() - t0)
        setStatus(`${rows.length} row${rows.length === 1 ? "" : "s"} · ${ms} ms`)
    } catch (e) {
        $("result").innerHTML = ""
        setStatus(e.message || String(e), true)
    } finally {
        $("run").disabled = false
    }
}

// A ?shape=… param (from the Analogies page) prefills a query for that shape:
// the equations that share it and the quantities that fill them.
const shapeQuery = shape => `# Every equation sharing the shape  ${shape}  — its domain (MathModDB field or
# Wikipedia sidebar) and the quantities that fill it.
SELECT ?formula ?field ?domain (GROUP_CONCAT(DISTINCT ?qk; separator=" / ") AS ?quantities) WHERE {
  ?m rdfs:label ${JSON.stringify(shape)} ; fg:occursIn ?f .
  ?f rdfs:label ?formula .
  OPTIONAL { ?f fg:field ?field }
  OPTIONAL { ?f fg:domain ?domain }
  OPTIONAL { ?v fg:inFormula ?f ; fg:quantityKind ?k . ?k rdfs:label ?qk . }
} GROUP BY ?f ?formula ?field ?domain LIMIT 60`

async function init() {
    renderExamples()
    ta().addEventListener("input", updateHighlight)
    ta().addEventListener("scroll", syncScroll)
    const shape = new URLSearchParams(location.search).get("shape")
    setQuery(shape ? shapeQuery(shape) : EXAMPLES[0].q)
    $("run").onclick = runQuery
    setStatus("Loading the knowledge graph…")
    try {
        const url = import.meta.env.BASE_URL + "site-graph.ttl"
        const ttl = await (await fetch(url)).text()
        store = storeFromTurtles([ttl])
        await renderSummary()
        setStatus("Ready. Pick an example or write your own query.")
        $("run").disabled = false
        runQuery()
    } catch (e) {
        setStatus("Could not load the graph: " + (e.message || e), true)
    }
}

init()
