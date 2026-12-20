import { defineConfig } from "vite"

// Multi-page app (story, analogies, formulas, explore), served from the /formula-graph/ repo path on
// GitHub Pages. Asset URLs are rewritten for that base automatically; page-to-page
// <a> links are kept relative so they resolve under the base too.
export default defineConfig({
    base: "/formula-graph/",
    build: {
        target: "es2020",
        rollupOptions: {
            input: { main: "index.html", analogies: "analogies.html", formulas: "formulas.html", query: "query.html" },
        },
    },
})
