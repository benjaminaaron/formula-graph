// Ranking shared shapes into findings: analogies are one equation form in
// different disciplines (fields grouped by their Dewey Decimal division,
// mathematics and unplaced fields aside), weighted by how much the shape says,
// how much of both equations it is, and whether the quantities in its roles differ.
import { test } from "node:test"
import assert from "node:assert/strict"
import { compareRoles, descriptionLength, fieldOf, isArtifact, isCondition, pickOccurrences, rankFindings, score } from "../src/core/findings.js"

// Fields → DDC divisions, as data/wikidata/disciplines.json has them.
const disciplines = {
    fields: {
        "enzyme kinetics": { divisions: ["57"] }, "systems biology": { divisions: ["57"] },
        "environmental engineering": { divisions: ["62"] }, "theoretical economics": { divisions: ["33"] },
        "classical mechanics": { divisions: ["53"] }, "calculus": { divisions: ["51"] },
        "chemical kinetics": { divisions: ["54", "57"] }, "physical chemistry": { divisions: ["54"] },
    },
    divisions: { 33: { name: "economics" }, 51: { name: "mathematics" }, 53: { name: "physics" }, 54: { name: "chemistry" }, 57: { name: "biology" }, 62: { name: "engineering" } },
}
// A motif digest as computeMotifs makes it, from [family, source, field, extra] rows.
const motif = (key, ops, occ) => ({
    key, ops,
    occ: occ.map(([family, source, field, extra = {}]) => ({ family, label: family, source, id: family, leaves: extra.leaves, rec: { source, field, ...extra.rec } })),
    sources: new Set(occ.map(o => o[1])),
})
const ranked = (motifs, by) => rankFindings(motifs, { disciplines }, by)
// An equation of n nodes, for coverage.
const equation = n => ({ kind: "op", op: "Add", args: Array.from({ length: n - 1 }, (_, i) => ({ kind: "var", name: "v" + i })) })

test("a field is the source's own label; Math Stack Exchange is a venue, not a field", () => {
    assert.equal(fieldOf({ source: "mathmoddb", field: "enzyme kinetics" }), "enzyme kinetics")
    assert.equal(fieldOf({ source: "wikipedia", domain: { primary: "Classical mechanics" } }), "Classical mechanics")
    assert.equal(fieldOf({ source: "arqmath", field: "Math Stack Exchange" }), null)
    assert.equal(fieldOf({ source: "wikidata" }), null)
})

test("parse artifacts are not findings", () => {
    assert.ok(isArtifact("(Multiply ?0 (Delimiter (Sequence ?1 ?2) ?3))"))
    assert.ok(isArtifact("(Divide (PartialDerivative ?0 ?0 ?0) ?1)")) // ∂/∂x written before its operand
    assert.ok(!isArtifact("(PartialDerivative ?0 ?1)"))
    assert.ok(!isArtifact("(Sum (Multiply ?0 ?1) (Tuple ?2 1 ?3))"))
})

test("fields of one discipline count once; mathematics and unplaced fields are not disciplines", () => {
    const sameDiscipline = motif("(Add ?0 ?1 ?2 ?3)", 4, [["mm", "mathmoddb", "enzyme kinetics"], ["bm", "biomodels", "Systems biology"], ["id", "wikipedia", "Calculus"], ["e", "wikipedia", "Mathematical constant e"]])
    assert.deepEqual(ranked([sameDiscipline], "score"), [])          // biology only, once
    const [c] = ranked([sameDiscipline], "spread")                      // still four fields by spread
    assert.equal(c.fields.size, 4)
    assert.deepEqual(c.groups.map(g => g.name), ["Biology"])
    assert.deepEqual(c.math.map(f => f.name), ["Calculus"])
    assert.deepEqual(c.unplaced.map(f => f.name), ["Mathematical constant e"])
    // Overlapping divisions are one discipline: chemical kinetics (54, 57) joins chemistry and biology.
    const [k] = ranked([motif("(Add ?0 ?1 ?2 ?3)", 4, [["a", "mathmoddb", "physical chemistry"], ["b", "mathmoddb", "chemical kinetics"], ["c", "biomodels", "Systems biology"], ["d", "arxiv", "Theoretical Economics"]])], "score")
    assert.deepEqual(k.groups.map(g => g.name).sort(), ["Chemistry / Biology", "Economics"])
})

test("more disciplines, more structure and more of both equations rank higher", () => {
    const whole = { rec: { canonical: equation(5) } }, part = { rec: { canonical: equation(25) } }
    const list = ranked([
        motif("(Add ?0 ?1 ?2 ?3)", 4, [["a", "mathmoddb", "enzyme kinetics", whole], ["b", "arxiv", "Theoretical Economics", whole]]),
        motif("(Add ?0 ?1 ?2 ?4)", 4, [["c", "mathmoddb", "enzyme kinetics", part], ["d", "arxiv", "Theoretical Economics", part]]),
        motif("(Add ?0 ?1 ?2 ?5)", 4, [["e", "mathmoddb", "enzyme kinetics", part], ["f", "arxiv", "Theoretical Economics", part], ["g", "wikipedia", "Classical mechanics", part]]),
    ], "score")
    assert.deepEqual(list.map(c => c.d.key), ["(Add ?0 ?1 ?2 ?3)", "(Add ?0 ?1 ?2 ?5)", "(Add ?0 ?1 ?2 ?4)"])
    assert.equal(list[0].coverage, 1)
    assert.equal(list[0].score, score(4, 2, 1))
})

test("one pair of laws is one case: the largest shape on it shows it, a smaller one shows another pair or none", () => {
    const occ = [["hill", "mathmoddb", "enzyme kinetics"], ["iso", "mathmoddb", "environmental engineering"]]
    const ratio = "(Divide (Power ?0 ?1) (Add (Power ?2 ?1) (Power ?0 ?1)))", sum = "(Add (Power ?0 ?1) (Power ?2 ?1) ?3)"
    // Two shapes on one pair, neither part of the other: the larger keeps it, the smaller goes.
    assert.deepEqual(ranked([motif(ratio, 6, occ), motif(sum, 5, occ)], "score").map(c => c.d.ops), [6])
    // With a further discipline, the smaller one shows that pair instead, and is scored on it.
    const list = ranked([motif(ratio, 6, occ), motif(sum, 5, [...occ, ["net", "arxiv", "Theoretical Economics"]])], "score")
    const big = list.find(c => c.d.key === ratio), small = list.find(c => c.d.key === sum)
    assert.deepEqual(big.pair.map(o => o.family).sort(), ["hill", "iso"])
    assert.ok(small.pair.some(o => o.family === "net"))
})

test("the same quantities in the same roles are one dynamic; different ones are an analogy", () => {
    const q = (...kinds) => ({ leaves: kinds.map((_, i) => "s" + i), rec: { quantities: Object.fromEntries(kinds.map((k, i) => ["s" + i, { qk: "https://portal.mardi4nfdi.de/entity/" + k, label: k }])) } })
    const same = compareRoles({ ...q("S", "mu", "K"), rec: q("S", "mu", "K").rec }, q("S", "mu", "K"))
    assert.equal(same.verdict, "same")
    assert.equal(compareRoles(q("S", "mu", "K"), q("T", "k", "c")).verdict, "different")
    assert.equal(compareRoles(q("S", "mu"), { leaves: ["x", "y"], rec: {} }), null)                 // nothing to compare
    assert.equal(compareRoles(q("S", "mu", "K"), q("mu", "S", "K")).verdict, "same")                // interchangeable slots
    const key = "(Divide (Multiply ?0 ?1) (Add ?2 ?0))"
    const [reused] = ranked([motif(key, 4, [["andrews", "mathmoddb", "enzyme kinetics", q("S", "mu", "K")], ["haldane", "mathmoddb", "environmental engineering", q("S", "mu", "K")]])], "score")
    const [analogy] = ranked([motif(key, 4, [["hill", "mathmoddb", "enzyme kinetics", q("S", "mu", "K")], ["iso", "mathmoddb", "environmental engineering", q("C", "q", "KL")]])], "score")
    assert.equal(reused.quantities.verdict, "same")
    assert.equal(analogy.quantities.verdict, "different")
    assert.equal(analogy.score / reused.score, 1.25 / 0.5)
})

test("a part of a better finding in the same equations is not listed again; a whole is never hidden by its part", () => {
    const occ = [["hill", "mathmoddb", "enzyme kinetics"], ["iso", "mathmoddb", "environmental engineering"]]
    const whole = "(Equal ?0 (Divide (Multiply ?1 (Power ?2 ?3)) (Add (Power ?4 ?3) (Power ?2 ?3))))"
    const part = "(Divide (Multiply ?0 (Power ?1 ?2)) (Add (Power ?3 ?2) (Power ?1 ?2)))"
    assert.deepEqual(ranked([motif(whole, 7, occ), motif(part, 6, occ)], "score").map(c => c.d.ops), [7])
    // The part reaching a further discipline stays.
    assert.deepEqual(ranked([motif(whole, 7, occ), motif(part, 6, [...occ, ["net", "arxiv", "Theoretical Economics"]])], "score").map(c => c.d.ops).sort(), [6, 7])
    // A part ranked above its whole does not hide the whole: 1 − e^(−ab) in more
    // disciplines, a = b·(1 − e^(−cd)) in two of them.
    const saturation = "(Add (Negate (Exp (Multiply ?0 (Negate ?1)))) 1)"
    const full = "(Equal ?0 (Multiply ?1 (Add (Negate (Exp (Multiply ?2 (Negate ?3)))) 1)))"
    const list = ranked([motif(saturation, 5, [...occ, ["x", "arxiv", "Theoretical Economics"], ["y", "wikipedia", "Classical mechanics"]]), motif(full, 7, occ)], "score")
    assert.deepEqual(list.map(c => c.d.key), [saturation, full])
})

test("the equations shown start with the pair that makes the case, then one per discipline", () => {
    const [c] = ranked([motif("(Add ?0 ?1 ?2 ?3)", 4, [
        ["s1", "biomodels", "Systems biology"], ["s2", "biomodels", "Systems biology"], ["s3", "biomodels", "Systems biology"],
        ["e1", "mathmoddb", "environmental engineering"], ["id", "wikipedia", "Calculus"], ["post", "arqmath", "Math Stack Exchange"],
    ])], "score")
    assert.deepEqual(c.pair.map(o => o.family), ["s1", "e1"])
    assert.deepEqual(pickOccurrences(c, 4).map(o => o.family), ["s1", "e1", "s2", "id"])
    assert.deepEqual(pickOccurrences(c).map(o => o.family), ["s1", "e1", "s2", "id", "post", "s3"]) // one equation per law
})

test("bits: common operators cost little, a repeated variable costs more than a new one", () => {
    const v = name => ({ kind: "var", name }), op = (o, ...args) => ({ kind: "op", op: o, args })
    const records = Array.from({ length: 20 }, (_, i) => ({ status: "ok", canonical: op("Equal", v("a"), op("Multiply", v("b"), op("Add", v("c"), v("d")))) }))
    records.push({ status: "ok", canonical: op("Equal", v("y"), op("Power", v("x"), v("x"))) })
    const { bits } = descriptionLength(records)
    assert.ok(bits("(Power ?0 ?1)") > bits("(Multiply ?0 ?1)"))
    assert.ok(bits("(Multiply ?0 ?0)") > bits("(Multiply ?0 ?1)"))
})

test("an initial condition is not scored as an analogy", () => {
    assert.equal(isCondition("(Equal ?0 (Apply ?1 0))"), true)
    assert.equal(isCondition("(Equal ?0 (Apply ?1 ?2))"), false)
    assert.equal(isCondition("(Equal ?0 (Apply (Derivative ?1 ?2) 0))"), true) // ẋ(0) = v₀
    assert.equal(isCondition("(Equal ?0 (Multiply ?1 (Apply ?2 0)))"), false)
})
