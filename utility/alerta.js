/**
 * Avisos del bot. Cada uno queda en files/eventos.jsonl (lo lee vigilar.js) con una carpeta de
 * evidencia (HTML de cada frame y captura). Los que son anomalías además disparan la sirena.
 */
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const FILES = path.join(__dirname, "..", "files");
const EVENTS = path.join(FILES, "eventos.jsonl");
const REPEAT_MS = 30 * 60_000; // la misma anomalía no vuelve a sonar antes de 30 min
const lastSent = new Map();
const streaks = new Map();
const dialogs = []; // últimos avisos emergentes de AulaNet

function rememberDialog(text) {
  dialogs.push(`${new Date().toLocaleTimeString("es-CO")} ${text}`);
  if (dialogs.length > 10) dialogs.shift();
}

async function saveEvidence(dir, page) {
  if (!page) return;
  await page.screenshot({ path: path.join(dir, "pantalla.png"), fullPage: true }).catch(() => {});
  for (const [i, frame] of page.frames().entries()) {
    const html = await frame.content().catch(() => null);
    if (html) fs.writeFileSync(path.join(dir, `frame_${i}_${frame.name() || "principal"}.html`), html);
  }
}

/** @param {{codigo:string, titulo:string, detalle?:string, page?:object, sirena?:boolean}} aviso */
async function avisar({ codigo, titulo, detalle = "", page = null, sirena = false }) {
  if (Date.now() - (lastSent.get(codigo) || 0) < REPEAT_MS) return;
  lastSent.set(codigo, Date.now());
  console.log(`\n${sirena ? "🚨" : "🔔"} ${titulo}${detalle ? `\n   ${detalle}` : ""}`);
  try {
    if (sirena && !process.env.UMB_SIN_SIRENA) {
      spawn(process.execPath, [path.join(__dirname, "sirena.js"), ...(process.env.UMB_SIRENA || "").split(" ").filter(Boolean)], { detached: true, stdio: "ignore" }).unref();
    }
    const dir = path.join(FILES, "alertas", `${new Date().toISOString().replace(/[:.]/g, "-")}_${codigo}`);
    fs.mkdirSync(dir, { recursive: true });
    await Promise.race([saveEvidence(dir, page), new Promise((r) => setTimeout(r, 15_000))]);
    const event = { fecha: new Date().toString(), codigo, titulo, detalle, sirena, avisosDeAulaNet: [...dialogs], evidencia: dir };
    fs.appendFileSync(EVENTS, JSON.stringify(event) + "\n");
  } catch (error) {
    console.error("  No pude guardar el aviso:", error.message);
  }
}

/** Cuenta una rareza y hace sonar la alarma solo si se repite `umbral` veces seguidas. */
async function raro(codigo, umbral, aviso) {
  const n = (streaks.get(codigo) || 0) + 1;
  streaks.set(codigo, n);
  if (n >= umbral) await avisar({ codigo, sirena: true, ...aviso });
}
const normal = (codigo) => streaks.delete(codigo);

module.exports = { avisar, raro, normal, rememberDialog };
