// Story page: the top findings at a glance, each linking to its card on the
// Findings page (data/findings.json).
import { escapeHtml, typeset } from "./symbols.js"

const TOP = 5

async function init() {
    const list = document.getElementById("top-findings")
    try {
        const { findings } = await (await fetch(import.meta.env.BASE_URL + "findings.json")).json()
        list.innerHTML = findings.slice(0, TOP).map(f => `
            <li><span class="n">${f.rank}.</span>
                <a class="fx shape-tex" href="findings.html#finding-${f.rank}" title="${escapeHtml(f.shape)}">${escapeHtml(f.shape)}</a>
                <span class="field-chips inline">${f.fields.slice(0, 4).map(x => `<span class="field-chip">${escapeHtml(x.name)}</span>`).join("")}${f.fields.length > 4 ? `<span class="muted">+${f.fields.length - 4}</span>` : ""}</span>
            </li>`).join("")
        list.querySelectorAll(".shape-tex").forEach((a, i) => { if (findings[i].latex) typeset(a, "\\displaystyle " + findings[i].latex) })
    } catch {
        list.closest(".top-findings").hidden = true
    }
}

init()
