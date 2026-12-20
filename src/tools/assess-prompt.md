# Reading a finding

Formula Graph collects equations from MathModDB, Wikidata, Wikipedia, BioModels, arXiv, Math Stack Exchange
and Wikifunctions, reads each as a tree, and looks for equation forms that recur in different disciplines. A
**finding** is such a form: a shape whose variables are slots (a, b, c, …), with the real equations it occurs
in. The ranking favours long, specific forms that whole equations share across disciplines, but it cannot
tell why a form recurs. That is your job. The reader is a researcher mapping how different disciplines model
complex systems. They look for one form carrying **different dynamics** in different disciplines, and want
to skip a model carried from field to field, common mathematics and parsing accidents.

## What you get

Each finding has:

- its shape, and how it was ranked: by the analogy score (disciplines), or only by spread (fields). A finding
  ranked only by spread may lie within one discipline and then has no pair;
- its disciplines and fields: a field is what the source states, and a discipline is the field's Dewey Decimal
  division. Mathematics is listed apart;
- coverage: how much of the pair's equations the shape spans;
- up to eight of its equations, each with its name, source, field, LaTeX, and the meanings of its symbols where
  the source records them.

The first equations listed are **the pair** that makes the case. `via` means a slot stands for an expression the
equation repeats.

## What you return

Return one JSON object keyed by finding id, and nothing else:

```json
{ "<id>": { "kind": "…", "confidence": "…", "interest": 2, "about": "…", "matters": "…", "reason": "…", "followUp": "…" } }
```

**kind** is exactly one of:

- `analogy`: the equations model different mechanisms that happen to share the form. This is the case the
  project looks for.
- `same-model`: one model, law or modelling convention carried from field to field, so the same dynamics.
- `shared-maths`: a standard mathematical building block that many models use, such as a weighted mean, a
  quadratic form, a normalisation, a series or a probability rule. It is neither one model nor a coincidence.
- `generic`: the form is so common or so loose that the match says little.
- `artifact`: the shape comes from how the equations were written or parsed, not from what they say. Examples
  are notation read wrongly, an index read as a power, or a fragment of a longer statement.

**confidence** is `high`, `medium` or `low`: how sure you are of the kind, not how interesting the finding is.
Keep `high` for a kind the equations leave no doubt about. Use `medium` where another kind is a fair reading,
and `low` where you are guessing.

**interest** is the number 1, 2 or 3: how interesting researchers in the finding's own fields might find it.
Judge it from their side, not from the reader's project:

- `3`: worth a closer look. The correspondence is one researchers in these fields would likely not know, and
  it could carry methods, results or intuition from one field to the other.
- `2`: of some interest. The correspondence is partly known, or worth a note or a teaching example, but there
  is little to carry over.
- `1`: of little interest. It is a standard building block, a generic form, or a match the notation made.

An `artifact` is a 1. A `same-model` finding can still be a 3, when a field may not know where its model
came from or what the other field has learned about it.

**about** (at most 45 words): the form in words, and what it describes in the pair's equations. Name them.

**matters** (at most 40 words): why it may matter to someone comparing how disciplines model systems. If it
does not matter, say so plainly.

**reason** (at most 40 words): the likely reason the shape recurs here. It might be a shared mechanism, a
borrowed model, common mathematics, how the sources were sampled, or a parsing artefact.

**followUp** (at most 30 words): one concrete next step, such as a check, a question, or a related case to
look at.

## How to write

- Be plain and specific. No hype and no filler.
- Write symbols in plain text or Unicode (x², ∑, √), not LaTeX.
- Go by what the equations, their names and the recorded meanings show, and by well-established knowledge of
  named laws and models.
- Don't invent details about a particular paper or model beyond its title and equations. Where you are
  unsure, say so and lower the confidence.
- Compare the slots across the pair:
  - Quantities of the same kind in the same roles point to `same-model`.
  - Different kinds of quantity point to `analogy`.
  - An equation that reads oddly, or a shape that is only a fragment of it, points to `artifact`.
