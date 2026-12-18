/**
 * Navegación de AulaNet: login → menú "Registro Académico" → pantalla de matrícula.
 * Si el módulo está cerrado ("Este módulo no está habilitado en este horario"), espera en la
 * misma sesión y vuelve a hacer clic en el menú hasta que abra.
 */
const { normalizeText } = require("./scheduleLogic");
const { avisar, raro, normal } = require("../utility/alerta");

const PERIOD = process.env.UMB_PERIODO || "2027-271";
const MENU_LINK = 'a[href*="registro_academico.php"]';
const ENTER_LINK = 'a[href*="matricula_umb/direcciona.php"]';
const ENROLL_TABLE = "#asignaturas_seleccionadas #Layer3";
const STATE_TIMEOUT_MS = Number(process.env.UMB_TIMEOUT_MS) || 60_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const frameByName = (page, name) => page.frames().find((f) => f.name() === name) || null;

class SessionLost extends Error {}
class LoginRejected extends Error {}

let aperturaAvisada = false;

/** ¿Algún frame muestra el formulario de login? */
async function isAtLogin(page) {
  for (const frame of page.frames()) {
    const at = await frame.evaluate(() => !!document.querySelector('#clave, input[name="clave"]')).catch(() => false);
    if (at) return true;
  }
  return false;
}

/**
 * Espera entre intentos mientras el registro está cerrado: 60 s, o 15 s cerca de las horas en
 * punto y medias horas (de 2 min antes a 5 min después), que es cuando suele abrir.
 */
function closedPollDelay(now = new Date()) {
  if (process.env.UMB_ESPERA_MS) return Number(process.env.UMB_ESPERA_MS);
  const m = now.getMinutes() % 30;
  return m >= 28 || m < 5 ? 15_000 : 60_000;
}

/** Deja seleccionado el período objetivo en la barra superior (por defecto ya viene el más reciente). */
async function ensurePeriod(page) {
  const top = frameByName(page, "topFrame");
  if (!top) return;
  const info = await top.evaluate((period) => {
    const sel = Array.from(document.querySelectorAll("select"))
      .find((s) => Array.from(s.options).some((o) => /^\d{4}-\d{3}$/.test(o.text.trim())));
    if (!sel) return null;
    const current = sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text.trim() : "";
    const wanted = Array.from(sel.options).findIndex((o) => o.text.trim() === period);
    if (current === period || wanted < 0) return { current, changed: false, available: wanted >= 0 };
    sel.selectedIndex = wanted;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return { current, changed: true, available: true };
  }, PERIOD).catch(() => null);
  if (!info) return;
  if (!info.available) throw new Error(`El período ${PERIOD} no está en AulaNet (actual: ${info.current})`);
  if (info.changed) {
    console.log(`  Período cambiado de ${info.current} a ${PERIOD}`);
    await sleep(3_000);
  }
}

/** Hace clic en "Registro Académico" y dice qué mostró: { state: "open"|"closed"|"enrolling"|"unknown", text }. */
async function openRegistro(page) {
  const left = frameByName(page, "leftFrame");
  if (!left) {
    if (await isAtLogin(page)) throw new SessionLost("Sesión caída: la página volvió al login");
    throw new Error("No se encontró el menú lateral (leftFrame)");
  }
  await left.waitForSelector(MENU_LINK, { timeout: STATE_TIMEOUT_MS });
  // Marca la página actual para no confundir el contenido viejo con la respuesta nueva.
  const main = frameByName(page, "mainFrame");
  if (main) await main.evaluate(() => { window.__vieja = true; }).catch(() => {});
  await left.evaluate((s) => document.querySelector(s).click(), MENU_LINK);

  const deadline = Date.now() + STATE_TIMEOUT_MS;
  let text = "";
  while (Date.now() < deadline) {
    await sleep(300);
    const frame = frameByName(page, "mainFrame");
    const r = frame && await frame.evaluate((enter, table) => ({
      old: !!window.__vieja,
      ready: document.readyState !== "loading",
      enter: !!document.querySelector(enter),
      table: !!document.querySelector(table),
      text: ((document.body && document.body.innerText) || "").replace(/\s+/g, " ").trim().slice(0, 300),
    }), ENTER_LINK, ENROLL_TABLE).catch(() => null);
    if (!r || r.old || !r.ready) continue;
    text = r.text;
    if (r.table) return { state: "enrolling", text };
    if (r.enter) return { state: "open", text };
    if (/NO ESTA HABILITAD/.test(normalizeText(text))) return { state: "closed", text };
    if (await isAtLogin(page)) throw new SessionLost("Sesión caída: la página volvió al login");
  }
  if (await isAtLogin(page)) throw new SessionLost("Sesión caída: la página volvió al login");
  if (text) return { state: "unknown", text };
  throw new Error("Registro Académico no respondió");
}

/** El registro sigue cerrado a una hora en la que ya debería estar abierto. */
async function warnIfStillClosed(page, text) {
  if (aperturaAvisada) return; // ya abrió: que vuelva a cerrar es normal
  const hour = new Date().getHours();
  const [today] = new Date().toLocaleDateString("sv").split(" ");
  if (hour < 9 || hour >= 22 || warnIfStillClosed.day === today) return;
  warnIfStillClosed.day = today;
  await avisar({
    codigo: "sigue-cerrado", sirena: true, page,
    titulo: "Ya pasaron las 9:00 a. m. y el registro sigue cerrado",
    detalle: `AulaNet dice: "${text}"`,
  });
}

/**
 * Llega hasta la tabla de inscripción; si está cerrado, espera a que abra.
 * @param {{ onWaiting?: (info:{tries:number,text:string,delayMs:number}) => void }} [options]
 */
async function enterMatricula(page, options = {}) {
  let lastText = null;
  let failures = 0;
  let entries = 0;
  // Tras el login, AulaNet fija el periodo y recarga menú y panel ~1-2 s después: un clic antes se pierde.
  await sleep(process.env.UMB_TIMEOUT_MS ? 300 : 4_000);
  for (let tries = 1; ; tries++) {
    let result;
    try {
      await ensurePeriod(page);
      result = await openRegistro(page);
      failures = 0;
    } catch (error) {
      if (error instanceof SessionLost || ++failures >= 3) throw error;
      console.error(`  No respondió (${error.message}). Reintento…`);
      await page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
      await sleep(3_000);
      continue;
    }

    if (result.state === "unknown") {
      const payment = /LEGALIZ|PAGO|FINANCIER|CARTERA|MORA|DEUDA/.test(normalizeText(result.text));
      await raro("mensaje-desconocido", 2, {
        titulo: payment ? "AulaNet muestra un mensaje sobre tu pago o legalización" : "Registro Académico muestra algo que no conozco",
        detalle: `"${result.text}"`,
        page,
      });
    } else normal("mensaje-desconocido");

    if (result.state === "open" || result.state === "enrolling") {
      if (lastText !== null) console.log(`\n🔓 ¡Abrió el registro académico! (intento ${tries})`);
      if (result.state === "open") {
        const main = frameByName(page, "mainFrame");
        await main.evaluate((s) => document.querySelector(s).click(), ENTER_LINK);
      }
      const deadline = Date.now() + Math.min(STATE_TIMEOUT_MS, 20_000);
      while (Date.now() < deadline) {
        const main = frameByName(page, "mainFrame");
        if (main && await main.$(ENROLL_TABLE).catch(() => null)) {
          if (!aperturaAvisada) {
            aperturaAvisada = true; // una sola vez por arranque
            await avisar({ codigo: "abrio", titulo: "Abrió el registro académico", page });
          }
          return;
        }
        await sleep(300);
      }
      if (++entries < 3) {
        const main = frameByName(page, "mainFrame");
        console.log(`  La inscripción no cargó (panel en ${main ? main.url().split("?")[0] : "?"}). Vuelvo a entrar…`);
        continue;
      }
      throw new Error("La pantalla de inscripción no tiene la tabla esperada (¿cambió la interfaz?)");
    }

    const delayMs = closedPollDelay();
    if (result.text !== lastText || tries % 10 === 0) {
      console.log(`⏳ ${result.state === "closed" ? "Registro cerrado" : "Sin acceso al registro"} (intento ${tries}): "${result.text}". Reviso cada ${delayMs / 1000}s…`);
    }
    lastText = result.text;
    if (result.state === "closed") await warnIfStillClosed(page, result.text);
    if (options.onWaiting) options.onWaiting({ tries, text: result.text, delayMs });
    await sleep(delayMs);
  }
}

module.exports = { enterMatricula, isAtLogin, closedPollDelay, frameByName, SessionLost, LoginRejected, sleep };
