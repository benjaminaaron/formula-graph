// The LLM readings of the findings (data/assessments/<model>.json): every
// committed reading keeps to the structure the web app shows and the brief asks
// for, and says which shape, pair, date and brief it was written for.
import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "fs"
import { CONFIDENCE, INTEREST, KINDS, check } from "../src/tools/assess.js"

const good = {
    kind: "analogy", confidence: "medium", interest: 2,
    about: "A weighted mean of two values.", matters: "Two mechanisms, one form.",
    reason: "Mixing is common.", followUp: "Check the units of the weights.",
}

test("a reading has a kind, a confidence, an interest of 1–3 and four short texts", () => {
    assert.deepEqual(check(good), [])
    assert.match(check({ ...good, kind: "maybe" }).join(), /kind/)
    assert.match(check({ ...good, confidence: "certain" }).join(), /confidence/)
    assert.match(check({ ...good, interest: 4 }).join(), /interest/)
    assert.match(check({ ...good, interest: "2" }).join(), /interest/)
    assert.match(check({ ...good, about: "word ".repeat(46) }).join(), /46 words/)
    assert.match(check({ ...good, reason: String.raw`it is $\frac{a}{b}$` }).join(), /LaTeX/)
    assert.match(check({ ...good, extra: "x" }).join(), /unexpected extra/)
    const { followUp, ...short } = good
    assert.match(check(short).join(), /followUp is missing/)
})

const DIR = new URL("../data/assessments/", import.meta.url)
test("every committed reading passes, and records what it was written for", () => {
    if (!existsSync(DIR)) return
    for (const file of readdirSync(DIR).filter(f => f.endsWith(".json"))) {
        const run = JSON.parse(readFileSync(new URL(file, DIR), "utf8"))
        assert.ok(run.model, `${file}: model`)
        for (const [id, a] of Object.entries(run.assessments)) {
            assert.match(id, /^[0-9a-f]{12}$/, `${file}: id ${id}`)
            const { shape, pair, written, prompt, via, ...reading } = a
            assert.deepEqual(check(reading), [], `${file} ${id}`)
            assert.ok(shape && Array.isArray(pair) && /^\d{4}-\d{2}-\d{2}$/.test(written) && /^[0-9a-f]{12}$/.test(prompt), `${file} ${id}: shape, pair, written, prompt`)
            assert.ok(a.kind in KINDS && CONFIDENCE.includes(a.confidence) && a.interest in INTEREST)
        }
    }
})
