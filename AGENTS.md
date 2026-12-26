# Erasmust · Guía para agentes

Erasmust busca que el estudiante pueda preparar y seguir su movilidad internacional junto a su universidad, desde la elección hasta el regreso, con ayuda académica gratuita y un propósito sin ánimo de lucro. Empezamos por la movilidad saliente desde Madrid. En pruebas, el primer recorrido compara destinos y prepara una propuesta de asignaturas con fuentes para coordinación. La universidad decide.

Al describir el proyecto, distingue demostración, cobertura verificada y aspiraciones de la [visión](docs/VISION.md). La colaboración con los centros, la entrada desde el campus y el reparto de costes se contrastan en [#278](https://github.com/erasmust/plataforma/issues/278). Evita dar por hechos convenios, integraciones o financiación futura.

Fernán y Juan tienen la misma autoridad en el proyecto. Cada uno puede decidir, autorizar trabajo e integrar PR por su cuenta con los controles de esta guía. Los agentes proponen y ejecutan. Registra las decisiones en la issue, la PR o DECISIONES.md. Si detectas decisiones incompatibles o trabajo que se pisa, deja constancia y coordina solo el punto en conflicto.

## Empieza aquí

1. Lee **[docs/ESTADO.md](docs/ESTADO.md)**: en qué fase estamos, qué toca ahora y qué falta por decidir. Es la única lectura obligatoria.
2. Si vas a desarrollar, lee en **[docs/PLAN.md](docs/PLAN.md)** el apartado 1 («Cómo se usa este plan») y **el paquete de trabajo** que te toca.
3. Lee después solo lo que necesite tu tarea:

| Si necesitas… | Lee |
| --- | --- |
| Qué es el producto y qué no hace | [docs/VISION.md](docs/VISION.md) |
| Qué se construye, en qué orden y cuándo está hecho | [docs/PLAN.md](docs/PLAN.md) |
| Qué está decidido y qué sigue abierto | [docs/DECISIONES.md](docs/DECISIONES.md) |
| Módulos, reglas, permisos, tecnología, **cómo está construido el código**, modelo de datos y **recetas** | [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) (apartados 12–14 para programar) |
| Cómo funciona cada universidad, fuentes y lecciones del proyecto anterior | [docs/DOMINIO.md](docs/DOMINIO.md) |
| Instalar, ejecutar, probar y desplegar | [Desarrollo local](CONTRIBUTING.md) y [operación](infra/README.md) |

4. Si el encargo de Fernán o Juan cambia una decisión vigente, registra el cambio y actualiza DECISIONES.md y el PLAN donde corresponda. Si hay una contradicción sin resolver, pide aclaración sobre ese punto.

## Elegir una tarea en equipo

Abre [Trabajo diario](https://github.com/orgs/erasmust/projects/1/views/1) y la vista de quien te encarga la tarea, [Juan](https://github.com/orgs/erasmust/projects/1/views/2) o [Fernán](https://github.com/orgs/erasmust/projects/1/views/3). El tablero privado reúne estado, prioridad, siguiente paso y condición. La asignación efectiva está en la issue. Las etiquetas de cola y prioridad no cambian al arrastrar una tarjeta.

Desde la terminal, usa la cuenta del fundador correspondiente y ejecuta estos comandos.

```sh
gh project item-list 1 --owner erasmust --query 'assignee:@me status:Listo,"En curso","En revisión"'
gh pr list
```

Si no tienes acceso al proyecto, consulta [mis issues abiertas](https://github.com/erasmust/plataforma/issues?q=is%3Aissue%20is%3Aopen%20assignee%3A%40me) y la última actividad de cada una. El [reparto inicial](https://github.com/erasmust/plataforma/issues/327) es histórico. Si no puedes mover la tarjeta, deja constancia del estado en la issue.

1. Revisa primero lo que está en curso o en revisión. Para empezar algo nuevo, elige una acción lista por prioridad, de P0 a P3. Comprueba asignación, dependencias y último avance. Que una prueba esté lista solo habilita esa prueba.
2. Antes de abrir una rama, busca PR y reservas sobre los mismos archivos o la misma migración. Si hay solapamiento, elige otra acción libre. Si está libre, deja el alcance y la rama en la issue y pasa la tarjeta a «En curso».
3. Si coordinas varios agentes, reparte ámbitos separados. Puedes delegar inventarios y comprobaciones repetitivas a modelos ligeros y revisar sus resultados antes de integrarlos.
4. Al vincular una PR, comprueba el paso automático a «En revisión». Si hay un bloqueo, escribe la condición para continuar y marca «Bloqueado». Si hace falta un acuerdo, usa «Por decidir». Registra el resultado en la issue. Al completar el paquete, cierra la issue para que pase a «Hecho». Mover la tarjeta por sí solo deja la issue abierta.
5. Las issues nuevas o reabiertas llegan a [Entrada](https://github.com/orgs/erasmust/projects/1/views/8) como «Por clasificar». Comprueba su incorporación y completa los campos antes de moverlas. Las ideas pendientes de aprobación van a «Propuestas».

## Qué trabajo se puede hacer

- **Solo paquetes de [PLAN.md](docs/PLAN.md)** que estén listos, con su issue de GitHub asignada a la persona que te encarga el trabajo.
- **Lo que no está en el plan no se programa.** Se abre una issue «Propuesta: …» con el problema, la recomendación y su porqué. Si Fernán o Juan la aprueba, primero se añade al plan y después se programa.
- **Si algo es ambiguo, no inventes:** pregunta en la issue. Nunca inventes datos de una institución: sin fuente con cita, la respuesta es «no se puede comprobar».
- **Analizar, revisar o proponer** (sin cambiar código) se puede hacer siempre. El resultado va a una issue o a una PR de documentación.
- **Marca y diseño:** los agentes no deciden ni inventan nombre, logo, colores ni tipografías. La identidad aprobada está en `brand/` (MA-04): la interfaz usa sus tokens (`brand/tokens.json`, aplicados en `apps/web/src/app/globals.css`) y no añade valores visuales fuera de ellos.
- **Recursos:** coordina el uso local del PC cuando trabajes con varios worktrees o agentes en paralelo: evita lanzar a la vez compilaciones pesadas o contenedores Docker que compitan por el puerto 5432, y no tengas dos PR generando el mismo número de migración a la vez. Cierra los servidores y limpia los worktrees al terminar.

## Reglas del producto (no negociables)

- **Recomendar no es aprobar.** La plataforma recomienda y la universidad decide. Nunca muestres «aprobado», «convalidado» o «reconocido», salvo un hecho oficial constatado.
- **Nada de una institución fijo en el código.** Créditos, plazos, periodos, vocabulario y normas son datos con ámbito, vigencia y fuente. Sin una norma con fuente, la respuesta es «no se puede comprobar». Lo desconocido no es incompatible.
- **Toda afirmación lleva cita literal de su fuente.** Si no hay cita, no se afirma.
- **Lo versionado no se modifica:** se crea una versión nueva.
- **Guías (D13).** La plataforma las obtiene. M7-06 prevé aportación opcional por enlace oficial o PDF si falta una guía. Hasta cumplir sus condiciones, solo ensayos ficticios. Excluir expedientes y exigir revisión antes del uso académico o de compartir datos.
- **Fuentes:** solo de acceso público lícito, respetando sus reservas (robots.txt, avisos legales). No se republican guías completas y los datos personales se eliminan al extraer (ARQUITECTURA, apartado 10).
- **Datos personales:** los mínimos. Nunca datos reales de estudiantes en pruebas, demos, registros ni en el repositorio.
- **Permisos:** una única decisión de autorización central. Poder leer algo no da permiso para revisarlo.

## Cómo se trabaja

- **Idioma.** Documentación, mensajes al equipo y textos de interfaz, en español. Código, identificadores, commits y ramas, en inglés.
- **Ramas y PR.** Ramas cortas y PR pequeñas contra `main`. Nunca se trabaja directamente en `main`, y nada se integra con la CI en rojo.
- **Commits.** Cada PR se divide en varios commits, uno por cambio lógico (PR-13). No se hace un único commit gigante.
- **Autoría.** Commits y PR van a nombre de la persona del equipo que encarga el trabajo. Los agentes nunca se añaden como autores, coautores ni colaboradores, ni con líneas `Co-Authored-By` ni con firmas del tipo «Generated with…» (PR-12).
- **Repositorio público** (PR-11). Nunca entran secretos, datos reales ni capturas de fuentes.
- **Cambios críticos (D09 y PR-17).** Son los que tocan:
  - permisos y visibilidad;
  - datos personales y su retención;
  - fuentes nuevas o cambios en la ingesta;
  - el motor de recomendación y su evaluación;
  - textos que afirman estados académicos;
  - migraciones de base de datos;
  - dependencias o servicios con coste;
  - despliegue y secretos.

  Todo cambio crítico es rojo. Documenta en la PR la auditoría D09 punto por punto, incluidos los casos negativos de permisos, la ausencia de datos personales y secretos y la veracidad de los textos académicos. Deja constancia de la revisión independiente y de cómo se resolvió cada bloqueo.
- **Decisiones humanas.** Si una tarea exige decidir algo nuevo que no está aprobado en `PLAN.md` o `DECISIONES.md` (decisiones abiertas `Q-xx`, fuentes nuevas sin aprobar `FU-xx`, alcance fuera de plan según `PR-14`, marca `M1`–`M5`, servicios o recursos con coste, dudas legales `Q-06`, configuración del repositorio, secretos o despliegue a producción), **basta la decisión explícita de Fernán o Juan** antes de ejecutar o integrar. Si el encargo ya contiene esa decisión, regístrala sin pedir que se repita.
- **Integración delegada.** En paquetes aprobados, cualquiera de los dos puede integrar o encargar la integración a un agente, incluso si es autor de la PR. Antes de hacerlo, comprueba la CI de la última revisión, las pruebas y los vistos buenos aplicables. Si quedan bloqueos, detente.
- **Pruebas.** Cada cambio llega con las suyas, y los permisos se prueban con casos negativos para cada actor.
- **Necesita permiso explícito de Fernán o Juan:** publicar, desplegar a producción, contactar a personas, pagar o crear recursos con coste, o cambiar la configuración del repositorio.
- **Nunca** debilites pruebas para que la CI pase ni subas secretos.

### Verificación por riesgo

Declara y justifica en el cuerpo de la PR el nivel más alto según lo que podría romperse.

- **Verde** · Documentación, pruebas o refactorización sin cambio de comportamiento. Exige CI en verde.
- **Amarillo** · Cambio de comportamiento que no sea rojo. Exige prueba de aceptación y CI en verde.
- **Rojo** · Siempre que afecte a un punto de D09, datos de instituciones o fuentes, despliegue o infraestructura (incluida la CI), seguridad, permisos, secretos, asuntos legales, privacidad o datos personales. Además de lo exigido en amarillo, requiere auditoría D09 punto por punto y revisión independiente por otra persona o por un agente que no haya elaborado el cambio.

**Dentro de las rojas**, pide el visto bueno de **Fernán o Juan** si se cambian permisos, se amplía la exposición de datos personales, se arriesga una pérdida irreversible o se debilita un control. Explica qué cambia, el riesgo y las pruebas. Basta la conformidad explícita de uno en el chat o en GitHub. Registra en la PR quién la dio y qué cubre, sin copiar conversaciones privadas. Si cambia el riesgo, vuelve a consultarlo. La revisión independiente es técnica y puede hacerla otra persona o un agente que no haya elaborado el cambio.

Para verificaciones sencillas, delega en un modelo ligero disponible, como Sol. Reserva una segunda opinión adicional para una duda concreta o un cambio especialmente delicado. Es opcional y no se ejecuta en cada PR. La CI comprueba el formato de la declaración. Quien integra verifica su contenido.

**Trazabilidad (PR-12).** Indica en el cuerpo de cada PR el harness, el modelo, el esfuerzo y quién la orquestó (o «humano»). Estos datos no atribuyen autoría. Los commits no mencionan agentes.

**Dos correcciones.** Si corriges un error por segunda vez, impide que se repita. Prioriza el código y los tipos, después una regla de lint o una prueba y, solo como último recurso, una instrucción en `AGENTS.md`.

## Al terminar cada tarea (obligatorio)

1. **Estado.** Actualiza [docs/ESTADO.md](docs/ESTADO.md): deja «Siguiente paso» al día y añade una línea con fecha en «Últimos cambios». Esa lista tiene como máximo 10 líneas; borra las más antiguas, Git conserva el historial.
2. **Decisiones.** Si se tomó alguna, regístrala en [docs/DECISIONES.md](docs/DECISIONES.md).
3. **Documentos.** Si tu cambio deja alguno desfasado (también ARQUITECTURA, apartados 12–14, y el README), corrígelo en la misma PR. Si ya no sirve, bórralo.
4. **Issue.** La PR cita el ID del paquete (por ejemplo «I1-05») y cierra su issue.
5. **Resumen.** Cuenta a la persona qué hiciste, cómo comprobarlo y qué queda pendiente.

## Repositorio limpio

- `docs/` tiene seis documentos vivos (PR-14). Antes de crear uno nuevo, actualiza los que existen.
- No van al repositorio informes de sesión, borradores, copias ni material histórico.
- Si el código y un documento no coinciden, manda el código y se corrige el documento.
