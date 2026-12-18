const fs = require("fs");
const path = require("path");
const { exec } = require("child_process");
const saveFile = require("../utility/saveFile");
const L = require("./scheduleLogic");
const { avisar, raro, normal } = require("../utility/alerta");
const TARGET_SUBJECTS = require("./targets");
const { enterMatricula, isAtLogin: isBackAtLogin } = require("./navigation");

/**
 * Módulo 5 — Inscripción automática 2027-1 por DÍA y HORA (ver CLAUDE.md).
 *
 * Cada ciclo, para cada materia objetivo:
 *   - Si NO está inscrita: abre su modal y la inscribe en el mejor grupo con cupo según sus
 *     `tiers` (o en cualquier cupo si `acceptAnyToEnroll`).
 *   - Si YA está inscrita pero no en su mejor opción: abre el lápiz (EDITAR) y la migra solo a un
 *     grupo ESTRICTAMENTE mejor que el actual; si no hay, Cancelar.
 * El día/hora de cada grupo se aprende de:
 *   1. la grilla "Horario de clases" de AulaNet (fiable: lo que quedó inscrito),
 *   2. el panel Aula/Día/Hora del modal (best effort; `PROBE_MODAL_SCHEDULE`),
 *   3. pistas manuales `slotHints` (dato de 2026-2; se sobrescriben con lo aprendido).
 * Lo aprendido se guarda en files/horarios_aprendidos.json.
 * El bucle solo termina cuando TODAS las materias están en su tier 0 (Plan A).
 */

// ── Configuración ────────────────────────────────────────────────────────────
// Leer el panel Aula/Día/Hora del modal seleccionando cada grupo (sin aceptar). Si da problemas
// en el sitio real, poner en false: el bot seguirá aprendiendo de la grilla de horario.
const PROBE_MODAL_SCHEDULE = true;
const KNOWLEDGE_FILE = path.join(__dirname, "..", "files", "horarios_aprendidos.json");

const RETRY_INTERVAL_MS = Number(process.env.UMB_ESPERA_MS) || 45_000; // espera entre ciclos cuando faltan cupos
const MODAL_TIMEOUT_MS = Number(process.env.UMB_TIMEOUT_MS) || 60_000;  // espera máxima a que abra el modal de grupos
const STEP_PAUSE_MS = 2_000;      // pausa corta entre acciones (sitio viejo con frames)

// Si abrió el registro y pasado este plazo falta alguna materia (por ejemplo, sin cupo): sirena, una vez.
const ENROLL_DEADLINE_MS = Number(process.env.UMB_PLAZO_MS) || 10 * 60_000;
let openedAt = null;
let deadlineWarned = false;

const PENDING_TABLE = "#asignaturas #Layer1";
const SELECTED_TABLE = "#asignaturas_seleccionadas #Layer3";

// ── Utilidades básicas ───────────────────────────────────────────────────────
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function getMainFrame(page) {
  const frame = page.frames().find((f) => f.name() === "mainFrame");
  if (!frame) throw new Error("No se encontró el frame 'mainFrame'");
  return frame;
}

function normalize(text) {
  return (text || "").replace(/\s+/g, " ").trim().toUpperCase();
}

/** Reproduce un sonido `times` veces (afplay en macOS; campana de terminal como respaldo). */
async function playAlertSound(times) {
  if (process.env.UMB_SIN_MONITOR) return;
  for (let i = 0; i < times; i++) {
    await new Promise((resolve) => {
      exec("afplay /System/Library/Sounds/Glass.aiff", (error) => {
        if (error) process.stdout.write("\x07"); // campana de terminal
        resolve();
      });
    });
    await sleep(400);
  }
}

// ── Lectura de tablas ────────────────────────────────────────────────────────

/**
 * Materias ya inscritas (tabla de abajo): [{ code, group, rowIndex }].
 * Columnas: Sem | Grupo | Código | Asignatura | Estado | Ofrecida | Créd | Acción.
 */
async function getEnrolledSubjects(frame) {
  await frame.waitForSelector(SELECTED_TABLE, { timeout: MODAL_TIMEOUT_MS });
  return frame.$$eval(`${SELECTED_TABLE} tr`, (rows) =>
    rows
      .map((row, rowIndex) => {
        const cells = Array.from(row.querySelectorAll("td")).map((td) =>
          (td.innerText || "").replace(/\s+/g, " ").trim()
        );
        if (cells.length < 4) return null;
        return { sem: cells[0], group: cells[1], code: cells[2], name: cells[3], rowIndex };
      })
      .filter((r) => r && r.code && /\w+-\w+/.test(r.code))
  );
}

/**
 * Busca la fila de una materia en la tabla de arriba (pendientes) por código.
 * Devuelve { found, yellow, hasCheckbox } e información para depurar.
 */
async function findPendingSubject(frame, code) {
  await frame.waitForSelector(PENDING_TABLE, { timeout: MODAL_TIMEOUT_MS });
  return frame.evaluate(
    ({ tableSelector, code }) => {
      const rows = Array.from(document.querySelectorAll(`${tableSelector} tr`));
      for (const row of rows) {
        const cells = Array.from(row.querySelectorAll("td")).map((td) =>
          (td.innerText || "").replace(/\s+/g, " ").trim()
        );
        if (!cells.some((c) => c === code)) continue;
        // Amarillo REAL solamente (#FFFF00 / yellow). Ojo: el blanco #FFFFFF también
        // contiene "ffff", por eso no se puede buscar "ffff" a secas.
        const colorSources = [
          row.getAttribute("bgcolor"),
          row.style.backgroundColor,
          ...Array.from(row.querySelectorAll("td")).map((td) => td.getAttribute("bgcolor")),
          ...Array.from(row.querySelectorAll("td")).map((td) => td.style.backgroundColor),
        ];
        const bg = colorSources.filter(Boolean).join(" ").toLowerCase();
        const yellowBg = bg.includes("yellow")
          || bg.includes("#ffff00") || bg.includes("#ff0")
          || bg.includes("255, 255, 0");
        const checkbox = row.querySelector('input[type="checkbox"]');
        return {
          found: true,
          yellow: yellowBg || (checkbox ? checkbox.checked : false),
          hasCheckbox: !!checkbox,
          cells,
        };
      }
      return { found: false };
    },
    { tableSelector: PENDING_TABLE, code }
  );
}

/** Hace clic en el checkbox de la fila de la materia (abre el modal de grupos). */
async function clickPendingSubject(frame, code) {
  const clicked = await frame.evaluate(
    ({ tableSelector, code }) => {
      const rows = Array.from(document.querySelectorAll(`${tableSelector} tr`));
      for (const row of rows) {
        const cells = Array.from(row.querySelectorAll("td")).map((td) =>
          (td.innerText || "").replace(/\s+/g, " ").trim()
        );
        if (!cells.some((c) => c === code)) continue;
        const checkbox = row.querySelector('input[type="checkbox"]');
        if (checkbox) {
          checkbox.click();
          return true;
        }
        row.click();
        return true;
      }
      return false;
    },
    { tableSelector: PENDING_TABLE, code }
  );
  if (!clicked) throw new Error(`No pude hacer clic en la materia ${code}`);
}

// ── Modal de grupos/horarios ─────────────────────────────────────────────────

/**
 * Espera a que el modal de grupos esté visible (aparecen radios) y devuelve el frame
 * donde vive el modal (normalmente el mainFrame, pero se buscan todos por si acaso).
 */
async function waitForGroupModal(page, subject) {
  const deadline = Date.now() + MODAL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      try {
        const hasVisibleRadios = await frame.evaluate(() => {
          const radios = Array.from(document.querySelectorAll('input[type="radio"]'));
          return radios.some((r) => {
            const rect = r.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && getComputedStyle(r).visibility !== "hidden";
          });
        });
        if (hasVisibleRadios) return frame;
      } catch {
        // frame navegando o destruido: ignorar
      }
    }
    if (await modalWithoutGroups(page, subject)) return null;
    await sleep(500);
  }
  return null;
}

/**
 * AulaNet abre la ventana pero sin grupos ("No se han encontrado datos relacionados con la
 * materia X"). Solo cuenta si es la materia pedida y ya terminó de cargar.
 */
async function modalWithoutGroups(page, subject) {
  for (const frame of page.frames()) {
    const title = await frame.evaluate(() => {
      const visible = (el) => el && getComputedStyle(el).visibility !== "hidden" && el.getBoundingClientRect().height > 0;
      const modal = document.querySelector("#ampliainf");
      if (!visible(modal) || visible(document.querySelector("#cargando"))) return null;
      if (!/No se han encontrado datos/i.test(modal.innerText || "")) return null;
      return (document.querySelector("#titmatgrupo") || {}).innerText || "";
    }).catch(() => null);
    if (title && L.matchesSubject(subject, title)) return frame;
  }
  return null;
}

/**
 * Lee los grupos del modal: [{ index, group, cupo }].
 * Cada fila del modal es: radio | Carrera | Grupo | Cupo.
 */
async function readModalGroups(modalFrame) {
  return modalFrame.evaluate(() => {
    const radios = Array.from(document.querySelectorAll('input[type="radio"]')).filter((r) => {
      const rect = r.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(r).visibility !== "hidden";
    });
    return radios
      .map((radio, index) => {
        const row = radio.closest("tr");
        if (!row) return null;
        // Nº de opción del sitio: radio id="gruposopc_N" (o tr id="tdgruposopc_N").
        // Ese N es el que espera la función nativa selecciona_grupo(N).
        const m = (radio.id || "").match(/gruposopc_(\d+)/)
          || (row.id || "").match(/tdgruposopc_(\d+)/);
        const opt = m ? parseInt(m[1], 10) : null;
        const cells = Array.from(row.querySelectorAll("td")).map((td) =>
          (td.innerText || "").replace(/\s+/g, " ").trim()
        );
        // Última celda numérica = cupo; la anterior = grupo (A1, C1, ...)
        let cupo = null;
        let group = null;
        for (let i = cells.length - 1; i >= 0; i--) {
          if (cupo === null && /^\d+$/.test(cells[i])) {
            cupo = parseInt(cells[i], 10);
          } else if (cupo !== null && /^[A-Z]\d+$/i.test(cells[i])) {
            group = cells[i].toUpperCase();
            break;
          }
        }
        return group === null || cupo === null ? null : { index, opt, group, cupo };
      })
      .filter((g) => g !== null);
  });
}

/**
 * Selecciona un grupo del modal. Debe disparar la función nativa `selecciona_grupo(N)`
 * (está en el onclick de la FILA, no del radio) — solo así se habilita el botón de confirmar.
 * Marcar el radio a secas NO habilita el botón. Devuelve si el botón quedó habilitado.
 */
async function selectModalGroup(modalFrame, group) {
  const first = await modalFrame.evaluate((opt) => {
    const radio = document.getElementById(`gruposopc_${opt}`);
    const row = document.getElementById(`tdgruposopc_${opt}`);
    if (radio) radio.checked = true;
    if (typeof selecciona_grupo === "function") {
      selecciona_grupo(opt);
    } else if (row && typeof row.onclick === "function") {
      row.onclick();
    } else if (radio) {
      radio.click();
    }
    const accept = document.getElementById("aceptagrupo");
    return { selected: !!(radio || row), acceptEnabled: accept ? !accept.disabled : false };
  }, group.opt);
  // AulaNet deshabilita "Aceptar" y pide el horario por AJAX (#Layer6); lo habilita al terminar.
  const ready = await modalFrame.waitForFunction(() => {
    const accept = document.getElementById("aceptagrupo");
    const panel = document.getElementById("Layer6");
    return accept && !accept.disabled && !(panel && /Cargando Datos/i.test(panel.innerText || ""));
  }, { timeout: Math.min(MODAL_TIMEOUT_MS, 20_000), polling: 100 }).then(() => true, () => false);
  return { ...first, acceptEnabled: ready };
}

/**
 * Clic en un botón del modal de grupos.
 *  - Confirmar → id fijo `#aceptagrupo` (onclick guardar_datos). OJO: su texto cambia
 *    ("Aceptar" al inscribir, "Editar" al modificar), por eso se ubica por id, no por texto.
 *    Además arranca deshabilitado hasta seleccionar un grupo.
 *  - Cancelar  → id fijo `#cancelagrupo`.
 */
async function clickModalButton(modalFrame, label) {
  const wantAccept = /acept|editar|guardar/i.test(label);
  const result = await modalFrame.evaluate((wantAccept) => {
    if (wantAccept) {
      const btn = document.getElementById("aceptagrupo");
      if (btn) {
        if (btn.disabled) return { ok: false, reason: "boton confirmar deshabilitado (grupo no seleccionado)" };
        btn.click();
        return { ok: true, used: "#aceptagrupo", value: btn.value };
      }
    } else {
      const btn = document.getElementById("cancelagrupo");
      if (btn) { btn.click(); return { ok: true, used: "#cancelagrupo" }; }
    }
    // Respaldo: por texto (incluye "Editar"/"Guardar" como sinónimos de confirmar).
    const words = wantAccept ? ["aceptar", "editar", "guardar"] : ["cancelar"];
    const matches = (el) => {
      const t = ((el.innerText || "") + " " + (el.value || "")).toLowerCase();
      return words.some((w) => t.includes(w));
    };
    const cand = Array.from(
      document.querySelectorAll('button, input[type="button"], input[type="submit"], a')
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && matches(el) && !el.disabled;
    });
    if (cand.length > 0) { cand[0].click(); return { ok: true, used: "texto" }; }
    return { ok: false, reason: "no encontrado" };
  }, wantAccept);
  if (!result.ok) throw new Error(`No pude clicar "${label}" en el modal: ${result.reason}`);
  return result;
}

/** Guarda el HTML del frame para depurar cuando algo no coincide con lo esperado. */
async function dumpDebugHtml(frame, fileName) {
  try {
    const content = await frame.content();
    saveFile(fileName, content);
    console.log(`  [debug] HTML guardado en files/${fileName}`);
  } catch {
    /* sin drama: es solo diagnóstico */
  }
}

// ── Horarios: conocimiento aprendido, panel del modal y grilla semanal ───────

/** Conocimiento persistente: { [subjectKey]: { [group]: slots[] } } */
function loadKnowledge() {
  try {
    return JSON.parse(fs.readFileSync(KNOWLEDGE_FILE, "utf8"));
  } catch {
    return {};
  }
}

function saveKnowledge(knowledge) {
  try {
    saveFile(path.basename(KNOWLEDGE_FILE), JSON.stringify(knowledge, null, 2));
  } catch {
    /* no romper el bucle por esto */
  }
}

/** Horario conocido de un grupo: aprendido > pista manual > null (desconocido). */
function slotsOf(knowledge, subject, group) {
  const learned = knowledge[subject.key] && knowledge[subject.key][group];
  if (learned && learned.length > 0) return learned;
  const hint = subject.slotHints && subject.slotHints[group];
  return hint && hint.length > 0 ? hint : null;
}

function learn(knowledge, subject, group, slots, source) {
  if (!group || !slots || slots.length === 0) return false;
  if (!knowledge[subject.key]) knowledge[subject.key] = {};
  const before = JSON.stringify(knowledge[subject.key][group] || []);
  knowledge[subject.key][group] = slots;
  const changed = before !== JSON.stringify(slots);
  if (changed) console.log(`  📚 Aprendido (${source}): ${subject.name} ${group} = ${L.slotsToText(slots)}`);
  return changed;
}

/**
 * Lee como texto la grilla "Horario de clases" del mainFrame (Lunes..Domingo × horas).
 * @returns {string[][]} filas de celdas (vacío si no está).
 */
async function readScheduleGridRows(frame) {
  return frame.evaluate(() => {
    const tables = Array.from(document.querySelectorAll("table"));
    const dayRe = /lunes|martes|mi.rcoles|jueves|viernes|s.bado|domingo/i;
    // La tabla más interna cuyo encabezado tenga al menos 5 días.
    const grid = tables
      .filter((t) => {
        const first = t.querySelector("tr");
        if (!first) return false;
        const cells = Array.from(first.querySelectorAll("td,th")).map((c) => c.innerText || "");
        return cells.filter((c) => dayRe.test(c)).length >= 5;
      })
      .sort((a, b) => a.querySelectorAll("table").length - b.querySelectorAll("table").length)[0];
    if (!grid) return [];
    return Array.from(grid.querySelectorAll("tr")).map((tr) =>
      Array.from(tr.querySelectorAll("td,th")).map((td) => (td.innerText || "").replace(/\s+/g, " ").trim())
    );
  });
}

/**
 * Best effort: en el modal, al seleccionar un grupo (selecciona_grupo) el sitio muestra un panel
 * "Aula | Día | Hora". Se selecciona cada grupo (SIN aceptar) y se leen las filas visibles que
 * tengan un día y una hora. Devuelve { [group]: slots[] } solo para los grupos que se pudieron leer.
 */
async function probeModalSchedules(modalFrame, groups) {
  const found = {};
  for (const g of groups) {
    try {
      await selectModalGroup(modalFrame, g);
      await sleep(800);
      const rows = await modalFrame.evaluate(() => {
        const dayRe = /^(lunes|martes|mi.rcoles|jueves|viernes|s.bado|domingo)$/i;
        const timeRe = /\d{1,2}(:\d{2})?\s*(am|pm|a\.\s*m\.|p\.\s*m\.)|\d{1,2}:\d{2}/i;
        return Array.from(document.querySelectorAll("tr"))
          .filter((tr) => {
            const r = tr.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) return false;
            const cells = Array.from(tr.children).map((td) => (td.innerText || "").trim());
            return cells.length <= 5 && cells.some((c) => dayRe.test(c)) && cells.some((c) => timeRe.test(c));
          })
          .map((tr) => Array.from(tr.children).map((td) => (td.innerText || "").replace(/\s+/g, " ").trim()));
      });
      const slots = [];
      for (const cells of rows) {
        const day = cells.map((c) => L.parseDay(c)).find(Boolean);
        const timeCell = cells.find((c) => /\d{1,2}(:\d{2})?\s*(am|pm)|\d{1,2}:\d{2}/i.test(c));
        if (!day || !timeCell) continue;
        // "6:00 PM - 8:00 PM" → bloques de 1 h desde la hora de inicio hasta la de fin.
        const [startTxt, endTxt] = timeCell.split(/\s*-\s*|\s+a\s+/i);
        // El panel escribe "6:00" sin AM/PM: en los grupos C es de noche; en los demás, 1 a 5 es de la tarde.
        const marked = /[ap]\.?\s*m/i.test(timeCell);
        const to24 = (h) => (marked || h === null || h >= 12 ? h
          : /^C/i.test(g.group) ? (h >= 4 ? h + 12 : h) : (h <= 5 ? h + 12 : h));
        const start = to24(L.parseStartHour(startTxt));
        const end = endTxt ? to24(L.parseStartHour(endTxt)) : null;
        if (process.env.UMB_VERBOSO !== "0") console.log(`    [panel] ${g.group}: ${cells.join(" | ")}`);
        if (start === null) continue;
        const last = end !== null && end > start ? end - 1 : start + 1;
        for (let h = start; h <= last; h++) slots.push({ day, hour: h });
      }
      if (slots.length > 0) found[g.group] = slots;
    } catch {
      /* un grupo que no se deja leer no detiene nada */
    }
  }
  return found;
}

/** Materias de la tabla de pendientes: [{ code, name }] (nombre = celda más larga que no es el código). */
async function listPendingSubjects(frame) {
  await frame.waitForSelector(PENDING_TABLE, { timeout: MODAL_TIMEOUT_MS });
  // La tabla llega después por AJAX ("Cargando Datos por favor espere..."): esperar a que tenga materias.
  await frame.waitForFunction(
    (sel) => {
      const box = document.querySelector(sel);
      return box && !/Cargando Datos/i.test(box.innerText) && box.querySelector('input[type="checkbox"]');
    },
    { timeout: MODAL_TIMEOUT_MS }, PENDING_TABLE
  ).catch(() => {});
  return frame.$$eval(`${PENDING_TABLE} tr`, (rows) =>
    rows
      .map((row) => {
        const cells = Array.from(row.querySelectorAll("td")).map((td) => (td.innerText || "").replace(/\s+/g, " ").trim());
        const code = cells.find((c) => /^[0-9A-Z]{4,}-\d{2,4}$/i.test(c) || (/^[0-9A-Z]{6,}$/i.test(c) && /\d/.test(c)));
        const name = cells.filter((c) => c !== code && /[A-Za-z]{3}/.test(c)).sort((a, b) => b.length - a.length)[0];
        return code && name ? { code, name } : null;
      })
      .filter(Boolean)
  );
}

/**
 * Con el modal abierto (inscribir o editar): aprende horarios, elige el mejor grupo con
 * `chooseGroup` y acepta; si no hay uno mejor, cancela sin tocar nada.
 * @returns {{ changed:boolean, group:string|null, rank:number|null, reason:string }}
 */
async function resolveGroupModalRanked(page, subject, knowledge, ctx) {
  const modalFrame = await waitForGroupModal(page, subject);
  const emptyFrame = modalFrame ? null : await modalWithoutGroups(page, subject);
  if (emptyFrame) {
    normal("modal-no-abre");
    // Hay que cerrarla: si queda abierta, la siguiente materia lee esta misma ventana.
    try { await clickModalButton(emptyFrame, "Cancelar"); } catch { /* sin botón: seguir */ }
    await sleep(STEP_PAUSE_MS);
    return { changed: false, group: null, rank: null, reason: "AulaNet todavía no ofrece grupos (0 ofertados)" };
  }
  if (!modalFrame) {
    await dumpDebugHtml(getMainFrame(page), `debug_sin_modal_${Date.now()}.html`);
    await raro("modal-no-abre", 3, { titulo: "No se abre la ventana de grupos", detalle: subject.name, page, sirena: !ctx.currentGroup });
    return { changed: false, group: null, rank: null, reason: "No se abrió el modal de grupos" };
  }
  normal("modal-no-abre");

  await sleep(1_000); // dar tiempo a que el modal termine de pintar los cupos
  let groups = await readModalGroups(modalFrame);
  for (const until = Date.now() + Math.min(MODAL_TIMEOUT_MS, 10_000); groups.length === 0 && Date.now() < until;) {
    await sleep(500); // la lista llega por AJAX
    groups = await readModalGroups(modalFrame);
  }
  if (groups.length === 0) {
    await dumpDebugHtml(modalFrame, `debug_modal_sin_grupos_${Date.now()}.html`);
    await raro("grupos-ilegibles", 3, { titulo: "La ventana de grupos cambió: no puedo leer grupos ni cupos", detalle: subject.name, page, sirena: !ctx.currentGroup });
  } else normal("grupos-ilegibles");

  if (PROBE_MODAL_SCHEDULE && groups.length > 0) {
    const probed = await probeModalSchedules(modalFrame, groups);
    let changed = false;
    for (const [group, slots] of Object.entries(probed)) changed = learn(knowledge, subject, group, slots, "modal") || changed;
    if (changed) saveKnowledge(knowledge);
  }

  const describe = (g) => {
    const s = slotsOf(knowledge, subject, g.group);
    const r = L.rankGroup(subject, g.group, s);
    return `${g.group}(cupo ${g.cupo}, ${s ? L.slotsToText(s) : "horario ?"}, rango ${r})`;
  };
  console.log(`  Grupos de ${subject.name}: ${groups.map(describe).join(" · ") || "ninguno legible"}`);

  const choice = L.chooseGroup(subject, groups, (g) => slotsOf(knowledge, subject, g), ctx);
  if (!choice) {
    try { await clickModalButton(modalFrame, "Cancelar"); } catch { /* sin botón: seguir */ }
    await sleep(STEP_PAUSE_MS);
    return {
      changed: false, group: null, rank: null,
      reason: ctx.currentGroup ? "No hay un grupo mejor con cupo" : "Sin cupo en los grupos permitidos",
    };
  }

  const chosen = choice.group;
  const sel = await selectModalGroup(modalFrame, chosen);
  await sleep(700); // dar tiempo a que selecciona_grupo habilite el botón de confirmar
  if (!sel.acceptEnabled) {
    await selectModalGroup(modalFrame, chosen);
    await sleep(700);
  }
  const clickInfo = await clickModalButton(modalFrame, "Aceptar");
  console.log(`  Confirmado grupo ${chosen.group} [${L.tierLabel(subject, choice.rank)}] (botón "${clickInfo.value || clickInfo.used}")`);
  // Los dialogs de confirmación del sitio se aceptan solos (page.on("dialog") en el flujo).
  await sleep(STEP_PAUSE_MS + 2_000);
  return { changed: true, group: chosen.group, rank: choice.rank, reason: "OK" };
}

// ── Navegación (recarga entre ciclos) ────────────────────────────────────────

/** Recarga y vuelve a la tabla de inscripción (si el módulo cerró, espera a que abra). */
async function renavigateToMatricula(page, onWaiting) {
  await page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  await sleep(STEP_PAUSE_MS);
  await enterMatricula(page, { onWaiting });
}

// ── Fases ────────────────────────────────────────────────────────────────────

/** Fila inscrita de una materia (por nombre; el código es respaldo). */
function findEnrolledRow(enrolled, subject) {
  return L.findSubjectRows(subject, enrolled)[0] || null;
}

/** Aprende de la grilla semanal el horario real del grupo en que quedó cada materia inscrita. */
async function learnFromGrid(page, knowledge) {
  const frame = getMainFrame(page);
  const enrolled = await getEnrolledSubjects(frame);
  const rows = await readScheduleGridRows(frame);
  const bySubject = L.parseScheduleGrid(rows, TARGET_SUBJECTS);
  let changed = false;
  for (const subject of TARGET_SUBJECTS) {
    const row = findEnrolledRow(enrolled, subject);
    if (row && bySubject[subject.key].length > 0) {
      changed = learn(knowledge, subject, row.group, bySubject[subject.key], "grilla de horario") || changed;
    }
  }
  if (changed) saveKnowledge(knowledge);
  return { enrolled, bySubject };
}

/** Horario ocupado por las OTRAS materias objetivo (para no inscribir con cruce). */
function busySlotsExcept(subject, enrolled, knowledge) {
  const busy = [];
  for (const other of TARGET_SUBJECTS) {
    if (other.key === subject.key) continue;
    const row = findEnrolledRow(enrolled, other);
    const s = row ? slotsOf(knowledge, other, row.group) : null;
    if (s) busy.push(...s);
  }
  return busy;
}

/**
 * Un paso por materia: inscribir si falta, o migrar (lápiz) a un grupo estrictamente mejor.
 * @returns {Promise<boolean>} true si cambió algo (inscripción o migración).
 */
async function processSubject(page, subject, knowledge) {
  const frame = getMainFrame(page);
  const enrolled = await getEnrolledSubjects(frame);
  const row = findEnrolledRow(enrolled, subject);
  const busySlots = busySlotsExcept(subject, enrolled, knowledge);

  if (!row) {
    const pending = await listPendingSubjects(frame);
    const candidates = L.findSubjectRows(subject, pending);
    if (candidates.length === 0) {
      const list = pending.map((p) => `${p.name} (${p.code})`).join(" · ") || "ninguna";
      console.log(`\n→ ${subject.name}: no aparece en las materias pendientes. Se reintenta luego.`);
      console.log(`  Pendientes que muestra AulaNet: ${list}`);
      await raro(`no-aparece-${subject.key}`, 3, {
        titulo: pending.length ? `${subject.name} no aparece en AulaNet` : "No puedo leer la tabla de materias pendientes",
        detalle: `Pendientes que veo: ${list}`, page,
      });
      return false;
    }
    normal(`no-aparece-${subject.key}`);
    for (const { code, name } of candidates) {
      console.log(`\n→ Intentando inscribir ${name} (${code})...`);
      const info = await findPendingSubject(frame, code);
      if (!info.found || info.yellow) {
        console.log(info.found ? "  Ya está marcada. Se omite." : "  La fila desapareció. Se reintenta luego.");
        await raro(`marcada-${subject.key}`, 3, { titulo: `${subject.name} está marcada pero no figura como inscrita`, detalle: code, page });
        continue;
      }
      await clickPendingSubject(frame, code);
      const result = await resolveGroupModalRanked(page, subject, knowledge, { busySlots });
      if (!result.changed) {
        console.log(`  ✖ No inscrita: ${result.reason}`);
        continue;
      }
      // No basta con aceptar: se confirma que quedó en la tabla de inscritas.
      const saved = findEnrolledRow(await getEnrolledSubjects(getMainFrame(page)), subject);
      console.log(saved
        ? `  ✅ Inscrita en ${saved.group} [${L.tierLabel(subject, result.rank)}]`
        : `  ⚠ Acepté ${result.group}, pero todavía no aparece como inscrita. Se verifica en el próximo ciclo.`);
      if (saved) {
        normal(`no-guarda-${subject.key}`);
        await avisar({ codigo: `inscrita-${subject.key}`, titulo: `${subject.name} quedó inscrita en ${saved.group}`, page });
      } else {
        await raro(`no-guarda-${subject.key}`, 2, { titulo: `AulaNet no guarda la inscripción de ${subject.name}`, detalle: `Acepté ${result.group} y no quedó inscrita`, page });
      }
      return !!saved;
    }
    return false;
  }

  const currentSlots = slotsOf(knowledge, subject, row.group);
  const currentRank = L.rankGroup(subject, row.group, currentSlots);
  if (currentRank === 0) {
    console.log(`✓ ${subject.name} ya está en su mejor opción: ${row.group} (${L.slotsToText(currentSlots)}).`);
    return false;
  }

  console.log(`\n→ ${subject.name} en ${row.group} [${L.tierLabel(subject, currentRank)}]. Buscando un grupo mejor...`);
  await listPendingSubjects(frame); // el lápiz no responde hasta que carga la tabla de arriba
  await clickEditEnrolledSubject(frame, row.code);
  const result = await resolveGroupModalRanked(page, subject, knowledge, {
    currentGroup: row.group,
    currentRank,
    busySlots,
  });
  console.log(result.changed
    ? `  ✅ Migrada ${row.group} → ${result.group} [${L.tierLabel(subject, result.rank)}]`
    : `  ✖ Sigue en ${row.group}: ${result.reason}`);
  return result.changed;
}

/** Estado actual de cada materia para el log y el dashboard. */
function buildSummary(enrolled, knowledge) {
  return TARGET_SUBJECTS.map((subject) => {
    const row = findEnrolledRow(enrolled, subject);
    const slots = row ? slotsOf(knowledge, subject, row.group) : null;
    const rank = row ? L.rankGroup(subject, row.group, slots) : null;
    const learned = !!(row && knowledge[subject.key] && knowledge[subject.key][row.group]);
    return {
      key: subject.key,
      code: (row && row.code) || subject.code || "?",
      name: subject.name,
      group: row ? row.group : null,
      enrolled: !!row,
      rank,
      tier: L.tierLabel(subject, rank),
      slot: slots ? L.slotsToText(slots) : null,
      slotVerified: learned,
      // Compatibilidad con el dashboard: "nocturna" = está en su mejor opción (✓ verde).
      nocturna: rank === 0,
      alertOnly: false,
      cAvailable: false,
      cGroup: null,
    };
  });
}

/**
 * Clic en el lápiz (EDITAR) de una materia inscrita, por código.
 *
 * ⚠️ La columna "Acción" tiene DOS celdas/enlaces separados, en este orden:
 *      lápiz → <a href="javascript:selecciona_materia(..,1)"><img src="edita.gif">   ← EDITAR
 *      X     → <a href="javascript:selecciona_materia(..,2)"><img src="elimina.gif"> ← ELIMINAR (¡NO tocar!)
 * El bug anterior usaba `td:last-child`, que es la celda de la X → borraba la materia.
 * Ahora se apunta explícitamente al enlace de `edita.gif` (4º parámetro = 1) y jamás a `elimina.gif`.
 */
async function clickEditEnrolledSubject(frame, code) {
  const result = await frame.evaluate(
    ({ tableSelector, code }) => {
      const rows = Array.from(document.querySelectorAll(`${tableSelector} tr`));
      for (const row of rows) {
        const cells = Array.from(row.querySelectorAll("td")).map((td) =>
          (td.innerText || "").replace(/\s+/g, " ").trim()
        );
        if (!cells.some((c) => c === code)) continue;

        const describe = (a) => {
          const img = a.querySelector("img");
          const src = ((img && img.getAttribute("src")) || "").toLowerCase();
          const href = (a.getAttribute("href") || "").toLowerCase();
          return { src, href };
        };
        const isDelete = (a) => {
          const { src, href } = describe(a);
          return src.includes("elimina") || /,\s*2\s*\)/.test(href);
        };
        const isEdit = (a) => {
          const { src, href } = describe(a);
          return (src.includes("edita") || /,\s*1\s*\)/.test(href)) && !isDelete(a);
        };

        const anchors = Array.from(row.querySelectorAll("a"));
        const editAnchor = anchors.find(isEdit);
        if (editAnchor) {
          editAnchor.click();
          return { ok: true };
        }
        // No se pudo identificar con certeza el lápiz: NO se hace clic para evitar
        // borrar la materia por accidente. Se reporta lo que había en la fila.
        return {
          ok: false,
          reason: "no-edit-anchor",
          anchors: anchors.map(describe),
        };
      }
      return { ok: false, reason: "row-not-found" };
    },
    { tableSelector: SELECTED_TABLE, code }
  );

  if (!result.ok) {
    if (result.anchors) {
      console.log(`  [debug] enlaces de la fila ${code}:`, JSON.stringify(result.anchors));
    }
    throw new Error(`No pude hacer clic seguro en el lápiz de ${code} (${result.reason})`);
  }
}

// ── Detección de sesión perdida (para que el supervisor reinicie desde 0) ─────

/** Error fatal: obliga al supervisor a cerrar Chrome y reiniciar desde 0. */
class FatalRestart extends Error {
  constructor(message) {
    super(message);
    this.name = "FatalRestart";
    this.fatal = true;
  }
}

// ── Orquestador ──────────────────────────────────────────────────────────────

/**
 * @param {import('puppeteer').Page} page
 * @param {{ onStatus?: (status: object) => void }} [options]
 *   onStatus: callback llamado en cada ciclo con el estado (para el dashboard/log).
 *
 * Lanza `FatalRestart` si detecta la sesión caída o demasiados fallos seguidos,
 * para que el supervisor (index.js) cierre el navegador y reinicie desde cero.
 * Termina SOLO cuando todas las materias están en su tier 0 (Plan A).
 */
async function enrollSubjectsModule(page, options = {}) {
  const onStatus = typeof options.onStatus === "function" ? options.onStatus : () => {};
  console.log("\n══════ Inscripción 2027-1 por día/hora (OL miércoles 18:00 · DSS miércoles 16:00) ══════");

  openedAt = openedAt || Date.now(); // se conserva entre reinicios
  const MAX_CONSECUTIVE_FAILURES = 3;
  const knowledge = loadKnowledge();
  let cycle = 1;
  let allEnrolledAlerted = false;
  let consecutiveFailures = 0;
  let lastSubjects = buildSummary([], knowledge);

  const emit = (extra) => {
    const status = {
      state: "running",
      cycle,
      subjects: lastSubjects,
      allEnrolled: lastSubjects.every((s) => s.enrolled),
      allNight: lastSubjects.every((s) => s.nocturna),
      done: false,
      lastError: null,
      ...extra,
    };
    try { onStatus(status); } catch { /* el estado nunca debe tumbar el bucle */ }
    return status;
  };

  for (;;) {
    console.log(`\n── Ciclo ${cycle} ──`);
    let cycleError = null;
    let improved = false;

    try {
      // Aprender primero de la grilla (lo inscrito) para decidir con datos reales.
      await learnFromGrid(page, knowledge);
      for (const subject of TARGET_SUBJECTS) {
        const changed = await processSubject(page, subject, knowledge);
        if (changed) {
          improved = true;
          await learnFromGrid(page, knowledge); // verificar de inmediato el horario del nuevo grupo
        }
      }
      const { enrolled } = await learnFromGrid(page, knowledge);
      const before = lastSubjects;
      lastSubjects = buildSummary(enrolled, knowledge);
      for (const [i, s] of lastSubjects.entries()) {
        if (before[i].enrolled && !s.enrolled) {
          await avisar({ codigo: `perdida-${s.key}`, titulo: `${s.name} dejó de figurar como inscrita`, sirena: true, page });
        }
      }
      consecutiveFailures = 0; // ciclo sano
    } catch (error) {
      cycleError = error;
      console.error("  Error en el ciclo:", error.message);
      try {
        await dumpDebugHtml(getMainFrame(page), `debug_ciclo_${cycle}_${Date.now()}.html`);
      } catch { /* diagnóstico opcional */ }

      if (await isBackAtLogin(page).catch(() => false)) {
        emit({ state: "session-lost", lastError: "Volvió al login" });
        throw new FatalRestart("Sesión caída: la página volvió al login");
      }
      consecutiveFailures++;
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        emit({ state: "session-lost", lastError: error.message });
        throw new FatalRestart(`${consecutiveFailures} fallos seguidos: ${error.message}`);
      }
    }

    // Avisos sonoros
    const allEnrolled = lastSubjects.every((s) => s.enrolled);
    const allOptimal = lastSubjects.every((s) => s.rank === 0);
    if (improved && !allOptimal) await playAlertSound(2); // mejoró algo (inscribió o migró)
    if (allEnrolled && !allEnrolledAlerted) {
      console.log("\n🎉 ¡Ambas materias quedaron inscritas! (el bot sigue buscando el Plan A)");
      await playAlertSound(5);
      allEnrolledAlerted = true;
    }

    // Estado del ciclo
    console.log("\n── Estado ──");
    for (const s of lastSubjects) {
      const where = s.group ? `${s.group} · ${s.slot || "horario ?"}${s.slotVerified ? " (verificado)" : s.slot ? " (pista)" : ""}` : "";
      const icon = !s.enrolled ? "✖" : s.rank === 0 ? "✅" : "◐";
      console.log(`  ${icon} ${s.name} (${s.code}): ${s.enrolled ? `${where} → ${s.tier}` : "sin inscribir"}`);
    }
    emit({ allEnrolled, allNight: allOptimal, lastError: cycleError ? cycleError.message : null });

    if (!allEnrolled && !deadlineWarned && Date.now() - openedAt > ENROLL_DEADLINE_MS) {
      deadlineWarned = true;
      const missing = lastSubjects.filter((s) => !s.enrolled).map((s) => s.name).join(" y ");
      await avisar({
        codigo: "sin-inscribir", sirena: true, page,
        titulo: `El registro ya abrió y todavía no quedas inscrito en ${missing}`,
        detalle: cycleError ? `Error: ${cycleError.message}` : "Puede ser falta de cupo: revisa el log. El bot sigue intentando.",
      });
    }

    if (allEnrolled && allOptimal && !cycleError) {
      console.log("\n✅ Plan A logrado: Optimización Lineal miércoles 18:00 + DSS miércoles 16:00.");
      await avisar({ codigo: "plan-a", titulo: "Plan A logrado: las dos materias quedaron el miércoles", page });
      await playAlertSound(5);
      emit({ state: "done", done: true, allEnrolled: true, allNight: true });
      break;
    }

    console.log(`Reintentando en ${RETRY_INTERVAL_MS / 1000}s (los cupos pueden liberarse)... (Ctrl+C para detener)`);
    await sleep(RETRY_INTERVAL_MS);
    try {
      await renavigateToMatricula(page, options.onWaiting);
    } catch (error) {
      console.error("  Error re-navegando, se reintenta en el próximo ciclo:", error.message);
      if (await isBackAtLogin(page).catch(() => false)) {
        emit({ state: "session-lost", lastError: "Login tras re-navegar" });
        throw new FatalRestart("Sesión caída al re-navegar");
      }
      consecutiveFailures++;
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        throw new FatalRestart(`No se pudo re-navegar (${consecutiveFailures} intentos)`);
      }
    }
    cycle++;
  }

  console.log("\nEl navegador queda ABIERTO para que verifiques. Cierra la ventana cuando termines.");
}

module.exports = enrollSubjectsModule;
