// Materias objetivo y preferencias de grupo (ver CLAUDE.md).
// tiers: preferencias en orden (0 = la mejor). Campos de un tier:
//   night: true          → el grupo debe ser nocturno (empieza por C)
//   day/hour             → el grupo debe tener clase ese día empezando a esa hora (24 h)
//   explore: true        → si el horario del grupo aún es desconocido, vale la pena probarlo
// acceptAnyToEnroll: true → para INSCRIBIR sirve cualquier grupo con cupo (luego se migra).
const TARGET_SUBJECTS = [
  {
    key: "OL",
    name: "OPTIMIZACION LINEAL",
    code: "0VOL62-062", // el de 2026-2; solo es una pista, manda el nombre
    // Optimización Lineal · Optimiz. Lineal · Opt. Lineal · Programación Lineal
    namePattern: /\b(OPT(IMIZ(ACION)?)?|PROGRAMACION)\b\.?\s*(DE\s+)?LINEAL/,
    acceptAnyToEnroll: true, // prioridad: asegurar la materia aunque sea en un A
    tiers: [
      { label: "C del miércoles 18:00", night: true, day: "MIERCOLES", hour: 18, explore: true },
      { label: "otro C (nocturno)", night: true },
    ],
    slotHints: {}, // C1/C2 comparten salón A410 a las 18:00 → son días distintos; se descubre cuál es miércoles
  },
  {
    key: "DSS",
    name: "DESARROLLO DE SOFTWARE SEGURO",
    code: null, // desconocido: se detecta por nombre
    // Desarrollo de Software Seguro · Desarrollo Soft Seg. · Desarrollo Seguro de Software · Software Seguro
    namePattern: /\bSOFT(WARE)?\b\.?\s*SEG(URO|\b)|\bDES(ARROLLO)?\b\.?\s+SEG(URO)?\b\.?\s+(DE\s+)?SOFT/,
    acceptAnyToEnroll: false, // solo miércoles 16:00 o un nocturno
    tiers: [
      { label: "miércoles 16:00", day: "MIERCOLES", hour: 16 },
      { label: "nocturno (C)", night: true },
    ],
    // Pistas 2026-2 (tablero de parciales + fuente de Harold). Se reemplazan por lo que se verifique.
    slotHints: {
      A2: [{ day: "MIERCOLES", hour: 16 }, { day: "MIERCOLES", hour: 17 }],
      C1: [{ day: "VIERNES", hour: 18 }, { day: "VIERNES", hour: 19 }],
      C2: [{ day: "VIERNES", hour: 18 }, { day: "VIERNES", hour: 19 }],
    },
  },
];

module.exports = TARGET_SUBJECTS;
