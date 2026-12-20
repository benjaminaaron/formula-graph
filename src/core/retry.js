// Retry a network call: public endpoints (WDQS, the MaRDI portal, EBI, Wikimedia)
// answer the occasional 429 or 502 that succeeds a few seconds later.
export async function retry(fn, { attempts = 5, delayMs = 4000, label = "request", quiet = false } = {}) {
    for (let i = 1; ; i++) {
        try { return await fn() } catch (e) {
            if (i >= attempts) throw e
            if (!quiet) console.log(`  ${label} failed (${String(e.message).split("\n")[0].slice(0, 80)}) — retry ${i}/${attempts - 1}`)
            await new Promise(r => setTimeout(r, delayMs * i))
        }
    }
}
