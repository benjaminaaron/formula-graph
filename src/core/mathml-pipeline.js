// Shared source-agnostic pipeline: a list of MathML formulas → normalized records.
// Used by both mathmoddb/normalise.js (P989) and wikidata/normalise.js (P2534),
// since WDQS and the MaRDI portal both expose formulas as MathJax MathML.
//   MathML →(mathml-to-latex + cleanLatex)→ LaTeX →(split systems)→ per-equation
//         →(Compute Engine)→ MathJSON →(normalise)→ canonical AST record

import { ComputeEngine } from "@cortex-js/compute-engine"
import { MathMLToLaTeX } from "mathml-to-latex"
import { normalise } from "./normalise.js"

// Relations Compute Engine's LaTeX dictionary lacks. Registered as infix
// operators so they parse into named nodes instead of Error placeholders.
const EXTRA_LATEX = [
    { name: "Proportional", latexTrigger: ["\\propto"], kind: "infix", precedence: 245 },
    { name: "Similar", latexTrigger: ["\\sim"], kind: "infix", precedence: 245 },
    { name: "Given", latexTrigger: ["\\mid"], kind: "infix", precedence: 241 },
]
// One engine configuration for formulas AND symbols, so both parse identically.
export function createEngine() {
    const ce = new ComputeEngine()
    ce.latexDictionary = [...ce.latexDictionary, ...EXTRA_LATEX]
    return ce
}

// Read a balanced {…} group starting at s[i] === "{"; returns [inner, indexAfter].
function group(s, i) {
    if (s[i] !== "{") return null
    let depth = 0
    for (let j = i; j < s.length; j++) {
        if (s[j] === "\\") { j++; continue }
        if (s[j] === "{") depth++
        else if (s[j] === "}" && --depth === 0) return [s.slice(i + 1, j), j + 1]
    }
    return null
}

// \underset{below}{op} → op_{below} for big operators and limits (mathml-to-latex
// emits MathML's munder this way). Balanced braces, so `j^{'}` below is fine.
const BIG_OP = /^\s*\\(sum|prod|coprod|int|iint|iiint|oint|bigcup|bigcap|bigoplus|bigotimes)\s*$/
const LIMIT_OP = /^\s*(max|min|sup|inf|lim|arg\s*max|arg\s*min|m a x|m i n)\s*$/
function underset(latex) {
    let out = "", i = 0
    for (let k; (k = latex.indexOf("\\underset", i)) >= 0;) {
        const below = group(latex, k + 9), op = below && group(latex, below[1])
        if (!op) break
        const big = BIG_OP.exec(op[0]), lim = LIMIT_OP.exec(op[0])
        out += latex.slice(i, k) + (big ? `\\${big[1]}_{${below[0]}}`
            : lim ? `\\${lim[1].replace(/\s/g, "")}_{${below[0]}}`
                : `{${op[0]}}_{${below[0]}}`)
        i = op[1]
    }
    return out + latex.slice(i)
}

// Compute Engine can't parse several constructs that mathml-to-latex emits.
// Rewrite them at the LaTeX level (structure-preserving) before parsing:
//   - accents \overset{̂}{H} → {H}  (styling, irrelevant)
//   - vector calculus \nabla·/×/²/  → single operator symbols we recognise later
//   - \underset{k}{\sum} → \sum_{k};  \genfrac stacked conditions → a list
//   - MathJax fences split across rows: \left(\right. … \left.\right) → \left( … \right)
//   - spellings CE lacks: \neq → \ne,  \| → \Vert,  \hdots → \ldots,  \textrm → \text
//   - Dirac bra-ket ⟨ψ|H|ψ⟩ → Braket(ψ, H, ψ)
const FENCE = String.raw`(\\[{}|]|\\[lr]?[vV]ert|[()[\]|])`
export function cleanLatex(latex) {
    return braket(underset(latex
        .replace(/\\overset\{[^{}]*\}/g, "")
        .replace(/[̀-ͯ⃐-⃿]/g, "")
        .replace(/\\nabla\s*\^\s*\{?2\}?/g, "\\operatorname{Laplacian}")
        .replace(/\\nabla\s*\\cdot/g, "\\operatorname{Div}")
        .replace(/\\nabla\s*\\times/g, "\\operatorname{Curl}")
        .replace(/\\nabla/g, "\\operatorname{Grad}")
        .replace(/\\genfrac\{\}\{\}\{0pt\}\{\}\{([^{}]*)\}\{([^{}]*)\}/g, "$1, $2"))
        .replace(new RegExp(String.raw`\\left\s*${FENCE}\s*\\right\.`, "g"), "\\left$1")
        .replace(new RegExp(String.raw`\\left\.\s*\\right\s*${FENCE}`, "g"), "\\right$1")
        .replace(/\\neq\b/g, "\\ne")
        .replace(/\\\|/g, "\\Vert")
        .replace(/\\hdots/g, "\\ldots")
        .replace(/\\textrm\{\s*\}/g, " ")
        .replace(/\\textrm\{/g, "\\text{"))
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
        // MathJax sometimes closes the operator before a ket instead: H\right| ψ ⟩
        .replace(/\\right\|\s*([^|{}]*?)\\rangle/g, (_, x) => `\\operatorname{Ket}(${x.trim()})`)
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

// One LaTeX equation → MathJSON → canonical record fields. Shared by every
// source; MathML sources reach it via mathml-to-latex, TeX sources directly.
export function normaliseLatex(ce, latex) {
    const mathjson = ce.parse(cleanLatex(latex), { canonical: false }).json
    return { mathjson, ...normalise(mathjson) }
}

// formulas: [{ id, label, subject, mathml }]  →  { records, stats, failures }
export function processFormulas(formulas, source) {
    const ce = createEngine()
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
