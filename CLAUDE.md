# CLAUDE.md — Objetivos de inscripción automática (AulaNet UMB)

> Objetivos vigentes para la inscripción **2027-1** (definidos por Harold el 2026-11-22).
> Contexto general del proyecto en `PROGRESO.md`. Lo de julio 2026 (Infra II, Métodos, Mat. Especiales) ya no aplica.

## Objetivo: Plan A = ir a la U un solo día (miércoles)

| Materia | Código | Objetivo final (tier 0) |
|---|---|---|
| OPTIMIZACIÓN LINEAL | `0VOL62-062` | Grupo **C del miércoles 18:00** |
| DESARROLLO DE SOFTWARE SEGURO | por confirmar (se detecta por nombre) | **Miércoles 16:00** (en 2026-2 era el A2, salón A403) |

El bucle **no termina** hasta lograr el Plan A en las dos.

## Prioridades (en `TARGET_SUBJECTS` del módulo 5)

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

## Pruebas
`npm test` (o `node test/scheduleLogic.test.js`) prueba la lógica de decisión y el parser de la grilla, incluido un HTML real de AulaNet guardado en `files/`.
