// Findings: the shared shapes most worth a look, ranked by how long they are and
// how many fields they span — so a long structure recurring across sciences is
// on top, not buried among thousands of motifs.
//
//   score = operators × log2(1 + fields)
//
// A field is what the source itself states: MathModDB's research field, the
// English Wikipedia topic sidebar (for Wikipedia and Wikidata formulas), the
// arXiv category, BioModels' systems biology. Labels match case-insensitively
// across sources ("classical mechanics" in MathModDB is Wikipedia's "Classical
// mechanics"). Math Stack Exchange names a venue, not a subject, so its posts
// count as laws and sources but not as a field. A formula without a stated field
// adds no field. The log keeps generic shapes from winning on reach alone, and a
// floor on length leaves out two- and three-operator shapes (a = b·c sits in 23
// fields) that are everywhere because they are small.

export const MIN_OPS = 4
export const MIN_FIELDS = 2
export const SCORE = "operators × log2(1 + fields)"

export const fieldOf = r => r.source === "arqmath" ? null : (r.field || r.domain?.primary || null)
const fieldKey = name => name.toLowerCase().trim()
const display = name => name[0].toUpperCase() + name.slice(1)

// Parse artifacts, not structure: f(b, c) read as a product with a tuple
// (Delimiter, Sequence), unparsed parts (Error), layout (List, Matrix), and a
// derivative operator without its operand — "\frac{\partial}{\partial x} f"
// read as ∂x/∂x times f.
export const isArtifact = key =>
    /\((Delimiter|Sequence|Error|List|Matrix) /.test(key) || /\((?:Partial)?Derivative (\?\d+) \1[ )]/.test(key)

export const score = (ops, fields) => ops * Math.log2(1 + fields)

// Motifs (computeMotifs digests) → ranked findings, best first. Each carries its
// fields (name, the occurrences in it, the laws among them) and its laws.
export function rankFindings(motifs) {
    const candidates = []
    for (const d of motifs) {
        if (d.ops < MIN_OPS || isArtifact(d.key)) continue
        const fields = new Map()
        for (const o of d.occ) {
            const name = fieldOf(o.rec || o)
            if (!name) continue
            const k = fieldKey(name)
            if (!fields.has(k)) fields.set(k, { name: display(name), occ: [], laws: new Set() })
            fields.get(k).occ.push(o)
            fields.get(k).laws.add(o.family)
        }
        if (fields.size < MIN_FIELDS) continue
        candidates.push({ d, fields, laws: new Set(d.occ.map(o => o.family)), score: score(d.ops, fields.size) })
    }
    candidates.sort((a, b) => b.score - a.score || b.laws.size - a.laws.size || b.d.sources.size - a.d.sources.size
        || (a.d.key < b.d.key ? -1 : a.d.key > b.d.key ? 1 : 0))
    // A shape adds nothing beside a better-ranked one that already spans all its
    // fields and nearly all its laws: typically a part of that shape, or the whole
    // it is part of, recurring in the same equations.
    const kept = []
    for (const c of candidates) {
        const covered = kept.some(k => [...c.fields.keys()].every(f => k.fields.has(f)) &&
            [...c.laws].filter(l => !k.laws.has(l)).length <= 0.25 * c.laws.size)
        if (!covered) kept.push(c)
    }
    return kept
}

// The equations to show for a finding: each field in turn gives its next
// equation from a law not shown yet, and the equations without a field (Math
// Stack Exchange, Wikipedia pages without a topic sidebar) take one turn too.
export function pickOccurrences(c, max = 12) {
    const unfielded = c.d.occ.filter(o => !fieldOf(o.rec || o))
    const queues = [...[...c.fields.values()].map(f => [...f.occ]), unfielded]
    const out = [], shown = new Set()
    for (let progress = true; progress && out.length < max;) {
        progress = false
        for (const q of queues) {
            if (out.length >= max) break
            const i = q.findIndex(o => !shown.has(o.family))
            if (i < 0) continue
            const [o] = q.splice(i, 1)
            shown.add(o.family)
            out.push(o)
            progress = true
        }
    }
    return out
}
