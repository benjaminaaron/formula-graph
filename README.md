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

Requires Node.js (tested with 24). The fetched source data is committed, so you can build straight away:

```bash
npm install
npm run build        # → data/knowledge-graph.ttl, data/analogies.json, data/review.jsonl
npm test             # regression tests for the parser and normaliser
```

To refresh the sources from the live endpoints first:

```bash
npm run fetch:mathmoddb      # → data/mathmoddb/source.ttl
npm run fetch:quantities     # → data/mathmoddb/quantities.json   (symbol → quantity kind)
npm run fetch:fields         # → data/mathmoddb/fields.json       (formula → research problem / domain)
npm run fetch:wikidata       # → data/wikidata/source.ttl
npm run fetch:wikidata-tex   # → data/wikidata/tex.json          (original TeX, fallback when MathML fails)
npm run fetch:wikidata-quantities  # → data/wikidata/quantities.json  (symbol → item it represents)
npm run fetch:domains        # → data/wikidata/domains.json      (formula → Wikipedia domain + topics)
```

Both sources are live and change underneath us, so every fetch records where its file came from — the
endpoint, the exact query, the time and a SHA-256 — in `data/provenance.json`. `npm run verify` (the
first step of `npm run build`) checks the inputs on disk against that record.

Explore the result from the command line:

```bash
npm run query       # example SPARQL queries against the unified graph
npm run motifs      # cross-domain structural analogies, ranked by reach
npm run match       # whole-formula structural twins across both sources
```

## How it works

1. **Fetch.** Both sources publish formulas as MathJax MathML: MathModDB on property `P989`, Wikidata
   on `P2534`. Wikidata's `P2534` is filtered to equation-like items (laws, theorems, constants) — most
   of its ~112k items are prime numbers.
2. **Parse.** MathML is converted to LaTeX, repaired where the conversion leaves constructs the parser
   can't read, and parsed into MathJSON by [Compute Engine](https://cortexjs.io/compute-engine/). When
   a Wikidata formula fails this way, its original TeX is tried instead.
3. **Normalise.** Each MathJSON tree becomes a canonical typed AST: variables are abstracted to
   positional slots (co-reference kept), commutative operands are ordered, and every subtree gets a
   structural hash — so `F = ma` and `J = σE` share a skeleton.
4. **Meaning.** Variables are linked to what they stand for where the source records it (MathModDB's
   quantity kinds, Wikidata's "symbol represents"); MathModDB formulas carry their research problem,
   Wikidata formulas the topic and categories of their English Wikipedia article.
5. **Graph.** Everything is emitted as RDF aligned to the MathModDB ontology, subtree shapes that recur
   across different laws become `fg:Motif` nodes, and the sources are merged into one graph.
6. **Review.** `data/review.jsonl` lists every formula that did not parse cleanly, with its source link
   and the reason, grouped by cause so the most common failures come first.

## Layout

```
src/core/        shared pipeline: MathML → LaTeX → MathJSON → canonical AST → RDF, motifs, provenance
src/build-unified.js   merges both sources and the motifs into data/knowledge-graph.ttl
src/mathmoddb/   fetchers + normaliser for MathModDB
src/wikidata/    fetchers + normaliser for Wikidata (and the Wikipedia domains)
src/tools/       command-line reports (query, motifs, match, review)
test/            regression tests
data/            fetched inputs (committed) and built outputs
webapp/          the Vite web app
```

## Built with Claude Code

This project was developed with [Claude Code](https://claude.com/claude-code), Anthropic's agentic
coding tool.

## Data sources and licences

Each source keeps its own terms; `data/provenance.json` records exactly what was fetched, from where and when.

- **MathModDB** — A. Shehu, B. Schembera, B. Schmidt, C. Biedinger, J. Fiedler, M. Reidelbach and
  T. Koprucki, *MathModDB – An Ontology and Knowledge Graph for Mathematical Models*, v2.0.0, MaRDI,
  [doi:10.5281/zenodo.22010129](https://doi.org/10.5281/zenodo.22010129). Fetched from the
  [MaRDI portal](https://portal.mardi4nfdi.de/), whose structured data is available under
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- **Wikidata** — [Wikidata](https://www.wikidata.org/) contributors; structured data under
  [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
- **Wikipedia** — article titles, topic-sidebar titles and category names (the Wikidata domains), by English
  [Wikipedia](https://en.wikipedia.org/) contributors, under
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); each entry links to its article.

The data in `data/` and `webapp/public/` is derived from these sources. Because the MaRDI portal and
Wikipedia licences are ShareAlike, it is shared under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## License

Code released under the [MIT License](LICENSE). Data: see [Data sources and licences](#data-sources-and-licences).
