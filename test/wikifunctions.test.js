// Reading Wikifunctions functions as equations (src/wikifunctions/read.js).
import { test } from "node:test"
import assert from "node:assert/strict"
import { fromCode, isOperation, read } from "../src/wikifunctions/read.js"
import { normalise } from "../src/core/normalise.js"

const label = text => ({ Z1K1: "Z12", Z12K1: ["Z11", { Z1K1: "Z11", Z11K1: "Z1002", Z11K2: text }] })
const fn = (zid, args, impls, type = "Z20838") => ({
    revision: 1,
    object: { Z1K1: "Z2", Z2K2: { Z1K1: "Z8", Z8K1: ["Z17", ...args.map((a, i) => ({ Z1K1: "Z17", Z17K1: type, Z17K2: `${zid}K${i + 1}`, Z17K3: label(a) }))], Z8K2: type, Z8K4: ["Z14", ...impls] }, Z2K3: label(zid) },
})
const impl = (zid, f, body) => ({ revision: 1, object: { Z1K1: "Z2", Z2K2: { Z1K1: "Z14", Z14K1: f, ...body } } })
const call = (f, ...args) => Object.fromEntries([["Z1K1", "Z7"], ["Z7K1", f], ...args.map((a, i) => [`${f}K${i + 1}`, a])])
const arg = k => ({ Z1K1: "Z18", Z18K1: k })
const sign = z => ({ Z1K1: "Z16659", Z16659K1: z })
const nat = n => ({ Z1K1: "Z13518", Z13518K1: String(n) })
// float64 literal: sign × (1 + mantissa / 2⁵²) × 2^exponent
const float = (exponent, mantissa = 0) => ({
    Z1K1: "Z20838", Z20838K1: sign("Z16660"),
    Z20838K2: { Z1K1: "Z16683", Z16683K1: sign(exponent < 0 ? "Z16662" : exponent ? "Z16660" : "Z16661"), Z16683K2: nat(Math.abs(exponent)) },
    Z20838K3: nat(mantissa), Z20838K4: { Z1K1: "Z20825", Z20825K1: "Z20837" },
})

test("a composition is an operator tree; arithmetic calls are operations", () => {
    // Kinetic energy as Wikifunctions composes it: (1.0 / 2.0) · m · v^2.0
    const source = {
        functions: { Z1: fn("Z1", ["mass", "velocity"], ["Z2"]) },
        implementations: {
            Z2: impl("Z2", "Z1", { Z14K2: call("Z21032", call("Z21032", call("Z21033", float(0), float(1)), arg("Z1K1")), call("Z21028", arg("Z1K2"), float(1))) }),
        },
    }
    const r = read(source, "Z1")
    assert.deepEqual(r.mathjson, ["Equal", "f", ["Multiply", ["Multiply", ["Divide", 1, 2], "mass"], ["Power", "velocity", 2]]])
    assert.equal(normalise(r.mathjson).skeleton, normalise(["Equal", "E", ["Multiply", ["Divide", 1, 2], "m", ["Power", "v", 2]]]).skeleton)
})

test("a call of another function is inlined from its implementation", () => {
    const source = {
        functions: { Z1: fn("Z1", ["x"], ["Z2"]), Z3: fn("Z3", ["y"], ["Z4"]) },
        implementations: {
            Z2: impl("Z2", "Z1", { Z14K2: call("Z20849", call("Z3", arg("Z1K1")), float(0)) }), // square(x) + 1
            Z4: impl("Z4", "Z3", { Z14K2: call("Z21032", arg("Z3K1"), arg("Z3K1")) }),           // y · y
        },
    }
    const r = read(source, "Z1")
    assert.deepEqual(r.mathjson, ["Equal", "f", ["Add", ["Multiply", "x", "x"], 1]])
    assert.deepEqual(r.calls, ["Z3"])
})

test("branches and constant functions are not closed formulas", () => {
    const source = {
        functions: { Z1: fn("Z1", ["n"], ["Z2"]), Z5: fn("Z5", ["n"], ["Z6"]) },
        implementations: {
            Z2: impl("Z2", "Z1", { Z14K2: call("Z802", { Z1K1: "Z40", Z40K1: "Z41" }, arg("Z1K1"), nat(0)) }),
            Z6: impl("Z6", "Z5", { Z14K2: nat(0) }),
        },
    }
    assert.throws(() => read(source, "Z1"), /condition/)
    assert.throws(() => read(source, "Z5"), e => e.constant === true)
    assert.equal(isOperation("Z21032"), true) // multiply (float64) is vocabulary, not a formula
})

test("code: assignments and one arithmetic return, in JavaScript and Python", () => {
    const js = { Z1K1: "Z16", Z16K1: "Z600", Z16K2: "function Z9( Z9K1, Z9K2 ) {\n\t// comment\n\tconst s = Z9K1 + Z9K2;\n\treturn Math.sqrt(s) * Math.PI;\n}" }
    assert.deepEqual(fromCode(js, ["Z20838", "Z20838"], { Z9K1: "a", Z9K2: "b" }), ["Multiply", ["Sqrt", ["Add", "a", "b"]], "Pi"])
    const py = { Z1K1: "Z16", Z16K1: "Z610", Z16K2: "def Z9(Z9K1, Z9K2):\n\treturn 1 - Z9K2 / Z9K1 ** 2\n" }
    assert.deepEqual(fromCode(py, ["Z20838", "Z20838"], { Z9K1: "a", Z9K2: "b" }), ["Add", 1, ["Negate", ["Divide", "b", ["Power", "a", 2]]]])
    // −x**2 is −(x²); // is floor division; JavaScript BigInt division of naturals truncates
    assert.deepEqual(fromCode({ ...py, Z16K2: "def Z9(Z9K1):\n  return -Z9K1**2 // 3" }, ["Z13518"], { Z9K1: "n" }), ["Floor", ["Divide", ["Negate", ["Power", "n", 2]], 3]])
    assert.deepEqual(fromCode({ ...js, Z16K2: "function Z9(Z9K1) { return Z9K1 * (Z9K1 + 1n) / 2n; }" }, ["Z13518"], { Z9K1: "n" }), ["Floor", ["Divide", ["Multiply", "n", ["Add", "n", 1]], 2]])
    assert.throws(() => fromCode({ ...py, Z16K2: "def Z9(Z9K1):\n\tif Z9K1 > 1:\n\t\treturn 1\n\treturn 0" }, ["Z13518"], { Z9K1: "n" }), /statement/)
})
