// Demonstrate the cross-domain structural queries the formula graph enables.
//   node src/tools/query.js [graph.ttl ...]   (defaults to the site graph: MathModDB +
//   Wikidata. The full graph is ~100 MB; for questions over every source at full
//   scale, use the SQLite index — npm run index, then queries.sql.)

import { storeFromTurtles, sparqlSelect } from "@foerderfunke/sem-ops-utils"
import { readFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, resolve } from "path"

const DIR = dirname(fileURLToPath(import.meta.url))
const paths = process.argv.slice(2)
if (!paths.length) paths.push(resolve(DIR, "../../data/site-graph.ttl"))
const store = storeFromTurtles(paths.map(p => readFileSync(p, "utf8")))

const P = `PREFIX fg: <https://formula-graph.org/vocab#>
PREFIX fgd: <https://formula-graph.org/data#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>`

const run = async (title, q) => {
    const rows = await sparqlSelect(P + q, [store])
    console.log(`\n${title}`)
    for (const r of rows) console.log("   ·", Object.values(r).join("   "))
}

// 1. Whole-formula structural twins of Ohm's law.
await run("Structural twins of Ohm's law  (J = σE  →  ?0 = ?1·?2):", `
SELECT ?lab WHERE {
  fgd:mathmoddb-Q6674255 fg:structuralHash ?h .
  ?f fg:structuralHash ?h ; rdfs:label ?lab . FILTER(?f != fgd:mathmoddb-Q6674255)
} LIMIT 12`)

// 2. Cross-domain shared subtree: any formula containing a divergence.
await run("Formulas built on a divergence operator (∇·):", `
SELECT DISTINCT ?lab WHERE {
  ?n a fg:Operation ; fg:op "Div" ; fg:inFormula ?f . ?f rdfs:label ?lab .
} LIMIT 12`)

// 3. The core motif query: operator-subtrees shared by the most formulas.
await run("Most-shared operator subtrees (subtree-hash | #formulas):", `
SELECT ?h (COUNT(DISTINCT ?f) AS ?n) WHERE {
  ?node fg:hash ?h ; fg:inFormula ?f ; a fg:Operation .
} GROUP BY ?h HAVING (COUNT(DISTINCT ?f) > 5) ORDER BY DESC(?n) LIMIT 8`)

// 4. Persisted motifs: the structural shapes bridging the most distinct laws.
await run("Universal shapes, ranked by cross-domain reach (shape | #laws):", `
SELECT ?shape ?laws WHERE {
  ?m a fg:Motif ; rdfs:label ?shape ; fg:lawCount ?laws .
} ORDER BY DESC(?laws) LIMIT 8`)

// 5. The north star, now one query: a single shape (a = b / c) carrying totally
// different physics — read off each formula's variables' quantity kinds.
await run("Dimensional analogy of  a = b / c  (formula | quantities):", `
SELECT ?formula (GROUP_CONCAT(?qk; separator=" / ") AS ?quantities) WHERE {
  ?m rdfs:label "a = b / c" ; fg:occursIn ?f .
  ?f rdfs:label ?formula .
  ?v fg:inFormula ?f ; fg:quantityKind ?node . ?node rdfs:label ?qk .
} GROUP BY ?f ?formula LIMIT 12`)
