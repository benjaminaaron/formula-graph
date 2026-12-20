// LLM readings of the findings: what a finding is about, why it may matter, why its
// shape recurs, what to check next, and how interesting researchers in its fields
// might find it (1–3). Any model can write them: this
// tool prepares what the model reads and checks and stores what it returns, one
// file per model, so a rerun with another model sits beside the first.
//
//   npm run assess                       coverage of the current findings, per model
//   npm run assess -- prepare [--all] [--batches N] [--out DIR]
//       → DIR/batch-<k>.json (default .assess/): the brief (assess-prompt.md) and
//         the findings to read: those no model has read yet, or read for an
//         earlier pair (--all: every one)
//   npm run assess -- check FILE…        what collect would reject, nothing stored
//   npm run assess -- collect --model ID [--via TEXT] [--fresh] FILE…
//       FILE: a model's answer, { <finding id>: { kind, confidence, interest,
//       about, matters, reason, followUp } }. Checked against SCHEMA and merged
//       into data/assessments/<ID>.json (--fresh: replacing that model's earlier
//       readings, as after a change to what the brief asks for), each entry with
//       the shape and pair it was written for, the date and the brief's checksum.
//   npm run assess -- publish FILE       the newest reading of each current
//                                        finding, for the web app (webapp: npm run data)
//
// A reading is an LLM's, from the equations listed with the finding, not from the
// sources' text: the web app marks it so, and can hide it.
import { createHash } from "crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "fs"
import { basename, dirname, resolve } from "path"
import { fileURLToPath } from "url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const DIR = resolve(ROOT, "data/assessments")
const PROMPT = resolve(ROOT, "src/tools/assess-prompt.md")
const json = p => JSON.parse(readFileSync(p, "utf8"))

export const KINDS = {
    "analogy": "different mechanisms that share the form",
    "same-model": "one model or law carried from field to field: the same dynamics",
    "shared-maths": "a standard mathematical building block many models use",
    "generic": "a form so common or loose that the match says little",
    "artifact": "comes from how the equations were written or parsed",
}
// How sure the model is of the kind it gave (not how interesting the finding is).
export const CONFIDENCE = ["high", "medium", "low"]
// How interesting researchers in the finding's own fields might find it.
export const INTEREST = {
    3: "worth a closer look: a correspondence researchers in these fields would likely not know, that could carry methods, results or intuition between them",
    2: "of some interest: a correspondence partly known, or worth a note or a teaching example, with little to carry over",
    1: "of little interest: a standard building block, a generic form, or a match the notation made",
}
export const SCHEMA = { about: 45, matters: 40, reason: 40, followUp: 30 } // text fields, at most this many words
const FIELDS = ["kind", "confidence", "interest", ...Object.keys(SCHEMA)]
const words = s => s.trim().split(/\s+/).filter(Boolean).length

// Problems with one reading, [] if none.
export function check(a) {
    const problems = []
    if (!a || typeof a !== "object") return ["not an object"]
    if (!(a.kind in KINDS)) problems.push(`kind "${a.kind}" is not one of ${Object.keys(KINDS).join(", ")}`)
    if (!CONFIDENCE.includes(a.confidence)) problems.push(`confidence "${a.confidence}" is not one of ${CONFIDENCE.join(", ")}`)
    if (!(a.interest in INTEREST) || !Number.isInteger(a.interest)) problems.push(`interest ${JSON.stringify(a.interest)} is not 1, 2 or 3`)
    for (const [field, max] of Object.entries(SCHEMA)) {
        if (typeof a[field] !== "string" || !a[field].trim()) problems.push(`${field} is missing`)
        else if (words(a[field]) > max) problems.push(`${field} has ${words(a[field])} words, at most ${max}`)
        else if (/\\[a-zA-Z]+|\$/.test(a[field])) problems.push(`${field} contains LaTeX`)
    }
    const extra = Object.keys(a).filter(k => !FIELDS.includes(k))
    if (extra.length) problems.push(`unexpected ${extra.join(", ")}`)
    return problems
}

const findings = () => json(resolve(ROOT, "data/findings.json")).findings
const modelFiles = () => existsSync(DIR) ? readdirSync(DIR).filter(f => f.endsWith(".json")).sort() : []
const runs = () => modelFiles().map(f => json(resolve(DIR, f)))
const promptSum = () => createHash("sha256").update(readFileSync(PROMPT)).digest("hex").slice(0, 12)
const today = () => new Date().toISOString().slice(0, 10)

// What a model reads for one finding: its shape, disciplines, coverage and up to
// eight equations, the pair first, with the symbol meanings the sources record.
function input(f) {
    const cut = (s, n) => s && s.length > n ? s.slice(0, n) + " …" : s
    return {
        id: f.id, shape: f.shape,
        ranked: f.rank != null ? `#${f.rank} by the analogy score` : `only by spread (#${f.spreadRank}): across fields, not disciplines`,
        disciplines: f.disciplines.map(d => ({ name: d.name, fields: d.fields.map(x => x.name) })),
        ...(f.mathematics.length ? { mathematics: f.mathematics.map(x => x.name) } : {}),
        ...(f.unplaced.length ? { unplaced: f.unplaced.map(x => x.name) } : {}),
        coverage: f.coverage,
        ...(f.quantities ? { quantities: f.quantities } : {}),
        equations: f.occurrences.slice(0, 8).map(o => ({
            ...(f.pair.includes(`${o.source}:${o.id}`) ? { pair: true } : {}),
            name: o.formula, source: o.source, field: o.field || o.domain?.primary || null,
            latex: cut(o.latex, 800),
            ...(o.variables?.length ? { meanings: Object.fromEntries(o.variables.map(v => [v.sym.replace(/^'|'$/g, "").replace(/<space>/g, " "), v.label])) } : {}),
            ...(o.via ? { via: `${o.via.slot} = ${o.via.latex}` } : {}),
        })),
    }
}

function status() {
    const fs = findings(), files = modelFiles()
    if (!files.length) return console.log(`No readings yet: ${fs.length} findings. npm run assess -- prepare`)
    for (const f of files) {
        const run = json(resolve(DIR, f)), byId = run.assessments
        const current = fs.filter(x => byId[x.id]), moved = current.filter(x => byId[x.id].pair.join() !== x.pair.join())
        const kinds = {}, interest = {}
        for (const x of current) kinds[byId[x.id].kind] = (kinds[byId[x.id].kind] || 0) + 1
        for (const x of current) interest[byId[x.id].interest] = (interest[byId[x.id].interest] || 0) + 1
        console.log(`${basename(f, ".json").padEnd(22)} ${current.length}/${fs.length} current findings read` +
            `${moved.length ? ` (${moved.length} for an earlier pair)` : ""}, ${Object.keys(byId).length - current.length} for findings no longer listed`)
        console.log(`${"".padEnd(22)} ${Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(" · ")}`)
        console.log(`${"".padEnd(22)} interest ${[3, 2, 1].map(i => `${i}: ${interest[i] || 0}`).join(" · ")}`)
    }
}

function prepare(args) {
    const all = args.includes("--all"), n = +(args[args.indexOf("--batches") + 1] || 0) || 6
    const out = resolve(ROOT, args.includes("--out") ? args[args.indexOf("--out") + 1] : ".assess")
    // read: the pair each finding's readings were written for; a reading for an earlier pair is due again
    const read = new Map()
    for (const r of runs()) for (const [id, a] of Object.entries(r.assessments)) if (!(read.get(id)?.written > a.written)) read.set(id, a)
    const todo = findings().filter(f => all || !read.has(f.id) || read.get(f.id).pair.join() !== f.pair.join()).sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || (a.spreadRank ?? 1e9) - (b.spreadRank ?? 1e9))
    if (!todo.length) return console.log("Every current finding has a reading for its pair (--all to read them all again).")
    mkdirSync(out, { recursive: true })
    const size = Math.ceil(todo.length / n), brief = readFileSync(PROMPT, "utf8")
    for (let k = 0; k * size < todo.length; k++) {
        const file = resolve(out, `batch-${k + 1}.json`)
        writeFileSync(file, JSON.stringify({ brief, prompt: promptSum(), findings: todo.slice(k * size, (k + 1) * size).map(input) }, null, 1))
        console.log(`  ${file}: ${Math.min(size, todo.length - k * size)} findings`)
    }
}

function collect(args) {
    const model = args[args.indexOf("--model") + 1]
    if (!args.includes("--model") || !model || model.startsWith("--")) throw new Error("collect needs --model ID")
    const via = args.includes("--via") ? args[args.indexOf("--via") + 1] : null
    const files = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--model" && args[i - 1] !== "--via")
    const byId = new Map(findings().map(f => [f.id, f]))
    const file = resolve(DIR, `${model.replace(/[^\w.-]/g, "_")}.json`)
    const run = existsSync(file) && !args.includes("--fresh") ? json(file) : { model, assessments: {} }
    let added = 0, rejected = 0
    for (const f of files) {
        for (const [id, a] of Object.entries(json(resolve(f)))) {
            const finding = byId.get(id), problems = finding ? check(a) : ["no current finding has this id"]
            if (problems.length) { rejected++; console.log(`  ✗ ${id}: ${problems.join("; ")}`); continue }
            run.assessments[id] = {
                shape: finding.shape, pair: finding.pair, written: today(), prompt: promptSum(), ...(via ? { via } : {}),
                kind: a.kind, confidence: a.confidence, interest: a.interest,
                ...Object.fromEntries(Object.keys(SCHEMA).map(k => [k, a[k].trim()])),
            }
            added++
        }
    }
    run.assessments = Object.fromEntries(Object.entries(run.assessments).sort(([a], [b]) => a < b ? -1 : 1))
    mkdirSync(DIR, { recursive: true })
    writeFileSync(file, JSON.stringify(run, null, 1) + "\n")
    console.log(`✓ ${added} readings by ${model} → ${file}${rejected ? `; ${rejected} rejected, see above` : ""}`)
    if (rejected) process.exitCode = 1
}

function checkFiles(args) {
    const ids = new Set(findings().map(f => f.id))
    let ok = 0, bad = 0
    for (const f of args.filter(a => !a.startsWith("--")))
        for (const [id, a] of Object.entries(json(resolve(f)))) {
            const problems = ids.has(id) ? check(a) : ["no current finding has this id"]
            if (problems.length) { bad++; console.log(`  ✗ ${id}: ${problems.join("; ")}`) } else ok++
        }
    console.log(`${ok} readings pass${bad ? `, ${bad} do not` : ""}`)
    if (bad) process.exitCode = 1
}

// The newest reading of each current finding, whichever model wrote it, of those
// written to the brief as it stands (an older brief asked for other fields).
function publish(args) {
    const out = args.find(a => !a.startsWith("--"))
    if (!out) throw new Error("publish needs an output file")
    const ids = new Set(findings().map(f => f.id)), assessments = {}
    for (const run of runs())
        for (const [id, { shape, pair, written, prompt, via, ...a }] of Object.entries(run.assessments))
            if (ids.has(id) && !check(a).length && !(assessments[id]?.written > written)) assessments[id] = { model: run.model, shape, pair, written, ...(via ? { via } : {}), ...a }
    writeFileSync(resolve(out), JSON.stringify({ kinds: KINDS, interest: INTEREST, assessments }) + "\n")
    console.log(`✓ ${Object.keys(assessments).length}/${ids.size} findings with a reading → ${out}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const [cmd = "status", ...args] = process.argv.slice(2)
    const run = { status, prepare, check: checkFiles, collect, publish }[cmd]
    if (!run) { console.error(`Unknown command ${cmd}: status, prepare, check, collect or publish`); process.exit(1) }
    run(args)
}
