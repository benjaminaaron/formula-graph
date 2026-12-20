// Run manifest: what built this data. Pairs data/provenance.json (where the inputs
// came from) with the code and outputs of the build, so a result can be traced to
// the exact commit, dependency versions and inputs that produced it — and a rebuild
// can be checked against it byte for byte.
//   → data/run.json  (last step of npm run build)
import { createHash } from "crypto"
import { execSync } from "child_process"
import { existsSync, readFileSync, statSync, writeFileSync } from "fs"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { SOURCES } from "../core/sources.js"
import { CANON_VERSION } from "../core/canonical.js"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const at = f => resolve(ROOT, f)
const sha256 = f => createHash("sha256").update(readFileSync(at(f))).digest("hex")
const git = cmd => { try { return execSync(`git ${cmd}`, { cwd: ROOT, encoding: "utf8" }).trim() } catch { return null } }
const version = pkg => JSON.parse(readFileSync(at(`node_modules/${pkg}/package.json`), "utf8")).version

// Code: the commit the build ran on, and whether code (not data) had uncommitted changes.
const dirty = git("status --porcelain -- src package.json")
// canonicalKeys: the version of the structural keys (src/core/canonical.js), so
// keys from builds with different versions are not compared as if they agreed.
const code = { commit: git("rev-parse HEAD"), uncommittedChanges: dirty === null ? null : dirty.length > 0, canonicalKeys: CANON_VERSION }

const dependencies = Object.fromEntries(["@cortex-js/compute-engine", "mathml-to-latex", "mathjax-full", "@xmldom/xmldom"].map(p => [p, version(p)]))

const provenance = JSON.parse(readFileSync(at("data/provenance.json"), "utf8"))
const inputs = Object.fromEntries(Object.entries(provenance).map(([f, r]) => [f, r.sha256]))

// Per-source counts, read from the normalised records.
const sources = {}
for (const src of SOURCES) {
    const f = at(`data/${src}/normalised.jsonl`)
    if (!existsSync(f)) continue
    const recs = readFileSync(f, "utf8").trim().split("\n").map(l => JSON.parse(l))
    const tally = key => recs.reduce((m, r) => (r[key] && (m[r[key]] = (m[r[key]] || 0) + 1), m), {})
    sources[src] = { formulas: recs.length, status: tally("status"), type: tally("type") }
}

const OUTPUTS = [
    ...SOURCES.map(s => `data/${s}/normalised.jsonl`),
    "data/motifs.ttl", "data/motifs-site.ttl", "data/knowledge-graph.ttl", "data/site-graph.ttl",
    "data/findings.json", "data/compare.json", "data/analogies.json", "data/evaluation.json", "data/review.jsonl", "data/index.sqlite", "data/browse/catalogue.json",
]
const outputs = Object.fromEntries(OUTPUTS.filter(f => existsSync(at(f))).map(f => [f, { bytes: statSync(at(f)).size, sha256: sha256(f) }]))

const analogies = JSON.parse(readFileSync(at("data/analogies.json"), "utf8")).length
const findings = existsSync(at("data/findings.json")) ? JSON.parse(readFileSync(at("data/findings.json"), "utf8")).findings.length : 0
const motifs = (readFileSync(at("data/motifs.ttl"), "utf8").match(/ a fg:Motif/g) || []).length

const run = { code, dependencies, inputs, sources, motifs, findings, analogies, outputs }
writeFileSync(at("data/run.json"), JSON.stringify(run, null, 2) + "\n")
console.log(`✓ Run manifest → data/run.json  (commit ${code.commit?.slice(0, 7)}${code.uncommittedChanges ? ", with uncommitted code changes" : ""})`)
