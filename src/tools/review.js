// Review queue: every formula that did not parse cleanly, with the reason, grouped
// by cause — so parser work goes where the most formulas are stuck, and anyone can
// check a failure against its source page.
//   data/*/normalised.jsonl → data/review.jsonl (one line per formula, worst causes first)
//
// Usage: npm run review   (also part of npm run build)
import { existsSync, readFileSync, writeFileSync } from "fs"
import { SOURCES, webUrl } from "../core/sources.js"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), "../../data")
const OUT = resolve(DATA, "review.jsonl")

// Compute Engine marks what it couldn't read with Error nodes, in two layouts:
//   ["Error", "'code'", ["LatexString", "'\\forall'"]]   and
//   ["Error", ["ErrorCode", "'code'", "':'"]]
const unq = s => typeof s === "string" ? s.replace(/^'|'$/g, "").replace(/\\\\/g, "\\") : ""
function errorsOf(json, out = []) {
    if (!Array.isArray(json)) return out
    if (json[0] === "Error") {
        const [, a, b] = json
        const code = Array.isArray(a) ? unq(a[1]) : unq(a)
        const at = Array.isArray(a) ? unq(a[2]) : Array.isArray(b) ? unq(b[1]) : ""
        out.push({ code, at: at.slice(0, 60) })
    }
    json.forEach(c => errorsOf(c, out))
    return out
}

// The cause is the error code plus the command or token it tripped on, without
// what follows it — "unexpected-command \forall", not the rest of the formula.
const causeOf = ({ code, at }) => {
    // \left / \right keep their fence character: "\left]" is a different problem than "\left(".
    const head = /^\\(left|right)(?![A-Za-z])\s*(\\[A-Za-z]+|\\.|.)|^\\[A-Za-z]+|^\\.|^\S/.exec(at.trim())?.[0].replace(/\s+/g, "")
    return head ? `${code} ${head}` : code
}

const urlOf = r => r.source === "mathmoddb" && r.sourceItem ? r.sourceItem.replace("/entity/", "/wiki/Item:") : webUrl(r)

const queue = []
for (const src of SOURCES) {
    const file = resolve(DATA, src, "normalised.jsonl")
    if (!existsSync(file)) continue
    for (const line of readFileSync(file, "utf8").trim().split("\n")) {
        const r = JSON.parse(line)
        if (r.status === "ok") continue
        const errors = errorsOf(r.mathjson)
        queue.push({
            cause: errors.length ? causeOf(errors[0]) : r.status,
            source: src, id: r.id, label: r.label, url: urlOf(r), status: r.status,
            errors, latex: r.latex,
        })
    }
}

// Group by first cause; the biggest groups (most formulas to gain) come first.
const size = new Map()
for (const q of queue) size.set(q.cause, (size.get(q.cause) || 0) + 1)
queue.sort((a, b) => size.get(b.cause) - size.get(a.cause) || a.cause.localeCompare(b.cause) || a.id.localeCompare(b.id))
writeFileSync(OUT, queue.map(q => JSON.stringify(q)).join("\n") + "\n")

console.log(`✓ ${queue.length} formulas to review → data/review.jsonl`)
const top = [...size].sort((a, b) => b[1] - a[1]).slice(0, 12)
for (const [cause, n] of top) console.log(`  ${String(n).padStart(4)}  ${cause}`)
