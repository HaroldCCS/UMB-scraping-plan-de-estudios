# CLAUDE.md — Objetivos de inscripción automática (AulaNet UMB)

> Objetivos vigentes para la inscripción **2027-1** (definidos por Harold el 2026-11-22).
> Contexto general del proyecto en `PROGRESO.md`. Lo de julio 2026 (Infra II, Métodos, Mat. Especiales) ya no aplica.

## Objetivo: Plan A = ir a la U un solo día (miércoles)

| Materia | Código | Objetivo final (tier 0) |
|---|---|---|
| OPTIMIZACIÓN LINEAL | por nombre (en 2026-2 era `0VOL62-062`) | Grupo **C del miércoles 18:00** |
| DESARROLLO DE SOFTWARE SEGURO | por nombre | **Miércoles 16:00** (en 2026-2 era el A2, salón A403) |

El bucle **no termina** hasta lograr el Plan A en las dos.

## Prioridades (en `modules/targets.js`)

**Optimización Lineal** (`acceptAnyToEnroll: true`)
1. Si no está inscrita: inscribir en **cualquier grupo con cupo**. Si hay un C, se prefiere el C; si no, se toma un A para asegurar la materia.
2. En las siguientes iteraciones: **editar** (lápiz) hacia el **C del miércoles 18:00** (prioridad 1).
3. Si el C del miércoles no existe o está lleno: pasar al **otro C** (prioridad 2).
- C1 y C2 comparten salón A410 a las 18:00, así que son días distintos. Si no se sabe cuál es miércoles, el bot **prueba** el C de horario desconocido y verifica en la grilla; si resulta ser viernes, sigue intentando el otro C.

**Desarrollo de Software Seguro** (`acceptAnyToEnroll: false`)
1. Inscribir preferentemente en **miércoles 16:00** (identificado por día y hora reales, no por nombre de grupo).
2. Si no hay cupo: inscribir en un **nocturno (C)**. Según la fuente de Harold, el nocturno es el viernes 18:00.
3. En las siguientes iteraciones: **editar** hacia miércoles 16:00.
- Nunca se inscribe en un A que no sea el del miércoles 16:00.

**Reglas comunes**
- Solo se migra a un grupo **estrictamente mejor** que el actual (sin rebotes).
- **Anti-cruce:** no se elige un grupo cuyo horario (conocido) choque con el de la otra materia objetivo.
- Sonidos: 2 al mejorar algo (inscribir/migrar), 5 la primera vez que ambas quedan inscritas y 5 al lograr el Plan A.

## Cómo sabe el bot el día y la hora de cada grupo
1. **Grilla "Horario de clases"** de AulaNet (abajo de la pantalla de inscripción): verifica lo que quedó inscrito. Es lo más fiable.
2. **Panel Aula/Día/Hora del modal** (`PROBE_MODAL_SCHEDULE = true`): selecciona cada grupo sin aceptar y lee el panel. Best effort; si en el sitio real da problemas, poner `false`.
3. **Pistas manuales** (`slotHints`, datos de 2026-2): DSS A2 = miércoles 16–18, DSS C1/C2 = viernes 18–20. Se reemplazan apenas se verifica el horario real.
- Lo aprendido se guarda en `files/horarios_aprendidos.json` (persistente entre reinicios). Si algo quedó mal aprendido, borrar ese archivo.

## Cómo funciona el sistema (AulaNet), sin cambios
- **Tabla de arriba** (`#asignaturas #Layer1`): materias no inscritas. Las filas **en amarillo** ya están seleccionadas.
- **Tabla de abajo** (`#asignaturas_seleccionadas #Layer3`): inscritas, con columnas Sem, **Grupo**, Código, Asignatura, Estado, Ofrecida, Créd, Acción (lápiz = editar, X = eliminar).
- Modal **"Grupos/Horarios"**: radio | Carrera | Grupo | Cupo, más un panel oculto (`tabhorario_N`) con Aula | Día | Hora. Botones `#aceptagrupo` (texto "Aceptar" o "Editar") y `#cancelagrupo`. Hay que llamar `selecciona_grupo(N)` para habilitar el botón.
- ⚠️ El lápiz se ubica por `edita.gif` y jamás por la última celda (que es la X de eliminar).

## Arranque, apertura y reintentos (2026-12-18)
- Arrancar con `./iniciar.sh` (credenciales en el Llavero de macOS, servicio `aulanet-umb`; `--cambiar` para reemplazarlas; evita que el Mac se duerma; la tapa debe quedar abierta).
- Las materias se reconocen por **nombre** (`namePattern`); el código es solo respaldo. Si no aparecen, el log lista los nombres que muestra AulaNet.
- Registro cerrado ("no está habilitado en este horario"): revisa cada **60 s**, y cada **15 s** entre 2 min antes y 5 min después de cada hora y media hora.
- Registro abierto pero sin cupo o sin Plan A: ciclo cada **45 s**.
- Fallos: reinicia sin límite con espera de 5 a 60 s. Si la clave nunca funcionó, para a los 3 rechazos.
- En julio de 2026 el módulo cerraba hacia las 23:29 y el 16-jul abrió entre 07:58 y 08:00.
- La electiva e Inglés Avanzado **no** las inscribe el bot. **Generar Contrato** tampoco: lleva captcha y es definitivo, lo hace Harold.

## Alarmas y vigilancia
- `utility/alerta.js`: cada aviso queda en `files/eventos.jsonl`, con HTML de los frames y captura en `files/alertas/`.
- **Con sirena** (`utility/sirena.js`, volumen 100 %, 3 min, se repite cada 30 min si persiste): mensaje desconocido en Registro Académico (incluye pago o legalización), tabla o ventana de grupos distinta, materia que no aparece, AulaNet no guarda la inscripción, materia que deja de estar inscrita, clave rechazada, fallas repetidas, bot caído o congelado (esto lo detecta `vigilar.js`) registro abierto hace 10 min sin quedar inscrito en las dos (p. ej. sin cupo) y registro aún cerrado después de las 9:00.
- **Sin sirena**: abrió el registro, materia inscrita, Plan A, sitio o internet caídos.
- Legalización: se mira en Chrome, AulaNet → Orden de Matrícula. Desde Puppeteer esa página no respondió (150 s), por eso el bot no la consulta.
- `./silenciar.sh` calla la sirena por 1 hora. Probarla: `node utility/sirena.js 5`.
- `vigilar.js` corre en segundo plano en la sesión de Claude: termina con el primer aviso y así lo despierta. Tras atenderlo hay que volver a lanzarlo con el número que imprime.
- Si hay que corregir el bot: guiarse por la evidencia, ajustar, `npm test`, detener el bot y volver a correr `./iniciar.sh`.

## Pruebas
`npm test` corre también `test/e2e.test.js` (bot completo contra un AulaNet simulado). `test/scheduleLogic.test.js` prueba la lógica de decisión y el parser de la grilla, incluido un HTML real de AulaNet guardado en `files/`.
