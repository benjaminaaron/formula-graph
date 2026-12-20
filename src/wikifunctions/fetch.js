// Fetch the numeric functions of Wikifunctions and their implementations.
//   https://www.wikifunctions.org/w/api.php → data/wikifunctions/source.json
//
// Wikifunctions is a library of functions, each with implementations: a
// composition (a tree of calls to other functions, already an operator tree), or
// code in JavaScript or Python. The selection is every function that returns a
// number (float64, rational, natural number or integer) from one or more
// numbers: a formula such as kinetic energy E(m, v) = ½·m·v². Then every
// function their compositions call, with its implementations, so a call can be
// inlined or read as the operation it is (multiply, square root, …).
//
//   → { functions: { <zid>: { revision, object } },
//       implementations: { <zid>: { revision, object } },
//       selected: [<zid>, …] }
// Each object is the ZObject as fetched (wikilambda_fetch), at the revision noted.
// Function definitions and labels are CC0, implementations Apache 2.0
// (https://www.wikifunctions.org/wiki/Wikifunctions:Copyright).
//
// Usage: npm run fetch:wikifunctions [-- --check]
import { mkdirSync } from "fs"
import { dirname, resolve } from "path"
import { fileURLToPath } from "url"
import { canonicalJson, save } from "../core/provenance.js"
import { retry } from "../core/retry.js"

const DIR = dirname(fileURLToPath(import.meta.url))
const OUT = resolve(DIR, "../../data/wikifunctions/source.json")
const API = "https://www.wikifunctions.org/w/api.php"
// Wikimedia asks automated clients for contact info in the User-Agent; the repo URL serves.
const UA = "formula-graph/0.1 (https://github.com/benjaminaaron/formula-graph)"
// The number types: float64, rational number, natural number, integer.
export const NUMBER_TYPES = ["Z20838", "Z19677", "Z13518", "Z16683"]
const DEPTH = 4 // how many levels of called functions to follow

async function api(params) {
    const url = API + "?" + new URLSearchParams({ format: "json", formatversion: "2", ...params })
    return retry(async () => {
        const res = await fetch(url, { headers: { "User-Agent": UA } })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const j = await res.json()
        if (j.error) throw new Error(j.error.info || j.error.code)
        return j
    }, { label: params.action })
}

// Every function returning the given type (the label search with an empty term lists all).
async function functionsReturning(type) {
    const zids = new Set()
    let cont = {}
    do {
        const j = await api({ action: "query", list: "wikilambdasearch_labels", wikilambdasearch_search: "",
            wikilambdasearch_language: "en", wikilambdasearch_type: "Z8", wikilambdasearch_return_type: type,
            wikilambdasearch_limit: "500", ...cont })
        for (const r of j.query.wikilambdasearch_labels) zids.add(r.page_title)
        cont = j.continue || null
    } while (cont)
    return zids
}

const chunks = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

// The ZObjects with their current revision ids.
async function load(zids) {
    const out = {}
    for (const batch of chunks([...zids].sort(), 50)) {
        const info = await api({ action: "query", prop: "info", titles: batch.join("|") })
        const revision = Object.fromEntries(info.query.pages.filter(p => !p.missing).map(p => [p.title, p.lastrevid]))
        const j = await api({ action: "wikilambda_fetch", zids: batch.join("|") })
        for (const z of batch) {
            const raw = j[z]?.wikilambda_fetch
            if (raw && revision[z]) out[z] = { revision: revision[z], object: JSON.parse(raw) }
        }
    }
    return out
}

const isFunction = o => o?.Z2K2?.Z1K1 === "Z8"
const argTypes = f => f.Z2K2.Z8K1.slice(1).map(a => a.Z17K1)
const implementationsOf = f => (f.Z2K2.Z8K4 || []).slice(1).filter(z => typeof z === "string")
// The functions a composition calls (by reference).
function calls(node, acc = new Set()) {
    if (Array.isArray(node)) node.forEach(n => calls(n, acc))
    else if (node && typeof node === "object") {
        if (node.Z1K1 === "Z7" && typeof node.Z7K1 === "string") acc.add(node.Z7K1)
        Object.values(node).forEach(n => calls(n, acc))
    }
    return acc
}

const listed = new Set()
for (const type of NUMBER_TYPES) {
    const zids = await functionsReturning(type)
    console.log(`  ${zids.size} functions return ${type}`)
    zids.forEach(z => listed.add(z))
}
const functions = await load(listed)
const selected = Object.keys(functions).filter(z => {
    const o = functions[z].object
    if (!isFunction(o) || !NUMBER_TYPES.includes(o.Z2K2.Z8K2)) return false
    const types = argTypes(o)
    return types.length > 0 && types.every(t => NUMBER_TYPES.includes(t))
}).sort()
console.log(`  ${selected.length} of ${Object.keys(functions).length} take only numbers`)

// Their implementations, then the functions their compositions call, level by level.
const implementations = {}
let frontier = selected
for (let level = 0; level <= DEPTH && frontier.length; level++) {
    const wanted = frontier.flatMap(z => isFunction(functions[z]?.object) ? implementationsOf(functions[z].object) : [])
        .filter(z => !implementations[z])
    Object.assign(implementations, await load(wanted))
    const called = new Set()
    for (const z of wanted) if (implementations[z]?.object?.Z2K2?.Z14K2) calls(implementations[z].object.Z2K2.Z14K2, called)
    const fresh = [...called].filter(z => !functions[z])
    Object.assign(functions, await load(fresh))
    frontier = [...called].filter(z => functions[z])
    console.log(`  level ${level}: ${wanted.length} implementations, ${fresh.length} more functions called`)
}

const kinds = { composition: 0, code: 0, builtin: 0 }
for (const { object } of Object.values(implementations)) {
    const i = object.Z2K2
    kinds[i.Z14K2 ? "composition" : i.Z14K3 ? "code" : "builtin"]++
}
mkdirSync(dirname(OUT), { recursive: true })
const count = `${selected.length} number functions; ${Object.keys(functions).length} functions and ${Object.keys(implementations).length} implementations (${kinds.composition} compositions, ${kinds.code} code, ${kinds.builtin} built-in)`
save(OUT, canonicalJson({ functions, implementations, selected }), {
    source: API,
    query: `list=wikilambdasearch_labels (type Z8, return type ${NUMBER_TYPES.join("/")}, empty search) → functions taking only numbers;
wikilambda_fetch + prop=info (revision) for them, their implementations, and the functions their compositions call (${DEPTH} levels)`,
    count,
})
console.log(`✓ ${count} → ${OUT}`)
