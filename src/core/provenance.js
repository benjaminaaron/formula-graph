// Provenance of every fetched input: where it came from, when, and its exact bytes.
// Each fetcher calls record() after writing its file; data/provenance.json is
// committed, so any build can be traced to — and checked against — the snapshot
// it was made from (the sources are live and change underneath us).
//
//   npm run verify          → re-hash the recorded inputs, exit 1 if any differ
//   npm run fetch:… -- --check  → fetch, but only report whether the source changed
//                                 since the recorded snapshot; nothing is written
//
// Files are written in a canonical form (sorted JSON keys, sorted triples), so the
// same content always has the same bytes and the same checksum, whatever order the
// endpoint happened to return it in.
import { createHash } from "crypto"
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { dirname, relative, resolve } from "path"
import { fileURLToPath } from "url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const MANIFEST = resolve(ROOT, "data/provenance.json")

const sha256 = file => createHash("sha256").update(readFileSync(file)).digest("hex")
const load = () => existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : {}

const CHECK = process.argv.includes("--check")
const sortKeys = v => Array.isArray(v) ? v.map(sortKeys)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v
export const canonicalJson = obj => JSON.stringify(sortKeys(obj)) + "\n"

// Write a fetched file and record its provenance — or, with --check, compare it to
// the recorded snapshot without writing. Returns whether the file was written.
export function save(file, content, meta) {
    const rel = relative(ROOT, file)
    if (CHECK) {
        const rec = load()[rel]
        const sha = createHash("sha256").update(content).digest("hex")
        const status = !rec ? "not recorded yet" : rec.sha256 === sha ? "unchanged" : "CHANGED"
        console.log(`  ${status === "unchanged" ? "✓" : "✗"} ${rel}: ${status}${rec ? ` since ${rec.fetchedAt.slice(0, 10)}` : ""} — now ${meta.count}${rec ? `, recorded ${rec.count}` : ""}`)
        if (status !== "unchanged") { // keep the fresh copy so the difference can be inspected
            const copy = resolve(tmpdir(), "formula-graph-check", rel)
            mkdirSync(dirname(copy), { recursive: true })
            writeFileSync(copy, content)
            console.log(`      fresh copy: ${copy}`)
        }
        return false
    }
    writeFileSync(file, content)
    record(file, meta)
    return true
}

// source: the endpoint or API the data came from; query: the exact SPARQL sent
// (or a description of the API calls); count: what the file holds, in words.
export function record(file, { source, query, count }) {
    const m = load()
    m[relative(ROOT, file)] = {
        fetchedAt: new Date().toISOString(),
        source,
        query: query.trim().replace(/\n\s*/g, "\n"),
        count,
        bytes: statSync(file).size,
        sha256: sha256(file),
    }
    const sorted = Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)))
    writeFileSync(MANIFEST, JSON.stringify(sorted, null, 2) + "\n")
}

// Every recorded input whose bytes on disk differ from the record (or are missing).
export function verify() {
    return Object.entries(load()).map(([file, r]) => {
        const abs = resolve(ROOT, file)
        const status = !existsSync(abs) ? "missing" : sha256(abs) === r.sha256 ? "ok" : "changed"
        return { file, status, fetchedAt: r.fetchedAt }
    })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const results = verify()
    for (const r of results) console.log(`  ${r.status === "ok" ? "✓" : "✗"} ${r.file.padEnd(34)} ${r.status.padEnd(8)} fetched ${r.fetchedAt.slice(0, 10)}`)
    const bad = results.filter(r => r.status !== "ok")
    if (bad.length) {
        console.log(`\n${bad.length} input(s) differ from data/provenance.json — re-fetch them (npm run fetch:*) or restore the recorded files.`)
        process.exit(1)
    }
}
