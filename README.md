# Formula Graph

Central equations from different sciences keep taking the **same shape** — Ohm's law `J = σE`,
Newton's `F = ma`, de Broglie's `λ = h/p`, Young's modulus `E = σ/ε`. Formula Graph collects such
formulae — the curated laws of [MathModDB](https://mardi4nfdi.de/) and [Wikidata](https://www.wikidata.org/),
the displayed formulae of the Wikipedia articles about them and of the articles on the analysis of
algorithms and numerical analysis, the rate laws and rules of the curated
[BioModels](https://www.biomodels.org/), equations from openly licensed [arXiv](https://arxiv.org/) papers,
from Math Stack Exchange posts (via [ARQMath](https://www.cs.rit.edu/~dprl/ARQMath/)) and the number
functions of [Wikifunctions](https://www.wikifunctions.org/) — normalises each
into a typed abstract syntax tree, and assembles them into an RDF knowledge graph and a SQLite index, so
you can find cross-domain structural analogies, independent of what the variables are named.

A pipeline (`src/`) builds the graph; a small web app (`webapp/`) tells the story, ranks the
structures shared across fields, browses the cross-field analogies, and lets you query the graph live
in the browser.

![Example Formula Graph](example.png)

## Run the web app

Five pages — a walkthrough of the pipeline; the findings, one equation form carrying different
dynamics in different disciplines, ranked; a browsable list of the cross-field analogies, drawn from every source; every formula of every source, filterable, each traceable from its source through its
LaTeX and parse to its canonical shape and the formulas that share it, with a JSON export of whatever
the filters select; and a live SPARQL explorer that loads the graph of the curated sources, MathModDB
and Wikidata, into your browser. No backend. It's a [Vite](https://vitejs.dev/) app:

```bash
npm run build        # at the repo root: the pipeline, which also writes data/browse/
cd webapp
npm install
npm run data         # copy the pipeline's output into public/
npm run dev          # http://localhost:5173/formula-graph/
```

`npm run build` in `webapp/` writes a static site to `webapp/dist`; pushing to `main` deploys it to
GitHub Pages via `.github/workflows/deploy.yml`, which runs the pipeline from the committed inputs
first. `webapp/public/site-graph.ttl`, `findings.json` and `analogies.json` are committed, so the Story,
Findings, Analogies and Explore pages also work without a pipeline run; the Formulas page's data (`data/browse/`) is generated.

## Run the pipeline

Requires Node.js (tested with 24). The fetched source data is committed, so you can build straight away:

```bash
npm install
npm run build        # everything below, from the committed inputs
npm test             # regression tests for the parsers and the normaliser
npm run evaluate     # the known analogies in test/fixtures/analogies.json against the data (also part of build)
npm run assess       # which findings have an LLM reading, per model (see "Readings of the findings")
```

| Output | What it is |
|---|---|
| `data/<source>/normalised.jsonl` | every formula: LaTeX, canonical tree, skeleton, type, symbol meanings, link back |
| `data/knowledge-graph.ttl` | the full RDF graph, every source (~100 MB) |
| `data/site-graph.ttl` | MathModDB + Wikidata only — what the web app loads |
| `data/index.sqlite` | every formula and every subtree, for SQL at full scale (`queries.sql`) |
| `data/findings.json` | the shapes shared across disciplines, ranked as analogies (and by length × spread), with their equations |
| `data/compare.json` | each finding's equations as read, the shape in colour slot by slot, for the web app's comparison view |
| `data/evaluation.json` | how the known analogies fare: probes read alike, equations sharing a shape, its rank |
| `data/assessments/<model>.json` | an LLM's reading of each finding (committed, not built; see below) |
| `data/analogies.json` | shapes shared by different physics, with their equations |
| `data/review.jsonl` | formulas that did not parse cleanly, grouped by cause |
| `data/browse/` | every formula as the web app's Formulas page reads it: a catalogue, and pages of full records |
| `data/run.json` | the run manifest: code commit, dependency versions, input and output checksums |

The SQLite index answers structural questions across all sources:

```bash
sqlite3 -header -column data/index.sqlite < queries.sql
```

To refresh the sources from the live endpoints first, `npm run fetch` runs every fetcher in order;
`npm run fetch -- --check` asks the endpoints again and reports what changed, without writing anything.
One source at a time:

```bash
npm run fetch:mathmoddb      # → data/mathmoddb/source.ttl
npm run fetch:quantities     # → data/mathmoddb/quantities.json   (symbol → quantity kind)
npm run fetch:fields         # → data/mathmoddb/fields.json       (formula → research field, problem, model)
npm run fetch:wikidata       # → data/wikidata/source.ttl
npm run fetch:wikidata-tex   # → data/wikidata/tex.json          (original TeX, fallback when MathML fails)
npm run fetch:wikidata-quantities  # → data/wikidata/quantities.json  (symbol → item it represents)
npm run fetch:domains        # → data/wikidata/domains.json      (formula → Wikipedia domain + topics)
npm run fetch:dimensions     # → data/wikidata/dimensions.json   (ISQ dimensions of the symbols' quantities)
npm run fetch:wikipedia      # → data/wikipedia/source.json      (displayed formulas of those articles and of two categories)
npm run fetch:arqmath        # → data/arqmath/formulas.tsv       (a sample of Math Stack Exchange formulas)
npm run fetch:arxiv          # → data/arxiv/source.json          (equations of openly licensed papers)
npm run fetch:biomodels      # → data/biomodels/source.json.gz   (curated SBML models; ~1 h, cached)
npm run fetch:sbo            # → data/biomodels/sbo.json         (Systems Biology Ontology term names)
npm run fetch:wikifunctions  # → data/wikifunctions/source.json  (number functions and their implementations)
npm run fetch:disciplines    # → data/wikidata/disciplines.json  (field → Dewey Decimal division, via Wikidata)
```

The sources are live and change underneath us, so every fetch records where its file came from — the
endpoint, the exact query, the time and a SHA-256 — in `data/provenance.json`, and writes its output in
a canonical order so the same data gives the same bytes. `npm run verify` (the first step of
`npm run build`) checks the inputs on disk against that record, and the build is deterministic: the same
inputs and code give byte-identical outputs, recorded in `data/run.json`.

Explore the result from the command line:

```bash
npm run query       # example SPARQL queries against the site graph
npm run motifs      # cross-domain structural analogies, ranked by reach
npm run match       # whole-formula structural twins across the sources
```

## How it works

1. **Fetch.** MathModDB (property `P989`) and Wikidata (`P2534`) publish formulas as MathML; Wikidata's
   `P2534` is filtered to equation-like items (laws, theorems, constants) — most of its ~112k items are
   prime numbers. Wikipedia formulas come from the articles those Wikidata items link to, and from the
   articles filed directly in the categories Analysis of algorithms and Numerical analysis, where
   algorithms are written as formulas (running-time recurrences, iterations, quadrature, error bounds),
   as the TeX in Wikipedia's own HTML; arXiv equations from the HTML versions of openly licensed papers
   (CC BY, CC BY-SA, CC0) in eleven fields, data structures and algorithms and numerical analysis among
   them. `--add` fetches only what the snapshot lacks and keeps the rest as recorded. Math Stack Exchange formulas from the start of the ARQMath index; BioModels as
   the Content MathML in each curated SBML model; Wikifunctions as every function from numbers to a
   number, with its implementations and those of the functions they call.
2. **Parse.** MathML is converted to LaTeX and repaired where the conversion leaves constructs the parser
   can't read; TeX is first turned into MathML with [MathJax](https://www.mathjax.org/), as Wikimedia
   does, and parsed directly if that fails. [Compute Engine](https://cortexjs.io/compute-engine/) parses
   the LaTeX into MathJSON. Content MathML (BioModels) is already an operator tree and maps straight to
   MathJSON, with the model's function definitions inlined. A Wikifunctions function becomes the equation
   `f = <its body>`, its arguments named by their labels: a composition is a tree of calls, each call of
   an arithmetic or elementary function read as that operation and any other inlined; code is read when
   its body is one arithmetic expression (`src/wikifunctions/read.js`). Functions that branch, loop or
   work on lists or digits (most number sequences) are not closed formulas and are listed with the
   reason. A displayed formula holding several
   statements — a system, a derivation, `A \quad\text{or}\quad B` — is split into one row each.
   Notation is read for what it says: a symbol followed by parenthesised symbols is a function of them
   (`x(t)`, `f(x, y)`, `x(0)` evaluated at a point), not a product; `d²s/dt²`, `∂²u/∂x∂y`, `x''` and
   Newton's `ẍ` are derivatives of their order; `Δx` is one quantity; a symbol before several
   bracketed expressions is a function of them (`f(t + h/2, y + hk/2)`), as are `Θ(…)` and `Ω(…)`;
   how a bracket is drawn is not part of the formula, and `[…]` groups as `(…)` does
   (`test/parse.test.js`).
3. **Normalise.** Each MathJSON tree becomes a canonical typed AST: variables are abstracted to
   positional slots (co-reference kept), commutative operands are put in a canonical order, and every
   subtree gets a structural hash — so `F = ma` and `J = σE` share a skeleton, and so do
   `x^n/(K^n + x^n)` and `x^n/(x^n + K^n)`. Two subtrees get the same key exactly when renaming
   variables and reordering sums and products turns one into the other (`src/core/canonical.js`,
   tested against a brute-force reference). Each formula is classified as an
   equation, inequality, approximation, system and so on.
4. **Meaning.** Variables are linked to what they stand for where the source records it (MathModDB's
   quantity kinds, Wikidata's "symbol represents", BioModels' SBO terms — a species is its
   concentration, a compartment its volume); MathModDB formulas carry their research field, Wikidata
   and Wikipedia formulas the topic and categories of their English Wikipedia article (or the category
   the article was taken from), arXiv equations their paper's category. Where every symbol's quantity has an ISQ dimension on record (the MaRDI
   portal's `P1212`, or Wikidata's `P4020`), the equation is checked dimensionally: sides that disagree
   point at a symbol assigned the wrong quantity, or at a formula written for another system of units.
5. **Graph.** Everything is emitted as RDF aligned to the MathModDB ontology, subtree shapes that recur
   across different laws become `fg:Motif` nodes, and the same law in two sources is linked with
   `owl:sameAs`. The graph is written in batches, so a source of tens of thousands of formulas never sits
   in memory at once. The SQLite index holds every subtree of every formula for SQL at full scale.
   **Findings** rank the shared shapes as candidates for one form carrying different dynamics in
   different disciplines: `bits × log2(1 + disciplines) × (½ + ½·coverage) × quantities`. *Bits* are the shape's
   description length against the whole corpus, so `+` and `×` cost little and powers, exponentials,
   constants and a variable used twice cost more. A field is what the source states (MathModDB research
   field, Wikipedia topic sidebar or category, arXiv category, systems biology for BioModels; Math Stack Exchange is a
   venue, not a field); its *discipline* is the Dewey Decimal division of the field's Wikidata item
   (`fetch:disciplines`), so enzyme kinetics and systems biology are one discipline, and mathematics,
   which studies forms rather than modelling a dynamic, is not counted. *Coverage* is how much of both
   equations the shape is, for its best pair across disciplines. *Quantities*: where both equations say
   what their symbols are, the same quantities in the same roles mean one model carried over (× ½), and
   different ones confirm different dynamics (× 1¼). Few pairs have that evidence, so the score cannot
   in general tell different dynamics from one model carried from field to field, or from common
   mathematics: that is left to the reader, helped by the readings below. The first ranking, `operators × log2(1 + fields)`,
   remains a sort option. An expression that an equation repeats can fill one slot: the Hill form in
   `u = P(t) + Q(t)`, or `(1 − u^i)/(1 − u^N)` in `u = q/p` and `u = 1/r`, where `1/r^i` is read as
   `(1/r)^i`. The finding then shows the expression, and coverage counts all of it. Each finding's
   pair can be compared side by side, slot by slot, in the web app.
6. **Readings.** Each finding can carry an LLM's reading of it (see below).
7. **Review.** `data/review.jsonl` lists every formula that did not parse cleanly, with its source link
   and the reason, grouped by cause so the most common failures come first.

## Layout

```
src/core/        shared pipeline: MathML/TeX/Content MathML → MathJSON → canonical AST → RDF,
                 motifs, provenance, the source registry (sources.js)
src/build-unified.js   joins the sources and motifs into the full graph and the site graph
src/mathmoddb/   fetchers + normaliser for MathModDB
src/wikidata/    fetchers + normaliser for Wikidata (and the Wikipedia domains)
src/wikipedia/   fetcher + normaliser for the displayed formulas of Wikipedia articles
src/biomodels/   fetchers + normaliser for BioModels (SBML) and SBO
src/arxiv/       fetcher + normaliser for arXiv papers
src/arqmath/     fetcher + normaliser for the ARQMath sample
src/wikifunctions/  fetcher + reader of compositions and code + normaliser for Wikifunctions
src/tools/       command-line reports (query, motifs, match, review), SQLite index, evaluation, run manifest, the findings' readings (assess)
queries.sql      example questions for the SQLite index
test/            regression tests; test/fixtures/analogies.json, the known analogies npm run evaluate checks
data/            fetched inputs (committed) and built outputs
webapp/          the Vite web app
```

## Readings of the findings

The web app shows, with each finding, an LLM's reading of it, marked ✦ and switched off with one toggle:

- what kind of finding it is: an analogy (different mechanisms, one form), the same model carried from field
  to field, shared mathematics, a generic form, or a parsing artefact, and how sure the model is of that kind;
- how interesting researchers in the finding's own fields might find it, from 1 (a standard building block, a
  generic form or a notation accident) to 3 (worth a closer look: something that could carry methods or
  results from one field to the other). The page can sort by it;
- what it is about, why it may matter, why the shape recurs, and one thing to follow up.

A reading is written from the finding's shape and listed equations (names, LaTeX, recorded symbol meanings),
not from the sources' text, and can be wrong. The brief every model gets is `src/tools/assess-prompt.md`. The
readings are committed, one file per model, in `data/assessments/<model>.json`; each entry records the shape
and pair it was written for, the date and the brief's checksum. The web app shows the newest reading of each
finding. To read the findings again, with another model or after a rebuild:

```bash
npm run assess -- prepare [--all] [--batches 6]   # → .assess/batch-<k>.json: the brief + the findings to read
# give each batch to the model; it answers with one JSON object keyed by finding id
npm run assess -- check answer-1.json …           # what would be rejected (kinds, word limits, LaTeX)
npm run assess -- collect --model <id> answer-1.json …   # → data/assessments/<id>.json (--fresh: replace
                                                  #   that model's readings, after a change to the brief's fields)
npm run assess                                    # coverage per model
```

Without `--all`, `prepare` lists only the findings no model has read yet, or read for another pair of
equations, as after a rebuild.
The readings so far were written by Claude Opus 5.5, as Claude Code subagents, one batch each. Problems they
traced matches to, such as superscript labels read as powers or a function's argument read as a factor, were
fixed in the parser (see `test/parse.test.js`).

## Built with Claude Code

Built by Benjamin using [Claude Code](https://claude.com/claude-code).

## Data sources and licences

Each source keeps its own terms; `data/provenance.json` records exactly what was fetched, from where and when.

- **MathModDB** — A. Shehu, B. Schembera, B. Schmidt, C. Biedinger, J. Fiedler, M. Reidelbach and
  T. Koprucki, *MathModDB – An Ontology and Knowledge Graph for Mathematical Models*, v2.0.0, MaRDI,
  [doi:10.5281/zenodo.22010129](https://doi.org/10.5281/zenodo.22010129). Fetched from the
  [MaRDI portal](https://portal.mardi4nfdi.de/), whose structured data is available under
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- **Wikidata** — [Wikidata](https://www.wikidata.org/) contributors; structured data under
  [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
- **Wikipedia** — article titles, topic-sidebar titles, category names and the TeX of displayed formulas,
  by English [Wikipedia](https://en.wikipedia.org/) contributors, under
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); each formula links to the article
  revision it was taken from.
- **BioModels** — [BioModels](https://www.biomodels.org/) (EMBL-EBI) and the authors of each model;
  models under [CC0](https://creativecommons.org/publicdomain/zero/1.0/). Each formula links to its model.
  SBO term names from the [Systems Biology Ontology](https://github.com/EBI-BioModels/SBO), under the
  [Artistic License 2.0](https://github.com/EBI-BioModels/SBO/blob/master/LICENSE).
- **arXiv** — the authors of each paper; only papers under CC BY 4.0, CC BY-SA 4.0 or CC0 are used, and
  each equation links to the paper version and equation it came from, with the paper's licence recorded.
- **Math Stack Exchange** — formulas by Math Stack Exchange contributors under CC BY-SA (by post date,
  [2.5–4.0](https://stackoverflow.com/help/licensing)), as collected in the formula index of the
  [ARQMath lab](https://www.cs.rit.edu/~dprl/ARQMath/) (R. Zanibbi, B. Mansouri, D. W. Oard, A. Agarwal,
  V. Novotný). Each formula links to its post.
- **Wikifunctions** — [Wikifunctions](https://www.wikifunctions.org/) contributors; function definitions
  and labels under [CC0](https://creativecommons.org/publicdomain/zero/1.0/), implementations under the
  [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)
  ([terms](https://www.wikifunctions.org/wiki/Wikifunctions:Copyright)). Each formula links to the
  revision of the function and of the implementation it was read from.

The data in `data/` and `webapp/public/` is derived from these sources. Because several of their
licences are ShareAlike, it is shared under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

## License

Code released under the [MIT License](LICENSE). Data: see [Data sources and licences](#data-sources-and-licences).
