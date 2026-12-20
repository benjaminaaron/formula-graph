// What a formula says, read faithfully: function application, derivatives of any
// order (Leibniz, Lagrange and Newton notation), increments, brackets. Cases from
// reviewing findings that rested on a misreading (x(t) read as x times t, d²s/dt²
// as arithmetic on d, s and t, ẋ losing its dot) and from the algorithms and
// numerical analysis sources (a Runge–Kutta stage read as f times a list).
import { test } from "node:test"
import assert from "node:assert/strict"
import { cleanLatex, processTex } from "../src/core/mathml-pipeline.js"

const skeleton = tex => {
    const [r] = processTex([{ id: "t", label: "t", tex }], "test")
    assert.equal(r.status, "ok", `${tex}: ${r.error || r.status}`)
    return r.skeleton
}

test("a symbol followed by parenthesised symbols is a function of them", () => {
    // harmonic motion and the particle in a box share the sine/cosine, not a product x·t
    assert.equal(skeleton(String.raw`x(t) = A\cos(\omega t + \varphi)`), "(Equal (Apply ?0 ?1) (Multiply ?2 (Cos (Add ?3 (Multiply ?4 ?1)))))")
    assert.match(skeleton(String.raw`\psi(x) = \sqrt{\frac{2}{L}} \sin\left(\frac{n \pi x}{L}\right)`), /^\(Equal \(Apply \?0 \?1\) /)
    // evaluation at a shared time, not a common factor t
    assert.equal(skeleton("y(t) = c(t) + i(t)"), "(Equal (Add (Apply ?0 ?1) (Apply ?2 ?1)) (Apply ?3 ?1))")
    assert.equal(skeleton("f(x, y) = x^2 + y^2"), "(Equal (Add (Power ?0 2) (Power ?1 2)) (Apply ?2 ?0 ?1))")
    assert.equal(skeleton("T(n) = 2T(n/2) + n"), skeleton("T(n) = n + 2 T(n/2)"))
    // the recurrence T(n) = 2T(n/2) + n: T at n/2, not T times n/2
    assert.equal(skeleton("T(n) = 2T(n/2) + n"), "(Equal (Add ?0 (Multiply (Apply ?1 (Divide ?0 2)) 2)) (Apply ?1 ?0))")
    // a parenthesised expression is a product, where the symbol is a quantity elsewhere (ab)…
    assert.equal(skeleton("a(b + c) = ab + ac"), "(Equal (Add (Multiply ?0 ?1) (Multiply ?2 ?1)) (Multiply ?1 (Add ?0 ?2)))")
    // …as in logistic growth, however Compute Engine reads S(…) or N(…)
    const logistic = "(Equal (Derivative ?0 ?1) (Multiply ?2 ?0 (Add (Negate (Divide ?0 ?3)) 1)))"
    assert.equal(skeleton(String.raw`\frac{dN}{dt} = r N \left(1 - \frac{N}{K}\right)`), logistic)
    assert.equal(skeleton(String.raw`\frac{dS}{dt} = r S \left(1 - \frac{S}{K}\right)`), logistic)
    // …and an argument, where the symbol is a function everywhere else
    assert.equal(skeleton("f(x + 1) = 2 f(x)"), "(Equal (Apply ?0 (Add ?1 1)) (Multiply (Apply ?0 ?1) 2))")
})

test("derivatives of any order, total, partial and mixed", () => {
    const second = "(Equal ?0 (Multiply ?1 (Derivative (Derivative ?2 ?3) ?3)))"
    assert.equal(skeleton(String.raw`F = m \frac{d^2 s}{dt^2}`), second)
    assert.equal(skeleton(String.raw`F = m \frac{\mathrm{d}^{2} s}{\mathrm{d}t^{2}}`), second)
    assert.equal(skeleton(String.raw`F = m \ddot{s}`), second) // Newton's dots: time derivatives
    assert.equal(skeleton(String.raw`\frac{dx}{dt} = r x`), skeleton(String.raw`\dot{x} = r x`))
    assert.equal(skeleton(String.raw`\frac{d}{dt} x = r x`), skeleton(String.raw`\frac{dx}{dt} = r x`))
    assert.equal(skeleton("f'(x) = 2x"), "(Equal (Derivative ?0 ?1) (Multiply ?1 2))")
    assert.equal(skeleton(String.raw`\frac{\partial^2 u}{\partial t^2} = c^2 \frac{\partial^2 u}{\partial x^2}`),
        "(Equal (Derivative (Derivative ?0 ?1) ?1) (Multiply (Derivative (Derivative ?0 ?2) ?2) (Power ?3 2)))")
    assert.equal(skeleton(String.raw`\frac{\partial^2 u}{\partial x \partial y} = 0`), "(Equal (Derivative (Derivative ?0 ?1) ?2) 0)")
    assert.equal(skeleton(String.raw`\frac{\partial^3 f}{\partial x^2 \partial y} = 0`), "(Equal (Derivative (Derivative (Derivative ?0 ?1) ?1) ?2) 0)")
    assert.equal(skeleton(String.raw`\frac{\partial}{\partial t} u = 0`), "(Equal (Derivative ?0 ?1) 0)")
})

test("a dotted variable differentiated by is a variable; a derivative at its own variable is the derivative", () => {
    // Euler–Lagrange: d/dt ∂L/∂q̇ = ∂L/∂q, with q̇ the velocity, not dq/dt inside ∂
    assert.equal(skeleton(String.raw`\frac{d}{dt} \left(\frac{\partial L}{\partial \dot{q}}\right) = \frac{\partial L}{\partial q}`),
        "(Equal (Derivative (Derivative ?0 ?1) ?2) (Derivative ?0 ?3))")
    assert.equal(skeleton(String.raw`\frac{\partial L}{\partial w} - \frac{\partial}{\partial t}\left(\frac{\partial L}{\partial \dot{w}}\right) = 0`),
        "(Equal (Add (Derivative ?0 ?1) (Negate (Derivative (Derivative ?0 ?2) ?3))) 0)")
    assert.equal(skeleton(String.raw`\dot{\psi}(t) = p \dot{x}(t)`), skeleton(String.raw`\frac{d\psi}{dt} = p \frac{dx}{dt}`))
    assert.equal(skeleton(String.raw`\dot{x}(0) = v_0`), "(Equal ?0 (Apply (Derivative ?1 ?2) 0))")
})

test("an increment Δx is one quantity", () => {
    assert.equal(skeleton(String.raw`v = \frac{\Delta x}{\Delta t}`), "(Equal ?0 (Divide ?1 ?2))")
})

test("a symbol before several bracketed expressions is a function of them", () => {
    // a Runge–Kutta stage: f at a shifted point, not f times a pair
    assert.equal(skeleton(String.raw`k_2 = f\left(t_n + \frac{h}{2}, y_n + h\frac{k_1}{2}\right)`),
        "(Equal ?0 (Apply ?1 (Add ?2 (Divide ?3 2)) (Add ?4 (Multiply ?3 (Divide ?5 2)))))")
    // asymptotic notation: Θ and Ω are applied, as O is
    assert.equal(skeleton(String.raw`T(n) = \Theta(n \log n)`), skeleton(String.raw`T(n) = O(n \log n)`))
})

test("how a bracket is drawn is not part of the formula", () => {
    // Compute Engine's "'(,)'" was read as one more variable
    assert.equal(skeleton("p = (a + b, c)"), "(Equal ?0 (Sequence (Add ?1 ?2) ?3))")
    // square brackets group, as parentheses do
    assert.equal(skeleton(String.raw`I = \frac{h}{3}\left[a + 4b + c\right]`), skeleton(String.raw`I = \frac{h}{3}\left(a + 4b + c\right)`))
})

test("binomials and absolute values survive the MathML route", () => {
    // MathJax sizes the binomial's parentheses
    assert.equal(skeleton(String.raw`C_n = \frac{1}{n+1}\binom{2n}{n}`), "(Equal ?0 (Multiply (Binomial (Multiply ?1 2) ?1) (Divide 1 (Add ?1 1))))")
    // Compute Engine dropped |e_n| after a capital: C|e_n|² read as C²
    assert.equal(skeleton(String.raw`|e_{n+1}| \le C |e_n|^2`), "(LessEqual (Abs ?0) (Multiply ?1 (Power (Abs ?2) 2)))")
    assert.equal(skeleton(String.raw`d = |a| + C|b|`), "(Equal ?0 (Add (Abs ?1) (Multiply ?2 (Abs ?3))))")
    // the empty bars a norm ||v|| comes back as from MathML are no absolute value
    // (and an empty \lvert\rvert keeps Compute Engine busy for most of a minute)
    assert.equal(cleanLatex(String.raw`\left|\right| v \left|\right|_{X}`), String.raw`\left|\right| v \left|\right|_{X}`)
})
