// A SQLite index of every formula and every subtree in it, across all sources.
// The RDF graph is for linked-data use and the web app; this index is for asking
// structural questions at full scale with plain SQL (see queries.sql):
//   formula   one row per formula (source, label, law family, link, type, LaTeX…)
//   subtree   one row per operator node: its path in the tree, its operator, and
//             the motif it forms (the subtree's local skeleton, as in motifs.ttl)
//   symbol    what each variable of a formula stands for, where a source says so,
//             and that quantity's ISQ dimension where the sources record one
//   motif     each distinct subtree shape with ≥2 operators, readable form included
//   overlaps  (view) per motif: formulas, law families and sources it occurs in
//   meta      how and from what the index was built
// Motif ids are the same as the graph's fgd:motif-<id>, so the two line up.
//   node src/tools/build-index.js  →  data/index.sqlite
import { DatabaseSync } from "node:sqlite"
import { existsSync, readFileSync, rmSync } from "fs"
import { execSync } from "child_process"
import { family, localize, render, stableId } from "../core/motifs-lib.js"
import { SOURCES, dataPath, loadRecords, webUrl } from "../core/sources.js"
import { checkDimensions, formatDimension, parseDimension } from "../core/dimensions.js"

const OUT = dataPath("index.sqlite")
if (existsSync(OUT)) rmSync(OUT)
const db = new DatabaseSync(OUT)
db.exec(`
PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE formula(
  id TEXT PRIMARY KEY,         -- <source>:<source-local id>
  source TEXT, label TEXT, family TEXT, url TEXT,
  status TEXT, type TEXT, input TEXT, latex TEXT,
  skeleton TEXT, motif TEXT,   -- the whole formula's shape (motif id, if ≥2 operators)
  ops INTEGER, vars INTEGER, field TEXT, domain TEXT, same_as TEXT,
  dimensions TEXT);            -- consistent | inconsistent | NULL (not checkable)
CREATE TABLE subtree(
  formula TEXT REFERENCES formula(id),
  path TEXT,                   -- child indices from the root, "" for the root, e.g. "1.0"
  depth INTEGER, op TEXT, ops INTEGER, motif TEXT,
  PRIMARY KEY(formula, path));
CREATE TABLE symbol(formula TEXT REFERENCES formula(id), name TEXT, meaning TEXT, uri TEXT, dimension TEXT, PRIMARY KEY(formula, name));
CREATE TABLE motif(id TEXT PRIMARY KEY, key TEXT, label TEXT, ops INTEGER);
`)

const insFormula = db.prepare("INSERT INTO formula VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
const insSubtree = db.prepare("INSERT INTO subtree VALUES (?,?,?,?,?,?)")
const insSymbol = db.prepare("INSERT OR IGNORE INTO symbol VALUES (?,?,?,?,?)")
const dimFile = dataPath("wikidata", "dimensions.json")
const dimensions = existsSync(dimFile) ? JSON.parse(readFileSync(dimFile, "utf8")) : {}
const dimText = qk => { const d = dimensions[qk] && parseDimension(dimensions[qk].tex); return d ? formatDimension(d) : null }
const insMotif = db.prepare("INSERT OR IGNORE INTO motif VALUES (?,?,?,?)")
const motifs = new Set()
const motifOf = node => {
    const { key, ops } = localize(node)
    if (ops < 2) return null
    const id = stableId(key)
    if (!motifs.has(id)) { motifs.add(id); insMotif.run(id, key, render(key), ops) }
    return id
}

const recs = loadRecords()
let subtrees = 0
db.exec("BEGIN")
for (const r of recs) {
    const id = `${r.source}:${r.id}`
    const rows = []
    const walk = (n, path, depth) => {
        if (n.kind !== "op") return
        rows.push([id, path, depth, n.op, localize(n).ops, motifOf(n)])
        n.args.forEach((c, i) => walk(c, path === "" ? String(i) : `${path}.${i}`, depth + 1))
    }
    const parsed = r.status === "ok" && r.canonical
    if (parsed) walk(r.canonical, "", 0)
    insFormula.run(id, r.source, r.label ?? null, r.label ? family(r.label) : null, webUrl(r),
        r.status, r.type ?? null, r.input ?? null, r.latex ?? null, r.skeleton ?? null, parsed ? rows[0]?.[5] ?? null : null,
        parsed ? rows.length : null, r.varCount ?? null, r.field ?? null, r.domain?.primary ?? null, r.sameAs ?? null,
        (d => d ? (d.consistent ? "consistent" : "inconsistent") : null)(checkDimensions(r, dimensions)))
    for (const row of rows) insSubtree.run(...row)
    subtrees += rows.length
    for (const [name, q] of Object.entries(r.quantities || {})) insSymbol.run(id, name, q.label ?? null, q.qk ?? null, dimText(q.qk))
}
db.exec("COMMIT")

db.exec(`
CREATE INDEX formula_source ON formula(source, type);
CREATE INDEX formula_motif ON formula(motif);
CREATE INDEX formula_family ON formula(family);
CREATE INDEX subtree_motif ON subtree(motif);
CREATE INDEX subtree_op ON subtree(op);
CREATE VIEW overlaps AS
  SELECT m.id AS motif, m.label, m.ops,
         COUNT(DISTINCT s.formula) AS formulas, COUNT(DISTINCT f.family) AS laws,
         COUNT(DISTINCT f.source) AS sources, GROUP_CONCAT(DISTINCT f.source) AS source_list
  FROM motif m JOIN subtree s ON s.motif = m.id JOIN formula f ON f.id = s.formula
  GROUP BY m.id;
`)

const git = cmd => { try { return execSync(`git ${cmd}`, { encoding: "utf8" }).trim() } catch { return null } }
const meta = {
    built_from_commit: git("rev-parse HEAD"),
    sources: SOURCES.filter(s => existsSync(dataPath(s, "normalised.jsonl"))).join(","),
    motif_id: "first 12 hex of SHA-256 of the subtree's local skeleton (slots renumbered by first appearance), as fgd:motif-<id>",
    inputs_provenance_sha256: JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(readFileSync(dataPath("provenance.json"), "utf8"))).map(([f, r]) => [f, r.sha256]))),
}
const insMeta = db.prepare("INSERT INTO meta VALUES (?,?)")
for (const [k, v] of Object.entries(meta)) insMeta.run(k, v)
db.close()
console.log(`✓ ${recs.length} formulas, ${subtrees} subtrees, ${motifs.size} motifs → ${OUT}`)
