// The data behind the web app's Formulas page: every formula of every source,
// browsable without a server. A compact catalogue — one row per formula — is
// loaded once for filtering, search and "same shape"; each formula's full trace
// (the input as the source gave it, the LaTeX, MathJSON, canonical shape, symbol
// meanings) sits in pages of PAGE records per source, fetched only when a formula
// is opened or exported.
//   data/<source>/normalised.jsonl + data/analogies.json + data/wikidata/dimensions.json
//     → data/browse/catalogue.json + data/browse/<source>/<n>.json
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs"
import { SOURCES, dataPath, webUrl } from "../core/sources.js"
import { render } from "../core/motifs-lib.js"
import { checkDimensions, formatDimension, parseDimension } from "../core/dimensions.js"

const PAGE = 200
const OUT = dataPath("browse")

// Where each source's content comes from and under which terms (see README).
const SOURCE_INFO = {
    mathmoddb: { name: "MathModDB", url: "https://portal.mardi4nfdi.de/", license: "CC BY 4.0" },
    wikidata: { name: "Wikidata", url: "https://www.wikidata.org/", license: "CC0 1.0" },
    wikipedia: { name: "Wikipedia", url: "https://en.wikipedia.org/", license: "CC BY-SA 4.0" },
    biomodels: { name: "BioModels", url: "https://www.biomodels.org/", license: "CC0 1.0" },
    arxiv: { name: "arXiv", url: "https://arxiv.org/", license: "per paper (CC BY 4.0, CC BY-SA 4.0 or CC0 1.0)" },
    arqmath: { name: "Math Stack Exchange (ARQMath)", url: "https://www.cs.rit.edu/~dprl/ARQMath/", license: "CC BY-SA 2.5–4.0" },
    wikifunctions: { name: "Wikifunctions", url: "https://www.wikifunctions.org/", license: "CC0 1.0 (functions), Apache 2.0 (implementations)" },
}

// A table of distinct values, so catalogue rows carry small integers instead of strings.
const table = () => { const index = new Map(), values = []; return { values, id: v => v == null ? -1 : index.get(v) ?? (index.set(v, values.length), values.push(v), values.length - 1) } }
const types = table(), statuses = table(), fields = table(), inputs = table()
const DIMENSION_CHECKS = ["consistent", "inconsistent"]
const dimFile = dataPath("wikidata", "dimensions.json")
const dimensions = existsSync(dimFile) ? JSON.parse(readFileSync(dimFile, "utf8")) : {}
const dimText = qk => { const d = dimensions[qk] && parseDimension(dimensions[qk].tex); return d ? formatDimension(d) : null }

const leafNames = (n, out = new Set()) => {
    if (!n) return out
    if (n.kind === "op") n.args.forEach(a => leafNames(a, out))
    else if (n.kind === "var" || n.kind === "const") out.add(n.name)
    return out
}

// Which analogies each formula appears in (by source and id).
const inAnalogy = new Map()
for (const a of JSON.parse(readFileSync(dataPath("analogies.json"), "utf8")))
    for (const o of a.occurrences) {
        const k = `${o.source}/${o.id}`
        if (!inAnalogy.has(k)) inAnalogy.set(k, [])
        if (!inAnalogy.get(k).includes(a.shape)) inAnalogy.get(k).push(a.shape)
    }

rmSync(OUT, { recursive: true, force: true })
const rows = [], skeletons = new Map() // skeleton → number of formulas with it
const perSource = {}
for (const [s, source] of SOURCES.entries()) {
    const file = dataPath(source, "normalised.jsonl")
    if (!existsSync(file)) continue
    const recs = readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l))
    // By label, so a source's pages read alphabetically; ties keep source order,
    // which keeps the rows of one system together.
    const repeats = new Map()
    for (const r of recs) repeats.set(r.label, (repeats.get(r.label) || 0) + 1)
    const order = recs.map((r, i) => i).sort((a, b) => (recs[a].label || "").localeCompare(recs[b].label || "", "en") || a - b)
    mkdirSync(dataPath("browse", source), { recursive: true })
    const counts = {}
    for (let p = 0; p * PAGE < order.length; p++) {
        const page = order.slice(p * PAGE, (p + 1) * PAGE).map((i, k) => {
            const r = recs[i], n = p * PAGE + k
            counts[r.status] = (counts[r.status] || 0) + 1
            const field = r.field || r.domain?.primary || null
            if (r.skeleton) skeletons.set(r.skeleton, (skeletons.get(r.skeleton) || 0) + 1)
            // Rows split from one displayed formula share its label: number them.
            const row = /#(\d+)$/.exec(r.id)
            const label = (r.label || r.id) + (row && repeats.get(r.label) > 1 ? ` · row ${+row[1] + 1}` : "")
            const dims = checkDimensions(r, dimensions)
            rows.push([r.id, s, label, types.id(r.type), statuses.id(r.status), fields.id(field), r.skeleton || null, n, inputs.id(r.input),
                dims ? DIMENSION_CHECKS.indexOf(dims.consistent ? "consistent" : "inconsistent") : -1])
            const names = leafNames(r.canonical)
            const meanings = Object.entries(r.quantities || {}).filter(([sym]) => names.has(sym))
                .map(([sym, q]) => ({ sym, label: q.of ? `${q.label} (${q.of})` : q.label, uri: q.qk || null,
                    dimension: dimText(q.qk), dimensionFrom: dimensions[q.qk]?.from || null }))
            return {
                id: r.id, label: r.label, url: webUrl(r), sourceItem: r.sourceItem || null,
                input: r.input || null, original: r.original ?? null, latex: r.latex ?? null,
                mathjson: r.mathjson ?? null, status: r.status, error: r.error || null, type: r.type || null,
                skeleton: r.skeleton || null, shape: r.skeleton ? render(r.skeleton) : null,
                field, ...(r.fieldUrl ? { fieldUrl: r.fieldUrl } : {}), domain: r.domain || null, problem: r.problem || null, model: r.model || null, role: r.role || null,
                category: r.category || null, license: r.license || null, sameAs: r.sameAs || null,
                implementation: r.implementation || null, inlined: r.inlined || null,
                meanings, dimensions: dims, analogies: inAnalogy.get(`${source}/${r.id}`) || [],
            }
        })
        writeFileSync(dataPath("browse", source, `${p}.json`), JSON.stringify(page))
    }
    perSource[source] = { ...SOURCE_INFO[source], count: recs.length, pages: Math.ceil(recs.length / PAGE), status: counts }
    console.log(`  ${source.padEnd(10)} ${String(recs.length).padStart(6)} formulas → ${perSource[source].pages} pages`)
}

// Only shapes shared by two or more formulas need an entry: they are what "same
// shape" finds. The rest are shown in the trace from the formula's own page.
const shapes = table()
const shared = [...skeletons].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
for (const [sk] of shared) shapes.id(sk)
for (const row of rows) row[6] = row[6] && skeletons.get(row[6]) >= 2 ? shapes.id(row[6]) : -1

writeFileSync(dataPath("browse", "catalogue.json"), JSON.stringify({
    pageSize: PAGE,
    columns: ["id", "source", "label", "type", "status", "field", "shape", "n", "input", "dimensions"],
    sources: SOURCES.filter(s => perSource[s]), sourceInfo: perSource,
    types: types.values, statuses: statuses.values, fields: fields.values, inputs: inputs.values, dimensions: DIMENSION_CHECKS,
    shapes: shapes.values.map(sk => ({ skeleton: sk, text: render(sk), count: skeletons.get(sk) })),
    rows: rows.map(r => [r[0], SOURCES.filter(s => perSource[s]).indexOf(SOURCES[r[1]]), ...r.slice(2)]),
}))
console.log(`✓ ${rows.length} formulas, ${shared.length} shapes shared by two or more → data/browse/`)
