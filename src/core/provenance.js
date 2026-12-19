// Provenance of every fetched input: where it came from, when, and its exact bytes.
// Each fetcher calls record() after writing its file; data/provenance.json is
// committed, so any build can be traced to — and checked against — the snapshot
// it was made from (the sources are live and change underneath us).
//
//   npm run verify   → re-hash the recorded inputs, exit 1 if any differ
import { createHash } from "crypto"
import { existsSync, readFileSync, statSync, writeFileSync } from "fs"
import { dirname, relative, resolve } from "path"
import { fileURLToPath } from "url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const MANIFEST = resolve(ROOT, "data/provenance.json")

const sha256 = file => createHash("sha256").update(readFileSync(file)).digest("hex")
const load = () => existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : {}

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
