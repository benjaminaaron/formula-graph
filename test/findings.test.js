// Ranking shared shapes into findings: length × spread across fields, artifacts
// and venue labels left out, a part of a better finding not listed twice.
import { test } from "node:test"
import assert from "node:assert/strict"
import { fieldOf, isArtifact, pickOccurrences, rankFindings, score } from "../src/core/findings.js"

// A motif digest as computeMotifs makes it, from [family, source, field] triples.
const motif = (key, ops, occ) => ({
    key, ops,
    occ: occ.map(([family, source, field, domain]) => ({ family, label: family, source, rec: { source, field, domain } })),
    sources: new Set(occ.map(o => o[1])),
})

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

test("longer shapes and more fields rank higher; one field, short shapes or artifacts never rank", () => {
    const ranked = rankFindings([
        motif("(Add ?0 ?1 ?2 ?3)", 4, [["p", "mathmoddb", "epidemiology"], ["q", "biomodels", "Systems biology"]]),
        motif("(Divide (Power ?0 ?1) (Add (Power ?2 ?1) (Power ?0 ?1)))", 6, [["hill", "mathmoddb", "enzyme kinetics"], ["iso", "mathmoddb", "environmental engineering"], ["clock", "biomodels", "Systems biology"]]),
        motif("(Multiply ?0 ?1 ?2 ?3 ?4)", 5, [["a", "mathmoddb", "enzyme kinetics"], ["b", "mathmoddb", "Enzyme kinetics"]]), // one field, two spellings
        motif("(Multiply ?0 ?1)", 1, [["a", "mathmoddb", "epidemiology"], ["b", "biomodels", "Systems biology"]]),
        motif("(Add (Multiply ?0 (Delimiter (Sequence ?1 ?2) ?3)) ?4)", 5, [["x", "arxiv", "Fluid Dynamics"], ["y", "arxiv", "Mathematical Finance"]]),
    ])
    assert.deepEqual(ranked.map(c => c.d.ops), [6, 4])
    assert.equal(ranked[0].score, score(6, 3))
    assert.deepEqual([...ranked[0].fields.values()].map(f => f.name), ["Enzyme kinetics", "Environmental engineering", "Systems biology"])
})

test("Math Stack Exchange posts add laws but no field", () => {
    const [c] = rankFindings([motif("(Add ?0 ?1 ?2 ?3)", 4, [["p", "mathmoddb", "epidemiology"], ["q", "biomodels", "Systems biology"], ["post", "arqmath", "Math Stack Exchange"]])])
    assert.equal(c.fields.size, 2)
    assert.equal(c.laws.size, 3)
})

test("a part recurring in the same equations as a better finding is not listed again", () => {
    const occ = [["hill", "mathmoddb", "enzyme kinetics"], ["iso", "mathmoddb", "environmental engineering"], ["clock", "biomodels", "Systems biology"]]
    const ranked = rankFindings([
        motif("(Equal ?0 (Divide (Multiply ?1 (Power ?2 ?3)) (Add (Power ?4 ?3) (Power ?2 ?3))))", 7, occ),
        motif("(Divide (Multiply ?0 (Power ?1 ?2)) (Add (Power ?3 ?2) (Power ?1 ?2)))", 6, occ),             // same equations
        motif("(Divide (Power ?0 ?1) (Add (Power ?2 ?1) (Power ?0 ?1)))", 5, [...occ, ["net", "arxiv", "Molecular Networks"]]), // reaches a new field
    ])
    assert.deepEqual(ranked.map(c => c.d.ops), [7, 5]) // 7·log2(4) = 14 > 5·log2(5) ≈ 11.6
})

test("the equations shown cover every field before repeating one, unfielded ones included", () => {
    const [c] = rankFindings([motif("(Add ?0 ?1 ?2 ?3)", 4, [
        ["s1", "biomodels", "Systems biology"], ["s2", "biomodels", "Systems biology"], ["s3", "biomodels", "Systems biology"],
        ["e1", "mathmoddb", "epidemiology"], ["post", "arqmath", "Math Stack Exchange"], ["e1", "mathmoddb", "epidemiology"],
    ])])
    assert.deepEqual(pickOccurrences(c, 4).map(o => o.family), ["s1", "e1", "post", "s2"])
    assert.deepEqual(pickOccurrences(c).map(o => o.family), ["s1", "e1", "post", "s2", "s3"]) // one equation per law
})
