// Fetch a bounded, reproducible sample of the ARQMath formula index: the LaTeX
// formulas of Math Stack Exchange posts, collected by the ARQMath lab (Mansouri,
// Zanibbi et al., RIT) — https://www.cs.rit.edu/~dprl/ARQMath/
//
// The index is one 425 MB zip; we ask only for its first megabyte (an HTTP range
// request) and inflate the start of its first member, latex_representation_v3/55.tsv.
// From its complete rows we keep the first SAMPLE formulas, in archive order, that
//   · come from a question or an answer (not a title or a comment),
//   · state a relation (=, <, ≤, …) — an equation or inequality, not a fragment,
//   · are visually distinct (the index's visual_id) from those already kept.
//   → data/arqmath/formulas.tsv  (id, post_id, thread_id, type, visual_id, formula)
//
// Post content is CC BY-SA (by date, 2.5–4.0); every record keeps its post id.
// Usage: npm run fetch:arqmath   (--check compares with the recorded snapshot)
import { inflateRawSync, constants } from "zlib"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/arqmath/formulas.tsv")
const ARCHIVE = "https://www.cs.rit.edu/~dprl/ARQMath-backup/Formulas/latex_representation_v3.zip"
const MEMBER = "latex_representation_v3/55.tsv"
const PREFIX_BYTES = 1 << 20
const SAMPLE = 5000
const UA = "formula-graph/0.1 (https://github.com/benjaminaaron/formula-graph)"
const RELATION = /=|<|>|\\[lg]eq?(?![a-z])|\\ne(?![a-z])|\\approx|\\equiv|\\sim(?![a-z])|\\propto|≤|≥/

const bytes = await retry(async () => {
    const res = await fetch(ARCHIVE, { headers: { "User-Agent": UA, Range: `bytes=0-${PREFIX_BYTES - 1}` } })
    if (res.status !== 206) throw new Error(`expected a partial response, got HTTP ${res.status}`)
    return Buffer.from(await res.arrayBuffer())
}, { label: "ARQMath archive prefix" })

// Walk the zip's local file headers to the first regular file and inflate what we have.
let pos = 0, text = null
while (bytes.readUInt32LE(pos) === 0x04034b50) {
    const method = bytes.readUInt16LE(pos + 8), size = bytes.readUInt32LE(pos + 18)
    const nameLen = bytes.readUInt16LE(pos + 26), extraLen = bytes.readUInt16LE(pos + 28)
    const name = bytes.subarray(pos + 30, pos + 30 + nameLen).toString()
    pos += 30 + nameLen + extraLen
    if (name.endsWith("/")) { pos += size; continue }
    if (name !== MEMBER || method !== 8) throw new Error(`unexpected first member ${name} — has the archive changed?`)
    text = inflateRawSync(bytes.subarray(pos), { finishFlush: constants.Z_SYNC_FLUSH }).toString("utf8")
    break
}
if (!text) throw new Error("no TSV member found in the archive prefix")

const lines = text.split(/\r?\n/).slice(0, -1) // CRLF; the last line may be cut off mid-row
const header = lines[0].split("\t")
const col = Object.fromEntries(header.map((h, i) => [h, i]))
if (!["id", "post_id", "thread_id", "type", "visual_id", "formula"].every(c => c in col)) throw new Error(`unexpected columns: ${header.join(", ")}`)

const keep = ["id", "post_id", "thread_id", "type", "visual_id", "formula"]
const seen = new Set(), rows = []
for (const line of lines.slice(1)) {
    const r = line.split("\t")
    if (r.length !== header.length) continue
    const f = r[col.formula].trim()
    if (!["question", "answer"].includes(r[col.type]) || !RELATION.test(f) || seen.has(r[col.visual_id])) continue
    seen.add(r[col.visual_id])
    rows.push(keep.map(c => c === "formula" ? f : r[col[c]]).join("\t"))
    if (rows.length === SAMPLE) break
}

const written = save(OUT, [keep.join("\t"), ...rows].join("\n") + "\n", {
    source: ARCHIVE,
    query: `HTTP range bytes=0-${PREFIX_BYTES - 1}; member ${MEMBER}; first ${SAMPLE} visually distinct question/answer formulas stating a relation, in archive order`,
    count: `${rows.length} formulas from ${new Set(rows.map(r => r.split("\t")[2])).size} threads`,
})
if (written) console.log(`✓ ${rows.length} formulas from ${lines.length - 1} rows read → ${OUT}`)
