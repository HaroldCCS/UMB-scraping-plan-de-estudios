# PROGRESO — UMB Scraping / Inscripción de materias

> Bitácora del proyecto para retomar contexto entre sesiones. **Actualizar cada vez que hagamos algo.**
> Última actualización: 2026-07-14

## Objetivo
Automatizar con **Puppeteer** el ingreso a AulaNet UMB (`https://aulanet.umb.edu.co/aulanet_jh/`), navegar hasta Registro Académico y, eventualmente, **inscribir materias** del plan de estudios de forma automática.

## Cómo se ejecuta
```bash
node index.js <usuario> <clave>
```
- Usuario y clave se pasan como argumentos de línea de comandos (`process.argv`).
- Corre con `headless: false` (navegador visible) y viewport 1920x1080.
- Los archivos generados se guardan en la carpeta `files/` (ignorada por git, hay que crearla si no existe).

## Arquitectura
El flujo está dividido en módulos numerados que se ejecutan en orden desde `index.js` (clase `Auto.main()`):

| Paso | Módulo | Qué hace | Estado |
|------|--------|----------|--------|
| 1 | `1_login.module.js` | Rellena `#codigo` y `#clave`, hace click en Submit y espera navegación. Imprime título de página. | ✅ Funciona |
| 2 | `2_leftFrame.module.js` | Ubica el frame `leftFrame`, acepta diálogos automáticamente, y hace click en "Registro Académico" (`a[href^="notas/registro_academico.php"]`). Usa esperas fijas de 2s. | ✅ Funciona |
| 3 | `3_getIntoRegistroAcademico.module.js` | En el frame `mainFrame`, hace click en `a[href^="../matricula_umb/direcciona.php"]`. | ✅ Funciona |
| 4 | `4_showAndProcessCalendar.module.js` | Procesa la página de calendario/asignaturas. Contiene varias sub-funciones (ver abajo). | 🚧 En desarrollo |

`utility/saveFile.js` → helper que escribe contenido en `files/<nombre>`.

## Detalle del Paso 4 (módulo activo)
El módulo tiene varias funciones; en `showAndProcessCalendarModule` se elige cuál correr (las demás están comentadas):

- `downloadAllCalendarPage(page)` — guarda todo el HTML del `mainFrame` → `files/calendar.html`.
- `downloadOnlySubjectsSection(page)` — guarda solo `#asignaturas #Layer1` → `files/divContent.html`.
- `getNameSubjectsPending(page)` — extrae nombres de materias disponibles (columna 4 de cada `tr`) → `files/tdContent.json`.
- `getNameSubjectsSelected(page)` — extrae materias ya seleccionadas de `#asignaturas_seleccionadas #Layer3` → `files/subjectsSelected.json`.
- `showHorarios(page)` — **función actualmente activa.** Ejecuta en el frame la función JS del sitio `selecciona_materia(0,0,0,1)`, espera 5s y guarda el HTML resultante → `files/contenido_materia_1.html`. Es un experimento para entender cómo el sitio muestra los horarios de una materia.

## Selectores / funciones clave del sitio descubiertas
- Frames: `leftFrame` (menú lateral), `mainFrame` (contenido principal).
- Link menú: `a[href^="notas/registro_academico.php"]`.
- Link registro: `a[href^="../matricula_umb/direcciona.php"]`.
- Sección asignaturas disponibles: `#asignaturas #Layer1`.
- Sección asignaturas seleccionadas: `#asignaturas_seleccionadas #Layer3`.
- Función JS nativa del sitio: `selecciona_materia(a, b, c, d)` — usada para seleccionar/mostrar horario de una materia. **Faltan entender los parámetros.**

## Estado actual (dónde vamos)
- Login y navegación hasta Registro Académico: **completos y estables**.
- Extracción de listas de materias (disponibles y seleccionadas): **implementada**.
- Actualmente experimentando con `showHorarios` para entender la función `selecciona_materia` y cómo el sitio renderiza horarios al elegir una materia.

## Próximos pasos / pendientes
- [ ] Descifrar los 4 parámetros de `selecciona_materia(...)`.
- [ ] Parsear los horarios de cada materia desde el HTML capturado.
- [ ] Lógica para elegir materia + grupo/horario sin choques.
- [x] Automatizar el click final de **inscripción/matrícula** → módulo `5_enrollSubjects.module.js` (2026-07-14, ver `CLAUDE.md`).
- [ ] Reemplazar esperas fijas (`setTimeout 2s`) por `waitForSelector`/`waitForNavigation` donde sea posible.
- [x] Credenciales: siguen por CLI pero con validación y respaldo en env vars `UMB_USERNAME`/`UMB_PASSWORD`.

## Módulo 5 — Inscripción automática (2026-07-14)
- Objetivos y reglas en **`CLAUDE.md`**. Materias objetivo por código en `TARGET_SUBJECTS`.
- Fase 1: para cada objetivo no inscrito, clic en su checkbox de la tabla de pendientes →
  modal de grupos → elige `C#` con cupo, si no `A#` con cupo, si no Cancelar. Bucle continuo
  con re-navegación cada 45s hasta inscribir las 3.
- Alerta: 5 sonidos (`afplay`, respaldo campana) al tener las 3.
- Fase 2: si alguna quedó fuera de grupo `C` (nocturno), clic en el lápiz y migra solo si hay
  cupo en C; resumen final. El navegador queda ABIERTO al terminar.
- Selectores del modal descubiertos en runtime (radios visibles + botones por texto).
  Si algo no coincide, guarda `files/debug_*.html` para ajustar.
- `index.js` ahora ejecuta el módulo 5 en el paso 4 (el módulo 4 experimental sigue disponible).

## Fix 2026-07-14 — Editar clicaba la X (eliminaba la materia)
Síntoma: al migrar una materia fuera de grupo `C`, la Fase 2 daba clic en la **X** (eliminar) en vez del **lápiz**.
Causa: en `clickEditEnrolledSubject` se usaba `row.querySelector("td:last-child")`. La columna Acción son
**dos celdas separadas**: penúltima = lápiz (`<img src="edita.gif">`, `selecciona_materia(..,1)`), última = X
(`<img src="elimina.gif">`, `selecciona_materia(..,2)`). `td:last-child` caía en la X → borraba la materia.
Fix: la función ahora busca el `<a>` cuyo `img` es `edita.gif` (o href con 4º parámetro `1`) y excluye
`elimina.gif`/param `2`. Si no identifica el lápiz con certeza, **lanza error y NO hace clic** (evita borrados
accidentales) y vuelca los enlaces de la fila al log. Confirmado contra `files/debug_modal_sin_grupos_*.html`.

## Fix 2026-07-14 (2) — No daba "Aceptar" tras elegir el cupo
Síntoma: seleccionaba el grupo pero no confirmaba (no clicaba Aceptar).
Dos causas en el modal de grupos:
1. El botón de confirmar es `<input id="aceptagrupo" onclick="guardar_datos()">` y su **texto cambia**:
   "Aceptar" al inscribir, **"Editar"** al modificar. `clickModalButton` lo buscaba por el texto
   "aceptar" → no lo hallaba en Fase 2. Ahora se ubica por **id** `#aceptagrupo` (Cancelar = `#cancelagrupo`).
2. El botón arranca **`disabled`** y solo se habilita al ejecutar la función nativa `selecciona_grupo(N)`,
   que está en el `onclick` de la **fila** `<tr id="tdgruposopc_N">`, no del radio. El código hacía
   `radio.click()`, que marca el radio pero no dispara `selecciona_grupo` → botón seguía deshabilitado.
   Ahora `selectModalGroup` llama a `selecciona_grupo(N)` (N leído del id `gruposopc_N`) y verifica que
   `#aceptagrupo` quede habilitado (con un reintento) antes de confirmar.
Confirmado contra `files/debug_modal_sin_grupos_*.html` (líneas 140-210: radios `gruposopc_N`, botones).

## 2026-07-14 (3) — Auto-reinicio ante crash + dashboard de estado
Dos funciones nuevas pedidas por Harold:

**1. Supervisor con reinicio desde 0 (`index.js`).**
- `index.js` ahora es un supervisor: `_runOnce()` hace abrir Chrome → login → navegar → inscribir.
  Si algo revienta (p.ej. la sesión se cierra), **cierra Chrome y reinicia todo desde cero**
  (relogin incluido), hasta `_maxRestarts` (100) con espera de 5s entre intentos.
- El módulo 5 detecta sesión caída: si la página vuelve al login (`#codigo/#clave/Submit`) o hay
  3 fallos seguidos, lanza `FatalRestart` que burbujea al supervisor para el reinicio limpio.
- Al terminar con éxito, deja el navegador principal y el monitor ABIERTOS.

**2. Log a archivo + segunda ventana Chrome con dashboard de símbolos.**
- `utility/logger.js`: redirige `console.log/error` también a `files/log_<timestamp>.txt`.
- `utility/statusServer.js`: mini servidor HTTP local (`127.0.0.1:4599`) que guarda el último
  estado en memoria, lo persiste en `files/status.json` y sirve `/status` (JSON) + un
  mini-dashboard HTML que refresca cada 1s.
- El módulo 5 recibe `options.onStatus(status)` y lo llama en cada ciclo; el supervisor lo conecta
  a `statusServer.update`. Estado por materia: `{code,name,group,enrolled,nocturna}`.
- `index.js._openMonitor()` abre una **segunda ventana de Chrome pequeña** (`--app`, 340x470, arriba
  a la derecha) apuntando al dashboard. Símbolos: `✓` verde = inscrita+nocturna, `◐` ámbar =
  inscrita pero NO en C, `✕` rojo = sin inscribir. Cabecera: `●` corriendo / `↻` reiniciando /
  `⚠` sesión caída / `✓` completado, con heartbeat y nº de ciclo.

## 2026-07-14 (4) — Solo grupos C# + alerta de cupo C (sin auto-migrar)
Pedido de Harold:
1. **Fase 1 solo inscribe en C#** (ignora A#). Nueva constante `ENROLL_PREFERENCE = "ONLY_C"`
   en el módulo 5; `enrollMissingSubjects` la usa. Si no hay cupo en C, no inscribe y sigue reintentando.
2. **Alerta cuando se abre cupo C para materias marcadas** (no migra automático, por posible cruce
   de horario). Flag por materia `alertOnCOpen: true` en `TARGET_SUBJECTS` (puesto en `090503-151`
   INFRAESTRUCTURA TECNOLÓGICA II, que está en A1). En Fase 2, para esas materias:
   abre el modal por el lápiz, `inspectModalForC()` lee los grupos y **cancela sin tocar nada**;
   si hay `C#` con cupo > 0 → suena la alerta 5 veces y lo marca en estado/dashboard. Nunca migra sola.
   El bucle sigue corriendo indefinidamente vigilando C mientras esa materia siga en A (Ctrl+C para parar,
   o migras tú a mano y entonces el bot da por completado el objetivo).
- Estado/dashboard nuevos campos por materia: `alertOnly`, `cAvailable`, `cGroup`.
  Símbolos dashboard: `🔔` (rojo, tarjeta pulsante) = cupo C disponible, migra manual;
  `👀` (ámbar) = vigilando C sin cupo aún.

## Notas técnicas
- Git: 2 commits. Último: `28574a1 test show horarios`.
- Dependencia única: `puppeteer ^22.13.0`.
- `.gitignore`: ignora `/node_modules` y `/files`.
- El sitio usa **frames clásicos** y funciones JS globales del lado del cliente — no es una SPA moderna.

## 2026-11-22 — Reescritura para inscripción 2027-1 por DÍA y HORA (rama `inscripcion-2027-1`)
Nuevo objetivo de Harold (ver `CLAUDE.md`): **Optimización Lineal miércoles 18:00 + DSS miércoles 16:00** (ir solo los miércoles).
- `modules/scheduleLogic.js` (nuevo, lógica pura): parsers de día/hora, parser de la grilla "Horario de clases",
  `rankGroup` (tiers por materia, con `explore` para horarios desconocidos) y `chooseGroup`
  (cupo > 0, solo grupos estrictamente mejores al editar y anti-cruce con la otra materia).
- `modules/5_enrollSubjects.module.js`: se reemplazaron `ONLY_C`/`alertOnCOpen` por `tiers` por materia.
  Cada ciclo: aprende horarios de la grilla → por materia inscribe si falta o migra con el lápiz a un grupo mejor.
  DSS se detecta por nombre (el código está por confirmar). Lo aprendido va a `files/horarios_aprendidos.json`.
  Lectura best effort del panel Aula/Día/Hora del modal (`PROBE_MODAL_SCHEDULE`).
  El bucle termina solo con el Plan A logrado; el dashboard muestra ✓ cuando la materia está en su tier 0.
- `test/scheduleLogic.test.js` + `npm test`: 16 pruebas, incluida la grilla real de AulaNet de julio 2026.
- **Sin probar contra AulaNet real** (la inscripción 2027-1 aún no abre). Primer uso: vigilar el log y,
  si el modal se comporta raro al leer horarios, poner `PROBE_MODAL_SCHEDULE = false`.

## 2026-12-18 — Apertura 2027-271
- AulaNet cambió solo la apariencia: siguen los frames `leftFrame`/`topFrame`/`mainFrame` y `notas/registro_academico.php`.
- `modules/navigation.js` reemplaza los módulos 2 y 3: espera la apertura en la misma sesión y verifica el período.
- `modules/targets.js`: materias objetivo, reconocidas por nombre. Antes OL dependía del código `0VOL62-062`.
- Supervisor sin límite de reinicios (antes se rendía a los 100, es decir, en cerca de una hora con el registro cerrado).
- Nuevo `iniciar.sh` y `test/e2e.test.js`. Falta validar contra la pantalla real de inscripción 2027, que aún estaba cerrada.
- Alarmas: `utility/alerta.js`, `utility/sirena.js`, `silenciar.sh` y `vigilar.js` (ver `CLAUDE.md`).
- **2026-12-18, 8:05-8:06 a. m.: INSCRITAS** Optimización Lineal C1 (miércoles 18:00-21:00) y Desarrollo del Software Seguro C1 (lunes 18:00-20:00). Captura en `files/inscripcion_confirmada_2026-12-18.png`. DSS miércoles 16:00 no estaba ofertado (solo A2 viernes 16:00-18:00 y C1). El registro abrió a las 7:58.
- Corregido ese día: esperar la recarga posterior al login, la tabla y el horario por AJAX antes de "Aceptar", cerrar la ventana de "No se han encontrado datos" y leer "04:00:pm".
- El aviso "Abrió el registro" sale una sola vez por arranque, y la alarma de "sigue cerrado" no suena si el registro ya había abierto.
