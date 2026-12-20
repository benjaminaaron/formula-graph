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

// Cases from the LLM readings of the findings, each a misreading they traced a
// match to (see data/assessments/).
test("a superscript that labels or indexes is part of the name, not a power", () => {
    const shape = tex => skeleton(tex).replace(/\d+/g, "")
    // indices and labels: populations, a stationary state, an order, a robot, a tensor index
    assert.equal(skeleton(String.raw`S_{0}^{i} + I_{0}^{i} = N^{i}`), "(Equal ?0 (Add ?1 ?2))")
    assert.equal(skeleton(String.raw`x_{1}^{eq} = \frac{k}{\delta} m_{a}^{eq}`), "(Equal ?0 (Multiply ?1 (Divide ?2 ?3)))")
    assert.equal(skeleton(String.raw`J = \alpha P_{n}^{\mathrm{st}} - \beta P_{m}^{\mathrm{st}}`), "(Equal ?0 (Add (Multiply ?1 (Negate ?2)) (Multiply ?3 ?4)))")
    assert.equal(skeleton(String.raw`y^{(n)} + p y^{(n-1)} = 0`), "(Equal (Add ?0 (Multiply ?1 ?2)) 0)")
    assert.doesNotMatch(skeleton(String.raw`R^{\gamma}_{\beta\gamma\delta} + R^{\gamma}_{\beta\delta\gamma} = 0`), /Power/)
    assert.equal(skeleton(String.raw`C = A^{\mathsf{T}} B`), "(Equal ?0 (Multiply ?1 (Transpose ?2)))")
    // a time step over one symbol makes t a time index; one subscripted symbol with letters over it: which one
    assert.doesNotMatch(skeleton(String.raw`\theta_{i}^{t + \Delta t} = \bar{\theta}_{i}^{t} + \eta \xi_{i}^{t}`), /Power/)
    assert.doesNotMatch(skeleton(String.raw`R_{t + 1}^{b} - R_{t + 1}^{l} > \frac{1}{\eta} R_{t + 1}^{l}`), /Power/)
    assert.doesNotMatch(skeleton(String.raw`H = \sum_{i = 1}^{L} w \sigma_{i}^{x} + \sum_{i = 1}^{L} h \sigma_{i}^{z}`), /Power/)
    // time levels of a scheme: n + 1 over a symbol on a grid, or beside a Δt
    assert.doesNotMatch(skeleton(String.raw`u_{j}^{n+1} = u_{j}^{n} - \frac{c \Delta t}{\Delta x} (u_{j}^{n} - u_{j-1}^{n})`), /Power/)
    assert.doesNotMatch(skeleton(String.raw`u^{n+1} = u^{n} + \Delta t f(u^{n})`), /Power/)
    // powers stay powers: Fermat, Hill, a power sum, and 1/r^i beside 1/r^N
    assert.match(shape(String.raw`a^{n} + b^{n} = c^{n}`), /Power/)
    assert.equal(shape(String.raw`v = \frac{V c^{n}}{K^{n} + c^{n}}`), "(Equal ? (Divide (Multiply ? (Power ? ?)) (Add (Power ? ?) (Power ? ?))))")
    assert.match(skeleton(String.raw`p_{k} = \sum_{i=1}^{n} x_{i}^{k}`), /Power/)
    assert.equal(skeleton(String.raw`\rho = \frac{1 - r^{-i}}{1 - r^{-N}}`).match(/Power/g).length, 2)
    assert.equal(skeleton(String.raw`a_{n} x^{n} + a_{n+1} x^{n+1}`).match(/Power/g).length, 2)
    assert.equal(skeleton(String.raw`\gamma = \sum_{k = 1}^{v} \frac{R(k)}{T_{u}^{k}} + \frac{R(v + 1)}{T_{u}^{v + 1}}`).match(/Power/g).length, 2)
    assert.equal(skeleton(String.raw`V = \beta^{t+1} u + \beta^{t} w`).match(/Power/g).length, 2)
    assert.equal(skeleton(String.raw`x^{n+1} = x \cdot x^{n}`).match(/Power/g).length, 2)
})

test("a letter applied anywhere in a formula is a function there: f(x + h), −u(x), f ∗ g", () => {
    assert.equal(skeleton(String.raw`u'(x) = \lim_{h \to 0} \frac{u(x+h) - u(x)}{h}`).match(/Apply/g).length, 2)
    assert.doesNotMatch(skeleton(String.raw`(F \ast G)(x) = \int F(x-y) G(y) dy`), /Multiply \?\d+ \(Add/)
    // and S stays a quantity where it also stands alone: r S (1 − S/K)
    assert.doesNotMatch(skeleton(String.raw`r S (1 - S/K)`), /Apply/)
})

test("an accent on a subscripted symbol stays: ŷᵢ − yᵢ is an estimate against the value", () => {
    assert.match(skeleton(String.raw`\sum_{i=1}^{n} w_{i} (\hat{y}_{i} - y_{i})^{2}`), /OverHat/)
    assert.match(skeleton(String.raw`\sum_{i} (\bar{x}_{i} - x_{i})^{2}`), /Mean/)
    // \overline is a bar too, and an accented function is called: V̄(q)
    assert.equal(skeleton(String.raw`\overline{V} - V`), "(Add (Mean ?0) (Negate ?0))")
    assert.match(skeleton(String.raw`R = \overline{V}(q) - \theta`), /Apply \(Mean/)
})

test("EC₅₀, IC₅₀: a capital before a capital marked 50 is one name", () => {
    assert.equal(skeleton(String.raw`E = \frac{E_{max} c^{n}}{E C_{50}^{n} + c^{n}}`).replace(/\d+/g, ""),
        "(Equal ? (Divide (Multiply ? (Power ? ?)) (Add (Power ? ?) (Power ? ?))))")
    assert.equal(skeleton(String.raw`v = I C_{50} x`), "(Equal ?0 (Multiply ?1 ?2))")
})

test("a function of a call, of a shifted argument, or squared, is applied", () => {
    // f(k(t)): production of capital; aᵣ(n(t)): a propensity of the state
    assert.equal(skeleton(String.raw`y(t) = f(k(t))`), "(Equal (Apply ?0 (Apply ?1 ?2)) (Apply ?3 ?2))")
    // δ(r − rᵢ), v(t − tⱼ), s(t + Δt): evaluated where it is shifted to
    assert.match(skeleton(String.raw`e(r) = \sum_{i=1}^{N} \epsilon_{i} \delta(r - r_{i})`), /\(Apply \?\d+ \(Add \?\d+ \(Negate \?\d+\)\)\)/)
    assert.match(skeleton(String.raw`v = \frac{s(t + \Delta t) - s(t)}{\Delta t}`), /\(Apply \?\d+ \(Add \?\d+ \?\d+\)\)/)
    // fᵢ(S)² is the call squared; ψ²(t) is ψ(t)²
    assert.match(skeleton(String.raw`F = \sum_{i=1}^{n} f_{i}(S)^{2}`), /\(Power \(Apply \?\d+ \?\d+\) 2\)/)
    assert.match(skeleton(String.raw`y = c \psi^{2}(t)`), /\(Power \(Apply \?\d+ \?\d+\) 2\)/)
    // f^{[i]}(x^{[i]}(t), u^{[i]}(t)): robot i's dynamics
    assert.equal(skeleton(String.raw`z = f^{[i]}(x^{[i]}(t), u^{[i]}(t))`), "(Equal ?0 (Apply ?1 (Apply ?2 ?3) (Apply ?4 ?3)))")
})

test("operators: lim, ∇ in all its forms, ×, ∗, tanh in text, an ellipsis and ⟨x⟩²", () => {
    assert.match(skeleton(String.raw`f' = {\mathrm{lim}}_{h \rightarrow 0} \frac{f(x+h) - f(x)}{h}`), /\(Limit /)
    assert.equal(skeleton(String.raw`\frac{\partial P}{\partial t} = - \nabla \cdot J`), "(Equal (Derivative ?0 ?1) (Negate (Div ?2)))")
    assert.equal(skeleton(String.raw`H = - \nabla \Phi`), "(Equal ?0 (Negate (Grad ?1)))")
    assert.match(skeleton(String.raw`b = \frac{\sigma^{2}}{2} \nabla_{x}^{2} \phi`), /\(Laplacian \?\d+\)/)
    assert.match(skeleton(String.raw`\mathbf{F} = q \mathbf{E} + q \mathbf{v} \times \mathbf{B}`), /\(Cross \?\d+ \?\d+\)/)
    assert.match(skeleton(String.raw`(f * g)(x) = \int f(x - t) g(t) dt`), /^\(Equal \(Apply \(Convolve \?\d+ \?\d+\) \?\d+\)/)
    assert.match(skeleton(String.raw`m = J \text{tanh}(\beta m) + h`), /\(Tanh /)
    assert.equal(skeleton(String.raw`p = m_{A} v_{A} + m_{B} v_{B} + \ldots`), "(Equal ?0 (Add (Multiply ?1 ?2) (Multiply ?3 ?4) Ellipsis))")
    assert.equal(skeleton(String.raw`\chi = \langle M^{2} \rangle - \langle M \rangle^{2}`), "(Equal ?0 (Add (Braket (Power ?1 2)) (Negate (Power (Braket ?1) 2))))")
    // d^{n−1}/dz^{n−1}, a derivative of symbolic order
    assert.match(skeleton(String.raw`R = \frac{d^{p-1}}{dz^{p-1}} g(z)`), /\(Derivative \(Apply \?\d+ \?\d+\) \?\d+ \(Add \?\d+ \(Negate 1\)\)\)/)
})

test("three capitals in a row, none used alone, are one name; matrices stay a product", () => {
    assert.equal(skeleton(String.raw`E_{P} = E_{o} \frac{L A I_{i}}{3}`), "(Equal ?0 (Multiply ?1 (Divide ?2 3)))")
    assert.equal(skeleton(String.raw`B = P - R W T_{i}`), "(Equal ?0 (Add ?1 (Negate ?2)))")
    assert.match(skeleton(String.raw`M = A^{-1} U C V`), /Multiply( \S+){4}/)
})

test("an accent from the MathML route keeps the quantity apart: s̃ is not s", () => {
    const [l, r] = [String.raw`(\tilde{s} - \mu)^{\top} K^{-1} (\tilde{s} - \mu)`, String.raw`(s - \tilde{\mu})^{\top} \tilde{K}^{-1} (s - \tilde{\mu})`]
    assert.match(skeleton(`${l} = ${r}`), /OverTilde/)
    assert.equal(cleanLatex(String.raw`\overset{\sim}{s} + \overset{\rightarrow}{v}`), String.raw`\tilde{s} + \vec{v}`)
})
