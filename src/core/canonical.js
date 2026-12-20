// Canonical keys for expression trees: two subtrees get the same key exactly
// when one turns into the other by renaming its variables one-to-one and
// reordering the operands of commutative operators.
//
// A key numbers variables by first appearance — (Divide (Multiply ?0 ?1) …) —
// so it depends on operand order, and sorting operands by their shape alone is
// not enough: in β·x^n / (K^n + x^n) the two powers have the same shape, so
// their written order decided whether the denominator's x got the numerator's
// slot first, and the same formula with the sum reversed got another key.
//
// Here the operands of each commutative node are sorted by their own canonical
// key (renaming-invariant, computed recursively), then by a colour that says how
// their variables are used in the rest of the subtree (colour refinement on the
// tree with each variable's occurrences joined into one node). Both orders are
// invariant, so they never separate operands that a renaming could swap. Where
// operands that share variables with the rest still tie, the variables are
// symmetric so far: one of them is given a colour of its own, the colours are
// refined again, and this branches over every member of that colour class (the
// individualisation-refinement scheme of graph canonical labelling). The
// smallest serialization over all branches is the key. Ties among operands whose
// variables occur nowhere else never matter: they serialize the same in any
// order. Past a work budget the smallest so far is used and the key is marked
// inexact, so a build can count such cases.

export const CANON_VERSION = 2
export const COMMUTATIVE = new Set(["Add", "Multiply", "Equal", "And", "Or"])
// Refinement work (graph nodes × refinements) one key may spend before it
// settles for an inexact one.
const WORK = 300_000

const NO_VARS = new Map()
const varMemo = new WeakMap()
function varCounts(n) {
    if (n.kind === "var") return new Map([[n.name, 1]])
    if (n.kind !== "op") return NO_VARS
    let m = varMemo.get(n)
    if (m) return m
    m = new Map()
    for (const c of n.args) for (const [v, k] of varCounts(c)) m.set(v, (m.get(v) || 0) + k)
    varMemo.set(n, m)
    return m
}

const leafKey = n => n.kind === "num" ? String(n.value) : n.kind === "const" ? n.name : "?0"
const ownKey = n => n.kind === "op" ? canonical(n).key : leafKey(n)
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0
// Operand order: variables, then operators, numbers and constants (so a key reads
// a = b·c and 1 − e^x as written most often), each group by its own key.
const KIND = { var: 0, op: 1, num: 2, const: 3 }
const byKey = (a, b) => KIND[a[1].kind] - KIND[b[1].kind] || cmp(a[0], b[0])

// Does any variable of `c` also occur outside it, within the subtree counted by `total`?
const reachesOut = (c, total) => [...varCounts(c)].some(([v, k]) => total.get(v) > k)

// Positions [i, j) of equal neighbours in a sorted list.
function runsOf(xs, same) {
    const runs = []
    for (let i = 0; i < xs.length;) {
        let j = i + 1
        while (j < xs.length && same(xs[i], xs[j])) j++
        if (j - i > 1) runs.push([i, j])
        i = j
    }
    return runs
}

// Colour refinement: start from operator names, leaf values and one colour for
// all variables; repeatedly recolour each node by its colour and the colours of
// its parents and children (by argument position, or unordered under a
// commutative operator) until no colour class splits. A variable is one node
// however often it occurs, so its colour reflects every place it is used.
// Colours are ranks among sorted signatures, so they do not depend on input order.
function graphOf(root) {
    const nodes = [], opId = new Map(), varId = new Map()
    const add = init => (nodes.push({ init, down: [], up: [] }), nodes.length - 1)
    const visit = n => {
        if (n.kind === "var") return varId.get(n.name) ?? (varId.set(n.name, add("v")), varId.get(n.name))
        if (n.kind !== "op") return add("l" + leafKey(n))
        const id = add("o" + n.op)
        opId.set(n, id)
        const comm = COMMUTATIVE.has(n.op)
        n.args.forEach((c, i) => {
            const cid = visit(c), label = comm ? "*" : String(i)
            nodes[id].down.push([label, cid])
            nodes[cid].up.push([label, id])
        })
        return id
    }
    visit(root)
    return { nodes, opId, varId }
}
const rank = xs => { const m = new Map([...new Set(xs)].sort().map((s, i) => [s, i])); return xs.map(s => m.get(s)) }
function refine({ nodes }, start) {
    let colour = rank(start.map(String)), classes = new Set(colour).size
    for (;;) {
        const edge = ([label, id]) => label + ":" + colour[id]
        const next = rank(nodes.map((x, i) =>
            `${colour[i]}|${x.down.map(edge).sort().join(",")}|${x.up.map(edge).sort().join(",")}`))
        const k = new Set(next).size
        colour = next
        if (k === classes) return colour
        classes = k
    }
}

function serialize(root, orderOf) {
    const slot = new Map(), leaves = []
    let ops = 0
    const walk = n => {
        if (n.kind === "op") { ops++; return `(${n.op} ${(orderOf.get(n) || n.args).map(walk).join(" ")})` }
        if (n.kind !== "var") return leafKey(n)
        if (!slot.has(n.name)) { slot.set(n.name, slot.size); leaves.push(n.name) }
        return `?${slot.get(n.name)}`
    }
    return { key: walk(root), leaves, ops }
}

// The smallest serialization of `root` over the operand orders that matter.
function search(root) {
    const total = varCounts(root)
    const commutative = []
    const collect = n => {
        if (n.kind !== "op") return
        n.args.forEach(collect)
        if (COMMUTATIVE.has(n.op)) commutative.push(n)
    }
    collect(root)
    const keyed = new Map(commutative.map(n => [n, n.args.map(c => [ownKey(c), c]).sort(byKey)]))
    // Operands in ties (same key, same colour) that share variables with the rest.
    const openTies = colourOf => {
        const orderOf = new Map(), open = []
        for (const n of commutative) {
            const order = keyed.get(n).map(([k, c]) => [k, c, colourOf(c)]).sort((a, b) => byKey(a, b) || a[2] - b[2])
            orderOf.set(n, order.map(x => x[1]))
            for (const [i, j] of runsOf(order, (a, b) => a[0] === b[0] && a[2] === b[2]))
                for (const [, c] of order.slice(i, j)) if (reachesOut(c, total)) open.push(c)
        }
        return { orderOf, open }
    }
    const first = openTies(() => 0)
    if (!first.open.length) return { ...serialize(root, first.orderOf), exact: true, orderOf: first.orderOf }
    const graph = graphOf(root)
    let best = null, work = 0, exact = true
    // Two branches that end in the same serialization reveal a symmetry: the
    // variables in matching slots map onto each other (kept as the moved ones
    // only). A class member that the symmetries fixing the current path map onto
    // an explored member leads to the same serializations, so it is skipped.
    const seen = new Map(), symmetries = []
    const explore = (colour, path) => {
        if ((work += graph.nodes.length) > WORK) { exact = false; return }
        const colourOf = c => c.kind === "op" ? colour[graph.opId.get(c)] : c.kind === "var" ? colour[graph.varId.get(c.name)] : -1
        const { orderOf, open } = openTies(colourOf)
        // The tied variables' smallest colour shared by several variables, if any.
        const size = new Map()
        for (const id of graph.varId.values()) size.set(colour[id], (size.get(colour[id]) || 0) + 1)
        let target = Infinity
        for (const c of open) for (const v of varCounts(c).keys()) {
            const k = colour[graph.varId.get(v)]
            if (size.get(k) > 1 && k < target) target = k
        }
        if (target === Infinity) {
            const s = serialize(root, orderOf)
            const twin = seen.get(s.key)
            if (twin) {
                const moved = new Map()
                twin.forEach((v, i) => { if (v !== s.leaves[i]) moved.set(v, s.leaves[i]) })
                symmetries.push(moved)
            } else seen.set(s.key, s.leaves)
            if (!best || s.key < best.key) best = { ...s, orderOf }
            return
        }
        const fixed = new Set(path), parent = new Map()
        const find = v => { while (parent.has(v)) v = parent.get(v); return v }
        let absorbed = 0
        const absorb = () => {
            for (; absorbed < symmetries.length; absorbed++) {
                const m = symmetries[absorbed]
                if ([...m.keys()].some(v => fixed.has(v))) continue
                for (const [a, b] of m) { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb) }
            }
        }
        const explored = []
        for (const [name, id] of graph.varId) {
            if (colour[id] !== target) continue
            absorb()
            if (explored.some(u => find(u) === find(name))) continue
            explored.push(name)
            const start = colour.map(k => 2 * k)
            start[id] += 1
            explore(refine(graph, start), [...path, name])
            if (!exact) return
        }
    }
    explore(refine(graph, graph.nodes.map(x => x.init)), [])
    if (!best) best = { ...serialize(root, first.orderOf), orderOf: first.orderOf }
    return { ...best, exact }
}

// { key, leaves (variable names in slot order), ops, exact } for an operator node.
const memo = new WeakMap()
export function canonical(node) {
    let c = memo.get(node)
    if (c) return c
    const { key, leaves, ops, exact } = search(node)
    c = { key, leaves, ops, exact }
    memo.set(node, c)
    return c
}

// Put every commutative operand list of a tree into its canonical order, in
// place, so the tree's own first-appearance slots reproduce its canonical key.
export function reorder(root) {
    if (root.kind !== "op") return root
    const { orderOf } = search(root)
    const apply = n => {
        if (n.kind !== "op") return
        if (orderOf.has(n)) n.args = orderOf.get(n).slice()
        n.args.forEach(apply)
    }
    apply(root)
    return root
}
