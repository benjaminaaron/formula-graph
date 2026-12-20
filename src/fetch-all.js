// Fetch every source in dependency order (later fetchers read source.ttl files).
//   npm run fetch               → refresh all inputs and record their provenance
//   npm run fetch -- --check    → only report which sources changed; nothing is written
import { spawnSync } from "child_process"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"

const DIR = dirname(fileURLToPath(import.meta.url))
const FETCHERS = [
    "mathmoddb/fetch.js", "mathmoddb/fetch-quantities.js", "mathmoddb/fetch-fields.js",
    "wikidata/fetch.js", "wikidata/fetch-tex.js", "wikidata/fetch-quantities.js", "wikidata/fetch-domains.js",
    "wikidata/fetch-dimensions.js", // after both fetch-quantities: dimensions of the quantities they name
    "wikipedia/fetch.js", // reads the article list from domains.json
    "arqmath/fetch.js",
    "arxiv/fetch.js",
    "biomodels/fetch.js", "biomodels/fetch-sbo.js",
    "wikifunctions/fetch.js",
    "wikidata/fetch-disciplines.js", // last: reads the field labels of MathModDB, Wikipedia and arXiv
]
const args = process.argv.slice(2)
let failed = 0
for (const f of FETCHERS) {
    console.log(`\n== ${f}`)
    const r = spawnSync(process.execPath, [resolve(DIR, f), ...args], { stdio: "inherit" })
    if (r.status !== 0) { failed++; console.log(`✗ ${f} exited with ${r.status}`) }
}
if (failed) process.exit(1)
