// Story page: the top findings at a glance, one form in different disciplines,
// each linking to its card on the Findings page (data/findings.json).
import { escapeHtml, typeset } from "./symbols.js"

const TOP = 5

async function init() {
    const list = document.getElementById("top-findings")
    try {
        const { findings } = await (await fetch(import.meta.env.BASE_URL + "findings.json")).json()
        const top = findings.filter(f => f.rank != null).sort((a, b) => a.rank - b.rank).slice(0, TOP)
        list.innerHTML = top.map(f => `
            <li><span class="n">${f.rank}.</span>
                <a class="fx shape-tex" href="findings.html#f-${f.id}" title="${escapeHtml(f.shape)}">${escapeHtml(f.shape)}</a>
                <span class="field-chips inline">${f.disciplines.map(d => `<span class="field-chip" title="${escapeHtml(d.fields.map(x => x.name).join(", "))}">${escapeHtml(d.name)}</span>`).join("")}</span>
            </li>`).join("")
        list.querySelectorAll(".shape-tex").forEach((a, i) => { if (top[i].latex) typeset(a, "\\displaystyle " + top[i].latex) })
    } catch {
        list.closest(".top-findings").hidden = true
    }
}

init()
