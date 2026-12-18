/**
 * Pruebas de la lógica de horarios (sin navegador). Ejecutar:  node test/scheduleLogic.test.js
 * Usa, si existe, un HTML real de AulaNet guardado en files/ para probar el parser de la grilla.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const L = require("../modules/scheduleLogic");

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✖ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

// Se prueba la configuración real, no una copia.
const [OL, DSS] = require("../modules/targets");
const WED18 = [{ day: "MIERCOLES", hour: 18 }, { day: "MIERCOLES", hour: 19 }];
const FRI18 = [{ day: "VIERNES", hour: 18 }, { day: "VIERNES", hour: 19 }];
const WED16 = [{ day: "MIERCOLES", hour: 16 }, { day: "MIERCOLES", hour: 17 }];
const WED12 = [{ day: "MIERCOLES", hour: 12 }, { day: "MIERCOLES", hour: 13 }];
const g = (group, cupo, opt = 1) => ({ group, cupo, opt });

console.log("\nDetección por nombre");
test("Optimización Lineal: variantes del nombre", () => {
  for (const n of ["OPTIMIZACION LINEAL", "Optimización Lineal", "OPTIMIZACION  LINEAL (062)", "OPT. LINEAL", "PROGRAMACION LINEAL", "OPTIMIZACION LINEALA410"])
    assert.ok(L.matchesSubject(OL, n), n);
  for (const n of ["ALGEBRA LINEAL", "PROGRAMACION I", "OPTIMIZACION DE PROCESOS", "DESARROLLO DE SOFTWARE SEGURO"])
    assert.ok(!L.matchesSubject(OL, n), n);
});
test("Software Seguro: variantes del nombre", () => {
  for (const n of ["DESARROLLO DE SOFTWARE SEGURO", "DESARROLLO SOFT SEG.", "Desarrollo Seguro de Software", "SOFTWARE SEGURO", "DES. SOFTWARE SEGURO", "DESARROLLO DE SOFTWARE SEGUROA403"])
    assert.ok(L.matchesSubject(DSS, n), n);
  for (const n of ["SOFTWARE SEGURIDAD", "SEGURIDAD INFORMATICA", "INGENIERIA DE SOFTWARE II", "DESARROLLO DE SOFTWARE", "ARQUITECTURA DE SOFTWARE", "OPTIMIZACION LINEAL"])
    assert.ok(!L.matchesSubject(DSS, n), n);
});
test("findSubjectRows: código nuevo sirve, y el nombre manda sobre el código", () => {
  const rows = [{ code: "0VOL62-062", name: "ALGEBRA LINEAL" }, { code: "9NEW01-271", name: "OPTIMIZACION LINEAL" }];
  assert.deepStrictEqual(L.findSubjectRows(OL, rows).map((r) => r.code), ["9NEW01-271"]);
});

console.log("\nParsers");
test("parseStartHour: formatos de AulaNet", () => {
  assert.strictEqual(L.parseStartHour("06 pm - 07 pm"), 18);
  assert.strictEqual(L.parseStartHour("09 am - 10 am"), 9);
  assert.strictEqual(L.parseStartHour("12 pm - 01 pm"), 12);
  assert.strictEqual(L.parseStartHour("4:00 PM"), 16);
  assert.strictEqual(L.parseStartHour("18:00 - 20:00"), 18);
});
test("parseDay: con y sin tilde / mojibake", () => {
  assert.strictEqual(L.parseDay("Miércoles"), "MIERCOLES");
  assert.strictEqual(L.parseDay("MiÃ©rcoles"), "MIERCOLES");
  assert.strictEqual(L.parseDay("Sábado"), "SABADO");
});
test("parseScheduleGrid: grilla sintética con aula pegada al nombre", () => {
  const rows = [
    ["Horade Clases", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"],
    ["04 pm - 05 pm", "--", "--", "DESARROLLO DE SOFTWARE SEGUROA403", "--", "--", "--", "--"],
    ["05 pm - 06 pm", "--", "--", "DESARROLLO DE SOFTWARE SEGUROA403", "--", "--", "--", "--"],
    ["06 pm - 07 pm", "--", "--", "OPTIMIZACION LINEALA410", "--", "--", "--", "--"],
    ["07 pm - 08 pm", "--", "--", "OPTIMIZACION LINEALA410", "--", "--", "--", "--"],
  ];
  const r = L.parseScheduleGrid(rows, [OL, DSS]);
  assert.deepStrictEqual(r.DSS, WED16);
  assert.deepStrictEqual(r.OL, WED18);
});

// Grilla REAL guardada por el bot en julio de 2026 (si está disponible).
const filesDir = path.join(__dirname, "..", "files");
const realHtml = fs.existsSync(filesDir)
  ? fs.readdirSync(filesDir).filter((f) => f.startsWith("debug_modal_sin_grupos_")).map((f) => path.join(filesDir, f))
  : [];
if (realHtml.length > 0) {
  test("parseScheduleGrid: HTML real de AulaNet (julio 2026)", () => {
    const html = fs.readFileSync(realHtml.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0], "latin1");
    const text = (s) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    const rows = (html.match(/<tr[\s\S]*?<\/tr>/gi) || [])
      .map((tr) => (tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || []).map(text))
      .filter((r) => r.length >= 8);
    const subjects = [
      { key: "ME", namePattern: /MATEMATICAS\s+ESPECIALES/ },
      { key: "MN", namePattern: /METODOS\s+NUMERICOS/ },
      { key: "IA", namePattern: /INTELIGENCIA\s+ARTIFICIAL/ },
      { key: "INFRA", namePattern: /INFRAESTRUCTURA\s+TECNOLOGICA\s+II/ },
    ];
    const r = L.parseScheduleGrid(rows, subjects);
    assert.deepStrictEqual(r.ME, [{ day: "LUNES", hour: 18 }, { day: "LUNES", hour: 19 }]);
    assert.deepStrictEqual(r.MN, [{ day: "VIERNES", hour: 18 }, { day: "VIERNES", hour: 19 }]);
    assert.deepStrictEqual(r.IA, [{ day: "JUEVES", hour: 18 }, { day: "JUEVES", hour: 19 }]);
    assert.deepStrictEqual(r.INFRA, [{ day: "VIERNES", hour: 9 }, { day: "VIERNES", hour: 10 }, { day: "VIERNES", hour: 11 }]);
  });
} else {
  console.log("  (sin HTML real en files/: se omite la prueba con AulaNet)");
}

console.log("\nOptimización Lineal");
const olSlots = (map) => (group) => (group in map ? map[group] : null);
test("inscribir: solo hay cupo en A → toma el A (asegurar la materia)", () => {
  const c = L.chooseGroup(OL, [g("A1", 3), g("C1", 0), g("C2", 0)], olSlots({}), {});
  assert.strictEqual(c.group.group, "A1");
});
test("inscribir: hay C de horario desconocido y A → prefiere el C (explorar)", () => {
  const c = L.chooseGroup(OL, [g("A1", 3), g("C1", 2)], olSlots({}), {});
  assert.strictEqual(c.group.group, "C1");
});
test("editar: está en A1 y se abre un C → migra al C", () => {
  const cur = L.rankGroup(OL, "A1", WED12);
  const c = L.chooseGroup(OL, [g("A1", 0), g("C2", 1)], olSlots({ A1: WED12 }), { currentGroup: "A1", currentRank: cur });
  assert.strictEqual(c.group.group, "C2");
});
test("editar: está en C viernes (verificado) y el otro C es desconocido → lo prueba", () => {
  const map = { C1: FRI18 };
  const cur = L.rankGroup(OL, "C1", FRI18);
  assert.strictEqual(cur, 1);
  const c = L.chooseGroup(OL, [g("C1", 0), g("C2", 2)], olSlots(map), { currentGroup: "C1", currentRank: cur });
  assert.strictEqual(c.group.group, "C2");
});
test("editar: los dos C son viernes (verificados) → no rebota", () => {
  const map = { C1: FRI18, C2: FRI18 };
  const c = L.chooseGroup(OL, [g("C1", 0), g("C2", 5)], olSlots(map), { currentGroup: "C1", currentRank: 1 });
  assert.strictEqual(c, null);
});
test("editar: está en C viernes y el C del miércoles tiene cupo → migra", () => {
  const map = { C1: FRI18, C2: WED18 };
  const c = L.chooseGroup(OL, [g("C1", 0), g("C2", 1)], olSlots(map), { currentGroup: "C1", currentRank: 1 });
  assert.strictEqual(c.group.group, "C2");
  assert.strictEqual(c.rank, 0);
});
test("ya en C del miércoles (verificado) → rango 0 = objetivo cumplido", () => {
  assert.strictEqual(L.rankGroup(OL, "C2", WED18), 0);
});

console.log("\nDesarrollo de Software Seguro");
const dssMap = { A1: WED12, A2: WED16, C1: FRI18, C2: FRI18 };
test("inscribir: hay cupo en miércoles 16:00 → lo toma", () => {
  const c = L.chooseGroup(DSS, [g("A1", 5), g("A2", 2), g("C1", 4)], olSlots(dssMap), {});
  assert.strictEqual(c.group.group, "A2");
});
test("inscribir: sin cupo a las 16:00 → toma un nocturno", () => {
  const c = L.chooseGroup(DSS, [g("A1", 5), g("A2", 0), g("C1", 4)], olSlots(dssMap), {});
  assert.strictEqual(c.group.group, "C1");
});
test("inscribir: solo hay cupo en A1 (12:00) → NO inscribe (no está en sus preferencias)", () => {
  const c = L.chooseGroup(DSS, [g("A1", 5), g("A2", 0), g("C1", 0), g("C2", 0)], olSlots(dssMap), {});
  assert.strictEqual(c, null);
});
test("editar: está en C1 viernes y se abre miércoles 16:00 → migra", () => {
  const c = L.chooseGroup(DSS, [g("A2", 1), g("C1", 0)], olSlots(dssMap), { currentGroup: "C1", currentRank: 1 });
  assert.strictEqual(c.group.group, "A2");
});
test("cruce: un nocturno de DSS el miércoles 18:00 choca con OL → se descarta", () => {
  const map = { C1: WED18, C2: FRI18 };
  const c = L.chooseGroup(DSS, [g("C1", 5), g("C2", 1)], olSlots(map), { busySlots: WED18 });
  assert.strictEqual(c.group.group, "C2");
});

console.log(`\n${passed} pruebas OK${process.exitCode ? " (con fallos)" : ""}`);
