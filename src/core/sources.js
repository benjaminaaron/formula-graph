// The sources the graph draws on, in one place. Every consumer (motifs, analogies,
// review, unify, reports) loads records through here, so adding a source means
// adding it to SOURCES and giving its normaliser a data/<source>/normalised.jsonl.
import { existsSync, readFileSync } from "fs"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"

export const SOURCES = ["mathmoddb", "wikidata", "biomodels", "wikipedia", "arxiv", "arqmath", "wikifunctions"]
// The curated sources whose full graphs the web app loads for SPARQL (Explore).
// The rest — tens of thousands of formulas — are in the full knowledge graph and
// the SQLite index, and reach the web app through the precomputed analogies.
export const SITE_SOURCES = ["mathmoddb", "wikidata"]
export const DATA = resolve(dirname(fileURLToPath(import.meta.url)), "../../data")
export const dataPath = (...p) => resolve(DATA, ...p)

// All normalised records of the given sources (those that have been built).
export function loadRecords(sources = SOURCES) {
    return sources.flatMap(src => {
        const f = dataPath(src, "normalised.jsonl")
        return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").map(l => JSON.parse(l)) : []
    })
}

// The human-facing page of a record. Normalisers set rec.url; these are the
// fallbacks for records built before they did. The MaRDI portal's /wiki/Item:Q…
// is its editing view, so MathModDB links by label instead.
const wikiTitle = s => encodeURIComponent((s.charAt(0).toUpperCase() + s.slice(1)).replace(/ /g, "_"))
export function webUrl(rec) {
    if (rec.url) return rec.url
    if (rec.source === "wikidata") return "https://www.wikidata.org/wiki/" + rec.id.split(/[#~]/)[0]
    if (rec.source === "mathmoddb") return "https://portal.mardi4nfdi.de/wiki/" + wikiTitle(rec.label)
    return rec.sourceItem || null
}
