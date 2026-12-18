/**
 * Lógica pura (sin Puppeteer) para decidir en qué grupo inscribir/migrar cada materia
 * según día y hora. Se separa para poder probarla sin AulaNet (ver test/scheduleLogic.test.js).
 *
 * Conceptos:
 *  - slot  = { day: "MIERCOLES", hour: 16 }   (hora de inicio de cada bloque de 1 hora)
 *  - slots de un grupo = lista de slots (una clase de 16:00 a 18:00 → [16, 17])
 *  - tiers = preferencias de una materia, de mejor (0) a peor. Rango = índice del tier.
 */

const DAYS = ["LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO"];

/** Mayúsculas y sin tildes: "Miércoles" → "MIERCOLES". */
function normalizeText(text) {
  return (text || "")
    // Primero el texto mal codificado (latin1 leído como UTF-8): "MiÃ©rcoles" → "Miercoles"
    .replace(/Ã¡/g, "a").replace(/Ã©/g, "e").replace(/Ã­/g, "i").replace(/Ã³/g, "o").replace(/Ãº/g, "u")
    .replace(/Ã±/g, "n").replace(/Ã\u0081/g, "A").replace(/Ã‰/g, "E").replace(/Ã\u008d/g, "I").replace(/Ã“/g, "O").replace(/Ãš/g, "U")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

/** ¿El nombre (de una fila o celda de AulaNet) corresponde a la materia? El código no importa. */
function matchesSubject(subject, name) {
  return subject.namePattern.test(normalizeText(name));
}

/**
 * Filas de AulaNet que corresponden a la materia, por nombre. El código conocido solo sirve
 * para ordenar (primero el que coincide) o como respaldo si ningún nombre coincide.
 * @param {{code:string,name:string}[]} rows
 */
function findSubjectRows(subject, rows) {
  const byName = rows.filter((r) => matchesSubject(subject, r.name));
  if (byName.length === 0) return rows.filter((r) => subject.code && r.code === subject.code);
  return byName.sort((a, b) => (b.code === subject.code) - (a.code === subject.code));
}

/** Devuelve el día normalizado contenido en un texto ("Miércoles" → "MIERCOLES") o null. */
function parseDay(text) {
  const t = normalizeText(text);
  return DAYS.find((d) => t.includes(d)) || null;
}

/**
 * Hora de inicio (0-23) de un texto: "06 pm - 07 pm" → 18, "18:00 - 20:00" → 18,
 * "4:00 PM" → 16, "12 pm" → 12, "12 am" → 0. Devuelve null si no encuentra hora.
 */
function parseStartHour(text) {
  const t = normalizeText(text).replace(/\./g, "");
  const m = t.match(/(\d{1,2})(?::(\d{2}))?[\s:]*(AM|PM|A M|P M)?/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const ampm = (m[3] || "").replace(/\s/g, "");
  if (ampm === "PM" && h < 12) h += 12;
  if (ampm === "AM" && h === 12) h = 0;
  return h >= 0 && h <= 23 ? h : null;
}

/** "nocturno" = grupo que empieza por C (convención de la UMB: C# nocturno, A# diurno). */
function isNight(group) {
  return /^C/i.test(group || "");
}

function slotKey(s) {
  return `${s.day}@${s.hour}`;
}

function slotsToText(slots) {
  if (!slots || slots.length === 0) return "horario desconocido";
  const byDay = new Map();
  for (const s of slots) {
    if (!byDay.has(s.day)) byDay.set(s.day, []);
    byDay.get(s.day).push(s.hour);
  }
  return Array.from(byDay.entries())
    .map(([day, hours]) => {
      hours.sort((a, b) => a - b);
      return `${day} ${hours[0]}:00-${hours[hours.length - 1] + 1}:00`;
    })
    .join(", ");
}

/** ¿Alguno de los slots cae en `day` y empieza exactamente a `hour`? */
function hasSlotStartingAt(slots, day, hour) {
  return (slots || []).some((s) => s.day === day && s.hour === hour);
}

function slotsOverlap(a, b) {
  if (!a || !b || a.length === 0 || b.length === 0) return false;
  const keys = new Set(a.map(slotKey));
  return b.some((s) => keys.has(slotKey(s)));
}

/**
 * Convierte la grilla "Horario de clases" de AulaNet en slots por materia.
 * @param {string[][]} rows  Filas de texto. La primera con días (Lunes..Domingo) es el encabezado.
 *                           Cada fila siguiente: [ "06 pm - 07 pm", celdaLunes, celdaMartes, ... ].
 *                           Una celda trae "NOMBRE MATERIA" + aula pegada (p. ej. "METODOS NUMERICOSA411") o "--".
 * @param {{ key:string, namePattern:RegExp }[]} subjects
 * @returns {Object<string, {day:string,hour:number}[]>}  key de materia → slots
 */
function parseScheduleGrid(rows, subjects) {
  const result = {};
  for (const s of subjects) result[s.key] = [];
  const headerIdx = rows.findIndex((r) => r.filter((c) => parseDay(c)).length >= 5);
  if (headerIdx < 0) return result;
  const header = rows[headerIdx];
  const dayByCol = header.map((c) => parseDay(c));

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length < 2) continue;
    if (row.filter((c) => parseDay(c)).length >= 5) break; // otra grilla repetida
    const hour = parseStartHour(row[0]);
    if (hour === null) continue;
    for (let col = 1; col < row.length; col++) {
      const day = dayByCol[col];
      if (!day) continue;
      const cell = normalizeText(row[col]);
      if (!cell || cell === "--") continue;
      for (const s of subjects) {
        if (s.namePattern.test(cell) && !result[s.key].some((x) => x.day === day && x.hour === hour)) {
          result[s.key].push({ day, hour });
        }
      }
    }
  }
  return result;
}

/**
 * Rango de un grupo para una materia (0 = el mejor; menor es mejor).
 *  - Cumple el tier i con horario conocido           → i
 *  - Podría cumplir el tier i pero su horario es desconocido y el tier
 *    permite explorar (`explore: true`)              → i + 0.5
 *  - No cumple ningún tier                            → tiers.length (solo sirve para "inscribir algo")
 * @param {{tiers: object[]}} subject
 * @param {string} group
 * @param {{day:string,hour:number}[]|null} slots   null = horario desconocido
 */
function rankGroup(subject, group, slots) {
  const known = Array.isArray(slots) && slots.length > 0;
  for (let i = 0; i < subject.tiers.length; i++) {
    const tier = subject.tiers[i];
    if (tier.night && !isNight(group)) continue;
    if (tier.day) {
      if (known) {
        if (hasSlotStartingAt(slots, tier.day, tier.hour)) return i;
        continue;
      }
      if (tier.explore) return i + 0.5;
      continue;
    }
    return i;
  }
  return subject.tiers.length;
}

function tierLabel(subject, rank) {
  if (rank === null || rank === undefined) return "sin inscribir";
  const i = Math.floor(rank);
  if (i >= subject.tiers.length) return "fuera de preferencias (solo asegura la materia)";
  const label = subject.tiers[i].label;
  return rank % 1 === 0 ? label : `${label}? (horario por verificar)`;
}

/**
 * Elige el mejor grupo del modal.
 * @param {object} subject
 * @param {{group:string,cupo:number,opt:number}[]} groups  grupos del modal
 * @param {(group:string)=>({day:string,hour:number}[]|null)} slotsOf  horario conocido de cada grupo
 * @param {{ currentGroup?:string|null, currentRank?:number|null, busySlots?:{day:string,hour:number}[] }} ctx
 *   - currentGroup/currentRank: si ya está inscrita (modo EDITAR): solo se acepta un grupo estrictamente mejor.
 *   - busySlots: horario ya ocupado por las OTRAS materias objetivo (evita cruces).
 * @returns {{ group:object, rank:number }|null}
 */
function chooseGroup(subject, groups, slotsOf, ctx = {}) {
  const editing = !!ctx.currentGroup;
  const candidates = groups
    .filter((g) => g.cupo > 0)
    .filter((g) => !editing || g.group !== ctx.currentGroup)
    .map((g) => ({ group: g, slots: slotsOf(g.group), rank: rankGroup(subject, g.group, slotsOf(g.group)) }))
    .filter((c) => !slotsOverlap(c.slots, ctx.busySlots))
    .filter((c) => {
      if (editing) return c.rank < ctx.currentRank;
      // Inscribiendo: si la materia acepta "cualquier cupo", todo sirve; si no, solo los tiers.
      return subject.acceptAnyToEnroll || c.rank < subject.tiers.length;
    })
    .sort((a, b) => a.rank - b.rank || b.group.cupo - a.group.cupo);
  return candidates.length > 0 ? { group: candidates[0].group, rank: candidates[0].rank } : null;
}

module.exports = {
  DAYS,
  normalizeText,
  matchesSubject,
  findSubjectRows,
  parseDay,
  parseStartHour,
  isNight,
  slotsToText,
  hasSlotStartingAt,
  slotsOverlap,
  parseScheduleGrid,
  rankGroup,
  tierLabel,
  chooseGroup,
};
