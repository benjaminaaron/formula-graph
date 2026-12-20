// Evaluation against a frozen set of known analogies (test/fixtures/analogies.json),
// so a change to parsing or ranking shows what it gains and what it loses.
// For each case:
//   probe     two TeX renderings of the form read as the same shape (as written,
//             or with a repeated expression as one slot), and the contrast (one
//             slot or exponent changed) as a different one
//   recall    the equations named as its instances (refs), where the data holds
//             them, share a shape of at least MIN_OPS operators: the largest one
//   rank      the best place among the findings (ranked as analogies) of a shape
//             that two or more of the refs share, and how large that shape is
// Writes data/evaluation.json and prints a table.
//
// Usage: npm run evaluate   (after npm run build)
import { readFileSync, writeFileSync } from "fs"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { loadRecords } from "../core/sources.js"
import { processTex } from "../core/mathml-pipeline.js"
import { computeMotifs, localize, persistable, render } from "../core/motifs-lib.js"
import { MIN_OPS, descriptionLength, isArtifact, rankFindings } from "../core/findings.js"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const json = p => JSON.parse(readFileSync(resolve(ROOT, p), "utf8"))
const { cases } = json("test/fixtures/analogies.json")

// ── probes: parse each TeX on its own (the pipeline reports what it parsed) ──
const quietly = f => { const log = console.log; console.log = () => {}; try { return f() } finally { console.log = log } }
const probes = cases.flatMap(c => [...(c.probe || []), ...(c.contrast ? [c.contrast] : [])])
const parsed = quietly(() => processTex(probes.map((tex, i) => ({ id: String(i), label: "probe", tex })), "evaluation"))
const recordOf = new Map(probes.map((tex, i) => [tex, parsed.find(p => p.id === String(i) && p.status === "ok" && p.canonical)]))
// The same shape, the whole of both: as written, or with a repeated expression as one slot.
function alike(ta, tb) {
    const [a, b] = [recordOf.get(ta), recordOf.get(tb)]
    if (!a || !b) return null
    if (localize(a.canonical).key === localize(b.canonical).key) return true
    const whole = o => o.at === (o.root || o.rec.canonical)
    return computeMotifs([{ ...a, label: "a" }, { ...b, label: "b" }]).some(d => d.occ.filter(whole).length === 2)
}

// ── the data: motifs over every formula, ranked as in build-motifs.js ────────
const records = loadRecords()
const byId = new Map(records.map(r => [`${r.source}:${r.id}`, r]))
const motifs = computeMotifs(records).filter(d => d.families >= 2 && persistable(d))
const context = { disciplines: json("data/wikidata/disciplines.json"), dimensions: json("data/wikidata/dimensions.json"), bits: descriptionLength(records).bits }
const ranked = rankFindings(motifs, context, "score")
const analogies = json("data/analogies.json")
const analogyRank = new Map(analogies.map((a, i) => [a.skeleton, i + 1]))

// Which refs each motif holds, for the motifs holding two or more of a case's refs.
const refsIn = (d, refs) => new Set(d.occ.map(o => `${o.source}:${o.id}`).filter(id => refs.has(id)))

const results = cases.map(c => {
    const out = { id: c.id, name: c.name }
    if (c.probe) {
        const [a, b] = c.probe.map(t => recordOf.get(t))
        out.probe = {
            parsed: Boolean(a && b), same: alike(...c.probe) === true,
            contrast: c.contrast ? alike(c.contrast, c.probe[1]) === false : null,
            shape: a ? render(localize(a.canonical).key) : null,
        }
    }
    const found = c.refs.filter(id => byId.get(id)?.status === "ok")
    out.refs = { total: c.refs.length, found: found.length, missing: c.refs.filter(id => !byId.has(id)), unparsed: c.refs.filter(id => byId.has(id) && byId.get(id).status !== "ok") }
    const refs = new Set(found)
    let shared = null
    for (const d of motifs) {
        if (d.ops < MIN_OPS || isArtifact(d.key)) continue
        const n = refsIn(d, refs).size
        if (n >= 2 && (!shared || n > shared.refs || (n === shared.refs && d.ops > shared.ops))) shared = { shape: render(d.key), skeleton: d.key, ops: d.ops, refs: n }
    }
    out.shared = shared
    const i = ranked.findIndex(x => refsIn(x.d, refs).size >= 2)
    out.rank = i < 0 ? null : { rank: i + 1, shape: render(ranked[i].d.key), ops: ranked[i].d.ops, refs: refsIn(ranked[i].d, refs).size, analogy: analogyRank.get(ranked[i].d.key) ?? null }
    return out
})

const count = f => results.filter(f).length
const withProbe = results.filter(r => r.probe)
const ranks = results.map(r => r.rank?.rank).filter(Boolean).sort((a, b) => a - b)
const summary = {
    cases: results.length,
    probesSame: `${count(r => r.probe?.same)}/${withProbe.length}`,
    contrastsApart: `${count(r => r.probe?.contrast)}/${withProbe.filter(r => r.probe.contrast !== null).length}`,
    refsFound: `${results.reduce((s, r) => s + r.refs.found, 0)}/${results.reduce((s, r) => s + r.refs.total, 0)}`,
    recalled: `${count(r => r.shared)}/${results.length}`,
    ranked: `${count(r => r.rank)}/${results.length}`,
    inTop: Object.fromEntries([20, 50, 100].map(k => [k, ranks.filter(x => x <= k).length])),
    medianRank: ranks.length ? ranks[Math.floor(ranks.length / 2)] : null,
    findings: ranked.length,
}
writeFileSync(resolve(ROOT, "data/evaluation.json"), JSON.stringify({ about: "npm run evaluate: test/fixtures/analogies.json against the current data", summary, results }, null, 1) + "\n")

const mark = x => x === true ? "✓" : x === false ? "✗" : "·"
for (const r of results) {
    const probe = r.probe ? `${mark(r.probe.same)}${mark(r.probe.contrast)}` : "  "
    const rank = r.rank ? `#${r.rank.rank} (${r.rank.ops} ops)` : "—"
    console.log(`${r.id.padEnd(3)} ${probe} refs ${r.refs.found}/${r.refs.total}  shared ${r.shared ? `${String(r.shared.ops).padStart(2)} ops ${r.shared.shape.slice(0, 44).padEnd(44)}` : "—".padEnd(52)}  rank ${rank.padEnd(14)} ${r.name.slice(0, 48)}`)
}
console.log(`\nprobes same ${summary.probesSame}, contrasts apart ${summary.contrastsApart}; refs found ${summary.refsFound}; recalled ${summary.recalled}; ranked ${summary.ranked} (top 20: ${summary.inTop[20]}, top 50: ${summary.inTop[50]}, top 100: ${summary.inTop[100]}; median #${summary.medianRank} of ${summary.findings}) → data/evaluation.json`)
