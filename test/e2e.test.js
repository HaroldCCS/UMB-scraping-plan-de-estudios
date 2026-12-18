/**
 * Prueba completa contra un AulaNet SIMULADO (no toca la matrícula real).
 * Reproduce: login, registro cerrado → abierto, códigos nuevos, cupos y edición de grupo.
 * Corre el bot en una copia temporal para no ensuciar files/. Ejecutar: node test/e2e.test.js
 */
const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const root = path.join(__dirname, "..");
const DAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const subjects = [
  { code: "500PM62-062", sem: "05", name: "ALGEBRA LINEAL", groups: { C1: ["Lunes", 18, 5] } },
  { code: "9OPT71-271", sem: "06", name: "OPTIMIZACIÓN LINEAL", groups: { A1: ["Martes", 12, 4], C1: ["Viernes", 18, 3], C2: ["Miércoles", 18, 0] } },
  { code: "9DSS71-271", sem: "08", name: "DESARROLLO DE SOFTWARE SEGURO", groups: { A1: ["Lunes", 12, 9], A2: ["Miércoles", 16, 2], C1: ["Viernes", 18, 7] } },
];
const enrolled = {}; // código → grupo
let visits = 0, logins = 0, reloadsOpen = 0;
const OPEN_AFTER = 4;
let mode = "normal"; // normal | pago | sin-tabla | sin-modal
const h12 = (h) => `${String(h % 12 || 12).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;

function matricula() {
  // A la tercera carga se libera el cupo del miércoles en Optimización.
  if (++reloadsOpen >= 3 && mode === "normal") subjects[1].groups.C2[2] = Math.max(subjects[1].groups.C2[2], enrolled["9OPT71-271"] === "C2" ? 0 : 1);
  const pend = subjects.map((s, i) => `<tr id="tdmatgenerales_${i + 1}" onclick="abrir(${i},0)"><td><input type="checkbox" ${enrolled[s.code] ? "checked" : ""}></td><td>${s.sem}</td><td>${s.code}</td><td>${s.name}</td><td>2</td></tr>`).join("");
  const sel = subjects.map((s, i) => enrolled[s.code] ? `<tr><td>${s.sem}</td><td>${enrolled[s.code]}</td><td>${s.code}</td><td>${s.name}</td><td>Inscrita</td><td>SIST</td><td>2</td><td><a href="javascript:abrir(${i},1)"><img src="edita.gif"></a></td><td><a href="javascript:borrar(${i},0,0,2)"><img src="elimina.gif"></a></td></tr>` : "").join("");
  const grid = [...Array(14)].map((_, k) => k + 7).map((h) => `<tr><td>${h12(h)} - ${h12(h + 1)}</td>${DAYS.map((d) => {
    const s = subjects.find((x) => { const g = x.groups[enrolled[x.code]]; return g && g[0] === d && (h === g[1] || h === g[1] + 1); });
    return `<td>${s ? `${s.name}<br>A410` : "--"}</td>`;
  }).join("")}</tr>`).join("");
  return `<table id="asignaturas"><tr><td><div id="Layer1"><table>${pend}</table></div></td></tr></table>
  <div id="modal" style="display:none"><table id="g"></table><div id="h"></div>
  <input type="button" id="aceptagrupo" value="Aceptar" disabled onclick="guardar_datos()"><input type="button" id="cancelagrupo" value="Cancelar" onclick="modal.style.display='none'"></div>
  <table id="asignaturas_seleccionadas"><tr><td><div id="Layer3"><table>${sel}</table></div></td></tr></table>
  <table><tr><td>Hora</td>${DAYS.map((d) => `<td>${d}</td>`).join("")}</tr>${grid}</table>
  <script>const S=${JSON.stringify(subjects)};let cur,pick;
  function abrir(i){cur=S[i];pick=null;aceptagrupo.disabled=true;modal.style.display='';h.innerHTML='';
    g.innerHTML=Object.entries(cur.groups).map(([n,v],k)=>'<tr id="tdgruposopc_'+(k+1)+'"><td><input type="radio" name="gr" id="gruposopc_'+(k+1)+'"></td><td>INDU - Ingenieria</td><td>'+n+'</td><td>'+v[2]+'</td></tr>').join('')}
  function selecciona_grupo(k){pick=Object.keys(cur.groups)[k-1];const v=cur.groups[pick];aceptagrupo.disabled=false;
    const f=x=>(x%12||12)+':00 '+(x<12?'AM':'PM');h.innerHTML='<table><tr><td>A410</td><td>'+v[0]+'</td><td>'+f(v[1])+' - '+f(v[1]+2)+'</td></tr></table>'}
  function guardar_datos(){if(confirm('¿Confirma?'))location='/m/matricula_umb/guardar?c='+cur.code+'&g='+pick}
  function borrar(i){location='/m/matricula_umb/borrar?c='+S[i].code}</script>`;
}

let deleted = false;
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const html = (b) => { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); res.end(`<html><body>${b}</body></html>`); };
  const frames = () => { res.writeHead(200, { "Content-Type": "text/html" }); res.end('<html><frameset cols="20%,*"><frame name="leftFrame" src="/m/a/vinculos"><frameset rows="20%,*"><frame name="topFrame" src="/m/a/superior"><frame name="mainFrame" src="/m/a/centro"></frameset></frameset></html>'); };
  const login = () => html('<form method="post" action="/m/a/entrar"><input id="codigo" name="codigo"><input id="clave" name="clave" type="password"><input name="Submit" type="submit"></form>');
  switch (u.pathname) {
    case "/m/a/login": return login();
    case "/m/a/entrar": {
      if (req.method !== "POST") return frames();
      let body = ""; req.on("data", (d) => (body += d)); req.on("end", () => { logins++; body.includes("clave=buena") ? frames() : login(); });
      return;
    }
    case "/m/a/vinculos": return html('<a href="notas/registro_academico.php?x=1" target="mainFrame">Registro Académico</a>');
    case "/m/a/superior": return html("<select><option>2027-271</option><option>2026-262</option></select>");
    case "/m/a/centro": return html("Bienvenid@");
    case "/m/a/notas/registro_academico.php":
      if (mode === "pago") return html("Señor estudiante, su pago no se encuentra legalizado.");
      return html(++visits < OPEN_AFTER ? "Este módulo no está habilitado en este horario." : '<a href="../../matricula_umb/direcciona.php?codigo=1">Registro</a>');
    case "/m/matricula_umb/direcciona.php": 
      if (mode === "sin-tabla") return html('<div class="nueva">Inscribe tus asignaturas</div>');
      if (mode === "sin-cupo") subjects.forEach((s) => Object.values(s.groups).forEach((g) => (g[2] = 0)));
      return html(mode === "sin-modal" ? matricula().replace("function abrir(i){", "function abrir(i){return;") : matricula());
    case "/m/matricula_umb/guardar": {
      const s = subjects.find((x) => x.code === u.searchParams.get("c"));
      const g = u.searchParams.get("g");
      if (s.groups[g][2] > 0) { s.groups[g][2]--; enrolled[s.code] = g; }
      return html(matricula());
    }
    case "/m/matricula_umb/borrar": deleted = true; return html("borrada");
    default: res.writeHead(404); return res.end();
  }
});

let events = [];
function run(clave, until, timeoutMs, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "umb-e2e-"));
  for (const f of ["index.js", "modules", "utility", "package.json"]) fs.cpSync(path.join(root, f), path.join(dir, f), { recursive: true });
  fs.symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"));
  return new Promise((resolve) => {
    const child = spawn("node", ["index.js"], { cwd: dir, env: { ...process.env, UMB_USERNAME: "1", UMB_PASSWORD: clave, UMB_URL: `http://127.0.0.1:${server.address().port}/m/a/login`, UMB_ESPERA_MS: "500", UMB_SIN_MONITOR: "1", UMB_SIN_SIRENA: "1", UMB_PUERTO: "4610", ...extra } });
    let out = "";
    const finish = async () => { clearTimeout(timer); await new Promise((r) => setTimeout(r, 4000)); child.kill("SIGINT"); setTimeout(() => {
      try { events = fs.readFileSync(path.join(dir, "files", "eventos.jsonl"), "utf8").trim().split("\n").map(JSON.parse).filter((e) => e.codigo !== "sigue-cerrado"); } /* ese aviso depende de la hora del día */ catch { events = []; }
      events.forEach((e) => { e.archivos = fs.readdirSync(e.evidencia); });
      fs.rmSync(dir, { recursive: true, force: true }); resolve(out); }, 1500); };
    const timer = setTimeout(finish, timeoutMs);
    const onData = (d) => { out += d; if (until.test(out)) { child.stdout.removeAllListeners("data"); finish(); } };
    child.stdout.on("data", onData); child.stderr.on("data", (d) => (out += d));
  });
}

server.listen(0, "127.0.0.1", async () => {
  let out = "";
  try {
    out = await run("buena", /Plan A logrado: las dos/, 150_000);
    assert.match(out, /Registro cerrado/);
    assert.match(out, /Abrió el registro académico/);
    assert.deepStrictEqual(enrolled, { "9OPT71-271": "C2", "9DSS71-271": "A2" });
    assert.ok(!deleted, "nunca debe tocar la X de eliminar");
    console.log("  ✓ espera la apertura, inscribe por nombre con códigos nuevos y migra al miércoles");
    assert.deepStrictEqual(events.map((e) => e.codigo), ["abrio", "inscrita-OL", "inscrita-DSS", "plan-a"]);
    assert.ok(events.every((e) => !e.sirena), "un flujo normal no debe sonar");
    console.log("  ✓ el flujo normal avisa los avances sin sirena");

    for (const [m, codigo, titulo] of [
      ["pago", "mensaje-desconocido", /pago o legalización/],
      ["sin-tabla", "falla-repetida", /falla una y otra vez/],
      ["sin-cupo", "sin-inscribir", /todavía no quedas inscrito en OPTIMIZACION LINEAL y DESARROLLO/],
      ["sin-modal", "modal-no-abre", /No se abre la ventana/],
    ]) {
      mode = m;
      for (const k of Object.keys(enrolled)) delete enrolled[k];
      out = await run("buena", /🚨[\s\S]*\n.*\n/, 90_000, { UMB_TIMEOUT_MS: "1500", ...(m === "sin-cupo" ? { UMB_PLAZO_MS: "8000" } : {}) });
      const e = events.find((x) => x.sirena);
      assert.ok(e, `${m}: debía sonar la sirena`);
      assert.strictEqual(e.codigo, codigo);
      assert.match(e.titulo, titulo);
      assert.ok(e.archivos.includes("pantalla.png") && e.archivos.some((f) => f.endsWith(".html")), "falta evidencia");
      console.log(`  ✓ anomalía "${m}" → sirena: ${e.titulo}`);
    }
    mode = "normal";
    logins = 0;
    out = await run("mala", /Me detengo/, 60_000);
    assert.strictEqual(logins, 3);
    console.log("  ✓ con clave incorrecta se detiene a los 3 intentos");
  } catch (e) {
    console.error(`  ✖ ${e.message}\n${out}`);
    process.exitCode = 1;
  }
  server.close(); server.closeAllConnections();
  process.exit();
});
