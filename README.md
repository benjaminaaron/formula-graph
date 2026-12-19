# Formula Graph

Central equations from different sciences keep taking the **same shape** — Ohm's law `J = σE`,
Newton's `F = ma`, de Broglie's `λ = h/p`, Young's modulus `E = σ/ε`. Formula Graph collects such
formulae from [MathModDB](https://mardi4nfdi.de/) and [Wikidata](https://www.wikidata.org/),
normalises each into a typed abstract syntax tree, and assembles them into one RDF knowledge graph —
so you can find cross-domain structural analogies, independent of what the variables are named.

A pipeline (`src/`) builds the graph; a small web app (`webapp/`) tells the story, browses the
cross-field analogies, and lets you query the graph live in the browser.

![Example Formula Graph](example.png)

## Run the web app

Three pages — a walkthrough of the pipeline, a browsable list of the cross-field analogies, and a
live SPARQL explorer that loads the whole graph into your browser (no backend). It's a
[Vite](https://vitejs.dev/) app:

```bash
cd webapp
npm install
npm run dev          # http://localhost:5173/formula-graph/
```

`npm run build` writes a static site to `webapp/dist`; pushing to `main` deploys it to GitHub Pages via
`.github/workflows/deploy.yml`. The data the site serves lives in `webapp/public/`
(`knowledge-graph.ttl` + `analogies.json`) — refresh it from the pipeline output with `npm run data`.

## Run the pipeline

Fetch the two sources, then build the unified graph:

```bash
npm install
npm run fetch:mathmoddb      # → data/mathmoddb/source.ttl
npm run fetch:quantities     # → data/mathmoddb/quantities.json   (symbol → quantity kind)
npm run fetch:fields         # → data/mathmoddb/fields.json       (formula → research problem / domain)
npm run fetch:wikidata       # → data/wikidata/source.ttl
npm run fetch:wikidata-tex   # → data/wikidata/tex.json          (original TeX, fallback when MathML fails)
npm run fetch:wikidata-quantities  # → data/wikidata/quantities.json  (symbol → item it represents)
npm run fetch:domains        # → data/wikidata/domains.json      (formula → Wikipedia domain + topics)
npm run build                # → data/knowledge-graph.ttl + data/analogies.json
```

`npm run build` normalises both sources into canonical ASTs, emits them as RDF aligned to the
MathModDB ontology, extracts the structural motifs shared across formulae, and merges everything into
`data/knowledge-graph.ttl`.

Both sources are live and change underneath us, so every fetch records where its file came from — the
endpoint, the exact query, the time and a SHA-256 — in `data/provenance.json`. `npm run verify` (the
first step of `npm run build`) checks the inputs on disk against that record. The last step,
`npm run review`, writes `data/review.jsonl`: every formula that did not parse cleanly, with its source
link and the reason, grouped by cause so the most common failures come first.

Explore the result from the command line:

```bash
npm run query       # example SPARQL queries against the unified graph
npm run motifs      # cross-domain structural analogies, ranked by reach
npm run match       # whole-formula structural twins across both sources
```

## License

Data from MathModDB / MaRDI and Wikidata. Code released under the [MIT License](LICENSE).
