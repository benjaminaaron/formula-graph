// Shared source-agnostic pipeline: a list of MathML formulas → normalized records.
// Used by both mathmoddb/normalise.js (P989) and wikidata/normalise.js (P2534),
// since WDQS and the MaRDI portal both expose formulas as MathJax MathML.
//   MathML →(mathml-to-latex + cleanLatex)→ LaTeX →(split systems)→ per-equation
//         →(Compute Engine)→ MathJSON →(normalise)→ canonical AST record

import { ComputeEngine } from "@cortex-js/compute-engine"
import { MathMLToLaTeX } from "mathml-to-latex"
import { normalise } from "./normalise.js"

// Compute Engine can't parse several constructs that mathml-to-latex emits.
// Rewrite them at the LaTeX level (structure-preserving) before parsing:
//   - accents \overset{̂}{H} → {H}  (styling, irrelevant)
//   - vector calculus \nabla·/×/²/  → single operator symbols we recognise later
//   - \underset{k}{\sum} → \sum_{k}
//   - Dirac bra-ket ⟨ψ|H|ψ⟩ → Braket(ψ, H, ψ)
export function cleanLatex(latex) {
    return braket(latex
        .replace(/\\overset\{[^{}]*\}/g, "")
        .replace(/[̀-ͯ⃐-⃿]/g, "")
        .replace(/\\nabla\s*\^\s*\{?2\}?/g, "\\operatorname{Laplacian}")
        .replace(/\\nabla\s*\\cdot/g, "\\operatorname{Div}")
        .replace(/\\nabla\s*\\times/g, "\\operatorname{Curl}")
        .replace(/\\nabla/g, "\\operatorname{Grad}")
        .replace(/\\underset\{([^{}]+)\}\{\\(sum|prod|int|bigcup|bigcap)\}/g, "\\$2_{$1}"))
}

// Dirac notation → function-call form Compute Engine can parse. The bars | that
// separate a bra-ket confuse CE (it reads them as absolute value), so within
// ⟨…⟩ we split on | into parts and emit Braket(part, …); loose kets/bras become
// Ket/Bra. normalise.js turns Braket/Bra/Ket into operator nodes.
function braket(latex) {
    if (!/\\langle|\\rangle/.test(latex)) return latex
    const bars = s => s.replace(/\\left\|/g, "|").replace(/\\right\|/g, "|")
    return latex
        .replace(/\\langle([\s\S]*?)\\rangle/g, (_, inner) => {
            const parts = bars(inner).split("|").map(s => s.trim()).filter(Boolean)
            return `\\operatorname{Braket}(${parts.join(",")})`
        })
        .replace(/\\left\|([\s\S]*?)\\rangle/g, (_, x) => `\\operatorname{Ket}(${bars(x).replace(/\|/g, "").trim()})`)
        .replace(/\\langle([\s\S]*?)\\right\|/g, (_, x) => `\\operatorname{Bra}(${x.trim()})`)
}

// A matrix/cases environment containing "=" is a SYSTEM of equations, not a
// matrix value. Split it into one LaTeX equation per row (dropping & alignment).
export function splitSystems(latex) {
    const m = latex.match(/\\begin\{(matrix|cases|array|aligned|pmatrix|bmatrix)\}([\s\S]*?)\\end\{\1\}/)
    if (!m || !m[2].includes("=")) return [latex]
    const rows = m[2]
        .replace(/^\s*\{[lcr|]*\}/, "")
        .split(/\\\\/)
        .map(r => r.replace(/&/g, " ").trim())
        .filter(r => r.includes("="))
    return rows.length ? rows : [latex]
}

// formulas: [{ id, label, subject, mathml }]  →  { records, stats, failures }
export function processFormulas(formulas, source) {
    const ce = new ComputeEngine()
    const records = []
    const failures = []
    const stats = { ok: 0, partial: 0, failed: 0 }

    for (const f of formulas) {
        let rows
        try {
            rows = splitSystems(cleanLatex(MathMLToLaTeX.convert(f.mathml)))
        } catch (err) {
            stats.failed++
            failures.push({ ...f, error: err.message })
            records.push({ id: f.id, label: f.label, source, status: "failed", error: err.message })
            continue
        }
        rows.forEach((latex, i) => {
            const id = rows.length > 1 ? `${f.id}#${i}` : f.id
            let mathjson, result
            try {
                mathjson = ce.parse(latex, { canonical: false }).json
                result = normalise(mathjson)
            } catch (err) {
                stats.failed++
                failures.push({ ...f, error: err.message })
                records.push({ id, label: f.label, source, status: "failed", error: err.message })
                return
            }
            stats[result.status] ??= 0
            stats[result.status]++
            if (result.status === "partial") failures.push({ ...f, latex })
            records.push({
                id, label: f.label, source, sourceItem: f.subject, latex, mathjson,
                status: result.status, skeleton: result.skeleton, shape: result.shape,
                structuralHash: result.structuralHash, varCount: result.varCount,
                canonical: result.canonical,
            })
        })
    }
    return { records, stats, failures }
}

export function report(source, stats, failures, records) {
    const total = Object.values(stats).reduce((s, n) => s + n, 0) // normalise() can add buckets beyond ok/partial/failed (e.g. "empty")
    const pct = n => ((100 * n) / total).toFixed(1) + "%"
    console.log(`\n[${source}] ${total} formulas`)
    console.log(`  ok      ${String(stats.ok).padStart(4)}  ${pct(stats.ok)}`)
    console.log(`  partial ${String(stats.partial).padStart(4)}  ${pct(stats.partial)}   (parsed but left an Error node)`)
    console.log(`  failed  ${String(stats.failed).padStart(4)}  ${pct(stats.failed)}   (MathML→LaTeX or parse threw)`)
    for (const [k, n] of Object.entries(stats))
        if (k !== "ok" && k !== "partial" && k !== "failed") console.log(`  ${k.padEnd(7)} ${String(n).padStart(4)}  ${pct(n)}`)

    const byHash = new Map()
    for (const r of records) if (r.status === "ok") (byHash.get(r.structuralHash) ?? byHash.set(r.structuralHash, []).get(r.structuralHash)).push(r)
    const groups = [...byHash.values()].filter(g => g.length > 1).sort((a, b) => b.length - a.length)
    console.log(`\n  ${groups.length} structural-hash groups with ≥2 formulas. Top:`)
    for (const g of groups.slice(0, 6)) {
        console.log(`    ${g[0].skeleton.slice(0, 70)}  (${g.length})`)
        for (const r of g.slice(0, 4)) console.log(`       - ${r.label.slice(0, 55)}`)
    }
}
