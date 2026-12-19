// Which Wikidata items count as "central formulas" — shared by every Wikidata
// fetcher so formulas, symbol meanings and domains cover the same items.
//
// P2534 (defining formula) is used by ~112k items, but ~105k are prime numbers
// (every prime has a "defining formula") plus other number-theory trivia. We keep
// items whose direct type is equation-like. (A P31/P279* subclass closure times
// out on WDQS as a CONSTRUCT, so the types are listed explicitly.)

export const ENDPOINT = "https://query.wikidata.org/sparql"

// physical law, scientific law, equation, theorem, physical constant,
// mathematical constant, physical quantity, special function, inequality
export const TYPES = "wd:Q214070 wd:Q408891 wd:Q11345 wd:Q65943 wd:Q173227 wd:Q186509 wd:Q107715 wd:Q867707 wd:Q28113351"

export const PREFIXES = `
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX p: <http://www.wikidata.org/prop/>
PREFIX ps: <http://www.wikidata.org/prop/statement/>
PREFIX pq: <http://www.wikidata.org/prop/qualifier/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>`

// SPARQL pattern binding ?item to every selected item.
export const SELECTED_ITEM = `VALUES ?type { ${TYPES} }
  ?item wdt:P2534 [] ; wdt:P31 ?type .`
