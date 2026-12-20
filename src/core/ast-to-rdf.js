// Emit a normalized formula record as RDF into a store.
//
// Vocabulary split (as designed): the formula "outside" reuses standard terms
// and links back to the source item's identity; the operator "inside" — the
// typed AST that neither MaRDI nor Wikidata models — uses our own fg: terms.
//
//   fgd:<source>-<id>  a fg:Formula ;
//       rdfs:label … ; fg:latex … ; fg:skeleton … ; fg:structuralHash … ;
//       prov:wasDerivedFrom <source item> ;      # reuse MaRDI/Wikidata identity
//       fg:root <n0> .
//   <nK> a fg:Operation ; fg:op "Multiply" ; fg:hash … ; fg:inFormula … ;
//        fg:pos <i> ; fg:arg <child> …            # children ordered by fg:pos
//   <nK> a fg:Variable  ; fg:slot <s> ; fg:name … ; fg:hash "?s" ; fg:pos <i> .
//   <nK> a fg:Number    ; fg:value <n> .
//   <nK> a fg:Constant  ; fg:name "Pi" .
//
// Per-node fg:hash + fg:inFormula make the core cross-domain query a single join:
//   two formulas share structure ⇔ two of their nodes share an fg:hash.

import { getRdf } from "@foerderfunke/sem-ops-utils"

const rdf = getRdf()
export const FG = "https://formula-graph.org/vocab#"
export const FGD = "https://formula-graph.org/data#"
export const MMODDB = "https://mardi4nfdi.de/mathmoddb#"
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
const RDFS = "http://www.w3.org/2000/01/rdf-schema#"
const XSD = "http://www.w3.org/2001/XMLSchema#"
const PROV = "http://www.w3.org/ns/prov#"

const nn = uri => rdf.namedNode(uri)
const str = s => rdf.literal(String(s))
const int = n => rdf.literal(String(n), nn(XSD + "integer"))
const num = n => rdf.literal(String(n), nn(Number.isInteger(n) ? XSD + "integer" : XSD + "decimal"))
const add = (store, s, p, o) => store.addQuad(rdf.quad(typeof s === "string" ? nn(s) : s, nn(p), o))
const sanitize = id => id.replace(/[^A-Za-z0-9_-]/g, "_")

export function addFormulaToStore(store, rec) {
    const F = nn(FGD + rec.source + "-" + sanitize(rec.id))
    // Align to the MathModDB ontology: our formula IS one of their Mathematical
    // Formulations, carrying their definingFormulation, and linking back to the
    // source individual. The operator tree (fg:root) is our extension.
    add(store, F, RDF + "type", nn(MMODDB + "MathematicalFormulation"))
    add(store, F, RDF + "type", nn(FG + "Formula"))
    if (rec.label) add(store, F, RDFS + "label", str(rec.label))
    if (rec.latex) add(store, F, MMODDB + "definingFormulation", str(rec.latex))
    if (rec.field) add(store, F, FG + "field", str(rec.field))       // MathModDB research field, arXiv category, …
    if (rec.problem) add(store, F, FG + "problem", str(rec.problem)) // MathModDB research problem (or model) within it
    // Wikipedia-sourced scientific domain (traceable): the topic-sidebar title as
    // fg:domain, the article's category bar as fg:topic, the page as rdfs:seeAlso.
    if (rec.domain?.primary) add(store, F, FG + "domain", str(rec.domain.primary))
    if (rec.domain?.tags) for (const t of rec.domain.tags) add(store, F, FG + "topic", str(t))
    if (rec.domain?.url) add(store, F, RDFS + "seeAlso", nn(rec.domain.url))
    add(store, F, FG + "source", str(rec.source))
    if (rec.sourceItem) add(store, F, PROV + "wasDerivedFrom", nn(rec.sourceItem))
    // The same formula in another source ("wikidata:Q…"): identity, not structural likeness.
    if (rec.sameAs) {
        const [src, ...id] = rec.sameAs.split(":")
        add(store, F, "http://www.w3.org/2002/07/owl#sameAs", nn(FGD + src + "-" + sanitize(id.join(":"))))
    }
    if (rec.latex) add(store, F, FG + "latex", str(rec.latex))
    add(store, F, FG + "status", str(rec.status))
    if (rec.mathjson) add(store, F, FG + "mathjson", str(JSON.stringify(rec.mathjson)))
    if (rec.status !== "ok" || !rec.canonical) return // partials keep metadata, no AST
    add(store, F, FG + "skeleton", str(rec.skeleton))
    add(store, F, FG + "structuralHash", str(rec.structuralHash))
    if (rec.type) add(store, F, FG + "formulaType", str(rec.type))
    if (rec.input) add(store, F, FG + "input", str(rec.input))
    add(store, F, FG + "varCount", int(rec.varCount))
    const quantities = rec.quantities || {}

    const base = FGD + rec.source + "-" + sanitize(rec.id)
    const counter = { n: 0 }
    const emit = (node, pos) => {
        const u = nn(`${base}-n${counter.n++}`)
        add(store, u, FG + "inFormula", F)
        add(store, u, FG + "hash", str(node.hash))
        if (pos != null) add(store, u, FG + "pos", int(pos))
        if (node.kind === "op") {
            add(store, u, RDF + "type", nn(FG + "Operation"))
            add(store, u, FG + "op", str(node.op))
            node.args.forEach((c, i) => add(store, u, FG + "arg", emit(c, i)))
        } else if (node.kind === "var") {
            add(store, u, RDF + "type", nn(FG + "Variable"))
            add(store, u, FG + "slot", int(node.slot))
            add(store, u, FG + "name", str(node.name))
            // Leaf semantics: link the variable to what it stands for (structure +
            // meaning) — a MathModDB QuantityKind, or the Wikidata item its symbol
            // represents (P9758). This is what makes a structural match dimensional:
            // same shape AND analogous quantities. Only MathModDB's are typed as
            // their QuantityKind class; a Wikidata item keeps its own identity.
            const q = quantities[node.name]
            if (q) {
                add(store, u, FG + "quantityKind", nn(q.qk))
                if (rec.source === "mathmoddb") add(store, nn(q.qk), RDF + "type", nn(MMODDB + "QuantityKind"))
                if (q.label) add(store, nn(q.qk), RDFS + "label", str(q.label))
            }
        } else if (node.kind === "num") {
            add(store, u, RDF + "type", nn(FG + "Number"))
            add(store, u, FG + "value", num(node.value))
        } else if (node.kind === "const") {
            add(store, u, RDF + "type", nn(FG + "Constant"))
            add(store, u, FG + "name", str(node.name))
        }
        return u
    }
    add(store, F, FG + "root", emit(rec.canonical, null))
}
