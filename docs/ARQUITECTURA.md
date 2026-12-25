# Erasmust · Arquitectura

**v1 · 30/11/2026 · Documento vivo.** Explica **cómo es y cómo se construye** la plataforma. **Qué se hace y en qué orden** está en [PLAN.md](PLAN.md); lo decidido, en [DECISIONES.md](DECISIONES.md).

Guía rápida del documento:
- Apartados 1–8: qué tiene que cumplir el sistema, su división, su dominio, sus flujos, sus estados, sus permisos y los requisitos no funcionales.
- Apartado 9: las decisiones técnicas (ADR).
- Apartado 10: las condiciones para obtener guías.
- Apartado 11: el plan resumido.
- **Apartado 12: cómo está construido el código hoy.**
- **Apartado 13: el modelo de datos de cada módulo.**
- **Apartado 14: recetas para añadir piezas sin inventar.**

Si este documento y el código no coinciden, manda el código y se corrige el documento. Pilotos: Ingeniería del Software (URJC) y Ciencia e Ingeniería de Datos (UAM), D14. El conocimiento de cada universidad está en [DOMINIO.md](DOMINIO.md).

## 1. Qué tiene que cumplir

**Objetivo:** la plataforma completa (D12), construida por incrementos. Habrá interfaz funcional desde el primero y el acabado visual llegará al final de la primera iteración, como pidió el equipo.

| Condición | De dónde sale | Qué implica |
| --- | --- | --- |
| Preparación autónoma y colaboración universitaria | D01 | El núcleo funciona con fuentes públicas verificadas. La entrada desde el campus dependerá de cada acuerdo y de adaptadores opcionales |
| La IA recomienda y la universidad decide | D05, CV-02 | El motor está separado de cualquier «aprobación». Los actos oficiales ocurren fuera y aquí, como mucho, se constatan |
| Memoria desde el inicio | D04 | Todo análisis queda ligado a versiones inmutables de sus fuentes |
| Gratuidad inicial para estudiantes | D06 | Medir el coste de operación y la reutilización efectiva de análisis |
| Reglas propias de cada institución | CV-01 | Vocabulario, normas, créditos y periodos son datos con ámbito y vigencia, nunca constantes en el código |
| Datos con permiso y mínimos datos personales | PR-04, D13 | Cada fuente registra sus condiciones de uso, y las fuentes no guardan datos personales |
| Revisión independiente de los cambios críticos | D09 | Los módulos críticos son identificables: permisos, motor y fuentes |
| Equipo pequeño que trabaja con agentes | Lecciones del proyecto anterior | Una aplicación, un lenguaje, un entorno que funcione en Windows y una CI rápida |

## 2. Contexto

```mermaid
flowchart LR
  V[Visitante] --> EA
  E[Estudiante] --> EA
  C[Coordinación] --> EA
  U["Universidad / ORI"] --> EA
  T[Equipo] --> EA
  EA[[Erasmust]]
  EA -->|lee| W["Webs universitarias:<br/>guías, planes, oferta, convocatorias"]
  EA -->|analiza, sin datos personales| IA[Proveedor de IA]
  EA -->|avisa| M[Correo]
  EA -.->|más adelante| X["OLA / EWP · SIGMA / MoveON · SSO institucional"]
```

**Límite del sistema.** Adjudicar, firmar, matricular y reconocer ocurren en los sistemas oficiales. La plataforma prepara, recomienda y guarda versiones. Como mucho, constata que un acto oficial ocurrió, con el sistema, la fecha y el autor.

## 3. División (aprobada)

```mermaid
flowchart TB
  subgraph P["Puertas · una por actor, sin reglas de negocio"]
    P1[Pública] ~~~ P2[Estudiante] ~~~ P3[Coordinación] ~~~ P4[Universidad] ~~~ P5[Equipo]
  end
  subgraph N["Núcleo · por capacidades, compartido"]
    N1[Instituciones y oferta] ~~~ N2[Catálogo académico] ~~~ N3[Fuentes y evidencia]
    N4[Motor académico] ~~~ N5[Memoria] ~~~ N6[Movilidad del estudiante]
    N7[Colaboración y revisión] ~~~ N8[Seguimiento] ~~~ N9[Servicios y comunidad]
  end
  subgraph B["Base común"]
    B1[Identidad y permisos] ~~~ B2[Auditoría] ~~~ B3[Notificaciones] ~~~ B4[Puerto de IA] ~~~ B5[Archivos] ~~~ B6[Cola de trabajos]
  end
  P --> N --> B
  W[["Proceso en segundo plano:<br/>ingesta, extracción, análisis"]] --> N
```

| Módulo | Responsabilidad | Incremento |
| --- | --- | --- |
| Instituciones y oferta | Instituciones, centros, titulaciones y planes por cohorte. Programas, convocatorias, convenios y plazas. Normas con ámbito, vigencia y fuente. Vocabulario de cada institución | 1 (mínimo), 3 |
| Catálogo académico | Un único modelo para asignaturas de origen y de destino: identidad por el código del emisor, ediciones por curso, créditos como valor exacto más su sistema, periodo e idiomas del emisor, contenidos y resultados de aprendizaje | 1 |
| Fuentes y evidencia | Localizar, capturar, versionar y extraer fuentes. Registrar sus condiciones de uso. Fragmentos citables, calidad y cobertura | 1 |
| Motor académico | Asignaturas candidatas, comparación con evidencia, normas aplicables, bloques N:M sin contar créditos dos veces, estados (recomendada, condicional, sin evaluar) y abstención | 2 |
| Memoria | Reutilizar análisis por versión, detectar cambios y marcar lo afectado. Precedentes declarados o institucionales | 2 (mínima), 4 |
| Movilidad del estudiante | Contexto del estudiante, destinos en estudio, preparación de la candidatura (orden de preferencias y documentos), propuestas (borrador → versión → exportación) y espacio personal | 2, 3, 6 |
| Colaboración y revisión | Compartir una versión exacta, invitar a coordinación con ámbito y vigencia, comentarios y revisión | 5 |
| Seguimiento | Hitos y plazos con fuente, tareas, hechos externos constatados e indicadores agregados | 6, 7 |
| Servicios y comunidad | Información práctica y comunidad (D10) | 8 |
| Base común | Cuentas, membresías y roles con ámbito y vigencia, con **una única decisión de autorización**. Auditoría, avisos y correo, archivos, cola de trabajos y puerto de IA, que registra ejecuciones y coste sin datos personales | 0 |

**Reglas de convivencia entre módulos**
1. **Cada módulo es dueño de sus datos.** Nadie lee las tablas de otro: le pide lo que necesita a través de su interfaz.
2. **Las puertas muestran y piden;** las reglas viven en el núcleo.
3. **Una sola decisión de autorización.** Cada operación pregunta si este actor puede hacer esto sobre esto. Poder leer algo no da permiso para revisarlo.
4. **Lo versionado no cambia.** Los análisis y las propuestas guardadas apuntan a versiones exactas de fuentes y normas.
5. **La IA está detrás de un puerto.** Se puede cambiar de proveedor o apagarla, y el resto sigue funcionando.
6. **Las dependencias van en un solo sentido:** puertas → núcleo → base. Dentro del núcleo no hay ciclos, y la CI comprueba los límites.

**Capacidad y sostenibilidad por comprobar**
- **Volumen.** Antes de ampliar la cobertura, hay que comprobar la carga de la web y de la base de datos en los picos de solicitudes y acuerdos.
- **Carga pesada.** Descargar guías, extraer y analizar con IA va en el proceso en segundo plano. Si hace falta más capacidad, se añaden procesos sin tocar la web.
- **Coste de IA.** La reutilización depende de que coincidan las entradas y sigan vigentes las versiones necesarias. Hay que medir la frecuencia y el ahorro real (H-07).
- **Web.** No guarda estado, así que se pueden ejecutar varias copias.
- **Crecimiento.** Si algún módulo llega a necesitar escalar por separado, por ejemplo la ingesta, sus límites permiten sacarlo como servicio sin reescribir.
- **Coste del servicio.** Para evaluar la gratuidad (H-09), incluir infraestructura, análisis, mantenimiento de fuentes, revisión y soporte. Los intervalos entre versiones de I2-13 no miden horas de trabajo activo.

## 4. Modelo de dominio

| Concepto | Qué es |
| --- | --- |
| Institución, centro, titulación | La estructura de cada universidad, con su propio vocabulario |
| Plan y cohorte | Versión del plan de estudios. La cohorte (año de ingreso) determina el plan aplicable |
| Programa, convocatoria | Erasmus+ KA131, Munde, etc. La convocatoria es programa × institución × curso, con plazos y fuente |
| Convenio, oferta | El convenio une la institución de origen y la de destino. La oferta son las plazas de un convenio para una titulación en una convocatoria: meses, nivel e idioma requerido |
| Asignatura → edición | La identidad es emisor + código. La edición es por curso: créditos (valor, sistema), periodo, idiomas, contenidos y resultados |
| Fuente → captura → fragmento | Documento o URL con sus condiciones de uso. La captura es una versión inmutable con huella y fecha. El fragmento es un texto citable con su localizador |
| Norma → veredicto | Regla con ámbito, vigencia y fuente. El veredicto es «cumple», «no cumple» o «no se puede comprobar» |
| Contexto del estudiante | Institución, titulación, plan, asignaturas que quiere cursar fuera, periodo e idiomas. No incluye el expediente oficial |
| Análisis → recomendación | Las entradas son el contexto, el destino y las versiones exactas de ediciones y normas. La salida son bloques N:M con estado, evidencias y dudas, y el modelo usado |
| Propuesta → borrador → versión | El borrador es privado y editable. La versión es inmutable y se exporta o se comparte. Más adelante habrá revisión, que nunca equivale a «aprobada» |
| Precedente | Decisión real, positiva o negativa, declarada por un estudiante o institucional con autoridad y fecha. Nunca es una regla |
| Hecho externo | Acto oficial constatado: sistema, fecha, autor y versión a la que se refiere |

**Invariantes**
1. Los créditos son un par: valor decimal exacto y sistema. No se convierten entre sistemas sin una norma que lo diga.
2. Periodo e idioma son los del emisor. Si están vacíos, cuentan como no confirmados. Lo desconocido no es incompatible.
3. Capturas, ediciones publicadas, análisis y versiones de propuesta son inmutables.
4. Un análisis se identifica por la huella de sus entradas, incluidas las versiones de los modelos. Mismas entradas, mismo análisis reutilizado. Un análisis parcial (sin el juicio del LLM) nunca se reutiliza como completo.
5. Una asignatura de destino no aparece en dos bloques de la misma propuesta, ni se cuentan créditos dos veces.
6. Toda afirmación de una recomendación cita un fragmento que la contiene literalmente. Si no hay cita, no se afirma.
7. Nada se muestra como «aprobado» o «reconocido» salvo que haya un hecho externo constatado.
8. El borrador es privado. Solo se ve lo que el estudiante comparte, y solo en la versión que compartió.

## 5. Flujos clave y sus errores

**5.1 Obtener una guía (proceso en segundo plano)**
1. El conector de la universidad lista las guías de un plan y curso.
2. Antes de descargar, comprueba las condiciones de la fuente: robots.txt, reservas y aviso legal. Si hay reserva, no descarga: guarda solo el enlace y lo registra.
3. Descarga a un ritmo moderado e identificándose como bot.
4. Calcula las huellas del archivo y del texto normalizado (AR-13). Si la del texto no ha cambiado, termina.
   En `unchanged`, `fileSha256` y `normalizerVersion` corresponden a la respuesta recibida. Si los bytes son distintos, `fileKey` queda a `null` porque se descartan. `retainedOriginal` identifica la clave, la huella y la versión de normalización de la captura conservada.
5. Guarda la captura y extrae el texto, los campos y los fragmentos. **Elimina los datos personales**: nombres y correos del profesorado.
6. Control de calidad. Si faltan campos críticos o son dudosos, la guía pasa a la cola de revisión del equipo.
7. Publica la nueva edición. Los análisis que dependían de la versión anterior pasan a «a revisar».

*Si algo falla:*
- **Caída o tiempo agotado:** reintentos con espera creciente. Si persiste, la fuente pasa a «no disponible» y se conserva su última versión.
- **Formato desconocido:** revisión manual.
- **Cambio sospechoso,** por ejemplo una guía vacía: no se publica.

**5.2 Pedir un análisis para un destino**
1. El estudiante elige destino. La autorización comprueba que el contexto es suyo.
2. Se calcula la huella de las entradas. Si ya existe un análisis con esa huella, se devuelve al momento.
3. Si no existe, se encola un trabajo y la interfaz muestra «analizando».
4. El proceso en segundo plano (ADR-020):
   - **capa base, reproducible y sin llamadas externas:** filtra por periodo e idioma solo con norma y dato conocido, ordena las candidatas por similitud multilingüe frente al catálogo elegible completo, se queda con las K primeras y conserva sus puntuaciones iniciales por par para el modo parcial sin recalcularlas sobre el subconjunto recortado (D30, #338);
   - **LLM:** juzga esas K candidatas y devuelve afirmaciones con citas, y **cada cita se verifica literalmente**; la que no aparece en la fuente se descarta;
   - aplica las normas (las de créditos, al bloque o a la propuesta);
   - forma los bloques N:M;
   - asigna un estado a cada bloque.
5. Guarda el análisis y avisa a la interfaz.

En I2-06a, la versión `i2-06a.v4` aplica el mismo conjunto de normas a las dependencias, los veredictos y los documentos que recibe el adaptador. El motor resuelve primero la cadena de versiones, con su ámbito y fecha, y descarta las que carecen de fuente segura o parámetros válidos. Una sucesora caducada mantiene sustituida la versión anterior.

El POST de `/api/estudiante/analisis` recibe el destino y permite comprobar los identificadores de contexto y propietario frente a la sesión. Rechaza parámetros académicos adicionales. La cola solo transporta `analysisId`. Al procesar trabajos pendientes de `i2-06a.v1`, `i2-06a.v2` o `i2-06a.v3` se utiliza la versión vigente. Las entregas repetidas de trabajos terminados conservan su resultado histórico. El worker vuelve a leer el contexto autorizado, verifica la institución de origen y evalúa las condiciones vigentes al ejecutar. Una entrega tardía con un contexto que ya no corresponde solo puede marcar como fallido un análisis que siga en ejecución. Las opciones de cálculo de los ensayos internos se pasan explícitamente en ambas etapas.

La solicitud y el worker comprueban el interruptor del servidor antes de reutilizar un completo. Si la IA está apagada al ejecutar, incluso un resultado sin candidatas queda parcial. El titular conserva acceso a sus resultados anteriores.

En la solicitud, si coincide la huella vigente y el resultado del titular es posterior al último guardado de su contexto, se devuelve el mismo identificador. Si la selección se ha restaurado desde entonces, se copian las evidencias y dependencias vigentes a un resultado nuevo, sin otra llamada al adaptador. El análisis histórico conserva su fecha. La comparación de créditos sigue exigiendo las ediciones de entrada y la selección sin cambios desde el análisis (D20).

El Motor, Inicio, el Explorador y las comprobaciones del borrador filtran las ediciones de origen por el plan del perfil o, en su ausencia, por los planes vigentes del grado. Una asignatura conservada de otro plan queda fuera del cálculo y se omite el total de la selección incompleta. En el Explorador, un resultado pendiente de revisión mantiene el enlace al Motor y deja de aportar créditos a la ordenación.

El puerto valida también las respuestas leídas de caché. Si detecta datos personales en citas, justificaciones o dudas del modelo, descarta la salida y el análisis pasa al modo parcial. En las dudas generales conserva solo enlaces de las guías de origen, las candidatas seleccionadas y las normas aplicables. Para las dudas de cada bloque resuelve primero sus miembros, incluidos los descartes por duplicación. Solo admite enlaces de sus guías y fragmentos o de las normas aplicables de periodo, idioma y créditos de bloque. La carga mínima se comprueba sobre la propuesta. El filtro actúa antes de guardar en caché y al leerla. Cuando el enlace almacenado de un fragmento es inseguro, la cita verificada conserva su ID y literal y omite el enlace. Los códigos numéricos que coinciden con patrones de datos personales pueden provocar abstención.

El modelo compara temarios. El evaluador local determina el cumplimiento de las normas. Antes de guardar una respuesta y al leer la caché, el puerto comprueba las justificaciones, los mensajes y los códigos de duda. Un filtro léxico en español e inglés detecta expresiones de calendario, idioma de docencia y carga académica y activa el modo parcial. El filtro puede pasar por alto paráfrasis o descartar texto temático por ambigüedad. La verificación de una cita demuestra su literalidad, sin garantizar la interpretación del modelo.

El puerto puede retirar un total final en ECTS de una frase temática de estructura simple. Exige que coincida exactamente con los dos lados del bloque tras deduplicar y que cada tema aparezca en el título, el temario o los resultados de aprendizaje de alguna de las ediciones que quedan en el bloque. Para esa comparación se normalizan mayúsculas, tildes y separadores. Las citas literales se mantienen intactas. Si el catálogo contiene un importe que el análisis no puede representar con sus 18 decimales, se descarta la respuesta que lo propone y se pasa al modo parcial. Si el bloque tampoco puede representarse en ese modo, se omite y se añade la duda `unsupported_credit_precision`. La clasificación de candidatas mantiene su tratamiento de los créditos.

*Si algo falla:*
- **El proveedor de IA no responde o la IA está apagada:** reintentos. Si persiste, el análisis queda **parcial**: todo `sin_evaluar`, con las candidatas ordenadas («parecido de temario, sin evaluar») y los veredictos de las normas con su cita. Se repite cuando vuelve la IA.
- **Faltan guías:** el bloque queda «sin evaluar», nunca una suposición.
- **Se supera el techo de coste:** cola con prioridad y aviso al equipo.

**5.3 Preparar la propuesta**
1. El borrador se guarda solo. Si dos ventanas editan a la vez, se detecta el conflicto y el estudiante elige qué conservar.
2. «Guardar versión» crea una versión inmutable. La operación lleva un identificador único para que un reintento no la duplique.
3. Al exportar se genera el documento a partir de esa versión, con fuentes y dudas, y marcado como «no oficial».

*Si algo falla:*
- **La sesión caduca:** no se pierde lo escrito.
- **Respuesta incierta:** se consulta el estado antes de repetir.

## 6. Estados

| Objeto | Estados |
| --- | --- |
| Captura de fuente | descubierta → descargada → extraída → en revisión → publicada · no disponible · reservada (no se descarga) |
| Análisis | en cola → en curso → completado · fallido · a revisar (cambió una fuente) |
| Propuesta | borrador → versión guardada → exportada o compartida → en revisión, cuando haya colaboración → cambios solicitados · sin observaciones |
| Hecho externo | declarado por el estudiante → constatado (sistema, fecha, autor) · anulado |
| Trabajo en segundo plano | en cola → en curso → hecho · reintentando · fallido definitivo |

## 7. Permisos

| Operación | Visitante | Estudiante | Coordinación* | Universidad u ORI* | Equipo |
| --- | --- | --- | --- | --- | --- |
| Ver la oferta y el catálogo públicos | ✔ | ✔ | ✔ | ✔ | ✔ |
| Contexto, lista y análisis propios | — | ✔ solo los suyos | — | — | Soporte con consentimiento, registrado |
| Borrador, versión, exportar y compartir | — | ✔ | — | — | — |
| Ver una versión compartida | — | ✔ | ✔ si se le compartió | — | — |
| Comentar o pedir cambios (revisión) | — | — | ✔ asignada, con ámbito y vigencia | — | — |
| Hechos externos | — | Declarar | Constatar en su ámbito | Constatar en su ámbito | — |
| Indicadores agregados | — | — | Su ámbito | Su ámbito, sin datos individuales salvo permiso | Globales |
| Roles de su institución | — | — | — | Administración institucional | Alta de instituciones |
| Fuentes, catálogo y normas | — | Avisar de un error (opcional) | Proponer correcciones | Proponer correcciones | ✔ curar y publicar |

*Coordinación y universidad llegan con la colaboración (incrementos 5–7).

**Reglas:**
- Poder leer algo no da permiso para revisarlo.
- La decisión mira **qué** se pide y **sobre qué**: `authorize(actor, action, resource)` (ADR-017). Una membresía con ámbito de institución solo cuenta sobre recursos de esa institución. Coordinación y universidad serán membresías con ámbito, no un sistema aparte.
- La administración nunca revisa.
- El equipo nunca revisa ni aprueba académicamente.
- Todo pasa por la decisión de autorización central.
- Cada fila se prueba con casos negativos para cada actor.

## 8. Requisitos no funcionales

| Área | Requisito | Cómo se comprueba |
| --- | --- | --- |
| Privacidad | Datos personales mínimos, alojados en la UE; borrado a petición; nada personal al proveedor de IA | Revisión del esquema, pruebas y contratos con proveedores |
| Seguridad | Autorización central, pruebas negativas por actor, MFA para equipo y coordinación, secretos fuera del código | Suite de permisos en la CI |
| Coste | Techo mensual que fija el equipo; coste por análisis medido; reutilización por versión | Panel de coste |
| Rendimiento | Páginas en menos de 2 s (p95); análisis asíncrono con progreso, con objetivo de menos de 2 min | Métricas |
| Disponibilidad | Sin SLA al principio; copias diarias; restauración probada (RPO de 24 h) | Prueba periódica de restauración |
| Accesibilidad | WCAG 2.2 AA como objetivo | Revisión automática y manual |
| Idiomas | Interfaz en español e inglés; contenidos en cualquier idioma; vocabulario por institución | Pruebas de interfaz |
| Mantenibilidad | Límites de módulos verificados; CI por PR de menos de 10 min; entorno que funciona en Windows sin scripts POSIX; un solo lugar para las instrucciones de los agentes | CI |
| Observabilidad | Registros estructurados sin datos personales; errores, trabajos y coste de IA | Paneles |
| Calidad de datos | Procedencia, fecha y cobertura visibles en cada dato académico | Panel del equipo |

## 9. Decisiones técnicas (ADR resumidos)

| ADR | Propuesta | Alternativas | Por qué | Estado |
| --- | --- | --- | --- | --- |
| 001 | Tres capas en un monolito modular, con un proceso en segundo plano | Por actor; microservicios; por etapas del ciclo | Apartado 3 | **Aceptada (AR-01)** |
| 002 | TypeScript en todo: Next.js para la web y la API, Node para el proceso en segundo plano | Python con Django; Next.js con FastAPI | Un solo lenguaje para un equipo pequeño y sus agentes, experiencia previa y tipos compartidos entre web y núcleo | **Aceptada (AR-02)** |
| 003 | PostgreSQL gestionado (proveedor según ADR-008) como única base: datos, búsqueda de texto y vectores (pgvector). ORM con migraciones versionadas (Drizzle). La autorización vive en la aplicación | Supabase con RLS como frontera principal; base vectorial aparte; NoSQL | Integridad relacional para versiones y permisos, una sola pieza que operar y menos complejidad que la RLS del proyecto anterior | **Aceptada (AR-02)** |
| 004 | Cola de trabajos sobre PostgreSQL (pg-boss) | Redis con BullMQ; un servicio gestionado | Sin infraestructura extra y transaccional con los datos | **Aceptada (AR-02)** |
| 005 | Autenticación con Better Auth sobre nuestra base: correo con enlace o contraseña e invitaciones. SSO institucional más adelante | Auth.js; Supabase Auth; Clerk | Sin coste por usuario, datos propios y ampliable | **Aceptada (AR-02)** |
| 006 | Puerto de IA propio. Proveedor y modelos se eligen con la evaluación del motor, valorando los que se puedan pagar con créditos de estudiante (D16). Caché por versiones y registro de coste | Atarse a un SDK desde el inicio | Cambiar de proveedor o de modelo sin tocar el núcleo | Puerto aceptado; proveedor aplazado al incremento 2 (AR-04) |
| 007 | Ingesta propia: conectores por tipo de fuente (HTML, PDF, formularios con navegador automatizado) y extracción con IA y reglas. Aportación opcional de guías prevista en M7-06 (D13) | Solo subida por estudiantes; comprar datos | Cobertura y actualidad; condiciones legales en el apartado 10 | **Aceptada como principio (AR-02)**; se concreta en el incremento 1 |
| 008 | Despliegue gestionado de la web, el proceso en segundo plano y PostgreSQL, en la UE y con copias automáticas. Entornos de desarrollo, pruebas y producción. Antes de elegir proveedor se revisan los créditos y planes gratuitos de estudiante (D16): Azure for Students, Google Cloud, GitHub Student Developer Pack | VPS propio; todo serverless | Poca operación, bajo coste y datos en la UE | **Aceptada: Azure for Students en la UE, Neon como alternativa (AR-03)** |
| 009 | Un único repositorio en la organización de GitHub (D15), organizado como monorepo con pnpm: `apps/web`, `apps/worker` y `packages/*` por módulo. Límites comprobados en la CI, PR pequeñas, `main` protegida y revisión por riesgo según D09 y PR-17 | Varios repositorios; sin límites automáticos | Un solo lugar y contexto completo para los agentes (D09) | **Aceptada (AR-02)** |
| 010 | Pruebas unitarias (Vitest), de integración contra PostgreSQL real y de extremo a extremo de los flujos críticos (Playwright). Matriz de permisos con casos negativos. La evaluación del motor es una suite aparte | Solo extremo a extremo; sin integración real | Las pruebas de permisos con sesiones reales fueron lo que más protegió en el proyecto anterior | **Aceptada (AR-02)** |
| 011 | Componentes accesibles (Tailwind y shadcn/ui), sin identidad visual definitiva hasta el final de la primera iteración | Diseño propio desde cero | Funcional desde el primer día y acabado al final, como pidió el equipo | **Aceptada (AR-02)** |
| 012 | El proceso en segundo plano se despliega como **Azure Container Apps Jobs**. Hay tres modos: programado (ingesta periódica), manual y por eventos (escala con la longitud de la cola de pg-boss). No hay una réplica siempre encendida | Réplica siempre encendida (unos 14 $ al mes); funciones serverless | Coste casi nulo sin trabajo, con la misma imagen y el mismo código | **Aceptada (AR-07)**. El worker va en su propio entorno estándar, porque el de la web es *express* y no admite Jobs (AR-11) |
| 013 | **Archivos** (capturas de fuentes y exportaciones) en Azure Blob Storage, privado, LRS y en `spaincentral`, a través de `@ea/files`. En desarrollo y en pruebas, sistema de archivos local. La clave de cada archivo es su huella SHA-256 | Guardarlos en PostgreSQL (`bytea`); otro proveedor | Barato, privado, deduplicado por contenido y sin hinchar la base | **Aceptada (AR-07)**. Con I1-16, las capturas van en su propio espacio (prefijo `captures/`), separadas de las exportaciones, para que la retención no toque estas (D18) |
| 014 | **No hay claves foráneas entre esquemas de módulos distintos.** Un módulo guarda el identificador de otro y lo valida con su API pública. Dentro de un módulo, sí hay claves foráneas | Claves foráneas entre esquemas | Cada módulo es dueño de sus datos y de sus migraciones (regla 1 del apartado 3) | **Aceptada (AR-07)** |
| 015 | **Navegador automatizado** (Playwright) solo en los conectores que lo necesiten, decidido en la evaluación de cada fuente. Si hace falta, va en una imagen de worker aparte | Navegador en todos los conectores | Imagen ligera y menos coste en el caso normal (HTML y PDF) | **Aceptada (AR-07)** |
| 016 | **Textos de interfaz en catálogos de mensajes** (next-intl) desde el incremento 1: solo español al principio y el inglés en el acabado. Las rutas van en español | Textos fijos en los componentes | El requisito de idiomas (apartado 8) sin reescribir pantallas después | **Aceptada (AR-07)** |
| 017 | **Autorización por recurso y ámbito:** `authorize(actor, action, resource)`, con el recurso como unión cerrada (global, de una institución o de un usuario). El recurso se construye con datos leídos de la base, nunca de la petición. Se hace en I1-15 | Mantener `authorize(actor, action)` hasta el incremento 5; un sistema de permisos aparte para universidades | Coordinación y universidad son membresías con ámbito; cambiar la firma ahora es barato | **Aceptada (AR-08)** |
| 018 | **Catálogo global, datos privados por institución:** catálogo y fuentes públicas sin `tenant_id`. Los datos internos de cada universidad irán en tablas con ámbito de institución cuando existan | Multiinquilino completo desde ya | El catálogo público es uno solo; sin complejidad antes de tener datos privados | **Aceptada (AR-09)** |
| 019 | **Auditoría protegida en la base:** un disparador impide modificar o borrar `audit.event`. Mientras la aplicación se conecte como administrador, solo protege frente a errores; la protección frente a la aplicación llega con el usuario sin privilegios de S-02. Solo guarda identificadores, así que borrar una cuenta (S-07) no obliga a tocarla. Se hace en S-15 | Protegerla solo en el código; hacerlo en S-07, antes de estudiantes reales | Permite comprobar la trazabilidad con la universidad desde los primeros datos | **Aceptada (AR-10)** |
| 020 | **Motor en dos capas medidas por separado.** Capa base reproducible y sin llamadas externas: filtros solo con norma y dato conocido (periodo e idioma; los créditos, al bloque), similitud multilingüe y top-K. El LLM solo juzga esas K, con cita verificada. Con la IA apagada, todo queda `sin_evaluar` y el análisis es parcial. La misma métrica (recall@K y aciertos) para las dos capas | Solo el LLM sobre todo el catálogo; solapamiento de términos como filtro (no funciona entre español e inglés) | Funciona con la IA apagada, reduce el coste y permite decidir proveedor y gasto (I2-01) con números | **Aceptada (AR-12)** |

## 10. Guías docentes: cómo las obtenemos (D13)

**La plataforma obtiene las guías (D13).** Si falta una, M7-06 prevé que el estudiante pueda indicar un enlace oficial o aportar un PDF. Esta vía está pendiente de implementación. Las reservas de la fuente se respetan también en aportaciones manuales.

La aportación quedará en privado, «Sin verificar», fuera del análisis y del catálogo compartido hasta que el equipo compruebe fuente, edición, vigencia y citas. Se eliminarán los datos personales al extraer. Antes de aceptar archivos reales se resolverá Q-06 para documentos de terceros y se definirán acceso, validación de enlaces y archivos, retención y borrado verificable. Probar con datos ficticios el rechazo, el aislamiento entre cuentas y el borrado. Aplicar D09 y PR-17.

**Condiciones para hacerlo de forma legítima.** Es una lectura preliminar, no asesoramiento jurídico; hay que consultar a un profesional antes del lanzamiento público.
1. **Minería de textos.** El artículo 67 de la Ley de Propiedad Intelectual (TRLPI), que traspone la Directiva europea 2019/790, permite reproducir y extraer obras de acceso lícito para analizarlas sin pedir permiso. La excepción no se aplica si el titular se lo ha reservado expresamente; en internet, la reserva debe ser legible por máquina. Las copias se pueden conservar el tiempo necesario para ese fin.
2. **Solo acceso lícito:** páginas públicas. Nada que exija iniciar sesión ni que obligue a saltarse protecciones.
3. **Respetar las reservas.** Se revisan robots.txt, los metadatos y las condiciones de cada web. Si hay reserva, solo se guarda el enlace.
4. **No republicar.** El catálogo público muestra únicamente código, título, créditos, periodo, idiomas, fecha de captura y enlace al original. Los fragmentos quedan reservados para las funciones que necesiten citas breves como evidencia.
5. **Sin datos personales.** Al extraer se eliminan los nombres y correos del profesorado.
6. **Buen comportamiento técnico:** ritmo moderado, bot identificado y descarga solo si la guía cambió.
7. **La ley de reutilización del sector público no ampara este uso.** Excluye los documentos de las universidades que no sean datos de investigación.
8. **Retención (D18, I1-16).** El original de una guía o un listado con datos del profesorado vence en la primera fecha entre 30 días tras publicar o rechazar y 90 días desde la captura. Sin una decisión final, vence a los 90 días. El worker borra los bytes bajo `captures/` cuando vencen todas las capturas que comparten la clave. En disco local también elimina los archivos de escrituras interrumpidas sin referencias activas y los temporales de escritura al alcanzar 90 días desde su última modificación. Comprueba las referencias con el mismo bloqueo que usa la captura. Cada raíz de almacenamiento local corresponde a una única base de datos. Los metadatos, huellas y fragmentos limpios se conservan. Borrado el original, **la prueba de una cita es el fragmento limpio más la huella del texto de su captura**. Azure aplica una red de seguridad a `files/captures/` cuando el blob supera los 120 días desde su creación. El *soft delete* conserva durante siete días los blobs eliminados por el worker o por la política. [Ciclo de vida de Azure Blob Storage](https://learn.microsoft.com/azure/storage/blobs/lifecycle-management-policy-delete).

**Dificultad técnica.** Cada universidad publica de una forma distinta: PDF, HTML, formularios y varios idiomas. Por eso habrá conectores por tipo de fuente y se priorizará por demanda: primero las dos universidades piloto y los destinos de sus titulaciones.

## 11. Plan de construcción hasta la plataforma completa

Resumen. **El detalle (paquetes de trabajo, criterios de «hecho» y lo que queda fuera) está en [PLAN.md](PLAN.md).**

| Incremento | Entrega, siempre con interfaz funcional | Listo cuando |
| --- | --- | --- |
| 0 · Esqueleto | Repositorio, CI, despliegue, identidad y módulos vacíos con sus límites. Puertas mínimas de estudiante y de equipo | Un estudiante crea su cuenta y entra; el equipo entra en el back-office; la CI está en verde |
| 1 · Datos | Conectores de las dos universidades piloto (URJC y UAM) y de 3–5 destinos de cada titulación. Captura, extracción, revisión y catálogo con versiones | Hay guías reales con procedencia, revisadas en el back-office |
| 2 · Motor y propuesta | Análisis para un destino con citas verificadas. Propuesta con borrador, versión y exportación. Memoria mínima y puerta de evaluación | La evaluación no da errores críticos y un estudiante real exporta una propuesta |
| 3 · Oferta y comparación | Convocatorias y plazas, cribado de todos los destinos de la titulación, destinos en estudio y comparación | El estudiante compara su oferta real |
| — | **Fin de la primera iteración: acabado visual** (fase M de PLAN.md) | La marca aplicada, en español e inglés |
| 4 · Escala de datos | Más universidades de Madrid y más destinos, detección de cambios y panel de cobertura | Se conoce el coste de incorporar una titulación |
| 5 · Colaboración | Compartir versiones, invitar a coordinación, comentarios, revisión y correo | Una coordinación revisa una versión exacta |
| 6 · Seguimiento | Plazos con fuente, tareas, hechos externos y espacio personal | — |
| 7 · Universidad | Administración institucional, panel de la ORI, indicadores agregados y SSO si hace falta | — |
| 8 · Integraciones y servicios | OLA y EWP según admisión; servicios y comunidad (D10) | — |

En paralelo van dos líneas: **S** (seguridad y operación; lo obligatorio, antes de tener estudiantes reales) y **M** (marca, diseño y experiencia; termina antes del acabado visual).


## 12. Cómo está construido (estado real del código)

### 12.1 Mapa del repositorio

| Ruta | Qué es | Capa |
| --- | --- | --- |
| `apps/web` | Next.js (App Router): las **puertas** (páginas por actor), el catálogo público (`/catalogo`) y la API (`app/api`) | Puertas |
| `apps/worker` | Proceso en segundo plano (trabajos) y comandos de administración (`src/commands`) | Puertas / proceso |
| `packages/core/*` | Módulos del **núcleo**: `institutions`, `catalog`, `sources`, `engine`, `memory`, `mobility`, `collaboration`, `tracking` y `services` | Núcleo |
| `packages/base/*` | **Base común**: `db`, `identity`, `audit`, `notifications`, `ai-port`, `files`, `jobs` y `error-reporting` | Base |
| `infra/` | Bicep: `platform.bicep` (registros, entorno de Container Apps, PostgreSQL con TLS obligatorio y la regla de AR-14, correo y Blob Storage para archivos), `web.bicep` (la web) y `worker.bicep` (el proceso en segundo plano, como Container Apps Job en su propio entorno estándar). `postgres-firewall.mjs check` comprueba las reglas de PostgreSQL en `pruebas` y retira las antiguas `ea-outbound-*`. Los comandos `open` y `close` gestionan las aperturas de los runners (S-03) | — |
| `.github/` | Flujos (`ci`, `pr-body`, `deploy`, `admin-team-role`, `backup-restore-drill` y `worker-watch`, con acciones fijadas por SHA) y `dependabot.yml` (actualización semanal) | — |
| `tests/` | Pruebas transversales: módulos, integración (`tests/integration`) y extremo a extremo (`tests/e2e`) | — |
| `docs/` | Los documentos vivos | — |
| `brand/` | Entregables finales de marca. Se crea en la fase M (PLAN.md) | — |

### 12.2 Estado de cada módulo

| Paquete | Estado a 02/12/2026 | Incremento en que se llena |
| --- | --- | --- |
| `@ea/db` | Hecho: cliente Drizzle (`pg`), migraciones y conexiones separadas con `getDb()` y `getAdminDb()` (S-02) | 0 |
| `@ea/identity` | Hecho: Better Auth (correo y contraseña, verificación de correo, recuperación de contraseña por correo con envío en segundo plano mediante `after()` en `apps/web`, revocación de sesiones y auditoría, borrado de cuenta a petición con contraseña obligatoria en `/cuenta/seguridad`, registro de limpiezas previas al borrado `registerAccountDeletionCleanup` para módulos del núcleo sin claves foráneas entre esquemas en S-17 / ADR-014 y auditoría `user.deleted` sin datos personales, solo TOTP y códigos de respaldo con regeneración auditada y `otp` desactivado, límite de intentos en base de datos con `x-envoy-external-address` tras el proxy de Container Apps), alta atómica con reparación segura de usuarios sin membresía (S-08), limpieza idempotente de `session`, `verification` y `rate_limit` caducados (S-07), membresías con ámbito y vigencia, **`authorize()`**, `getActor()` y comandos de administración (`grant-team`, `revoke-team`, `repair-memberships` y `prune-identity`) | 0 |
| `@ea/audit` | Hecho: eventos de solo inserción, sin datos personales, protegidos en PostgreSQL por el disparador `audit_event_append_only` contra `UPDATE`, `DELETE` y `TRUNCATE` (S-15 / ADR-019) | 0 |
| `@ea/notifications` | Hecho: puerto de correo (`console`, `file` y `azure`) | 0 |
| `@ea/error-reporting` | Hecho: cliente Sentry de Node con captura explícita en `onRequestError` de Next.js y en el worker (errores de trabajos y del proceso). Conserva una lista cerrada de campos técnicos, descarta breadcrumbs y adjuntos, y solo envía eventos que pasaron por el sanitizador. El worker espera hasta dos segundos al salir para entregar los eventos pendientes | S-11 |
| `@ea/jobs` | Hecho: pg-boss en el esquema `jobs`. `defineJob`, `handleJob`, `enqueue` (cargas útiles solo con identificadores; la misma carga no se encola dos veces mientras está pendiente), `drain` (ejecuta lo que toca y vuelve), `getJobInfo` e `installJobsSchema`. Reintentos con espera creciente. Trabajos registrados en el worker: `system.ping`, `system.files_check`, `identity.prune_expired` (S-07), `sources.fetch`, `sources.extract` (I1-09), `sources.purge_originals` (I1-16), `mobility.value_indicators_report` (I2-13) y `engine.analyze_destination` (I2-06a) | 1 |
| `@ea/files` | Hecho: almacenamiento por contenido y de una sola escritura, con espacios separados (`captures/` y `exports/`). `put(bytes, { space })` guarda una única copia, `get(key)` verifica la huella y `exists(key)` comprueba la presencia. Solo `sources` obtiene `delete(key)` mediante `getCaptureFileStore()` para claves `captures/`. Devuelve si se borró o ya faltaba. Adaptadores de disco local y Azure Blob privado según `FILES_DRIVER` (en producción, solo `azure`). Tope de 50 MB por archivo | 1 |
| `@ea/ai-port` | Capa independiente del proveedor en pruebas (I2-02a, migraciones `0014` y `0019`, AR-15 y AR-18; adaptador real pendiente de I2-02b / Q-03): interfaz `AiProviderAdapter`, `FakeAiAdapter` determinista, esquema `ai_port` (`ai_run` de solo inserción con disparador `ai_run_append_only` y aritmética entera exacta en microeuros; `ai_cache` por clave y huella SHA-256), filtro de entradas personales (`AiPiiInputError`, tildes NFC y NFD en #368), *framing* anti *prompt-injection* (`buildSafePromptEnvelope`, DOMINIO lección 11), interruptor `AI_ENABLED` (apagado por defecto), reserva mensual UTC y conciliación de consumos en microeuros con aviso (#26), validación Zod cerrada de salidas estructuradas, consultas de coste `getAiCostSummary` y pantalla `/equipo/coste` (`team.ai.cost.read`) | 2 |
| `@ea/institutions` | Curación de instituciones, centros, titulaciones, planes, cohortes y vocabulario desde `/equipo/instituciones` (I1-07). Curación de normas en `/equipo/normas` y evaluación determinista con cita (I2-04). Modelo de oferta (`programme`, `call`, `agreement`, `offer`) con plazos y fuente obligatoria (I3-01, migración `0009`). Cada escritura queda auditada en la misma transacción | 1, 2 y 3 |
| `sources` | En marcha (I1-05, I1-06, I1-09, I1-11, I1-16 e I3-02): esquema `sources` (`source`, `capture` de solo inserción, `capture_review`, `fetch_attempt`, `capture_purge`, `extraction` y `fragment` inmutables, con `ON DELETE RESTRICT`), descargador respetuoso `GET`/`POST` (robots.txt con caché, fallo cerrado y detección *soft-404*, redirecciones manuales re-evaluando robots y ritmo, protección SSRF con bloqueo explícito de hosts y conexión limitada a las direcciones validadas mediante `undici` (S-20) en origen, robots.txt, reintentos y redirecciones con verificación de identidad TLS, tiempos límite y tope de lectura en *streaming*, bot con URL de contacto, ritmo por servidor, ETag/Last-Modified, reintentos con espera acotada, reserva TDM sin leer ni guardar cuerpo), doble huella AR-13 con punto de extensión `ContentNormalizer`, extracción determinista por reglas de PDF (`unpdf`), HTML (`node-html-parser`, UTF-8 e ISO-8859-1) y XLSX (lector ZIP/OOXML puro con `node:zlib`, sin dependencias nativas, lista blanca de hojas y columnas, guardas contra ZIP-bomb y XXE, y exclusión completa sin descomprimir de `docProps/core.xml`, `customXml/`, dibujos y relaciones externas), con créditos exactos (`ECTS`, `hp`, `CFU`, `CP`) y límites de extracción (HTML 5 MiB y 128 niveles, con preprocesado exclusivo de FU-02 hasta 8 MiB brutos si al retirar los datos de imágenes incrustadas quedan como máximo 5 MiB, PDF 25 MiB y 200 páginas, XLSX 20 MiB comprimido / 32 MiB descomprimido), eliminación de datos personales en tres capas antes de guardar fragmentos, informe de calidad con paso automático a `in_review`, conector genérico configurable HTML/PDF (`createConfigurableConnector`), registro tipado de conectores de origen (`urjc-guias-pdf` FU-01 y `uam-sigma-html` FU-02), de los 8 destinos piloto (`brno-fit-html` FU-03, `jonkoping-syllabus-html` FU-04, `bergen-uib-html` FU-05, `pazmany-itk-pdf` FU-06, `agh-sylabus-html` FU-07 y `lodz-sylabus-html` FU-10 sobre el conector compartido de sílabos, `tu-dresden-pdf` FU-08 y `polimi-scheda-html` FU-09 con bloqueo de `www4.ceda.polimi.it` y normalizador AR-13 sin fecha de pie) y de oferta (`uam-eps-offer-xlsx` FU-11, descubrimiento HTML en portada EPS, 5 s, `Last-Modified`/HTTP 304, hojas `GII`/`GITT`/`GIB`/`GCID` y columnas `A:K`, ceros explícitos frente a vacíos `null`, resolución de notas de idioma y normalizador AR-13 sobre filas académicas sin `docProps/core.xml`), y trabajos `sources.fetch` y `sources.extract` conectados en `apps/worker` (con encadenamiento por identificadores e idempotencia) | 1 y 3 `recordSyntheticCapture` guarda capturas de guías ficticias para la demostración local (M6-03b) por el mismo camino que una descarga (huellas, espacio `captures/`, bloqueo y auditoría `source.synthetic_capture_created`), solo fuera de producción y para fuentes bajo `.test`. |
| `@ea/catalog` | Implementado (I1-08, migración `0008`): identidad por emisor y código, borradores desde extracciones, publicación y sustitución auditadas, y consulta de ediciones vigentes e históricas. I1-13 añade una proyección pública de las ediciones vigentes | 1 |
| `@ea/mobility` | En marcha (I2-08 migración `0010`, I3-03 migración `0011`, I2-10 migración `0012`, I2-13 y S-17 sin migraciones): esquema `mobility` con `student_context` (selecciones académicas privadas del estudiante, sin subidas ni expediente), `destination_interest` (lista privada de destinos en estudio, una entrada por destino y estudiante), `proposal_draft` (borradores editables con detección optimista de conflictos por `revision`), `proposal_version` (versiones inmutables idempotentes con instantánea autocontenida y disparador `proposal_version_immutable`) y `proposal_export` (exportación PDF determinista marcada «NO OFICIAL» guardada en `exports/` de `@ea/files`, D19; solo `POST` genera el PDF y `GET` es de solo lectura mediante `getProposalVersionExport`), autorización por `UserResource` (`student.context.manage`, `student.destinations.manage` y `student.proposals.manage`) con `403` homogéneo sin fuga de existencia ante identificadores inexistentes o manipulados (S-17), limpieza atómica e idempotente de datos mutables al borrar la cuenta (`purgeMutableStudentDataForUser` y `registerMobilityAccountDeletionCleanup`, sin tocar versiones inmutables ni `exports/` hasta `Q-06`), lectura autorizada para acciones sobre contexto (`getStudentContextForAction`), rutas `/api/estudiante/contexto`, `/api/estudiante/destinos` y `/api/estudiante/propuestas/*`, auditoría con identificadores opacos, e informe agregado y k-anónimo de indicadores de valor para la universidad (`generateValueIndicatorsReport`, `aggregateValueIndicators` y trabajo `mobility.value_indicators_report`, umbral mínimo `minGroupSize >= 5`, sin PII ni eventos nuevos en `@ea/audit`, D17) | 2 y 3 |
| `@ea/engine` | En marcha (I3-04 sin migraciones; I2-06a migración `0015`, AR-16): cribado determinista de destinos (`screenDestinationsForStudent`, `GET /api/estudiante/cribado`) y núcleo determinista de análisis (`requestDestinationAnalysis`, `runDestinationAnalysis`, `getDestinationAnalysis`, `listDestinationAnalyses`, trabajo `engine.analyze_destination` con carga útil solo `analysisId`): esquema `engine` (`analysis`, `analysis_block`, `analysis_claim`, `analysis_doubt`), verificación literal estricta de citas contra fragmentos limpios (`verifyLiteralCitations`), bloques N:M disjuntos sin doble conteo y aritmética decimal exacta `BigInt`, evaluación de normas `I2-04` al bloque y a la propuesta, estados honestos (`recomendada`, `condicional`, `sin_evaluar`) con abstención obligatoria sin cita verificada, integración con `@ea/ai-port` (`FakeAiAdapter`, 0 €) y modo parcial con IA apagada (`is_partial = true`, «parecido de temario, sin evaluar»), reutilización e invalidación con `@ea/memory`, permiso `student.analysis.manage` (`UserResource`) y auditoría sin PII. Calibración con LLM real, *embeddings* (`I2-05`) y puerta `I2-11` pendientes en `I2-06b` tras `Q-03` e `I2-03` | 2 y 3 |
| `@ea/memory` | Mínimo hecho (I2-07, migración `0013`): huella determinista SHA-256 de entradas con versiones de ediciones, normas, modelo de similitud, LLM, prompt y marca parcial (AR-12); tablas `memory.analysis_memory`, `memory.analysis_dependency` e `invalidation_event` con disparadores de inmutabilidad y solo inserción; registro transaccional, consulta de reutilización que bloquea servir un análisis parcial como completo, invalidación idempotente en cascada a `needs_review` y ganchos transaccionales opcionales en `@ea/catalog` y `@ea/institutions` sin dependencias inversas | 2 y 4 |
| `collaboration`, `tracking`, `services` | Vacíos | 5, 6 y 8 |

**Lotes de origen (I1-17).** `apps/worker` valida los manifiestos privados de FU-01 y FU-02 con sus conectores y usa `pilot-batch-core` para consultar por URL canónica y encolar sobre `sources.fetch` y `sources.extract`. La prioridad permite drenar el lote de forma acotada dentro de pg-boss. PostgreSQL excluye importaciones simultáneas y coordina las peticiones de descubrimiento y captura por host entre los procesos conectados a la misma base. La cobertura se verifica sobre las fuentes, capturas, extracciones y ediciones persistidas, a partir de las asociaciones por plan del manifiesto. Operación en [infra/README.md](../infra/README.md#importar-guías-de-origen-de-varios-planes-i1-17).

La [recuperación dirigida](../infra/README.md#recuperar-un-intento-concreto) vincula el trabajo al UUID de un intento fallido o de una captura con huella bruta pendiente de extracción. El consumidor vuelve a comprobar fuente, política, intento y revisión bajo los bloqueos de la fuente y el original. Al confirmar una descarga dirigida, su intento recibe el UUID del trabajo para poder reanudar la extracción sin repetir la descarga. La extracción comprueba esa identidad y su vigencia antes de leer el original. Los trabajos llevan solo identificadores. La exclusión se aplica por fuente al descargar y por captura al extraer, incluso si el lote ordinario se adelanta en la cola.

Un conector que retire texto académico por una frontera de privacidad dudosa puede activar `ContentNormalizer.normalizeForCapture`. La marca `+partial` acompaña a la versión del normalizador. La huella solo contiene texto saneado. Si el texto coincide y la cobertura es parcial, se registra el intento `GUIDE_TEXT_INDETERMINATE` y se conserva la captura anterior. Para comprobar un empate entre versiones con archivos distintos, se vuelve a leer el original anterior solo mientras siga disponible según D18. Se verifica la clave, la ausencia de purga y el plazo de esa captura bajo el bloqueo del archivo, y después el tamaño y la huella de sus bytes. Si falta evidencia, el intento también queda indeterminado.

En los PDF, `pdfAnonymousAssignment` permite comprobar una descripción académica completa por su texto o la posición de las celdas que la rodean. Los intervalos de una cita se separan si la retirada de una línea interrumpe el texto. Las posiciones se refieren a la sección saneada. La prueba geométrica y el texto retirado quedan fuera de la extracción guardada.

FU-08 1.2.1 usa `pdfPeriodEvidence` solo en la sección «Frequency of the». Cuando la frase de frecuencia termina en «semester.» o «semesters.» en una línea y solo queda «module» en la siguiente, el periodo y su cita abarcan la frase completa. El normalizador mantiene el texto saneado de 1.2.0, incluido el rótulo. Desde FU-08 `1.2.2`, para extraer los créditos se vincula la cifra con su unidad y se conserva la cita. Una duración en minutos no acredita créditos. El normalizador pasa a `1.2.2` para reconocer los encabezados con texto en la misma línea.

El extractor compara las secciones por su ID dentro del PDF. Si el saneamiento cambia la sección de frecuencia o elimina la que viene inmediatamente después, la frase puede estar incompleta. Si continúa en otra página, una sola cita tampoco cubre el valor. En estos casos el periodo queda sin determinar y pasa a revisión. Se conservan por separado los avisos posteriores en sus intervalos literales por página, sin unir tramos a través de un contacto retirado. El normalizador marca la lectura con `+partial` para que un empate de huellas se trate como indeterminado según AR-13.

FU-10 `1.3.0` retira el rótulo «Chair of the Programme Board» y el valor asociado antes de calcular la huella de texto y construir fragmentos. El perfil de Łódź distingue los cargos bilingües, las filas de etiqueta y valor y los valores partidos por saltos de línea en un mismo contenedor. Si un rótulo aislado precede a un párrafo sin otra separación, ese párrafo se trata como su valor.

FU-01 `1.8.0` conserva la detección de contactos partidos entre páginas y bajo reimpresiones del mismo rótulo. Un cambio de sección interrumpe esa búsqueda, incluso si el directorio intermedio está vacío. El perfil activa `pdfLiteralEvidence` para comprobar los límites del título antes y después del saneamiento. Admite declaraciones etiquetadas en la portada o en la identificación y un título sin etiqueta en la portada. El valor de presentación reúne los renglones y respeta comas y guiones. La cita conserva los saltos originales. Si una retirada recorta el título, solo sirve otra declaración íntegra e inequívoca. Las discrepancias dejan el título vacío y la guía en revisión.

Antes de formar campos, citas o huellas, FU-01 busca etiquetas personales en los elementos originales del PDF y en el título completo. La comprobación incluye los cargos sin dos puntos y los que comparten elemento con su valor, con independencia del espacio entre columnas. Si al reunir una fila o los renglones del título se recompone un contacto, retira las filas afectadas. Una cabecera equivalente en la página siguiente mantiene la espera del valor personal y tampoco acredita el final del título.

Código, créditos, periodo e idiomas requieren una fila íntegra desde la etiqueta hasta el final del valor. La validación de la fila precede a la de la cita. Un ejemplo en otro apartado no acredita el dato. Un código deteriorado impide suplirlo con la URL y, si hay otro código, `multiple_course_codes` bloquea todos los campos y fragmentos. La extracción también se abstiene si se retira una identificación o si cualquier sección retirada contiene un indicio de código. Solo se cuentan las etiquetas, sin recuperar sus valores.

Los intervalos de contenidos y resultados de aprendizaje se interrumpen al retirar texto, incluso dentro de un renglón. Cada cita exige una sola aparición continua con su página, sección, intervalo y texto. Ante una coincidencia ambigua, el campo conserva solo los tramos con cita inequívoca y pasa a revisión con `unlocatable_evidence`. Si no queda ninguno, se deja vacío. Los índices de los renglones originales se descartan al terminar el saneamiento.

En el apartado IV de FU-01, `pdfAnonymousAssignment` conserva una tutoría anónima cuando la descripción completa ocupa dos líneas contiguas tras la etiqueta o cuando los elementos originales del PDF acreditan tres filas de dos columnas con sus actividades y descripciones. Toda la prueba debe estar en una página, sin cortes ni celdas personales. Antes de juntar columnas, los elementos originales se inspeccionan en tiempo lineal para detectar tratamientos nominales (incluidos los partidos en varias piezas, con espacio antes del punto, formas ordinales o incrustados tras texto académico en una misma celda mediante `pdfEmbeddedNamePrefix`) y etiquetas de función aunque haya texto previo en la misma fila.

La comprobación termina en la última línea acreditada y también se activa ante etiquetas de tutoría o responsabilidad retiradas en celda o columna única y ante etiquetas desnudas `Profesor:` o `Docente:` en el apartado IV. Se protege la continuación incluso si hay un signo pegado al rótulo o si la sección usa una cabecera larga o alternativa que permite extraer contenidos. Solo las cabeceras estrictas del apartado IV permiten conservar actividades anónimas acreditadas. El perfil distingue un posible tratamiento `D.` de una enumeración académica corroborada por sus vecinos, un objetivo completo o la sigla de investigación y desarrollo. En varias piezas, exige además continuidad en la misma línea. La excepción no anula una protección personal previa. Tras `Tutor:` a solas en una columna, el lector retira las posibles continuaciones del nombre, incluso si cruzan de página. Un encabezado de tema explícito permite reanudar la lectura. Si el tramo retirado puede incluir texto académico, aunque sean varias palabras, registra `ambiguous_name_boundary` y `+partial`. Un empate de huellas en ese caso queda indeterminado en ambos órdenes. Si el valor compuesto lleva su propio rótulo de nombre y continúa un encabezado acreditado, la retirada por sí sola no vuelve parcial la lectura. El lector conserva por separado los ejercicios impersonales completos y, tras una actividad comprobada, los temas numerados cuyo contenido encaja en el vocabulario académico del perfil, incluso tras una reimpresión equivalente del rótulo del apartado IV. Un rótulo arbitrario, un salto de página o una cabecera repetida no bastan para liberar texto libre. Una sección posterior reconocida —con guion o con punto y espacio en el vocabulario cerrado, como `V.-Evaluación`, `V. Evaluación`, `V.-Student workload` o `V.-Tiempo de trabajo del estudiante`— cierra la comprobación. Si una continuación puede contener un nombre, el lector la retira, separa las citas, añade `ambiguous_name_boundary` y marca la lectura como parcial. Los calendarios siguen fuera de esta excepción.

El normalizador AR-13 `1.8.0` usa el mismo texto saneado. Con `pdfRunningTitle`, si el título de portada acreditado e inequívoco se repite como primera línea aislada del margen superior a la misma altura, columna y tipografía en todas las páginas interiores (PDF de al menos tres páginas), esa fila se excluye solo de los campos `contents` y `learningOutcomes` y de sus intervalos citables (`pdfTextRanges`), conservando el título de la ficha, las apariciones legítimas en el cuerpo y las posiciones exactas de las citas tras la cabecera. Si el apartado solo contenía esa cabecera repetida, el campo queda vacío y pasa a revisión con `repeated_header_only`. Si falta cualquier prueba geométrica, tipográfica o de portada, la línea se conserva intacta. Para distinguir cambios de evidencia con igual texto, el normalizador añade a la proyección las posiciones limpias de las secciones con cortes, cabeceras excluidas o rótulos repetidos, de modo que desplazar una cabecera al cuerpo altera la huella y mover juntas las cabeceras sin efecto académico la mantiene estable. Un título incompleto, una fila de identificación dañada o una retirada dudosa activa `+partial`. El lote admite las versiones completas enumeradas desde `1.1.0` hasta `1.8.0` y las parciales de `1.5.0`, `1.6.0`, `1.7.0` y `1.8.0`, mientras el original siga disponible según D18.

En FU-01, la sesión técnica y las redirecciones se limitan al portal de guías. El cliente comprueba las reservas TDM de cabecera antes de seguir, reintentar o reutilizar una respuesta. Cada entrada de robots se contrasta con la política de la petición actual y la ruta que la originó. El registro del intento omite parámetros de sesión y consulta. Tanto GET como POST exigen una cabecera y un cierre de PDF, una referencia cruzada estructuralmente válida y texto normalizable antes de guardar el original. Una respuesta inválida se registra como `INVALID_GUIDE_PDF`. La revisión de los campos y sus citas se hace después de la extracción.

### 12.3 Reglas que comprueba la máquina

- **Límites entre módulos** (dependency-cruiser, `pnpm check:boundaries`, en la CI):
  - la base no importa del núcleo ni de las apps;
  - el núcleo no importa de las apps;
  - sin ciclos;
  - solo se importa `@ea/x`, nunca sus rutas internas;
  - `apps/web` accede a los datos mediante las APIs de los módulos. `check:boundaries` bloquea las importaciones directas de `@ea/db`, `pg`, `drizzle-orm`, `postgres` y `pg-boss`.
  - el chequeo de importaciones de `@ea/files` reserva `getCaptureFileStore()` para `sources` y exige importaciones estáticas con nombre para los demás consumidores.
- **Superficie pública:** cada paquete expone solo su `src/index.ts`. Los `schema.ts` (tablas) **nunca** se exportan.
- **Calidad:** TypeScript estricto y Biome (lint y formato). `tests/workflows.test.ts` lee el YAML de los flujos de GitHub y comprueba los permisos, las acciones fijadas por SHA y la descarga sin credenciales persistentes (S-12, S-25). Comprueba también que `ci` y `pr-body` se ejecutan sin filtros de rutas ni condiciones que los omitan. `pr-body` se ejecuta al abrir, editar, actualizar y reabrir una PR.
- **Pruebas:** Vitest (unitarias), integración contra PostgreSQL real y Playwright (de extremo a extremo y accesibilidad con axe). La CI ejecuta todo en menos de 2 minutos.
- **`main` protegida:** solo se integra por PR con la CI `ci` en verde; sin *force push* y sin *squash* (PR-13).

### 12.4 Datos

- **Un esquema de PostgreSQL por módulo** (`identity`, `audit`, `catalog`…), definido en `packages/<capa>/<módulo>/src/schema.ts`. Las migraciones están en `packages/base/db/migrations`: se generan con `pnpm db:generate` y **nunca se editan una vez integradas**.
- **Sin claves foráneas entre esquemas** (ADR-014).
- **Créditos:** `numeric` exacto más su sistema. Nunca `float` (DOMINIO, lección 2).
- **Lo versionado** (capturas, extracciones, ediciones publicadas, análisis y versiones de propuesta) **no se actualiza**: se inserta una fila nueva.
- **Datos personales y retención (S-07 y S-17):** solo los de `identity.user` (correo). Nunca en `audit`, en los registros ni en las llamadas al proveedor de IA. El usuario puede borrar su cuenta desde `/cuenta/seguridad` (con contraseña) eliminando en cascada sesiones, credenciales, 2FA, membresías y verificaciones pendientes; antes de borrar `identity.user`, `@ea/identity` ejecuta las limpiezas registradas (`registerAccountDeletionCleanup`, ADR-014) y `@ea/mobility` elimina de forma atómica e idempotente `mobility.student_context`, `mobility.destination_interest`, `mobility.proposal_draft` y `mobility.home_visit` (`purgeMutableStudentDataForUser`). `mobility.home_visit` (M6-08) guarda solo dos instantes por estudiante (la última vez que abrió el Inicio y el final de la visita anterior), se sobrescribe en cada visita, nunca acumula historial y se borra con la cuenta. El worker limpia a diario `session`, `verification` y `rate_limit` caducados (`identity.prune_expired`). La auditoría (`audit.event`, que solo contiene identificadores opacos) y las versiones inmutables de propuesta (`mobility.proposal_version`, `mobility.proposal_export` y blobs `exports/` en `@ea/files`) no se borran ni debilitan en esta fase; su conservación y eventual borrado quedan pendientes de `Q-06` y la vía privilegiada excepcional por obligación legal está documentada en la [guía de operación](../infra/README.md#retención-y-borrado-de-cuentas-s-07).
- **Cuentas de PostgreSQL (S-02):** `DATABASE_ADMIN_URL` conecta al propietario (`ea` en local, `eaadmin` en `pruebas`) para migraciones y administración. `DATABASE_URL` conecta la web y el worker como `ea_app`, con permisos por tabla y operación. `pnpm db:migrate` aplica `packages/base/db/src/runtime-access.sql` después de Drizzle y pg-boss y verifica la conexión de `ea_app`. Los objetos nuevos quedan sin concesiones para ese rol hasta que el paquete que los añade justifique las operaciones que necesita.

### 12.5 Permisos

**Sesiones y activación del segundo factor (S-20).** Al confirmar la primera clave temporal se bloquea la fila de usuario y se comprueba la vigencia de la sesión de alta. Una transacción invalida las sesiones anteriores, activa y verifica el segundo factor y registra `mfa.enabled`. La sesión verificada de reemplazo se emite después. Si falla la revocación se revierte la activación. Si falla la creación de la nueva sesión hay que volver a iniciar sesión con ambos factores. La lectura de sesión y cuenta usa una misma consulta. La desactivación exige una sesión vigente y verificada. La misma transacción retira el factor, revoca la sesión que inició el cambio y registra `mfa.disabled`. Los accesos con contraseña y las sesiones nuevas, incluidas las de verificación de correo, comprueban si ya se exige un segundo factor. La rotación de una sesión verificada de la misma cuenta conserva el acceso. Los permisos del equipo siguen requiriendo la pertenencia vigente y el segundo factor. La inscripción pendiente y la rotación comprueban la vigencia bajo bloqueo. Al confirmar la clave se comprueba que siga correspondiendo al mismo factor pendiente. En los flujos comprobados de autenticación, las operaciones del adaptador convierten los errores de almacenamiento en un error genérico sin parámetros SQL. Si falla la comprobación del segundo factor tras validar la contraseña, incluida la lectura o renovación de un dispositivo de confianza, se retira la cookie temporal de la respuesta y se intenta revocar la sesión. Si el almacenamiento tampoco permite borrarla, puede quedar una fila hasta su caducidad. En ese caso el navegador recibe la expiración de la cookie.

**Sesiones anteriores a S-20.** La fecha de creación puede conservarse al sustituir una sesión. El servidor distingue las sesiones emitidas con los nuevos controles mediante el prefijo `session-v1-` del identificador de fila, generado en el servidor. El token de sesión mantiene el formato de Better Auth. En cuentas con segundo factor, una sesión anterior deja de dar acceso y se debe volver a entrar con ambos factores. En cuentas sin segundo factor se mantiene la vigencia habitual. La comprobación no cambia la cuenta, el factor configurado ni los códigos de recuperación.

**Nombre en cuentas (S-24, MA-05).** `@ea/identity` usa Erasmust de forma predeterminada en los mensajes de activación y recuperación y en las altas del segundo factor. Si el entorno todavía proporciona `Erasmus Academic (pruebas)` como `APP_NAME`, el nombre visible es `Erasmust (pruebas)`. Las cuentas ya configuradas conservan su secreto y sus códigos de respaldo. No se requiere otra alta.

- **La única decisión** es `authorize(actor, action, resource)` en `packages/base/identity/src/authorization.ts`. Deniega por defecto.
- **El recurso** dice a quién pertenece lo que se pide:
  - `global`: no pertenece a nadie en concreto, como un área entera;
  - `institution`: pertenece a una institución;
  - `user`: pertenece a un usuario y, si la tiene, a su institución.

  Cada acción declara en `ResourceFor` qué tipo de recurso admite, y TypeScript impide pasarle otro. Una llamada mal formada en tiempo de ejecución se deniega.
- **Ámbito y propiedad** (helpers internos de `authorization.ts`, nunca exportados fuera de `@ea/identity`): una membresía global cuenta sobre todo lo que permita su rol. Una de institución, **solo sobre recursos de esa institución**: nunca sobre recursos globales, de otra institución o sin institución. **Tener un rol no da acceso a lo de otro usuario:** en un recurso `user`, la regla exige ser el dueño (`ownsResource`) o que el estudiante lo haya compartido; el ámbito solo acota, nunca concede.
- **El recurso se construye con datos leídos de la base** (la fila del módulo dueño), **nunca con datos de la petición**: un identificador de institución que envía el cliente no decide nada.
- **Acciones del equipo** (por ejemplo, `team.backoffice.enter` o `team.institutions.manage`): son globales (`GlobalResource`), exigen `team` global y verificación en dos pasos, y comparten el helper interno `authorizeTeamAction` para que nunca se olvide la 2FA. El identificador que llega en la petición solo elige el registro sobre el que se opera, nunca decide el acceso.
- **Acciones actuales:**
  - `catalog.public.read` (global; cualquier actor, incluido el visitante, con independencia de sus membresías y de la verificación en dos pasos);
  - `student.area.enter` (global; exige la membresía `student`);
  - `student.analysis.manage` (`UserResource`; solicitud y consulta de análisis propios de I2-06a: exige ser el dueño `ownsResource` y tener membresía `student` activa que cubra la institución de origen leída de la fila de `student_context` o `engine.analysis` en base de datos; cualquier identificador ajeno o inexistente se deniega con `forbidden` sin filtrar existencia);
  - `student.context.manage` (`UserResource`; primera acción no global: exige ser el dueño del contexto `ownsResource` y tener membresía `student` activa que cubra su institución; el recurso se construye siempre desde la fila leída en base de datos). Un identificador explícito ajeno o inexistente devuelve `403 forbidden` en GET, PUT, PATCH y DELETE. Solo se puede dar de alta el perfil propio sin indicar un identificador. Al escribir se vuelve a comprobar la fila bajo bloqueo.
  - `student.destinations.manage` (`UserResource`; lista privada de destinos en estudio: exige ser el dueño `ownsResource` y tener membresía `student` activa que cubra la institución de origen leída de la fila en base de datos);
  - `student.proposals.manage` (`UserResource`; borradores, versiones inmutables y exportación PDF de propuestas del estudiante: exige ser el dueño `ownsResource` y tener membresía `student` activa que cubra la institución de origen leída de la fila en base de datos);
  - `student.screening.read` (`UserResource`; cribado de destinos de I3-04: exige `ownsResource` y membresía `student` activa sobre la institución de la fila de `student_context` en base de datos; cualquier `ownerUserId` o `contextId` manipulado o inexistente se deniega con `forbidden` sin filtrar existencia);
  - `team.backoffice.enter` (global; exige la membresía `team` y la verificación en dos pasos activa);
  - `team.institutions.manage` (global; curación de instituciones, equipo global con la verificación en dos pasos activa);
  - `team.rules.manage` (global; curación de normas, equipo global con la verificación en dos pasos activa);
  - `team.sources.read` (global; fuentes y cobertura, equipo global con la verificación en dos pasos activa);
  - `team.catalog.review` (global; cola, extracción, notas, rechazo y descarga de originales, equipo global con la verificación en dos pasos activa);
  - `team.catalog.publish` (global; publicación desde una captura revisada, equipo global con la verificación en dos pasos activa);
  - `team.ai.cost.read` (global; consulta de coste, estado del interruptor, caché y ejecuciones recientes de IA en `/equipo/coste`, equipo global con la verificación en dos pasos activa);
  - `account.security.manage` (global; cualquier usuario autenticado).
- **En las páginas:** cada página protegida y cada página de `/catalogo` que consulta datos empieza con `requireAccess(action, ruta[, recurso])` (`apps/web/src/lib/access.ts`). El recurso solo se puede omitir en las acciones globales. Las acciones del equipo también pasan por `requireAccess`.
- **En las rutas HTTP**, la decisión puede tomarse en la ruta o en el servicio. Por ejemplo, la descarga del original desde `/api/equipo/revision/[captureId]/original` comprueba directamente `team.catalog.review`. Las rutas de estudiante obtienen el actor de la sesión y lo pasan al servicio que aplica `authorize` sobre el recurso. Al revisar una ruta, sigue esa llamada hasta el punto de autorización y comprueba la denegación a otro actor. La ruta de autenticación la gestiona Better Auth y `/api/health` es pública.
- **El rol `team`** se da y se quita solo con comandos de administración, en local o con el flujo `admin-team-role` en la nube.
- **En PostgreSQL**, `ea_app` puede leer membresías e insertar la inicial de estudiante global bajo una política de seguridad por fila. Solo puede insertar eventos en `audit.event`. Carece de propiedad de objetos, permisos DDL, opciones de concesión y acceso al historial de Drizzle. Esta cuenta de servicio es independiente de los roles que evalúa `authorize()`.
- **Curación institucional:** `ea_app` puede leer e insertar en las seis tablas de `institutions` y editar solo las columnas que usan los formularios. Los identificadores y las filiaciones principales se mantienen fijos. Cada edición de plan es una inserción y las cohortes conservan la versión que se les asignó hasta que el equipo cambie su asignación.
- **Normas:** `ea_app` tiene solo `SELECT` e `INSERT` sobre `institutions.rule`. Un disparador protege también las filas frente a cambios, borrados y truncados con la cuenta propietaria.
- **Oferta (I3-01):** `ea_app` tiene `SELECT`, `INSERT` y `UPDATE` limitado por columna sobre `institutions.programme`, `call`, `agreement` y `offer` (sin `DELETE` ni cambio de claves primarias ni filiaciones).
- **Contexto del estudiante (I2-08), destinos en estudio (I3-03) y propuestas (I2-10):** `ea_app` tiene `SELECT`, `INSERT`, `DELETE` (para autoborrado) y `UPDATE` limitado por columna sobre `mobility.student_context` (sin poder reasignar `user_id`, `id` ni `created_at`), sobre `mobility.destination_interest` (solo `offer_id`, `priority`, `notes` y `updated_at`; `id`, `user_id`, `origin_institution_id`, `destination_institution_id` y `created_at` quedan inmutables) y sobre `mobility.proposal_draft` (solo `academic_year`, `period`, `title`, `revision`, `blocks`, `doubts` y `updated_at`). Sobre `mobility.proposal_version` y `mobility.proposal_export`, `ea_app` tiene únicamente `SELECT` e `INSERT` (sin `UPDATE` ni `DELETE`), y el disparador `proposal_version_immutable` rechaza `UPDATE`, `DELETE` y `TRUNCATE` en `mobility.proposal_version` incluso con la cuenta propietaria. Sobre `mobility.home_visit` (M6-08), `ea_app` tiene `SELECT`, `INSERT`, `DELETE` (borrado de cuenta) y `UPDATE` solo de `last_seen_at` y `since_at`; `user_id` queda inmutable y siempre es el del actor, nunca uno de la petición. Los objetos nuevos en `mobility` quedan privados por defecto.
- **Catálogo:** `ea_app` puede leer e insertar en las tres tablas. En `course_edition` puede actualizar únicamente el estado, el predecesor y los datos de publicación. Un disparador rechaza cambios y borrados de ediciones publicadas, y otro impide truncar la tabla, también con la cuenta propietaria. La puerta que llame al servicio de escritura aplica `authorize()` y aporta el identificador de actor.
- **Memoria (I2-07):** `ea_app` tiene `SELECT` e `INSERT` sobre `memory.analysis_memory`, `memory.analysis_dependency` y `memory.invalidation_event`, más `UPDATE` limitado a `(review_status, needs_review_reason, marked_for_review_at)` en `memory.analysis_memory`, sin `DELETE`. Los disparadores `memory.guard_analysis_memory()` y `memory.prevent_append_only_mutation()` garantizan también con la cuenta propietaria que la transición es única (`current` → `needs_review`), que los campos de identidad, huella y versiones no mutan y que dependencias y eventos de invalidación son de solo inserción. Los objetos nuevos en `memory` quedan privados por defecto.
- **Puerto de IA (I2-02a):** `ea_app` solo tiene `SELECT` e `INSERT` sobre `ai_run`, `ai_cache`, `ai_budget_reservation`, `ai_budget_settlement` y `ai_budget_reconciliation` en `ai_port`. Los disparadores de `ai_run` y las tres tablas de presupuesto rechazan `UPDATE`, `DELETE` y `TRUNCATE` incluso con la cuenta propietaria. La prueba de restauración verifica que estén activos. Los objetos nuevos en `ai_port` quedan privados por defecto.
- **Motor de análisis (I2-06a):** `ea_app` tiene `SELECT` e `INSERT` en las cuatro tablas (`engine.analysis`, `engine.analysis_block`, `engine.analysis_claim` y `engine.analysis_doubt`) y `UPDATE` limitado únicamente a `(status, is_partial, llm_model_version, prompt_version, rule_verdicts, completed_at)` sobre `engine.analysis`, sin `DELETE` en ninguna tabla. Los objetos nuevos en `engine` quedan privados por defecto.
- **Retención de originales:** `ea_app` solo tiene `SELECT` e `INSERT` sobre `sources.capture_purge`.
- **Back-office de revisión (I1-12):**
  - `/equipo/fuentes` muestra el estado, las condiciones de uso y el último intento de cada fuente, junto al total de capturas.
  - `/equipo/revision` incluye las capturas descargadas sin decisión o cuya última decisión es `in_review`. El detalle muestra la última extracción, sus fragmentos ordenados y el historial de decisiones. Las acciones comprueban bajo el bloqueo de la captura que la extracción vista sigue vigente y que no hay decisión final. Publicar usa la misma transacción para registrar la decisión, resolver la asignatura, publicar la edición, asociar el plan si se elige y auditar cada escritura.
  - `GET /api/equipo/revision/[captureId]/original` autoriza `team.catalog.review` y entrega el original solo como adjunto privado sin caché. Devuelve 410 si existe una marca de purga y 404 si faltan los bytes. La revisión conserva la URL pública y los fragmentos limpios.
  - `/equipo/cobertura` cuenta las fuentes activas por institución y las asignaturas de `catalog.plan_course` por versión de plan. Las capturas se relacionan con el plan por emisor y código de la última extracción. Las ediciones vigentes se cuentan por asignatura y curso académico.
  - I1-19 ofrece `listDestinationCoverage(scopes, context)` en `catalog` para la futura vista de destinos en esa página. La puerta de entrada del servidor web es `loadDestinationCoverage({ openInventories, openRegistry })`. Exige `team.sources.read` y segundo factor antes de abrir los documentos o consultar el catálogo. Cada función de apertura devuelve una promesa de un flujo asíncrono de bytes o `null` si falta el documento. El servidor fija `asOf` con el día UTC al comenzar la lectura.
  - El servidor aporta por separado dos documentos JSON privados en UTF-8 de hasta 4 MiB cada uno. El de inventarios contiene `version: 1` y `scopes`. El registro del equipo contiene `version: 1`, `pilots` y, si existen, `reviewedLinks`. La interfaz nunca proporciona documentos, rutas ni fechas de corte. Un manifiesto de descarga con URL carece de los datos necesarios para acreditar el ámbito. La elección del canal operativo de entrega queda pendiente.
  - `parseDestinationCoverageInput` valida la forma y el cruce de documentos. Admite hasta 500 ámbitos, 5.000 fichas en total, 500 pilotos y 5.000 vínculos revisados. Rechaza ámbitos, pilotos o vínculos duplicados y códigos repetidos en un mismo ámbito. La consulta coteja además la identidad de la oferta con PostgreSQL. Un registro válido sin vínculo positivo deja sin comprobar la aplicabilidad.
  - El lector devuelve `ready` con la cobertura, incluida la lista vacía si se entregaron cero ámbitos. Devuelve `missing` si falta un documento, `invalid` si el tamaño, la codificación, el JSON o el contrato fallan, y `unavailable` ante errores de lectura o consulta. Estos tres estados carecen de recuentos y no deben representarse como cero guías. El rechazo de acceso se resuelve antes y sigue el flujo de autorización habitual.
  - Cada ámbito de la matriz identifica destino, centro, oferta, curso académico y periodo. Los pilotos de I1-10 e I1-18 se acreditan por separado con fuente y cita. Cuando hay oferta se contrastan también la institución de origen y el grado. Un piloto sin conector admite huecos sin URL. El inventario delimita la base de los cinco recuentos, con `denominator: null` si se desconoce el total y `complete: false` si falta alguna entrada. La consulta no calcula porcentajes.
  - Una transacción de solo lectura con aislamiento `repeatable read` reúne fuente activa, última captura descargada de la URL exacta, última extracción con código coincidente, revisión terminal vigente y edición publicada vigente. El resultado del último intento es independiente. Un fallo de descarga no demuestra que se haya retirado una plaza. Las variaciones de créditos, periodo, lenguas, contenidos y resultados de aprendizaje se comparan con la edición predecesora. Un cambio de periodo se señala en la celda de salida y en la de llegada.
  - Para confirmar la aplicabilidad se exige publicación, periodo conocido, convenio vigente en la fecha `asOf`, valoración positiva y constancia independiente del equipo en `reviewedLinks` para la misma oferta, curso, periodo y código. La URL y la cita literal coinciden con la oferta. El equipo comprueba el sentido de la cita. La fecha solo determina la vigencia del convenio. Las etapas reflejan el estado al consultar. La salida contiene los identificadores de oferta y edición y omite las citas y URL privadas. Al presentar una afirmación académica debe recuperarse su cita de la oferta correspondiente.
- **Límite de intentos:** `ea_app` tiene permiso de borrado en `identity.rate_limit` para que Better Auth pueda eliminar las filas caducadas.

### 12.6 Entornos

**Cabeceras web (S-20, #334).** `apps/web/next.config.ts` aplica las cabeceras comunes, también a recursos estáticos. `apps/web/src/proxy.ts` añade una política de seguridad de contenido (CSP) distinta para páginas y API. Cada página usa un valor aleatorio por petición (*nonce*) que recibe Next.js y también el script de tema de `layout.tsx`. Leer las cabeceras en el layout exige renderizado dinámico. Los estilos en línea se mantienen por React y SVG, y las imágenes `data:` permiten mostrar el código QR. Solo en desarrollo se admite `unsafe-eval`. La API parte de `default-src 'none'`. La política impide incrustar las páginas en marcos y limita las referencias de navegación al mismo origen.

Con HTTPS se envía HSTS durante un año, incluidos los subdominios. El proxy usa el primer protocolo de `X-Forwarded-Proto` si lo recibe y, en su ausencia, el protocolo de la URL. La terminación TLS debe proporcionar el protocolo correcto. Las pruebas locales verifican las cabeceras con el protocolo simulado y los efectos de la CSP en Chromium. No verifican la negociación TLS del entorno de pruebas.

| Entorno | Dónde | Cómo se actualiza |
| --- | --- | --- |
| Desarrollo | El PC de cada uno: PostgreSQL en Docker (puerto 5433), correo `console` | `pnpm dev` |
| Pruebas | Azure for Students, `spaincentral`, grupo `ea-pruebas`: Container Apps (web, de 0 a 2 réplicas), Container Apps Job del worker en su propio entorno `ea-pruebas-jobs-env` (una ejecución diaria y arranques a mano; sin coste en reposo; su despliegue se activa con la variable `DEPLOY_WORKER`), PostgreSQL B1ms, Blob Storage privado (LRS, contenedor `files`) y correo con Azure Communication Services. URL en ESTADO.md | Automático tras la CI en `main` (flujo `deploy`) |
| Producción | Pendiente de S-13. Se crea con PostgreSQL privado y los entornos en red privada antes de incorporar datos de estudiantes reales | — |

Los secretos están solo en el entorno `pruebas` de GitHub y en Azure: `PG_ADMIN_PASSWORD`, `PG_APP_PASSWORD`, `BETTER_AUTH_SECRET`, `ADMIN_TARGET_EMAIL` y `SENTRY_DSN` (opcional). Solo se entrega la conexión de `ea_app` a la web y al worker. Si falta `PG_APP_PASSWORD`, el despliegue se detiene antes de modificar Azure. GitHub entra en Azure con una identidad federada que solo puede tocar `ea-pruebas`.

En `pruebas`, AR-14 permite temporalmente las conexiones desde todo Azure y exige TLS con `sslmode=verify-full` en los clientes. La web y el worker usan `ea_app`. Las migraciones usan la cuenta separada `eaadmin`, que cumple la función de `ea_migrator` en AR-14. Antes de las pruebas de humo de la web y del worker, `check` exige la regla `AllowAllAzureServicesAndResourcesWithinAzureIps` con sus dos extremos en `0.0.0.0`, borra las reglas antiguas `ea-outbound-*` y espera a que se propaguen esos borrados si los hubo. Cualquier otra regla que abra más de una IP hace fallar la comprobación. Los runners de migración, pruebas del worker y administración usan aperturas temporales `/32`. S-13 debe entregar la red privada antes de I2-12 y de incorporar datos de estudiantes reales en cualquier entorno.

La captura de errores se activa en ejecución tras validar el formato de `SENTRY_DSN` antes de inicializar el SDK. La configuración de Sentry y su residencia en la UE se documentan en la [guía de operación](../infra/README.md#despliegue).

La prueba de restauración de copias (`S-10`, RPO de 24 h) se ejecuta de forma manual sobre `main` con el flujo `backup-restore-drill` (`infra/postgres-restore-drill.mjs` e `infra/verify-restored-db.mjs`): comprueba la retención de PostgreSQL y el borrado reversible de Blob Storage, restaura un servidor temporal aislado (`ea-pruebas-pg-restore-*`) sin tocar el servidor vivo, reaplica `require_secure_transport = on` (Azure no copia parámetros ni cortafuegos al restaurar), verifica esquemas, migraciones, disparadores de inmutabilidad y permisos mínimos de `ea_app` sobre TLS y elimina siempre el servidor temporal al terminar.

### 12.7 Convenciones

- **Idioma:** el código, los identificadores, los commits y las ramas van en inglés. La interfaz, la documentación y las rutas de la web van en español (`/entrar`, `/estudiante`, `/equipo/fuentes`…).
- **Ramas:** `feat/…`, `fix/…`, `docs/…`, `chore/…`, `ci/…`. Una rama por paquete de trabajo, con el ID en la descripción de la PR (por ejemplo «I1-03»).
- **Commits:** Conventional Commits, varios por PR (PR-13), sin atribución a agentes (PR-12).
- **Registros:** JSON por línea, solo con identificadores, nunca correos ni textos de usuarios.
- **Fechas:** `timestamptz` en UTC y presentación en `Europe/Madrid`. El curso académico es un texto `AAAA-AA` (por ejemplo, `2026-27`).
- **Identificadores:** `uuid` generados por la base. El código del emisor (por ejemplo, el de una asignatura) es un dato, no una clave primaria.
- **Textos de interfaz** (ADR-016, next-intl): todos están en `apps/web/messages/es.json`. Por ahora solo hay español, sin idioma en la URL.
  - Un espacio de nombres por pantalla o componente, en PascalCase (`SignIn`, `TwoFactorSetup`). Los textos que se repiten van en `Common`.
  - Claves en camelCase según su función: `title`, `description`, `submit` y `submitting`, `metaTitle` (título de la pestaña) y errores con nombre descriptivo (`passwordTooShort`).
  - En el servidor se usa `getTranslations`; en el cliente, `useTranslations`.
  - Las claves se comprueban al compilar (`src/i18n/types.d.ts`). La prueba `no-hardcoded-text` falla si un `.tsx` escribe texto visible: texto JSX, cadenas como hijos y `aria-label`, `alt`, `title` o `placeholder`.
- **Estilo y marco** (MA-03, M6-02, M6-06): las pantallas usan solo los tokens de `apps/web/src/app/globals.css` (copia de `brand/tokens.json`), que tienen valor claro y oscuro con `light-dark()`; nunca colores fijos. El tema sigue al sistema y la persona puede fijarlo (`lib/theme.ts`, guardado solo en su navegador). El área `/estudiante` tiene su propio marco en `app/estudiante/layout.tsx` (barra lateral, cajón en el móvil y su `<main>`) y la portada pública (`/`, `app/page.tsx` y `components/landing/`) usa su propio marco editorial en papel crema con fotografía de archivo abierto documentada en `apps/web/public/images/landing/ATTRIBUTION.md`; el resto de páginas usa la cabecera simple de `components/site-chrome.tsx`.
  - El nombre público es Erasmust (MA-02). Queda alinear `Common.appName` y comprobar el título de la página en la revisión de portada (#197).

## 13. Modelo de datos por módulo

Es el modelo previsto. Cada incremento lo crea con su migración. Los nombres de las tablas son orientativos y se fijan en el paquete de trabajo correspondiente, sin cambiar su sentido. Si un paquete necesita algo que no está aquí, primero se propone (PLAN.md, apartado 1).

**`identity` (hecho):** `user`, `session`, `account`, `verification`, `two_factor`, `rate_limit` y `membership` (rol, ámbito `global` o `institution`, `valid_from`, `valid_until`, `revoked_at`, `granted_by`).

**`audit` (hecho):** `event` (de solo inserción, protegido en PostgreSQL por el disparador `audit_event_append_only` contra `UPDATE`, `DELETE` y `TRUNCATE`, S-15 / ADR-019). El rol de aplicación `ea_app` solo tiene permiso de inserción (S-02).

**`institutions` (mínimo hecho en I1-07):** Las seis tablas exigen URL pública y cita literal, y las claves foráneas del esquema restringen el borrado de los registros referenciados. Cada alta y edición audita el tipo y el identificador de registro, junto con el identificador de actor.
- `institution`: código interno, nombre, país, web y código Erasmus si existe.
- `centre`: nombre del centro y su institución.
- `degree`: titulación, con nivel, institución y centro opcional de esa misma institución.
- `study_plan`: versión inmutable de un plan de la titulación, con código, vigencia y referencia a la versión que sustituye cuando se edita.
- `plan_cohort`: versión del plan asignada a un conjunto de estudiantes por titulación y curso de ingreso (`AAAA-AA`).
- `vocabulary_term`: término propio de una institución, con su clave, etiqueta, ámbito, vigencia y fuente.
- `rule` (I2-04). La institución es obligatoria. Centro, titulación y plan refinan el ámbito, con referencias compuestas y borrado restringido. Seleccionar un plan incorpora su titulación. Las fechas de vigencia son inclusivas. Tanto el borrador como la publicación requieren una URL HTTP(S) con dominio DNS o IPv4 y una cita literal. Los parámetros JSON se validan con Zod según el tipo.
- Cada alta y cada nueva versión inserta una fila y su evento de auditoría en la misma transacción, con identificadores y sin el texto de la norma. Publicar un borrador crea una versión. Una versión conserva ámbito y tipo, tiene como máximo un sucesor y puede comenzar en la misma fecha o después. Una versión publicada solo puede sucederse con otra publicada.
- Oferta (I3-01, migración `0009`): `programme`, `call` (convocatoria = programa × institución × curso `AAAA-AA`, con ventana de solicitud y array estructurado de plazos con fuente), `agreement` (convenio entre instituciones distintas con centros opcionales de su propia institución y vigencia inclusiva) y `offer` (plazas positivas por convenio, titulación y convocatoria, con meses exactos positivos, nivel, idiomas y requisito lingüístico). Las claves foráneas compuestas garantizan en PostgreSQL que convocatoria, convenio y titulación pertenecen a la misma institución de origen y al mismo programa, con borrado restringido y fuente obligatoria en las cuatro tablas.

**`sources` (incremento 1):**
- `source`: URL, institución, tipo, conector, estado y **condiciones de uso**: resultado de robots.txt y su fecha, aviso legal y reserva de minería (`none`, `reserved` o `unknown`).
- `capture`: inmutable. Fecha, estado HTTP, tipo, SHA-256 del archivo (su clave en `@ea/files`), **huella del texto normalizado** y **versión de la normalización** (AR-13), tamaño y ETag o Last-Modified.
- `capture_purge`: una marca de solo inserción por captura, con fecha, motivo y referencia con `ON DELETE RESTRICT`. `getCapturePurge(captureId)` devuelve la marca de «original eliminado por retención». `recoverCaptureOriginal(captureId)` solicita el original sin validadores de caché y crea una captura nueva incluso si coinciden las huellas. La marca sigue asociada a la captura anterior.
- `capture_review`: estados y decisiones del equipo sobre una captura.
- `extraction`: inmutable. Versión del extractor, campos extraídos, informe de calidad y número de datos personales eliminados.
- `fragment`: inmutable. Texto citable **ya sin datos personales** y su localizador (página, sección y posiciones).
  - En FU-02, FU-05, FU-07 y FU-09, `parse5` reconstruye el árbol HTML5 antes del saneamiento. Cada etiqueta de apertura se identifica por su posición en el original. La ruta CSS usa solo la posición de los elementos, sin copiar atributos. Si la ejecución de scripts cambiaría la ruta, se omite el selector. El extractor nunca ejecuta scripts.
  - Solo FU-09 activa `htmlCourseRows`. La extracción comprueba todos los pares de cada fila y exige que identificación y créditos procedan de una misma tabla. En «Course» el campo de título ocupa una línea y la cita conserva los saltos y la posición original. También se admiten campos separados. Una retirada que corte el valor, un título repetido o un encabezado suelto dejan el título pendiente. Antes de retirar filas se buscan códigos contradictorios, incluso partidos entre líneas. Si aparecen varios, se bloquean los fragmentos. Los dígitos recompuestos nunca acreditan el código.
  - En FU-09, el extractor y el normalizador 1.2.1 retiran las filas con contactos. Si una cabecera docente puede dejar nombres debajo, apartan la tabla completa, incluso con celdas `td`. Se comprueba también la cabecera que aparece al retirar nodos. La huella AR-13 incluye las filas limpias de los planes identificados por las columnas «Programme» y «Course». El extractor aparta esas tablas antes de leer campos y secciones para que sus valores tampoco entren en el temario ni en sus citas.
  - Para el temario y los resultados de aprendizaje, FU-09 usa el mismo recorrido HTML antes y después de retirar información docente. El primer recorrido identifica los encabezados y los pares de rótulo y valor para el cotejo en memoria. Solo el segundo genera las secciones que pasan al saneamiento final. Se comprueban filas, listas de definición (`dt` y `dd`) y rótulos en línea, incluso dentro de tablas con `td.TitleInfoCard`. Cuentan también los espacios y saltos como `br`. En la ruta de saneamiento de FU-09 (`preserveCleanHtmlPunctuation`), solo las secciones y los pares rotulados de temario y resultados de aprendizaje conservan su puntuación literal de origen cuando no se ha retirado ninguna línea ni dato personal y la única diferencia es la limpieza posterior de puntuación (`tidyAfterScrub`), sin alterar el resto del perfil (título, código, créditos ni otras cabeceras) ni otros conectores. Una fila docente en la cabecera de la ficha no corta el temario posterior.
  - Si se pierde un bloque o queda interrumpido, FU-09 omite su cita y cualquier fragmento suplementario de esa sección. Una sección independiente e íntegra puede conservar su cita. El campo queda en revisión con `unlocatable_evidence` y la lectura se marca `+partial` aunque solo se pierdan resultados opcionales. La pérdida de un separador que pueda unir palabras también marca la lectura parcial en secciones suplementarias.
  - FU-09 coteja la fila, la etiqueta y el valor de cada candidato a créditos antes y después de sanear. Si uno cambia o desaparece, deja los créditos sin citar y pide revisión. Cuando falla el cotejo de identidad o créditos, el normalizador añade `+partial` a la versión y calcula la huella solo con texto saneado. Si las huellas coinciden y cualquiera de las dos lecturas es parcial, el descargador registra `GUIDE_TEXT_INDETERMINATE`. Un cambio de fecha del pie entre lecturas completas conserva la captura anterior.
  - En FU-02, las etiquetas que solo aparecen como texto dentro de un control como `textarea` quedan fuera de la extracción y la normalización. Un nodo académico real puede conservar su valor literal aunque su ruta sea incierta. El localizador queda sin selector y la guía pasa a revisión. Las unidades solo se anclan a su propio encabezado si se ha conservado al sanear el texto.
  - Un perfil HTML puede definir `selectHtmlLanguageDeclarations` para elegir las declaraciones de docencia sobre el texto ya saneado. El extractor conserva en memoria el vínculo entre rótulo y valor, recalcula las posiciones y cita cada tramo por separado. Las condiciones y las discrepancias dejan el idioma sin determinar y la guía en revisión. Las anclas auxiliares se descartan al terminar la extracción.
  - FU-02 prioriza la declaración de 1.7 en el panel español. A falta de ese bloque busca rótulos de idioma en la identificación de la asignatura. Separa las condiciones de docencia de las notas sobre lecturas o redacción del trabajo. Ante un solapamiento con una columna de contacto, cada término necesita evidencia independiente de que designa una lengua. Los nombres de lenguas en español e inglés se consultan localmente con `Intl.DisplayNames` y códigos de dos letras. Los valores dudosos de esa columna se retiran y el rótulo se conserva para revisión. El normalizador incluye en la huella el resultado y la agrupación de las declaraciones saneadas para detectar cambios aunque el texto plano coincida.
  - Las declaraciones de idioma y periodo de FU-05 y FU-07 conservan por separado las citas del valor y de las condiciones que lo limitan. Si falta un ancla fiable, hay condiciones o las declaraciones discrepan, el campo queda pendiente de revisión.
  - Los fragmentos se insertan en lotes de hasta 1.000 en la misma transacción de extracción. Si falla un lote, tampoco se conservan los anteriores ni la extracción incompleta.
- `private_course_card` (I1-11, migración `0018`) guarda fichas de consulta de FU-06 por extracción y código. En `/equipo/revision` el equipo con `team.catalog.review` puede abrir una ficha y ver una cita literal de hasta 200 caracteres por campo con su página física. Desde FU-06 `1.2.2`, si a una cifra entera de créditos le sigue una posible continuación decimal, se pide revisión sin citar la cifra truncada. El normalizador sigue en `1.2.0`. Si los límites entre fichas son ambiguos se bloquea el catálogo. Cuando están delimitadas, se omiten las apariciones de códigos repetidos o truncados y los códigos completos que podrían corresponder al mismo prefijo truncado. El informe de la extracción marca `privateCourseCatalogue`, sus campos académicos quedan vacíos y el catálogo carece de fragmentos reutilizables. La lectura conserva el historial de revisión. La publicación individual sigue pendiente de decisión en [#21](https://github.com/erasmust/plataforma/issues/21#issuecomment-7536902177).
- `fetch_attempt`: errores y reintentos, para respetar el ritmo de cada servidor.

La escritura del original, la revisión y la purga se serializan con el mismo bloqueo transaccional de PostgreSQL por clave `captures/<sha256>`. Tras adquirirlo, la purga vuelve a consultar las referencias sin marca y su última decisión en una nueva lectura. Si todas han vencido, borra los bytes y confirma las marcas y la auditoría en una sola transacción. Si los bytes ya faltan, confirma las marcas pendientes igualmente.

**`catalog` (I1-08):**
- `course`: modelo único para origen y destino, con identidad única por institución emisora y código. `resolveCourse` valida el emisor mediante `@ea/institutions` y conserva el título original del alta.
- `course_edition`: curso académico `AAAA-AA` con años consecutivos, créditos positivos como `numeric` y su sistema, periodo original y normalizado (`S1`, `S2`, `anual` o `desconocido`), idiomas, contenidos y resultados de aprendizaje. `createCourseDraft` toma los valores de la extracción y exige referencias a fragmentos de esa misma extracción y campo para los datos presentes. La procedencia incluye también el título que figura en la guía de cada edición.
- `publishCourseEdition` comprueba mediante `@ea/sources` que la última revisión de la captura descargada es «publicada» y que cubre la extracción. Una captura posterior con cambios publica otra edición. Si el contenido académico coincide, devuelve la vigente. La raíz única por asignatura y curso académico y la referencia única a una predecesora ya publicada del mismo grupo garantizan una sola edición vigente, la que carece de sucesora. El servicio serializa las publicaciones de cada grupo en PostgreSQL y conserva el historial completo.
- `plan_course`: una asociación por versión de plan y asignatura, con curso positivo, carácter y par de créditos opcionales. `associatePlanCourse` comprueba el emisor del plan a través de `@ea/institutions`. Las claves foráneas se limitan a las tablas de `catalog` (ADR-014).
- Los servicios reciben y devuelven los valores de créditos como cadenas decimales. Cada alta, borrador, publicación y asociación escribe su evento de auditoría con identificadores en la misma transacción.
- `/catalogo` lista las instituciones registradas y sus titulaciones. La página de titulación agrupa las asignaturas por la última versión de cada plan. `listPublicEditions` usa la misma definición de vigencia que I1-08 (publicada sin sucesora para la asignatura y su curso académico). Selecciona solo los campos de la proyección pública y el identificador de extracción para resolver en lote el título, la fecha y la URL de la captura original mediante `@ea/sources`. Se omiten las ediciones sin procedencia válida. Las consultas usan los permisos de lectura existentes de `ea_app`.

**`engine` (I3-04 cribado determinista; I2-06a núcleo determinista de análisis con migración `0015`):**
- Cribado determinista de destinos (I3-04, 0 llamadas a IA externa, 0 tablas nuevas): `screenDestinationsForStudent` (expuesto en `GET /api/estudiante/cribado` con `Cache-Control: private, no-store`) autoriza `student.screening.read` sobre el `UserResource` construido desde la fila de `mobility.student_context`, lee en lote las ofertas vigentes (`@ea/institutions`), las normas publicadas de `period` e `language` (resolviendo el centro de la titulación) y las ediciones vigentes publicadas (`@ea/catalog`, misma definición de vigencia de I1-08 y sin textos íntegros). Inicio, Plazos, Explorador y la API de cribado pasan el día de Madrid como `asOf`. La API calcula la fecha en el servidor. Calcula cobertura honesta (`disponible`, `parcial`, `sin_guias`), compatibilidad de periodo e idioma con citas literales (`ruleId`, `sourceUrl`, `sourceQuote`) y conteo de candidatas cumpliendo AR-12 (solo excluye con dato conocido y norma vigente con fuente; lo desconocido queda `no_confirmado`; los créditos nunca filtran asignaturas sueltas). Agrupa múltiples ofertas del mismo destino con plazos y fuentes, y registra `engine.screening_evaluated` en `audit.event` solo con identificadores opacos.
- M7-01. En la ficha del Explorador se usan las citas de periodo e idioma de cada edición para explicar las exclusiones. Se agrupan las asignaturas que comparten dimensión, norma, veredicto, motivo y fuente. Las citas de destino se muestran aparte si carecen de desglose por asignatura. El recuento usa el último intento visible por universidad de la oferta antes de filtrar, aunque tenga varias ofertas. Solo cuenta los análisis terminados, separa los parciales y excluye los pendientes de revisión. No presupone créditos recomendados, vigencia de la selección ni identidad de campus. El filtro de intentos incluye también los que están en curso o fallaron.
- M7-01. La ficha conserva por oferta las citas y enlaces de la plaza, el convenio y la convocatoria que devuelve el cribado. El centro procede del convenio de esa oferta. El centro por sí solo no acredita campus, periodo ni acceso a las asignaturas de la universidad.
- Plazos (M6-14, D27). La agenda agrupa por convocatoria y trámite. Solo unifica citas con la misma URL, texto e intervalo. Si las fechas discrepan, Plazos y Explorador muestran las fuentes en conflicto e Inicio omite ese trámite de su resumen de tres.
- `analysis` (hecho en I2-06a, migración `0015`): identificado por `user_id`, `origin_institution_id`, `destination_institution_id`, `context_id` (sin claves foráneas entre esquemas, ADR-014) e `input_fingerprint` (SHA-256 hex de 64 caracteres); estados `queued`, `running`, `completed`, `failed` y `needs_review`; `is_partial`, `similarity_model_version`, `llm_model_version`, `prompt_version`, `rule_verdicts` (`jsonb`, normas de propuesta `minimum_load` con cita), `disclaimer` fijo («Esto es una recomendación. Decide tu universidad.»), `created_at` y `completed_at`. `getDestinationAnalysis` devuelve además, para un solo análisis, `reviewMarkedAt`, `changes` (eventos de invalidación de `@ea/memory` con su tipo y fecha) e `inputEditionIds` (ediciones de asignatura que el análisis leyó, según sus dependencias de `@ea/memory`), después de autorizar la lectura de la fila. El paso «Lectura y bloques» (M6-09) identifica las asignaturas cubiertas mediante las ediciones de origen de cada bloque. Para calcular cuántas quedaron sin bloque, requiere además el mismo contexto e institución con una actualización estrictamente anterior a la solicitud. Con esa misma evidencia, la lista de bloques del Motor añade una fila por cada asignatura sin bloque; la selección se guarda en `?bloque=`. Los eventos de invalidación (`changes`) identifican la edición o la norma sustituida con el mismo identificador que usan los bloques, de modo que el Motor marca «A revisar» solo los bloques afectados y dibuja su línea de tiempo. La lista «Tus análisis» aplica la misma regla de total probado a la cifra de cada destino y lee `getDestinationAnalysis` del último análisis con resultado de cada uno. La edición de origen que el análisis registró en `inputEditionIds` (publicada antes de la solicitud, una por asignatura) prueba los créditos de una asignatura sin bloque, de modo que el titular puede dar el total de créditos aunque alguna quede sin bloque. Si no hay esa prueba, la fila usa la edición vigente y el titular omite el total. Una asignatura seleccionada puede carecer de edición publicada, por lo que las dependencias de memoria no conservan necesariamente toda la selección. Cuando falta esa evidencia, la pantalla muestra las citas verificadas o «Sin IA». Se integra con `@ea/memory` (reutilización de análisis completos vigentes a 0 llamadas IA, registro transaccional de dependencias y marca `needs_review`; un análisis parcial nunca se reutiliza como completo) y con `@ea/ai-port` (`FakeAiAdapter` determinista y degradación limpia a modo parcial con IA apagada, techo de gasto alcanzado o fallo).
- `analysis_block` (hecho en I2-06a, migración `0015`): bloque N:M disjunto (`FK -> engine.analysis(id) ON DELETE RESTRICT`, `block_index`, `origin_course_edition_ids`, `destination_course_edition_ids`) sin repetir asignaturas ni contar créditos dos veces. El motor identifica cada asignatura por `courseId` en su lado, aunque cambie la edición. Solo los bloques válidos reservan asignaturas; totales de créditos como texto decimal exacto (`BigInt`) más `credits_system`; veredictos de normas de bloque (`block_credits`, `period`, `language`); estado honesto `recomendada`, `condicional` o `sin_evaluar` (en modo parcial o sin al menos una cita temática verificada, el bloque queda `sin_evaluar`).
- `analysis_claim` (hecho en I2-06a, migración `0015`): afirmación (`FK -> engine.analysis_block(id) ON DELETE RESTRICT`, `fragment_id`, `quoted_text`, `rationale`) **con cita verificada literalmente contra el fragmento real** de las ediciones del bloque (`verifyLiteralCitations`). Para justificar la correspondencia temática se necesita una cita de contenido (`contents`) o resultados de aprendizaje (`learningOutcomes`). El literal y la justificación deben contener al menos una letra Unicode visible. Se descartan los fragmentos ajenos, las citas alteradas y las justificaciones con términos prohibidos («aprobado», «convalidado», «reconocido»). Estas comprobaciones estructurales dejan pendiente valorar la pertinencia académica de la cita.
- `analysis_doubt` (hecho en I2-06a, migración `0015`): dudas abiertas a nivel de análisis o de bloque (`FK -> engine.analysis(id) ON DELETE RESTRICT`, `block_id` opcional `FK -> engine.analysis_block(id) ON DELETE RESTRICT`, `code`, `message`, `source_url` opcional). El trabajo asíncrono idempotente `engine.analyze_destination` recibe únicamente `{ analysisId }` en su carga útil.

**`memory` (mínimo hecho en I2-07, migración `0013`; `precedent` en incremento 4):**

El cálculo se ejecuta sin bloquear la publicación. Al guardar el resultado, el motor toma bloqueos compartidos de catálogo por asignatura y curso académico en orden estable. Bajo esos bloqueos vuelve a consultar las sustituciones de las ediciones utilizadas. Si una publicación terminó durante el cálculo, se conservan el resultado y sus dependencias originales con la marca `needs_review`. Una copia que haya quedado obsoleta se descarta antes de insertarla. Si el análisis se confirma primero, la publicación posterior debe llamar a `onEditionSuperseded` dentro de su transacción para invalidar las dependencias ya registradas.

El registro en memoria y la escritura de los bloques forman una sola transacción. Si el registro falla, los bloques se revierten. En el último intento del trabajo, el manejador marca el análisis como `failed` solo si continúa en `running`. Una entrega tardía conserva los resultados que otra entrega ya haya confirmado.

Al sustituir una norma publicada, `saveRule` obtiene un bloqueo exclusivo por versión anterior. La acción de equipo llama a `onRuleVersionPublished` dentro de la transacción. Si la sucesora ya entró en vigor, el gancho marca los análisis que usaron la versión anterior. Un fallo de memoria revierte también la publicación. Antes de guardar o reutilizar un resultado, el motor obtiene bloqueos compartidos sobre las normas utilizadas, en orden de identificador y después de los de catálogo. Comprueba el día UTC al terminar la espera y cubre también la fecha de evaluación si la llamada interna pidió un día posterior. Si ya hay una sustitución efectiva, guarda el cálculo original para revisión o descarta la reutilización y vuelve a calcular.

Una norma publicada de antemano puede entrar en vigor sin otra escritura. Al abrir el detalle o el listado, el motor comprueba las sustituciones de las dependencias de cada análisis autorizado, incluidas las de los resultados parciales. El detalle lee la marca y la traza en una misma consulta. Cada evento requiere dos versiones publicadas enlazadas. Las altas y las caducidades sin sucesora quedan fuera de esta traza. La huella de cada cálculo nuevo incorpora las normas aplicables en su fecha y ámbito.

La huella `inputFingerprint` de `engine.analysis` identifica la solicitud original y se conserva al procesar la cola. En el resultado completado, `promptVersion` identifica la versión que se ejecutó. Si la versión cambia durante la espera, la huella de ejecución en `@ea/memory` difiere de la de la solicitud. Para decidir si puede reutilizarse un resultado cuenta la huella registrada en memoria con las entradas del cálculo. El motor usa la versión 2, que añade `evaluationDigest`. Este resumen incorpora el centro, la titulación, el plan, el límite de candidatas, la carga de referencia, las condiciones, las conversiones con su evidencia y el resultado de compatibilidad lingüística de cada edición. La memoria no guarda la lista de idiomas del estudiante. Dos perfiles pueden compartir un cálculo si coinciden esas entradas efectivas. Las huellas anteriores siguen siendo legibles y no coinciden con la versión 2.
- `analysis_memory`: vincula un identificador opaco `analysis_id` (sin clave foránea entre esquemas, ADR-014) con la huella SHA-256 canónica de sus entradas (`computeAnalysisFingerprint`: instituciones origen y destino, curso, periodo, listas ordenadas y deduplicadas de ediciones y normas, `similarity_model_version`, `llm_model_version`, `prompt_version` e `is_partial`). Un `CHECK` en PostgreSQL exige coherencia entre `is_partial` y los campos de LLM/prompt, y entre `review_status` (`current` o `needs_review`) y sus metadatos (`needs_review_reason`, `marked_for_review_at`). `findReusableAnalysis` solo devuelve registros en estado `current` con la misma huella exacta y **nunca** sirve un análisis parcial (`is_partial = true`) como completo (`requireComplete = true`, AR-12).
- `analysis_dependency`: tabla de solo inserción (`ON DELETE RESTRICT`) que indexa de qué versiones (`course_edition` o `rule`) depende cada análisis. `registerAnalysisMemory` persiste memoria, dependencias y evento de auditoría `memory.analysis_registered` (solo con identificadores opacos) en una única transacción.
- `invalidation_event`: traza de solo inserción (`ON DELETE RESTRICT`, con unicidad por `(analysis_memory_id, trigger_kind, previous_version_id, new_version_id)`) que registra cada invalidación por sustitución de edición (`course_edition_superseded`) o publicación de nueva versión de norma (`rule_version_published`). `markAffectedAnalysesForReview` serializa por versión predecesora con bloqueo consultivo transaccional, pasa a `needs_review` los análisis afectados en estado `current`, inserta los eventos de invalidación y audita `memory.analyses_marked_for_review` de forma idempotente. `@ea/catalog` (`publishCourseEdition`) e `@ea/institutions` (`saveRule`) exponen ganchos transaccionales opcionales (`onEditionSuperseded` y `onRuleVersionPublished`) combinables con `markCourseEditionSuperseded` y `markRuleVersionPublished` sin crear dependencias inversas.
- Cada sustitución distinta deja su evento aunque el análisis ya esté en revisión. Se conservan el motivo y la fecha de la primera marca. Cuando todas las memorias afectadas ya estaban marcadas, la auditoría registra `memory.dependency_change_recorded`. Repetir la misma sustitución carece de efecto.
- `precedent` (previsto en incremento 4): precedente declarado o institucional, nunca una regla.

**`mobility` (en marcha, I2-08 migración `0010`, I3-03 migración `0011`, I2-10 migración `0012`, I2-13 y S-17 sin migraciones):**
- `student_context` (hecho en I2-08; ampliado en M6-13 sin migraciones): un registro único por `user_id` con institución, titulación, plan y/o cohorte, curso opcional `AAAA-AA`, periodo (`S1`, `S2`, `anual` o `desconocido`), idiomas y asignaturas de origen elegidas (validadas contra `@ea/institutions` y `@ea/catalog`, sin claves foráneas entre esquemas, ADR-014). No incluye expediente, notas ni ficheros; el esquema de entrada es estricto y rechaza campos extraños. Soporta control optimista de concurrencia mediante `expectedUpdatedAt` con bloqueo `FOR UPDATE` (`409` si el registro cambió en otra pantalla, avanzando `updated_at` de forma monótona en cada escritura) y una actualización dedicada de asignaturas (`saveStudentOriginCourses`, `PATCH /api/estudiante/contexto` y `PATCH /api/estudiante/contexto/[contextId]`) que solo modifica `origin_course_ids`. Tanto el guardado del perfil (`PUT`) como el del selector (`PATCH`) exigen acreditación para cada incorporación (`plan_course` + edición vigente publicada) en el plan elegido o resuelto por cohorte, o en los planes actuales de la titulación si no se eligió plan. Los dos guardados preservan las selecciones previas que se reenvíen dentro de la misma institución aunque queden indisponibles tras cambiar de grado o plan. Al cambiar de institución, toda asignatura enviada debe acreditarse en el nuevo ámbito. Soporta autoborrado por el propio estudiante y audita alta, actualización y borrado con identificadores opacos.
- `destination_interest` (hecho en I3-03; endurecido en S-17): lista privada de destinos en estudio con unicidad `(user_id, destination_institution_id)` para evitar crear un expediente por destino (DOMINIO, lección 5), `origin_institution_id` derivado siempre del `student_context` almacenado en PostgreSQL (nunca del cuerpo de la petición; si falta contexto devuelve `context_required`), institución destino distinta del origen y oferta opcional validada contra `@ea/institutions` (`resolveDestinationReference`), prioridad positiva opcional y notas opcionales. Sin claves foráneas entre esquemas (ADR-014), con esquema de entrada estricto, autorización `student.destinations.manage` sobre el recurso construido desde la fila en base de datos, rutas `/api/estudiante/destinos` y `/api/estudiante/destinos/[interestId]` con `cache-control: private, no-store` y `403` homogéneo ante identificadores inexistentes o manipulados, y auditoría transaccional con identificadores opacos sin notas ni datos personales.
- `proposal_draft` (hecho en I2-10; endurecido en S-17): borrador privado y editable único por `(user_id, destination_institution_id)` con `origin_institution_id` derivado del `student_context` almacenado, curso opcional `AAAA-AA`, periodo, título, bloques N:M con estados honestos (`recomendada`, `condicional`, `sin_evaluar`) y créditos decimales exactos, dudas abiertas y control optimista de concurrencia mediante `revision >= 1` (`409` con `currentRevision` si no coincide, sin sobrescribir). Esquema Zod estricto que rechaza subidas, expedientes, campos extraños y términos de aprobación/convalidación/reconocimiento; las operaciones por `draftId` responden `403` homogéneo si el UUID no existe o pertenece a otro usuario. «Añadir a mi propuesta» (M6-05, `POST /api/estudiante/propuestas/bloques` en `apps/web`) compone los módulos sin tablas nuevas: lee el análisis con su autorización, copia el bloque entero como al crear un borrador desde un análisis y guarda con `saveProposalDraft` y la revisión que vio el estudiante; solo bloques evaluados de un análisis `completed`, avisa (`409 overlap`) si una asignatura ya está en otro bloque y nunca crea una versión.
- `proposal_version` (hecho en I2-10; endurecido en S-17): versión inmutable con unicidad por `(user_id, idempotency_key)` y `(user_id, destination_institution_id, version_number)`, `draft_id` opcional sin clave foránea para que borrar el borrador nunca mute la versión, e instantánea autocontenida (`snapshot`) que congela al guardar los metadatos de instituciones, ediciones exactas de `@ea/catalog`, normas con versión y cita literal de `@ea/institutions`, referencias de análisis y fragmentos citados con huella de `@ea/sources`, además del aviso «Esto es una recomendación. Decide tu universidad.». Protegida por el disparador `proposal_version_immutable` contra `UPDATE`, `DELETE` y `TRUNCATE`. Las consultas por `versionId` responden `403` homogéneo si el identificador no existe o pertenece a otro usuario.
- Cada edición puede figurar una sola vez por lado en el borrador y en las versiones nuevas. Al guardar el borrador o crear una versión, cada cita con `fragmentId` debe aparecer literalmente en un fragmento referenciado por una edición del mismo bloque. Se comprueban la extracción y el campo. Repetir una petición ya guardada recupera su versión original.
- `home_visit` (M6-08, migración `0017`): una fila por estudiante (`user_id`, clave primaria) con `last_seen_at` y `since_at` (final de la visita anterior, comprobado `since_at <= last_seen_at`). Una visita es una serie de aperturas del Inicio con menos de 30 minutos entre ellas; `recordHomeVisit` aplica la regla en un único `INSERT … ON CONFLICT` y `getHomeVisitSince` la lee sin escribir. Autoriza `student.area.enter` y opera solo sobre el `userId` del actor. El navegador registra la visita (`POST /api/estudiante/inicio/visita`), así que una precarga de enlace no cuenta.
- En Mis propuestas (M6-11) el estado del borrador, la comparación de bloques, la lista lateral y el acceso directo al PDF se calculan con las versiones del titular que coinciden en `draft_id` y destino. La numeración continúa por destino. Si se borra un borrador con tres versiones y se crea otro, empieza sin versión. Al guardar la primera, la pestaña indica v4 y la paleta cuenta una versión. Las tres anteriores siguen disponibles en «Propuestas borradas» y en Documentos. Sin identificador de borrador, una versión histórica permanece fuera de los borradores activos.
- Documentos (M6-15, D28). En `/estudiante/documentos`, el servidor obtiene las versiones del titular con `listProposalVersions(actor)` y resuelve `?version=` solo entre ellas. El índice para la búsqueda local se construye con los datos guardados de cada versión. Omite las notas de trabajo, las dudas resueltas y los fragmentos. Consultar el índice no solicita exportaciones. La descarga comparte con Mis propuestas la petición a I2-10. Documentos construye el nombre local con el nombre y el código de institución de la instantánea, el identificador público del destino, la marca `no-oficial` y el número de versión. Así cada nombre es independiente de las demás versiones del índice.
- `proposal_export` (hecho en I2-10, D19; endurecido en S-17): registro de solo inserción por `(version_id, format)` con referencia `ON DELETE RESTRICT` a `proposal_version`, formato `pdf` y clave SHA-256 bajo el espacio `exports/` en `@ea/files` (nunca `captures/`, protegido de la retención de 120 días de D18). La versión del esquema de la instantánea fija el productor del PDF desde el guardado. El esquema 1 conserva `Erasmus Academic` incluso en la primera descarga. El esquema 2 usa `Erasmust` (MA-05). El número de versión de la propuesta no determina el productor. Generador PDF 1.4 puro y determinista con codificación WinAnsi, marca «NO OFICIAL», fuentes, fechas y dudas, servido en `/api/estudiante/propuestas/versiones/[versionId]/exportar` con `x-content-type-options: nosniff` y `cache-control: private, no-store`: solo `POST` genera y persiste la exportación (idempotente), mientras que `GET` es estrictamente de solo lectura (`getProposalVersionExport`, responde `404` si el PDF aún no existe sin escribir blobs, filas ni auditoría, y `403` homogéneo si el `versionId` no existe o no pertenece al actor).
- Borrado de cuenta (hecho en S-17, primera fase): `registerMobilityAccountDeletionCleanup()` conecta `purgeMutableStudentDataForUser` al registro de `@ea/identity` al arrancar la autenticación en `apps/web` (`apps/web/src/app/api/auth/[...all]/route.ts`), borrando atómica e idempotentemente `student_context`, `destination_interest` y `proposal_draft` por `user_id` opaco antes de eliminar `identity.user` (si falla, se aborta el borrado de la cuenta). `proposal_version`, `proposal_export`, `exports/` y `proposal_version_immutable` no se modifican hasta `Q-06`.
- Indicadores de valor para la universidad (hecho en I2-13, D17, 0 migraciones y 0 eventos nuevos en `@ea/audit`): `generateValueIndicatorsReport` y el trabajo idempotente `mobility.value_indicators_report` (registrado en `apps/worker` y ejecutable con `pnpm jobs:value-indicators`) leen únicamente `student_context`, `proposal_draft` y `proposal_version` bajo `ea_app` sin recuperar títulos, notas ni textos de dudas. Agregan por `(institutionId, degreeId, academicYear)` el tiempo borrador→primera versión (`draftToFirstVersionHours`, omitiendo sin fallar propuestas cuyo borrador original fue borrado), versiones por propuesta (`versionsPerProposal`), dudas abiertas en primera/última/todas las versiones y cierre de dudas (`doubtsClosedBeforeFinal`), y marcan `returnedWithChanges` como `{ status: "unavailable_until_external_fact_or_i5", count: null }`. Todo grupo con menos de `MIN_VALUE_INDICATORS_GROUP_SIZE` (5 estudiantes únicos, suelo estricto imposible de bajar) se suprime por completo del desglose sin exponer qué titulación o curso fue suprimido.

**`ai-port` (I2-02a, migraciones `0014` y `0019`).** El adaptador de proveedor sigue pendiente de I2-02b y Q-03.
- `ai_run`: tabla de solo inserción protegida por el disparador `ai_run_append_only` contra `UPDATE`, `DELETE` y `TRUNCATE`. Guarda `operation` (`structured_generation` o `embeddings`), `provider`, `model`, `input_hash` (SHA-256 hex de 64 caracteres), `cache_hit`, `status` (`succeeded`, `failed`, `disabled` o `budget_exceeded`), `input_tokens`, `output_tokens`, `cost_micro_eur` (entero exacto `>= 0` en microeuros, nunca `float`), `duration_ms` y `created_at`. **Nunca guarda textos de usuarios, correos ni *prompts* completos.**
- `ai_cache` guarda las respuestas en `response_json` (`jsonb`) y solo admite inserciones. La clave única es `(operation, provider, model, schema_version, input_hash)`. En generación se valida el esquema Zod del llamante y en vectores se comprueba la estructura del lote. Si una entrada es incompatible, se devuelve `invalid_output` sin llamar al adaptador. Cambiar la versión de esquema permite generar una respuesta nueva y conservar la anterior.
- `createAiPort` revisa la entrada antes de invocar el adaptador (`AiPiiInputError`) y delimita las guías y normas como datos no fiables (`buildSafePromptEnvelope`, DOMINIO, lección 11). Con `AI_ENABLED` apagado, una petición válida devuelve `ai_disabled`. Si no hay respuesta reutilizable, el adaptador debe indicar el máximo antes de llamar. Un máximo desconocido o inválido, un presupuesto cero (`AI_MONTHLY_BUDGET_MICRO_EUR`, por defecto `0`) o un saldo insuficiente producen `budget_exceeded`. `AI_BUDGET_WARNING_RATIO` fija el umbral de aviso. `getAiCostSummary` alimenta `/equipo/coste` bajo `team.ai.cost.read`.
- **Datos personales ([#368](https://github.com/erasmust/plataforma/issues/368)).** Para detectar las claves personales prohibidas y los teléfonos con etiqueta, el filtro considera las formas Unicode compuesta (NFC) y descompuesta (NFD) de las tildes. La comprobación conserva la entrada y la ruta original del campo. Si hay una infracción, se rechaza la petición antes de consultar la caché, invocar al adaptador o registrar la ejecución.
- **Reserva y consumo ([#26](https://github.com/erasmust/plataforma/issues/26), AR-18).** Una transacción corta por mes UTC comprueba el gasto registrado y las reservas pendientes antes de insertar en `ai_budget_reservation`. Generación y vectores comparten el saldo. La llamada transcurre fuera de la transacción. Al registrar el consumo se vincula la reserva a su ejecución mediante `ai_budget_settlement`. Un fallo de caché no anula el cargo. Un validador de salida que lanza una excepción da `invalid_output` sin guardar la respuesta. El resumen distingue el gasto de las reservas pendientes con `reservedMicroEur` y `pendingReservationsCount`.
- **Recuperación.** Si falla el asiento se intenta registrar en `ai_budget_reconciliation` el consumo para la siguiente operación, sin guardar la respuesta ni repetir el cargo. Consultar el resumen no ejecuta la conciliación. Si el proceso cae antes de registrar el resultado o la base deja de aceptar escrituras, la reserva sigue ocupando saldo y requiere comprobación. Se ha ensayado con `FakeAiAdapter`. Un adaptador real debe garantizar su máximo antes de poder activarse.

**`jobs` (hecho):** `installJobsSchema()` instala y actualiza las tablas de pg-boss con la cuenta de migración, dentro de `pnpm db:migrate`. La aplicación registra una cola por trabajo mediante DML, con la política `exclusive`, y guarda los trabajos en la partición común. El rol de aplicación gestiona la ejecución, expiración y retención de trabajos, con la reindexación automática y la persistencia de estadísticas particionadas desactivadas. El supervisor puede bloquear filas y purgar el registro de instancias. La política RLS impide cambiar los valores de sus filas. Los errores de pg-boss registran el tipo y el código SQLSTATE cuando está disponible.

## 14. Recetas: cómo añadir piezas sin inventar

**Revisar una guía compartida (I1-17)**

La acción de revisión comprueba `team.catalog.publish` y recoge los valores repetidos de `studyPlanId` en la lista `studyPlanIds`. El servicio `publishReviewedCapture` admite también el identificador individual por compatibilidad. Rechaza mezclar ambos formatos, repetir identificadores o vincular planes de otra institución. La revisión de la extracción vigente, la resolución de la asignatura, las asociaciones y la edición se confirman en una sola transacción. Cada vínculo nuevo registra `catalog.plan_course_associated` con las referencias de captura y extracción. Los vínculos ya existentes conservan sus datos.

La revisión puede reutilizar la edición vigente sin crear otro borrador si coinciden título y contenido académico y se acredita la procedencia mediante el mismo criterio que usa el informe de cobertura. Si la procedencia difiere, `edition_provenance_conflict` revierte toda la operación incluso cuando no se solicita un vínculo nuevo. Al sustituir una edición, la acción conecta `onEditionSuperseded` con `markCourseEditionSuperseded` en la misma transacción.

**Comprobar la cobertura persistida de un plan de origen (I1-17)**

En una sesión con `DATABASE_URL` autorizada para leer el entorno que se va a comprobar, ejecuta el informe con Node 24. Usa el manifiesto privado v1 del inventario y un fichero privado de vínculos. La transacción de cada plan usa una instantánea de solo lectura. El informe consulta PostgreSQL directamente y puede ejecutarse sin acceso a las universidades.

```bash
umask 077
node --experimental-transform-types scripts/origin-plan-coverage.ts \
  "$MANIFEST_PATH" "$BINDINGS_PATH" > "$COVERAGE_PATH"
```

El mismo comando admite los manifiestos v1 de UAM y URJC, juntos o por separado. Prepara los vínculos para los planes que contiene el manifiesto de esa ejecución. En el fichero de vínculos, `institutions` mapea los identificadores de conector `uam-sigma-html` y `urjc-guias-pdf` a los UUID de las instituciones curadas de ese entorno. `plans` contiene los vínculos a los UUID curados de los planes. Cada entrada copia `connectorId`, `centerCode`, `planCode`, `academicYear` y `listingUrl` del manifiesto y añade `studyPlanId`. `centerCode` identifica el centro en SIGMA y es nulo en URJC. Si el plan aún no se ha curado, su vínculo se omite y el informe mide la persistencia de las guías con `studyPlanId` nulo. Conserva los tres ficheros fuera del repositorio.

- `provenance` conserva por plan el método de cruce (`official_itinerary`, `portal_variant` o `unknown`), la evidencia y la etiqueta del selector. Si el manifiesto v1 no declara método, queda `unknown` y nunca se deduce del título. El resumen superior `provenance` cuenta planes y vínculos curados de cada método por separado (#347, D31). Un vínculo de `bindings.json` sigue sin convertir una hipótesis en asociación acreditada.
- `officialCountDelta` resta al total oficial los códigos distintos de `guides` e `incidents`. El informe excluye del recuento de asignaturas las incidencias con `code: null`, como las de listado de FU-02. Si falta un total fiable, la diferencia queda en nulo. `associatedOutsideInventory` señala asociaciones sin código en ese inventario o con emisor distinto.
- En FU-01, la reconstrucción desde recibos, el lector del lote y el informe interpretan el antiguo `incidents[].code: "PLAN"` como `null`. El informe conserva el motivo sin crear una fila de asignatura. Un código numérico acreditado cuenta una sola vez aunque falte la guía o haya varias incidencias.
- En FU-02, el inventario, el lector del lote y el informe interpretan los ceros antiguos de v1 como totales sin acreditar. Un fallo de transporte antiguo con total nulo se atribuye al plan cuando es la única incidencia, no hay guías y coinciden el código, la URL y la cita del plan. El lote calcula la huella sobre el archivo original.
- La captura es la última descarga persistida de la fuente exacta y `lastAttempt` conserva el resultado del último intento. `inReviewQueue` usa `listReviewQueue()`, que incluye descargas a la espera de extracción. `extractedCodeMatches` comprueba la identidad de la materia.
- `published` cuenta ediciones vigentes del curso objetivo con procedencia comprobada en una captura revisada. Para acreditar la reutilización entre URLs se exige identidad de emisor, conector y código y coincidencia de huella, con la misma versión del normalizador si se usa la huella de texto. Cada plan requiere su propio vínculo en `plan_course`.
- El selector puede mostrar una edición publicada de otro curso. Ese caso se identifica con `selector_year_fallback` y queda fuera de `selectableForYear`. `selectableWithMatchingGuide` requiere además procedencia coincidente. `hasCitableAcademicContent` indica que la edición contiene temario o resultados de aprendizaje con referencias a fragmentos. Para el análisis entran las ediciones publicadas vigentes de la institución de origen y del plan seleccionado, o de los planes vigentes del grado cuando el perfil carece de plan. La comprobación se aplica al preparar el cálculo y conserva la selección histórica del perfil.

La prueba `pnpm test:integration tests/integration/origin-plan-coverage.test.ts tests/integration/engine-analysis.test.ts` cubre el informe, la selección y el análisis con guías ficticias en la base de integración.

**Cotejar dos muestras de evaluación sin mostrar las etiquetas (I2-03)**

Antes de sumar casos, compara los dos índices en privado. Conserva cada revisión por separado. El [cotejo de #27](https://github.com/erasmust/plataforma/issues/27#issuecomment-7868714647) sirve de ejemplo. Una hoja con las respuestas ocultas sigue conteniendo las respuestas. Genera un índice nuevo solo con los campos de identificación y procedencia necesarios, sin textos, enlaces, juicios, predicciones ni datos personales.

| Qué comparar | Cómo resolver el cruce |
| --- | --- |
| Par de materias | Fija el plan de origen y compara institución y código en cada lado, respetando la dirección origen → destino. Un identificador local puede cambiar entre borradores. |
| Edición de cada lado | Comprueba curso, periodo, edición, captura y extracción. Contrasta las huellas de archivo y de texto junto con las versiones del normalizador y del extractor (AR-13). Un PDF firmado de nuevo puede cambiar de bytes sin cambiar de contenido. Si faltan versiones comparables, deja el caso pendiente. |
| Consulta | Coteja cada candidata con el criterio de edición anterior y conserva su posición original. Si un código tiene varios periodos, comprueba qué edición se eligió. Un cambio acreditado en las candidatas o en su orden distingue dos condiciones de evaluación del mismo par. Si no puedes establecer la correspondencia, deja el cruce sin determinar. |

Para comparar catálogos grandes, calcula una huella sobre la misma secuencia de campos en ambos índices. En el corte del 12/12 se usaron fuente, código de materia, curso, huella del periodo literal, versión del normalizador y huella del texto normalizado. Excluye los identificadores locales. Si las huellas difieren, comprueba las filas antes de atribuir la diferencia al contenido. Si coinciden, verifica también las versiones de extracción.

Cuenta por separado coincidencias, ediciones distintas, casos exclusivos y cruces sin determinar. Comprueba si hay materias o familias compartidas entre desarrollo y contraste, incluso entre las candidatas que no forman parte de un par. Si se consultaron los resultados para ajustar una variante, reserva casos nuevos para la evaluación independiente. El doble etiquetado y la resolución de discrepancias corresponden al equipo.

Desde la raíz, con Node 24, valida cada CSV por separado y ejecuta el control sintético sin proveedor. `CSV` apunta al fichero privado con cabecera `origin_edition_id,destination_edition_id,label`. Usa una sesión privada, fuera de la CI. Los errores de validación pueden mostrar los identificadores de un par duplicado.

```sh
pnpm eval:engine --validate-csv "$CSV"
AI_ENABLED=false AI_MONTHLY_BUDGET_MICRO_EUR=0 pnpm eval:engine --k 1,3,5,10 --primary-k 10 --ai-disabled --json
```

En I2-11, el comando usa un adaptador simulado en memoria, también con `--suite`. Repite la última orden sin `--ai-disabled` para comprobar los juicios ficticios. El control incluido tiene siete pares. Con la IA desactivada los siete quedan sin evaluar. Con el simulador se evalúan cuatro y quedan tres abstenciones. Estos controles comprueban el funcionamiento del informe. Para medir calidad académica hacen falta el banco revisado de I2-03 y una ejecución con el modelo elegido.

El informe separa recuperación, juicio y errores críticos. El corte K se aplica al destino y el umbral de similitud a cada par, con el catálogo elegible completo. Una exclusión o un bloque ausente cuenta como abstención. La exactitud total incluye esas abstenciones y la de pares evaluados las excluye. Si no hubo pares evaluados o se interrumpió el juicio, `llmDelta` queda en `null`. Un fallo del proveedor, presupuesto agotado o salida inválida bloquean la evaluación solicitada. Los umbrales de recuperación y de latencia se comprueban antes del redondeo de presentación.

Los hallazgos del informe identifican el escenario por su posición a partir de uno. Para reproducirlos conserva el orden del fichero privado. El control de evidencia contrasta cada cita con un fragmento temático del bloque y su enlace. El de créditos recompone las sumas verificables, las unidades y los dictámenes con su norma y cita, incluida la carga mínima de la propuesta.

El [validador](../packages/core/engine/src/evaluation-csv.ts) comprueba el formato, los identificadores, las etiquetas admitidas y los pares duplicados dentro del fichero. El [segundo comando](../apps/worker/src/commands/eval-engine.ts) usa los escenarios sintéticos al omitir `--suite`. Ninguno coteja dos muestras, verifica las citas ni acredita la calidad de las recomendaciones reales. Mantén fuera de Git los índices, las respuestas y la salida detallada.

**Comparar el análisis con y sin modelo (I2-11, D35)**

Compara siempre sobre las mismas candidatas: el mismo commit, catálogo, banco y K. Con K principal 10, repite con K 5 (I2-01). Ejecuta por separado la IA desactivada, el simulador y, cuando se acuerde Q-03, el proveedor elegido. A 0 € solo se comprueba que la hoja se rellena y que el informe separa cada medida. La calidad académica se mide con el banco revisado de I2-03.

La hoja de resultados tiene una fila por ejecución, escenario y materia de origen. Contiene etiquetas y juicios: guárdala fuera de Git, como el banco.

| Medida | Qué se anota | De dónde sale |
| --- | --- | --- |
| Ejecución | Commit, modo (`disabled`, `simulated` o el proveedor), versiones de similitud y de instrucciones, K | Informe (`judgment.mode`, `primaryK`) y análisis guardado |
| Candidatas | Si alguna candidata relevante del banco quedó dentro del corte K | Informe (`recallByK`), por materia a partir de la salida detallada |
| Acierto por materia | Destinos y estado del bloque propuesto; `acierto`, `fallo` o `abstención` frente a la etiqueta del banco. Una materia sin bloque cuenta como abstención | Salida detallada, contrastada a mano con el banco |
| Errores críticos | Código (`PERIODO`, `IDIOMA`, `CREDITOS`, `EVIDENCIA`, `ESTADO`, `DATOS`) o ninguno | Informe (`criticalErrors`) |
| Citas | Citas del bloque, cuántas verificó el control literal y cuántas son pertinentes para la justificación (`sí`, `no` o `dudosa`) | Verificación automática; la pertinencia, por revisión humana |
| Duda | Si se conserva la duda cuando falta evidencia | Revisión humana |
| Tiempo | Percentiles 50 y 95 de extremo a extremo por análisis | Informe (`latencyMs`) |
| Coste | Tokens de entrada y salida, y coste reservado y conciliado (AR-18). Si falta un dato, `desconocido` | Puerto de IA: `ai_run` y `ai_budget_reservation`; con el simulador, 0 |

Para comparar dos ejecuciones:

1. Un error crítico descarta la ejecución, aunque mejore el resto (I2-11).
2. Cuenta por separado aciertos, fallos y abstenciones por materia. Una abstención no es un fallo, pero reduce la cobertura. Indica qué materias mejoran y cuáles empeoran respecto a la capa base.
3. Revisa la pertinencia de las citas sin saber qué ejecución las produjo. Las discrepancias las resuelven entre los dos revisores. Que una cita sea literal no basta para que respalde la justificación (I2-06).
4. No compares los tiempos locales con los de un proveedor. Mide la latencia del proveedor con su propia ejecución.
5. Calcula el coste por análisis a partir de lo conciliado, no de lo reservado.

Los umbrales de pertinencia, latencia y coste para elegir proveedor no están acordados. Se proponen en #35 y se deciden con Q-03.

**Una acción de permiso nueva**
1. Añádela a `ResourceFor` con el tipo de recurso sobre el que actúa (`GlobalResource`, `InstitutionResource` o `UserResource`), y a `EXPECTED_KIND`. Escribe su regla en el `switch` de `authorize` (los helpers `hasActiveMembership`, `membershipCovers` y `ownsResource` son internos de `authorization.ts` y nunca salen de `@ea/identity`).
   - **Acciones del equipo** (por ejemplo, `team.institutions.manage` en I1-07): son globales (`GlobalResource`), exigen `team` global y verificación en dos pasos, y usan la función común `authorizeTeamAction` para no olvidar la 2FA. El identificador que llega en la petición solo elige el registro, nunca decide el acceso.
   - **Recursos de usuario (`UserResource`):** tener un rol no da acceso a lo de otro usuario. La regla exige ser el dueño (`ownsResource`) o que el estudiante lo haya compartido; el ámbito solo acota, nunca concede (una regla con solo `hasActiveMembership` sobre un borrador se lo enseñaría a cualquier estudiante o a toda su institución).
2. Construye el recurso **a partir de la fila leída de la base**, nunca de lo que llega en la petición.
3. Añade casos positivos y **negativos para cada actor** en `authorization.test.ts`: visitante, estudiante, equipo sin verificación en dos pasos, equipo con ella, membresías caducadas, revocadas y futuras, **membresía de otra institución** y **recurso de otro usuario**. La **primera acción no global** debe llegar además con una prueba de integración a través de su página o *handler* real comprobando que un identificador manipulado en la petición no concede acceso.
4. Úsala en la página o el *handler* con `requireAccess` o `authorize`.
5. Es un cambio crítico (permisos).

**Una página protegida**
1. Crea `apps/web/src/app/<ruta>/page.tsx` y empieza con `await requireAccess("<acción>", "/<ruta>")`.
2. La página solo muestra datos y pide acciones; las reglas viven en el núcleo.
3. Los textos van en `apps/web/messages/es.json`, con la convención del apartado 12.7 (ADR-016).
4. Añade una prueba de extremo a extremo con el acceso permitido y el denegado.
5. Si es del estudiante, queda dentro del marco automáticamente; añádela a la barra (`app/estudiante/shell/navigation.ts`) solo cuando tenga datos reales.

**Un texto de interfaz**
1. Añádelo a `apps/web/messages/es.json`, en el espacio de la pantalla o en `Common` si se repite.
2. Úsalo con `t("Espacio.clave")`. Si la clave no existe, la compilación falla.
3. Nunca escribas el texto en el componente: la prueba `no-hardcoded-text` lo detecta.

**Una tabla o columna**
1. Edita el `schema.ts` del módulo dueño, en su `pgSchema`.
2. Ejecuta `pnpm db:generate` y revisa el SQL generado.
3. Si la web o el worker necesitan acceder a la tabla, aplica la receta de permisos del esquema y verifica las operaciones permitidas y denegadas con `ea_app`.
4. Nunca edites una migración ya integrada. Es un cambio crítico (migraciones).

**Un esquema nuevo en I1**
1. Crea el esquema y sus objetos en la migración del módulo, con la cuenta de `DATABASE_ADMIN_URL` como propietaria.
2. Añade el esquema a los `REVOKE` de esquema, tablas, secuencias y rutinas en `runtime-access.sql`. Inclúyelo también en los `ALTER DEFAULT PRIVILEGES IN SCHEMA`. La revocación global de `EXECUTE` a `PUBLIC` ya cubre las rutinas futuras de esa cuenta, incluso en esquemas nuevos.
3. Si el módulo requiere acceso en ejecución, concede `USAGE` sobre el esquema a `ea_app`. Enumera las operaciones y los objetos en el mismo archivo. Por ejemplo, `GRANT SELECT ON catalog.course TO ea_app` permite leer esa tabla. Limita `UPDATE` a las columnas necesarias y añade `USAGE` sobre una secuencia concreta si la operación llama a `nextval`. Si hace falta ejecutar una rutina, concede `EXECUTE` por firma. Reserva los permisos por defecto para mantener los objetos nuevos cerrados.
4. Ejecuta `pnpm db:migrate` y prueba con `DATABASE_URL` cada operación concedida y los accesos que deben fallar. Incluye una comprobación de objetos nuevos sin concesión explícita. Los cambios de permisos requieren revisión de Fernán o Juan (D09).

**Una función pública de un módulo**
1. Impleméntala dentro del módulo y expórtala en `src/index.ts`.
2. Si otro módulo la necesita, añade `@ea/<módulo>` a sus dependencias (`workspace:*`). dependency-cruiser comprobará que no se crean ciclos ni se rompen capas.

**Evaluar normas de movilidad**

- Llama a `evaluateRules` de `@ea/institutions` con la fecha ISO, el ámbito completo y las versiones pertinentes, incluidos los sucesores ya iniciados que hayan vencido. También puedes pasar las versiones aplicables ya resueltas. Al comenzar una nueva versión publicada, esta sustituye a su predecesora. Si vence, la predecesora sigue sustituida.
- Indica qué tipos quieres comprobar. Por defecto se consultan los cinco. Si varias normas independientes son aplicables, se devuelve el veredicto de cada una con su identificador y fuente. Si falta una norma vigente con fuente, el tipo devuelve `no_se_puede_comprobar` con su motivo.
- Pasa créditos como cadenas decimales con su sistema. El cálculo usa enteros y fracciones exactas. Si los sistemas difieren, pasa una conversión directa respaldada por URL y cita. Para las condiciones pasa `true`, `false` o un valor ausente. Usa listas vacías para idiomas cuya ausencia está comprobada y omite las listas desconocidas.

**Un trabajo en segundo plano** (desde I1-01)
1. Define el trabajo en el módulo dueño con `defineJob("<módulo>.<verbo>", esquemaZod, reintentos)`. La carga útil lleva solo identificadores: `enqueue` rechaza correos y textos.
2. Encólalo con `enqueue(trabajo, carga)`. La misma carga no se encola dos veces mientras está pendiente.
3. Registra el manejador en `apps/worker/src/handlers.ts` con `handleJob(trabajo, async (carga, contexto) => …)`.
4. Hazlo idempotente: puede ejecutarse dos veces. Si falla, lanza un error. La cola reintenta con espera creciente y, al agotar los intentos, lo marca como fallido definitivo.
5. Añade una prueba de integración en `tests/integration`.

**Un conector de fuente** (desde I1-05)
1. **Primero, la evaluación de la fuente** (I1-04): robots.txt, aviso legal y reserva de minería, formato y cómo se listan las guías. Se registra en DOMINIO.md y en `source`.
2. Después, el conector. Es un cambio crítico (fuentes nuevas).

**Una variable de entorno**
1. Valídala con zod en el `env.ts` del paquete que la usa.
2. Documéntala en `.env.example`.
3. Si es secreta, va al entorno de GitHub y a Azure, nunca al repositorio.
