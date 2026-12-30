# Erasmust · Plan de construcción

**v1 · 30/11/2026 · Documento vivo.** Dice **qué se construye, en qué orden y cuándo está hecho**. Cómo es la plataforma está en [ARQUITECTURA.md](ARQUITECTURA.md); por qué, en [DECISIONES.md](DECISIONES.md); en qué punto estamos, en [ESTADO.md](ESTADO.md).

Este documento solo cambia cuando cambia el alcance, nunca por cada avance. El estado vivo de cada paquete está en su issue de GitHub.

## 1. Cómo se usa este plan (obligatorio para personas y agentes)

**Unidad de trabajo: el paquete.** Todo trabajo de desarrollo corresponde a un paquete de este documento (I1-05, S-03, M2…). Cada paquete tiene una issue en GitHub con su ID en el título.

**Antes de empezar**
1. El paquete está **listo**: sus dependencias están hechas y las decisiones que necesita están tomadas (apartado 9).
2. Su issue está **asignada a ti** (o a la persona que te encarga el trabajo). Una persona por paquete. Así Fernán y Juan no se pisan.
3. Has leído el paquete entero, los apartados de ARQUITECTURA que cita y, si toca una universidad, DOMINIO.md.

**Mientras trabajas**
- **Haz solo lo que dice el paquete.** Su apartado «Fuera» no se toca.
- **Si algo no está en el plan, no lo programes.** Abre una issue «Propuesta: …» con el problema, la opción que recomiendas y su porqué. Fernán o Juan puede aprobar la propuesta. Si se aprueba, primero se añade a este plan en una PR de documentación y después se programa.
- **Si el paquete es ambiguo, no inventes:** pregunta en la issue. Solo si la duda es menor y reversible, elige la opción más conservadora y explícalo en la PR.
- **Nunca inventes datos de una institución**: créditos, plazos, normas, vocabulario, asignaturas, destinos. Todo dato académico sale de una fuente con URL y cita. Sin fuente, el dato es «no se puede comprobar».
- **Riesgo de la PR** (AGENTS.md, D09 y PR-17). En paquetes aprobados, cualquiera de los dos puede integrar o delegar la integración con CI en verde y sin bloqueos. Las amarillas y rojas requieren prueba de aceptación. Las rojas añaden auditoría D09 y revisión independiente, también delegable en otro agente. En los casos especialmente sensibles definidos en AGENTS.md se registra el visto bueno informado de Fernán o Juan. Una decisión nueva de Fernán o Juan basta para autorizar el trabajo. Regístrala antes de seguir (PR-22).
- **Migraciones:** antes de integrar una PR con migración, actualiza la rama con `main` y vuelve a generar la migración si alguien integró otra mientras tanto. Nunca dos migraciones con el mismo número.
- **Recursos:** si trabajas con varios worktrees o agentes en paralelo, evita lanzar a la vez compilaciones pesadas o contenedores Docker locales en el puerto 5432, y no generes dos migraciones en paralelo; cierra servidores y limpia worktrees al terminar. La CI de GitHub hace las comprobaciones pesadas.

**Hecho cuando** (además de los criterios propios de cada paquete):
- CI en verde, con pruebas nuevas, y **casos negativos por actor** si toca permisos;
- documentos al día: ESTADO.md (siempre), DECISIONES.md (si se decidió algo), ARQUITECTURA o DOMINIO (si cambió lo que describen);
- PR con varios commits y el ID del paquete; la issue se cierra al integrar.

**Estados de un paquete** (en su issue): pendiente → listo → en curso → en revisión (PR abierta) → hecho.

## 2. Mapa general

```mermaid
flowchart LR
  I0[0 · Esqueleto] --> I1[1 · Datos] --> I2[2 · Motor y propuesta] --> I3[3 · Oferta y comparación] --> AV[Acabado visual]
  AV --> I4[4 · Escala de datos] --> I5[5 · Colaboración] --> I6[6 · Seguimiento] --> I7[7 · Universidad] --> I8[8 · Integraciones y servicios]
  M -.en paralelo con M7.-> L[I5-01 a I5-05 · Solo pruebas locales]
  S[Línea S · Seguridad y operación] -.obligatoria antes de estudiantes reales.-> I2
  M[Fase M · Marca y diseño] -.entrega antes del acabado.-> AV
```

| Bloque | Objetivo | Resultado visible | Detalle |
| --- | --- | --- | --- |
| **0 · Esqueleto** | Cimientos seguros | Cuentas, permisos, áreas, despliegue y CI | Apartado 3 |
| **1 · Datos** | Guías reales con procedencia | El equipo revisa y publica guías en el back-office; catálogo público | Apartado 4 |
| **2 · Motor y propuesta** | Demostrar el valor académico (D02) | El estudiante ve qué podría cursar en un destino, con citas, y exporta su propuesta | Apartado 5 |
| **3 · Oferta y comparación** | Elegir destino con información | El estudiante compara su oferta real | Apartado 6 |
| **Acabado visual** | Fin de la primera iteración | La marca aplicada, en español e inglés | M6 |
| **4–8** | La plataforma completa (D12) | Apartado 8 | I5-01 a I5-05 se adelantan según D37. El resto se detalla al cerrar el 3 |
| **Línea S** | Seguridad y operación | Lo necesario antes de estudiantes reales y de producción | Apartado 7.1 |
| **Fase M** | Marca, diseño y experiencia | Nombre, identidad, sistema de diseño e investigación con estudiantes | Apartado 7.2 |

**Ventanas del calendario** (R-05). Son orientativas, no fechas comprometidas (D08):
- **Primavera de 2027:** los estudiantes adjudicados preparan sus acuerdos. Es el momento de máximo valor del incremento 2.
- **Octubre a diciembre de 2027:** se elige destino para 2028/29. Es el momento del incremento 3.

Cada incremento se cierra observando a usuarios reales (D07, R-01).

## 3. Incremento 0 · Esqueleto (casi hecho)

**Hecho (#1–#8):**
- monorepo con módulos y límites;
- CI;
- identidad, membresías y `authorize`;
- pantallas de cuenta y áreas;
- despliegue en `pruebas`;
- flujo `admin-team-role`.

**I0-01 · Comprobación de punta a punta en la nube.**
- Qué: Fernán (y después Juan) se registra en `pruebas`, recibe el rol de equipo, activa la verificación en dos pasos y entra en `/equipo`.
- Hecho cuando: los tres criterios del incremento se cumplen en la nube: el estudiante entra, el equipo entra en el back-office y la CI está en verde.

## 4. Incremento 1 · Datos

**Objetivo:** tener guías docentes reales de las dos titulaciones piloto y de 3–5 destinos de cada una, con procedencia, versiones y revisión del equipo. I1-17 amplía las guías de origen a todos los grados y dobles grados UAM y URJC de 2026/27.

**Listo cuando:** en `pruebas` hay guías reales capturadas, extraídas sin datos personales, revisadas y publicadas desde el back-office, y el catálogo público las muestra con su fuente y su fecha.

**Fuera del incremento 1:**
- la IA (la extracción es con reglas; la IA llega con su puerto en el incremento 2);
- normas y convocatorias;
- cualquier función para el estudiante más allá de consultar el catálogo.

**Orden recomendado:**
- I1-01, I1-02, I1-03 e I1-15 en paralelo, y S-15 en paralelo, hecho antes de cerrar el incremento 1;
- I1-04 e I1-10 (decisiones) en paralelo;
- después I1-05 → I1-06 e I1-16. Con I1-07 e I1-08, seguir con I1-09 e I1-11 → I1-12 e I1-13 → I1-14.
- I1-15 tiene que estar hecho antes de I1-07, que trae las primeras acciones nuevas.
- I1-16 tiene que estar hecho antes de I1-09 e I1-11, que son los primeros en guardar guías reales con datos del profesorado.

### I1-01 · Cola de trabajos y proceso en segundo plano desplegable
- **Módulos:** `@ea/jobs`, `apps/worker`, `infra/`. **Crítico:** sí (despliegue).
- **Qué:**
  - pg-boss en su esquema `jobs`, con una API para encolar y registrar manejadores (cargas útiles solo con identificadores);
  - el worker procesa colas y termina cuando no hay trabajo;
  - despliegue como Azure Container Apps Jobs (ADR-012): manual y programado (cron configurable), en la misma imagen o en una imagen de worker;
  - los estados de un trabajo son los del apartado 6 de ARQUITECTURA.
- **Hecho cuando:**
  - un trabajo de prueba (`system.ping`) se encola desde un comando, se ejecuta en `pruebas` y queda registrado;
  - hay reintentos con espera creciente;
  - hay pruebas de integración de la idempotencia;
  - el coste en reposo es 0.
- **Fuera:** el modo por eventos (escalado por la longitud de la cola), que llega con I2-06.

### I1-02 · Archivos
- **Módulos:** `@ea/files`, `infra/`. **Crítico:** sí (servicio con coste mínimo).
- **Qué:**
  - API `put(bytes) → key (sha256)`, `get(key)` y `exists(key)`;
  - adaptador de disco local (desarrollo y pruebas) y de Azure Blob Storage (privado, LRS, `spaincentral`, sin acceso público), en Bicep;
  - acceso a Blob con la cadena de conexión pasada como secreto del contenedor, igual que el correo.
- **Hecho cuando:** pruebas unitarias del adaptador local, la prueba de despliegue sube y lee un archivo, y el contenedor es privado.
- **Fuera:** URLs públicas o firmadas para estudiantes.

### I1-03 · Textos en catálogos de mensajes
- **Módulos:** `apps/web`. **Crítico:** no.
- **Qué:** next-intl con `es` como único idioma (ADR-016). Mover todos los textos actuales a `messages/es.json` y documentar la convención de claves.
- **Hecho cuando:** ningún texto visible queda fijo en los componentes y las pruebas de extremo a extremo siguen en verde.
- **Fuera:** la traducción al inglés (M6) y el selector de idioma.

### I1-04 · Evaluación de las fuentes de los pilotos
- **Módulos:** ninguno (solo documentación). **Crítico:** sí (fuentes nuevas). **Es una decisión, no código.**
- **Qué:** para las guías de URJC (`servicios.urjc.es/guiasdocentes`) y de UAM (guías de Ciencia e Ingeniería de Datos), documentar en DOMINIO.md:
  - robots.txt (literal y fecha);
  - aviso legal y reserva de minería;
  - cómo se listan las guías de un plan y un curso (URLs, formularios, parámetros);
  - formato (PDF o HTML) e idiomas;
  - campos disponibles;
  - dónde aparecen datos personales (profesorado);
  - si hace falta navegador automatizado (ADR-015);
  - frecuencia de cambio.

  Termina con una recomendación: se puede conectar, solo enlace, o no.
- **Hecho cuando:** Fernán o Juan aprueban cada fuente. Queda registrado en DECISIONES.md (una línea por fuente).
- **Fuera:** descargar guías completas más allá de 1–2 ejemplos para estudiar el formato. Esos ejemplos no van al repositorio.

### I1-05 · Fuentes: modelo y descarga respetuosa
- **Módulos:** `sources`, `@ea/files`, `@ea/jobs`. **Crítico:** sí (ingesta y migraciones).
- **Qué:**
  - las tablas `source`, `capture`, `capture_review` y `fetch_attempt` (ARQUITECTURA, apartado 13);
  - un descargador que:
    - lee y respeta robots.txt (con caché y fecha);
    - se identifica como bot con una URL de contacto del proyecto;
    - limita el ritmo por servidor (por defecto, 1 petición cada 5 s);
    - usa ETag y Last-Modified;
    - reintenta con espera creciente;
    - **no descarga si hay reserva**: entonces solo guarda el enlace;
  - captura inmutable con **dos huellas** (AR-13, #15):
    - SHA-256 del archivo, que es la clave en `@ea/files`;
    - **huella del texto normalizado**: I1-05 solo define el **punto de extensión** para que cada conector aporte su normalización, y lo prueba con un normalizador falso. La regla real de la URJC (quitar el pie «Fecha firma: … | Hash: …», que cambia en cada descarga) entra con su conector en I1-09;
    - `capture` guarda también la **versión de la normalización**: si cambia, se sabe por qué cambian las huellas;
    - se crea captura nueva **solo si cambia la huella del texto**. Si el texto no se puede obtener, se usa la del archivo;
  - las capturas se guardan en `@ea/files` en un **espacio propio de capturas** (prefijo `captures/`), separado de las exportaciones (I1-16);
  - estados de captura del apartado 6 de ARQUITECTURA.
- **Hecho cuando:**
  - pruebas con un servidor local simulado: robots que prohíbe, reserva, 304, 5xx con reintentos y cambio de contenido;
  - una prueba con un **normalizador falso** y dos archivos ficticios que solo se diferencian en lo que este quita: dan una sola captura;
  - ninguna prueba sale a internet.
- **Fuera:** conectores concretos (I1-09, I1-11) y extracción (I1-06).

### I1-06 · Extracción y eliminación de datos personales
- **Módulos:** `sources`. **Crítico:** sí (datos personales).
- **Qué:**
  - de PDF o HTML a texto con estructura (páginas y secciones);
  - campos por reglas de cada conector: código, título, créditos (valor exacto y sistema), periodo, idiomas, contenidos y resultados de aprendizaje;
  - **eliminación de datos personales antes de guardar fragmentos**:
    - correos y teléfonos, por patrón;
    - secciones de profesorado o equipo docente, por mapa de secciones del conector;
    - nombres propios en esas zonas;
  - el número de eliminaciones queda en `extraction`;
  - informe de calidad: campos que faltan o son dudosos;
  - `fragment` con localizador;
  - si hay campos críticos que faltan, la captura pasa a «en revisión».
- **Hecho cuando:**
  - pruebas con guías **ficticias** que imitan los formatos reales: los créditos 1,1 y 4,35 se conservan exactos, y no queda ningún correo ni nombre del profesorado en los fragmentos;
  - la extracción es determinista: la misma entrada da la misma salida.
- **Fuera:** extracción con IA (más adelante, a través del puerto de IA, si hace falta).

### I1-07 · Instituciones (mínimo) y su curación
- **Módulos:** `institutions`, `apps/web` (back-office). **Crítico:** sí (migraciones y permisos).
- **Qué:**
  - las tablas `institution`, `centre`, `degree`, `study_plan`, `plan_cohort` y `vocabulary_term`, con **fuente obligatoria** en lo que sea un dato académico;
  - páginas `/equipo/instituciones` para crear y editar;
  - acción `team.institutions.manage` (equipo con verificación en dos pasos);
  - auditoría de cada cambio.
- **Hecho cuando:** el equipo da de alta URJC, UAM, sus dos titulaciones y sus planes con fuente; hay pruebas de permisos con casos negativos (estudiante, visitante y equipo sin verificación en dos pasos).
- **Fuera:** normas (I2-04) y oferta (I3-01). **Nunca datos semilla inventados en el código.**

### I1-08 · Catálogo académico
- **Módulos:** `catalog`. **Crítico:** sí (migraciones).
- **Qué:**
  - las tablas `course`, `course_edition` y `plan_course` (ARQUITECTURA, apartado 13);
  - un único modelo para origen y destino;
  - publicar una edición a partir de una extracción revisada, con referencias a sus fragmentos por campo;
  - la edición publicada es inmutable;
  - una nueva captura con cambios crea una edición nueva que sustituye a la anterior.
- **Hecho cuando:** hay pruebas de integración de la inmutabilidad, de la sustitución, de los créditos exactos y de la identidad emisor + código.
- **Fuera:** búsqueda por significado (I2-05).

### I1-09 · Conectores de origen: URJC y UAM
- **Módulos:** `sources`. **Crítico:** sí (fuentes nuevas). **Depende de** I1-04 aprobado, I1-05, I1-06 e I1-16.
- **Qué:** un conector por fuente aprobada que lista las guías del plan piloto y curso vigente, las captura y aplica su mapa de extracción.
- **Hecho cuando:** en `pruebas` están capturadas y extraídas todas las asignaturas de los planes piloto, y el informe de calidad está revisado.
- **Fuera:** otras titulaciones.

### I1-17 · Guías de origen de todos los grados y dobles grados UAM y URJC (#235)

- **Ámbito aprobado:** curso 2026/27 en pruebas, con centros propios y adscritos, planes coexistentes y variantes por campus e idioma documentadas. El inventario identifica también programas conjuntos, enlaces a otros portales y guías ausentes.
- **Base:** reutilizar el registro de instituciones y planes, el catálogo versionado, los conectores FU-01 y FU-02 y el circuito de revisión. Partir de los directorios oficiales de grados y dobles grados. Acreditar centro, plan, curso y asociaciones con fuente. Una guía compartida puede pertenecer a varios planes.
- **Ejecución:** inventariar y conciliar los planes, medir una muestra fuera de los pilotos y descargar por lotes reanudables. Compartir la cadencia por servidor en descubrimiento, captura y reintentos. Mantener retención de originales, saneamiento de datos personales, revisión humana y condiciones de cada fuente. Evaluar los nuevos orígenes antes de automatizarlos.
- **Hecho cuando:** cada entrada del inventario tiene cobertura o incidencia trazable. Por plan se comparan el total oficial y los códigos descubiertos, capturados, extraídos, en revisión y publicados en pruebas. Verificar sobre datos persistidos, incluyendo un grado y un doble grado por universidad cuando haya ediciones disponibles. Tras la revisión, comprobar que el estudiante encuentra las asignaturas de su plan y que el motor recibe las ediciones con sus citas.
- **Procedencia (#347, D31).** El informe interno y la revisión del equipo deben distinguir una asociación acreditada de una hipótesis. Los vínculos de las 32 variantes siguen sin confirmar. Concretar los campos mínimos, los permisos, su retención y si requieren migración antes de desarrollar.
- **Guías que cambian (D51).** En cada ejecución se vuelven a comprobar las que llevan 30 días sin visita, hasta 5 por plan. Un texto distinto entra en la cola de revisión como captura nueva, sin modificar la anterior. Si solo cambian apartados que no se usan, la revisión confirma la edición vigente.
- **Fase posterior:** guías de destino y convenios por titulación, con seguimiento independiente. La ampliación de origen puede empezar sin los listados de plazas.

### I1-10 · Elección de destinos piloto
- **Módulos:** ninguno. **Es una decisión de Fernán y Juan.**
- **Qué:** elegir 3–5 destinos por titulación con oferta real. En UAM, el Excel público de la EPS. En URJC, la oferta solo se ve tras iniciar sesión (I-02), así que se usa lo que Fernán y Juan conozcan **sin extraer nada de zonas privadas**. Se priorizan destinos con guías públicas en inglés o español.
- **Hecho cuando:** la lista está en DOMINIO.md con la fuente de cada destino.

### I1-11 · Conectores de destino
- **Módulos:** `sources`. **Crítico:** sí. **Depende de** I1-10, I1-16 y de una evaluación por fuente, igual que I1-04.
- **Qué:** un conector genérico configurable (HTML o PDF con mapa de campos) y, solo si hace falta, conectores específicos.
- **Hecho cuando:** las guías de los destinos elegidos están capturadas y extraídas en `pruebas`. En #393 preparar las fichas de D41 y documentar las condiciones de cada fuente y la titulación antes de desarrollar conectores. Comprobar el alcance del ensayo manual con #420 y que la ausencia de guías no acredita compatibilidad.

### I1-18 · Destinos adicionales de Ingeniería del Software de la URJC (#253)
- **Módulos:** `sources`, `catalog` y comprobación con el motor existente. **Crítico:** sí. **Depende de** I1-10, I1-16 y la evaluación de cada fuente como en I1-04.
- **Qué:** conservar los pilotos de I1-11 y ampliar la evaluación a Haaga-Helia, LUT, Vaasa, VIKO, Blekinge, Karlstad, Skövde, Erasmushogeschool Brussel, HEIG-VD, HEG Genève y Universität Zürich. Jönköping continúa con FU-04. Separar los centros aunque compartan institución. Usar las fuentes oficiales de intercambio de grado y distinguir curso, campus, periodo, nivel, requisitos e idioma de impartición.
- **Por fuente:** documentar acceso público, reservas, límites y citas antes de habilitar un lector. Capturar y extraer las guías permitidas con el circuito de I1-11. Distinguir una ficha docente de una entrada de calendario y señalar las lagunas de 2027/28. Reutilizar documentos entre pilotos conservando sus asociaciones.
- **Hecho cuando:** cada centro tiene cobertura o impedimento documentado, las fichas permitidas se verifican en la cola de `pruebas` y se comprueba el cruce del plan de Móstoles con las ediciones revisadas y publicadas. El motor conserva las condiciones de I2 y sus citas.
- **Fuera:** automatizar la intranet, deducir plazas de un catálogo o extrapolar la vigencia de un curso anterior. La oferta URJC sigue I-02.

### I1-21 · Requisitos previos y evaluación en las guías de destino (#622)
- **Módulos:** `sources`, `catalog` y `apps/web`. **Crítico:** sí (fuentes, datos personales y migración). **Depende de** I1-11, del reparto con Fernán y de que se integre #616, que usa la migración 0023.
- **Qué:** medir qué fichas de destino admitidas publican requisitos previos y evaluación, leerlos como campos opcionales con cita y mostrarlos en la ficha del destino. Distinguir un requisito de una recomendación.
- **Hecho cuando:** la medida por fuente está en DOMINIO, al menos dos destinos entregan ambos datos con su cita en la revisión de `pruebas` y la ficha muestra el dato con su fuente o que no se puede comprobar. Casos negativos con nombres de docentes en la evaluación.
- **Fuera:** cambiar el motor, afirmar que el estudiante cumple un requisito, la bibliografía, fuentes nuevas y estos datos en las guías de origen.

### I1-12 · Back-office de revisión
- **Módulos:** `apps/web`, `sources`, `catalog`. **Crítico:** sí (permisos).
- **Qué:**
  - `/equipo/fuentes`: fuentes con su estado y sus condiciones;
  - `/equipo/revision`: cola de capturas en revisión, con la extracción y los fragmentos al lado del original;
  - publicar, rechazar y anotar;
  - `/equipo/cobertura`: guías esperadas frente a obtenidas, por plan y destino;
  - acciones `team.sources.read`, `team.catalog.review` y `team.catalog.publish`.
- **Hecho cuando:** el equipo revisa y publica guías reales; hay pruebas de extremo a extremo con casos negativos.
- **Fuera:** corrección propuesta por estudiantes o coordinación.

### I1-19 · Matriz de cobertura de los destinos piloto (#336)
- **Módulos:** `apps/web`, `catalog`, `sources`, `institutions`. **Crítico:** sí (fuentes y visibilidad del equipo, D09).
- **Qué:** ampliar `/equipo/cobertura` con una matriz de solo lectura por destino, centro, oferta, curso y periodo, limitada a los destinos de I1-10 e I1-18. Cada celda separa cinco etapas: fuente activa, captura, extracción, revisión y publicación. La aplicabilidad a la oferta se muestra aparte y solo con dato y cita. Cada recuento lleva su denominador. Sin inventario completo no hay porcentaje global.
- **Arquitectura:**
  - entregar el inventario y el registro de pilotos en una carpeta privada que el servidor solo pueda leer, con responsable identificado (D31, #336). El montaje y la carga quedan en pausa (D42).
  - consulta nueva junto a `listReviewCoverage` en `packages/core/catalog/src/coverage.ts`, componiendo la evidencia por guía de `@ea/sources`, las ofertas de `@ea/institutions` y las ediciones vigentes de `catalog`. El inventario debe acreditar el alcance de cada entrada. Los totales de una institución no permiten atribuir una guía a una oferta. Sin importar esquemas ajenos (ADR-014);
  - función pura que construye la matriz y la compara con la edición anterior de cada curso, para señalar qué celda cambió sin tocar las demás;
  - página `apps/web/src/app/equipo/cobertura/` con la misma acción `team.sources.read` y el segundo factor del equipo. Sin acciones nuevas en `authorize`;
  - textos en `messages/es.json`; 0 migraciones; 0 escrituras.
- **Hecho cuando:** con un lote ficticio de diez entradas (siete publicadas, dos pendientes y una sin guía) la matriz muestra 7 de 10 y nunca un porcentaje sin inventario. Un fallo de descarga no figura como plaza retirada. Ninguna ficha pendiente cuenta como cobertura confirmada. Pruebas de la función pura, prueba de integración contra PostgreSQL y casos negativos de acceso (visitante, estudiante, equipo sin segundo factor). La comprobación local de D42 usa datos ficticios y cubre integridad, aislamiento, reversión y separación entre cobertura parcial y vínculo acreditado.
- **Fuera:** señalar un campo incorrecto (necesita tabla, acción de permiso y retención), avisos a estudiantes, nuevos conectores, publicación automática y destinos fuera de los pilotos (incremento 4).

### I1-13 · Catálogo público
- **Módulos:** `apps/web`, `catalog`. **Crítico:** sí (permisos: el visitante lee).
- **Qué:**
  - `/catalogo`: instituciones → titulación → asignaturas publicadas;
  - de cada edición: código, título, créditos, periodo, idiomas, fecha de captura y **enlace al original**;
  - **no se muestra la guía completa ni sus contenidos íntegros** (ARQUITECTURA, apartado 10);
  - acción `catalog.public.read`, permitida a todos.
- **Hecho cuando:** pasa axe y hay una prueba de extremo a extremo de visitante.

### I1-16 · Retención de las guías originales
- **Módulos:** `sources`, `@ea/files`, `apps/worker` e `infra/`. **Crítico:** sí (datos personales y su retención, migración e infraestructura). **Depende de** I1-05. Decisión D18 (#75).
- **Por qué:** la guía original se guarda tal cual y trae datos del profesorado (DOMINIO 5.1). Los fragmentos ya se guardan limpios (I1-06), pero el original no caduca nunca.
- **Qué:**
  - **se guardan siempre:** los metadatos de la captura (URL, fecha, estado HTTP, las dos huellas y la versión de la normalización) y la extracción y los fragmentos limpios;
  - **cubre todas las capturas con datos del profesorado:** las guías y también los **listados** (por ejemplo, el de la UAM, que trae la columna de docentes);
  - **la prueba de una cita, tras borrar el original,** es el fragmento limpio más la huella del texto de su captura: con eso se comprueba que la cita salió de esa versión de la guía;
  - **caducan** solo los bytes del original. El vencimiento es la primera fecha entre **30 días** tras la decisión de publicar o rechazar y **90 días** desde la captura. Sin una decisión final, el plazo es de **90 días** (Q-09);
  - `@ea/files` separa las capturas del resto con un **espacio de nombres** (prefijo `captures/` en Blob y una carpeta propia en disco), porque en el mismo contenedor van las exportaciones (ADR-013) y las claves son solo la SHA-256;
  - `@ea/files` gana `delete(key)`, que solo usa el módulo `sources`. **Una prueba de límites en la CI** falla si se usa desde otro sitio;
  - tabla `capture_purge` de solo inserción (captura, fecha y motivo). Su consulta permite mostrar «original eliminado por retención» conservando intacta la captura;
  - trabajo diario `sources.purge_originals` en el worker. Es idempotente, **tolera que el archivo ya no exista** y solo borra un archivo si ninguna captura vigente lo comparte. Cada borrado queda en la auditoría;
  - **red de seguridad en Azure:** una regla de ciclo de vida borra los blobs con más de **120 días** desde su creación bajo el prefijo `files/captures/`, que incluye el nombre del contenedor;
  - documentar que el *soft delete* de 7 días retrasa una semana el borrado definitivo.
- **Hecho cuando:**
  - pruebas de integración: borra al cumplir el plazo, respeta los archivos compartidos (también con **una captura simultánea** que comparte archivo), tolera un archivo ya borrado, no modifica la captura y registra la auditoría;
  - la prueba de límites de `delete(key)` está en la CI;
  - la regla de ciclo de vida está en Bicep;
  - si hace falta el original después, se vuelve a descargar de la fuente pública como captura nueva.
- **Fuera:** el borrado de cuentas y datos de usuarios (S-07).

### I1-14 · Cierre del incremento 1
- **Dos cambios previos a la primera publicación en pruebas** (D38, [#24](https://github.com/erasmust/plataforma/issues/24)). Ambos son críticos y requieren pruebas con datos ficticios, revisión independiente D09 y migraciones reversibles que preserven los datos.
  - [#456](https://github.com/erasmust/plataforma/issues/456) · El equipo registra la versión y su vigencia con URL y cita literal, mediante fechas exactas o cursos académicos según la fuente. Conservar los registros por día. Permitir un único curso acreditado sin atribuir un día, continuidad o cohorte. Rechazar límites incoherentes, precisiones mezcladas y falta de evidencia. Limitar los cambios del formulario a los campos necesarios.
  - [#457](https://github.com/erasmust/plataforma/issues/457) · El servidor determina cuándo el origen exige plan. Verificar la institución, la versión y la vigencia acreditada para la edición y el curso. Si falta un vínculo obligatorio o alguno es ajeno, está sustituido, caducado o sin acreditar, rechazar la operación completa sin decisión terminal ni cambios de catálogo. Conservar destinos sin obligación de plan y varios planes válidos. Probar permisos, doble envío y aislamiento de las ediciones de una misma asignatura entre planes y cursos.
  - Tras verificar ambos cambios desplegados en pruebas, comprobar el alta de un plan, la publicación vinculada de una edición y su consulta como visitante con curso, fecha y fuente. Comprobar la ausencia en planes ajenos. El ensayo no completa por sí solo el incremento.
- **Qué:**
  - medir la cobertura y el tiempo y coste por guía;
  - observación con 1–2 estudiantes reales que revisan si los datos de su titulación son correctos (sin cuentas reales en las pruebas);
  - ESTADO.md y DOMINIO.md al día.
- **Hecho cuando:** se cumple el «Listo cuando» del incremento y se conoce el coste de incorporar una titulación.

### I1-15 · Autorización por recurso y ámbito
- **Módulos:** `@ea/identity`, `apps/web`. **Crítico:** sí (permisos). Decisión AR-08.
- **Qué:**
  - la decisión central pasa a ser `authorize(actor, action, resource)`;
  - el recurso es una unión cerrada que dice a quién pertenece lo que se pide: a nadie en concreto (global), a una institución o a un usuario (con su institución, si la tiene);
  - una membresía con ámbito `institution` solo cuenta sobre recursos de esa institución; una global, sobre lo que permita la regla de la acción;
  - **el recurso se construye con datos leídos de la base** (a qué institución o usuario pertenece lo que se pide), **nunca con datos de la petición**;
  - `requireAccess` acepta el recurso;
  - las tres acciones actuales se comportan igual que hoy;
  - ARQUITECTURA (apartados 12.5 y 14) al día.
- **Hecho cuando:** hay pruebas de que:
  - una membresía de una institución no da acceso a recursos de otra ni a recursos globales;
  - un usuario no accede a un recurso de otro usuario;
  - las acciones actuales dan el mismo resultado que antes;
  - un **identificador de institución manipulado en la petición no da acceso**;
  - hay casos negativos para cada actor: visitante, estudiante, equipo sin verificación en dos pasos, y membresías caducadas, revocadas y futuras.
- **Fuera:** los roles de coordinación y universidad y sus acciones (incrementos 5 y 7).

## 5. Incremento 2 · Motor y propuesta

**Objetivo:** el estudiante elige un destino y ve qué asignaturas podría cursar allí para cubrir las suyas, en bloques N:M, con citas verificadas, normas aplicadas y estados honestos. Prepara su propuesta y la exporta.

**Listo cuando:** la evaluación del motor no da errores críticos (hipótesis H-04) y un estudiante real exporta una propuesta. **Requisito:** la parte obligatoria de la línea S está hecha (apartado 7.1).

**Fuera:** coordinación, compartir, comentarios (incremento 5) y comparar varios destinos (incremento 3).

### I2-01 · Decisión: proveedor de IA, embeddings y presupuesto
- **Es una decisión de Fernán y Juan** (AR-04 y AR-05). **Crítico:** sí (servicio con coste).
- Hasta que el banco de I2-03 esté revisado, comparar cinco y diez candidatas por materia solo en local a 0 € (AR-18).
- **Qué:**
  - con 20–30 pares de la evaluación (I2-03), comparar 2–3 proveedores en calidad, coste por análisis, alojamiento en la UE y condiciones de uso de datos (que no entrenen con nuestros datos), y fijar el techo de gasto mensual;
  - **similitud multilingüe de la capa base** (ADR-020): elegir entre a) los *embeddings* de un proveedor, con el modelo fijado, y b) un modelo multilingüe pequeño que corra en el worker. Se comparan con la misma prueba: recall@K y aciertos, coste por análisis, memoria del worker y licencia del modelo. **La prueba de b) tiene un tiempo acotado;**
  - fijar **K** (el corte de candidatas que pasan al LLM) y el umbral de **recall@K**;
  - medir cuánto mejora el LLM sobre la capa base (I2-11).
- **Hecho cuando:** la decisión está en DECISIONES.md con los números.

### I2-02 · Puerto de IA (desdoblado en I2-02a e I2-02b, AR-15)
- **Módulos:** `@ea/ai-port`, `@ea/identity`, `apps/web`. **Crítico:** sí (migraciones, permisos y coste de IA).
- **I2-02a · Capa agnóstica de proveedor (0 € de coste, #26):**
  - interfaz propia `AiProviderAdapter` (generación estructurada con esquema Zod y *embeddings*) y `FakeAiAdapter` determinista para desarrollo y pruebas sin proveedor real;
  - esquema `ai_port` (`ai_run` de solo inserción con disparador `ai_run_append_only` y aritmética entera exacta en micro-euros; `ai_cache` por operación, proveedor, modelo, versión de esquema y huella SHA-256), con permisos mínimos `SELECT, INSERT` para `ea_app`;
  - interruptor de apagado (`AI_ENABLED`, apagado por defecto), techo mensual UTC en micro-euros (`AI_MONTHLY_BUDGET_MICRO_EUR`, `0` por defecto) con umbral de aviso (`AI_BUDGET_WARNING_RATIO`);
  - para generación y vectores, registrar la operación y reservar el máximo contra el saldo mensual antes de llamar. Bloquear si falta saldo o se desconoce el máximo. Conciliar tras un fallo de escritura sin repetir el cargo ni reutilizar una respuesta sin asiento. Verificar concurrencia, aviso y reintentos con el adaptador ficticio (AR-18, #26).
  - **nunca se envían datos personales** (guardia estricta `AiPiiInputError` antes de invocar al adaptador);
  - los textos de guías y normas se encapsulan como datos delimitados no confiables, nunca como instrucciones (DOMINIO, lección 11);
  - pantalla `/equipo/coste` protegida por `team.ai.cost.read` (equipo global con verificación en dos pasos).
- **I2-02b · Adaptador concreto del proveedor elegido (bloqueado por Q-03 / I2-01, #25):**
  - adaptador concreto de `AiProviderAdapter` para el proveedor y modelos que apruebe Fernán o Juan en I2-01 (`Q-03`), con residencia en la UE y condiciones verificadas de no entrenamiento.
- **Hecho cuando:**
  - **I2-02a:** hay pruebas unitarias, de integración contra PostgreSQL y de extremo a extremo con `FakeAiAdapter`, el coste se ve en `/equipo/coste` sin textos ni PII, y apagar la IA no rompe nada;
  - **I2-02b:** el adaptador real pasa la suite del puerto con el proveedor y el presupuesto aprobados en `Q-03`.

### I2-03 · Conjunto de evaluación del motor
- **Crítico:** sí (evaluación del motor).
- **Qué:**
  - pares origen–destino reales etiquetados por el equipo (equivalente, parcial o no) con su justificación;
  - **pares español → inglés** con las asignaturas de los destinos piloto (#68) y **negativos** (asignaturas que no deben salir), porque origen y destino están en idiomas distintos;
  - auditar el ZIP de precedentes de la UAM EPS (I-05): **eliminar datos personales** y comprobar si se puede reutilizar antes de usarlo;
  - el conjunto vive fuera del repositorio público si contiene datos sensibles; en el repositorio, solo los identificadores y las etiquetas.
- **Hecho cuando:** hay al menos 50 pares por titulación piloto, con definición de «error crítico» (por ejemplo, recomendar una asignatura de otro periodo o contar créditos dos veces).

### I2-04 · Normas
- **Módulos:** `institutions`, `apps/web`. **Crítico:** sí.
- **Qué:**
  - la tabla `rule` (ámbito, vigencia, tipo, parámetros, fuente y fragmento);
  - curación en `/equipo/normas` de las normas piloto. Por ejemplo, de la normativa de la EPS de la UAM: créditos iguales con ±1 ECTS de excepción, acuerdo por bloques y 2/3 de la carga. **Se verifican en el texto vigente** (DOMINIO, apartado 3);
  - un evaluador que devuelve `cumple`, `no_cumple` o `no_se_puede_comprobar`, con la cita.
- **Hecho cuando:** hay pruebas por tipo de norma, y una norma sin fuente no se puede publicar.

### I2-05 · Búsqueda de asignaturas candidatas (capa base; desdoblado en I2-05a e I2-05b, AR-17)
- **Módulos:** `catalog`, `engine`, `apps/worker`. **Crítico:** sí. Decisiones ADR-020 (AR-12) y AR-17.
- **I2-05a · Capa base híbrida multilingüe y vectores versionados agnósticos de proveedor (0 € de coste, #29):**
  - **filtros solo con norma:** periodo e idioma, y solo si el dato se conoce y una norma con fuente lo hace incompatible. **Lo desconocido no se descarta**, queda «no confirmado». Los créditos **no** filtran candidatas sueltas: el ±1 ECTS y los 2/3 se aplican al bloque N:M o a la propuesta (I2-06), porque una asignatura de 3 ECTS puede formar bloque con otra;
  - **almacenamiento inmutable y versionado por edición (`catalog.course_edition_embedding`, migración `0016`):** guarda vectores normalizados por `(course_edition_id, model_version)` con disparador de solo inserción (`course_edition_embedding_append_only`) y permisos mínimos `SELECT, INSERT` para `ea_app`, calculables al publicar cada edición mediante `@ea/ai-port` (`engine.index_edition_embedding`) para que la búsqueda funcione con la IA apagada y cero llamadas externas;
  - **ranking híbrido multilingüe determinista (`@ea/engine`):** combina BM25, n-gramas de caracteres y un glosario académico local (D53) con la similitud coseno de los vectores guardados, degradando limpiamente a `lexical_only` si faltan vectores, y corta en las **K** primeras candidatas.
  - **Estabilidad y agotamiento (D30, #29 y #338).** Dentro del mismo catálogo, conservar las puntuaciones al recortar la lista. Comparar el reparto conjunto con el actual en un ensayo antes de elegir. Explicar por materia cuándo se agotan las candidatas y cómo ampliar la búsqueda.
- **I2-05b · Proveedor real de embeddings, índice `pgvector` y calibración `recall@K` (bloqueado hasta resolver #26, `Q-03` e `I2-03`, #29):**
  - conectar el modelo real de *embeddings* elegido en `Q-03` (`I2-02b`), habilitar `pgvector` si la escala lo pide y verificar que `recall@K` alcanza el umbral de `I2-01` sobre el banco real de `I2-03`.
- **Hecho cuando:**
  - **I2-05a:** pruebas unitarias e integración contra PostgreSQL real (ranking multilingüe, fusión híbrida y degradación sin IA, inmutabilidad y permisos `ea_app`, e indexación idempotente con `FakeAiAdapter`);
  - **I2-05b:** el **recall@K** en el conjunto real de evaluación (`I2-03`) alcanza el umbral fijado en `I2-01`.

### I2-06 · Análisis (desdoblado en I2-06a e I2-06b, AR-16)
- **Módulos:** `engine`, `@ea/jobs`, `@ea/memory`, `@ea/ai-port`, `@ea/identity`, `apps/worker`. **Crítico:** sí (migraciones, permisos, motor de recomendación y textos de estado académico).
- **I2-06a · Núcleo determinista de Análisis con adaptador falso y modo IA apagada (0 € de coste, #30):**
  - esquema `engine` (`analysis`, `analysis_block`, `analysis_claim` y `analysis_doubt`, migración `0015`, sin claves foráneas entre esquemas, ADR-014) y permisos mínimos de `ea_app` (`SELECT, INSERT` en las cuatro tablas y `UPDATE` limitado por columna solo en `engine.analysis`, sin `DELETE`);
  - huella canónica de entradas e integración con `@ea/memory` (I2-07): reutilización inmediata si existe un análisis completo vigente; al completar registra memoria y dependencias de ediciones y normas;
  - capa base determinista local (filtros de periodo e idioma solo con norma y dato conocido; lo desconocido no se descarta; los créditos nunca filtran candidatas sueltas; ordenación determinista y corte top-K);
  - integración con `@ea/ai-port` (I2-02a) usando `FakeAiAdapter` determinista y esquema Zod cerrado sin datos personales;
  - afirmaciones con **cita verificada literalmente** contra el fragmento real: si no aparece literalmente en el fragmento, se descarta;
  - normas `I2-04` aplicadas: las de créditos (`block_credits`, `minimum_load`) **al bloque o a la propuesta**, nunca a la candidata suelta, con aritmética decimal exacta;
  - bloques N:M disjuntos sin repetir asignaturas de origen ni de destino ni contar créditos dos veces;
  - estados honestos `recomendada`, `condicional` o `sin_evaluar`, y abstención obligatoria: **sin al menos una cita verificada literalmente no hay `recomendada` ni `condicional`** (cae a `sin_evaluar`); aviso fijo «Esto es una recomendación. Decide tu universidad.»; prohibido usar «aprobado», «convalidado» o «reconocido»;
  - **con la IA apagada, techo de gasto alcanzado o fallo del adaptador:** todo queda `sin_evaluar` («parecido de temario, sin evaluar») con los veredictos de las normas citados; el análisis queda **marcado como parcial** (`is_partial = true`) con huella parcial propia en `@ea/memory` que **nunca se reutiliza como completo** al volver la IA;
  - permiso `UserResource` `student.analysis.manage` en `@ea/identity` y trabajo idempotente `engine.analyze_destination` (carga útil solo con `analysisId`) en `apps/worker`.
- **I2-06b · Calibración con LLM real, embeddings de I2-05 y puerta de evaluación I2-11 (bloqueado hasta `Q-03` e `I2-03`, #30):**
  - sustituir el ordenamiento léxico local y el adaptador falso por los *embeddings* de `I2-05` y el adaptador real de `I2-02b` tras decidir `Q-03` (#25);
  - activar el modo por eventos de ADR-012 y medir latencia p95 (< 2 minutos) y calidad frente a la puerta de evaluación `I2-11` sobre `I2-03`.
- **Hecho cuando:**
  - **I2-06a:** pruebas unitarias e integración contra PostgreSQL real deterministas (citas literales, descarte de alucinaciones, abstención sin cita, bloques disjuntos, suma decimal exacta, modo parcial con IA apagada, reutilización con `@ea/memory`, permisos `ea_app`, actores negativos y trabajo idempotente);
  - **I2-06b:** la puerta de evaluación (I2-11) pasa sin errores críticos y el análisis tarda menos de 2 minutos (p95).

### I2-07 · Memoria mínima
- **Módulos:** `memory`. **Crítico:** sí.
- **Qué:**
  - con la misma huella, se reutiliza el análisis;
  - cuando cambia una edición o una norma, los análisis afectados pasan a «a revisar»;
  - **la huella incluye la versión del modelo de similitud** (y la del LLM): si cambia, no se reutiliza;
  - **un análisis parcial** (solo la capa base) **nunca se reutiliza como completo**.
- **Hecho cuando:** hay pruebas de integración de la reutilización, del marcado y de que un análisis parcial no se sirve como completo.

### I2-08 · Contexto académico del estudiante
- **Módulos:** `mobility`. **Crítico:** sí (datos personales).
- **Qué:** el estudiante **selecciona** institución, titulación, plan (o cohorte), periodo, idiomas y las asignaturas de origen que quiere cursar fuera. La selección se hace sin archivos ni expediente. La aportación opcional de guías se trata en M7-06. Acciones `student.context.manage`, que solo afectan a su propio contexto.
- **Hecho cuando:** hay pruebas negativas (otro estudiante, el equipo sin consentimiento) y el estudiante puede borrar su contexto.

### I2-09 · Pantallas del análisis
- **Módulos:** `apps/web`. **Crítico:** sí (textos que afirman estados académicos).
- **Qué:**
  - elegir destino y ver el progreso («analizando»);
  - bloques con su estado, sus evidencias (citas breves con enlace al original) y sus dudas;
  - un aviso fijo: «Esto es una recomendación. Decide tu universidad»;
  - **ningún texto dice aprobado, convalidado ni reconocido**.
- **Hecho cuando:** pasa axe, hay pruebas de extremo a extremo y Fernán o Juan han revisado los textos.

### I2-10 · Propuesta: borrador, versión y exportación
- **Módulos:** `mobility`, `@ea/files`. **Crítico:** sí.
- **Qué:** el flujo 5.3 de ARQUITECTURA:
  - borrador con guardado automático y detección de conflictos;
  - «Guardar versión» inmutable con clave de idempotencia;
  - la versión es **el objeto que revisará la coordinación** (incremento 5): guarda referencias exactas a las ediciones, normas, análisis y fragmentos citados, y se puede mostrar y compartir tal como se guardó, sin recalcular nada;
  - exportación en PDF marcada «No oficial», con fuentes y fechas. Para M7-03 aplicar D43 a la selección de dudas abiertas sin regenerar las versiones previas.
- **Hecho cuando:** hay pruebas de idempotencia, de conflicto y de inmutabilidad, y una versión guardada se muestra igual aunque después cambien sus fuentes.

### I2-11 · Puerta de evaluación
- **Preparación (#30 y #35).** A 0 €, definir los criterios de comparación del análisis y la hoja de resultados. Separar tiempos, errores críticos, pertinencia de citas y aciertos por materia. Reutilizar las pruebas sintéticas. La medición real espera al banco revisado y, para comparar al proveedor, a Q-03 y #26.
- **Crítico:** sí.
- **Qué:** una suite de evaluación del motor contra el conjunto de I2-03, fuera de la CI de cada PR. Se lanza a mano y antes de integrar cambios del motor, y publica las métricas y los errores críticos.
  - **Una métrica común para las dos capas:** recall@K y aciertos sobre las etiquetas de I2-03, para la capa base sola y para la base más el LLM. Así se ve cuánto aporta el LLM (ADR-020).
- **Hecho cuando:** ningún cambio del motor se integra con errores críticos.

### I2-13 · Indicadores de valor para la universidad
- **Módulos:** `mobility` y un informe del worker. **Crítico:** sí (datos). Decisiones D17 y D40 (#397).
- **Qué:**
  - calcular desde el primer estudiante real, **con los datos que `mobility` ya guarda** (borradores, versiones y dudas, con sus fechas) y sin eventos nuevos en `@ea/audit`:
    - el tiempo desde el primer borrador hasta la primera versión;
    - el número de versiones por propuesta;
    - las dudas abiertas en cada versión y cuántas se cierran antes de la versión final;
  - un informe agregado por titulación y curso con la protección estadística de D40.
  - «propuestas devueltas con cambios» solo se mide si el estudiante lo declara como hecho externo, hasta que exista la revisión (incremento 5).
- **Hecho cuando:** el informe sale en `pruebas` con datos ficticios, y hay pruebas de que el informe no contiene correos, textos ni nada que identifique a una persona. Verificar D09, los límites de supresión por grupo y por métrica y que cifras, consultas sucesivas y registros mantienen ocultos los grupos suprimidos. Comprobar que solo los cursos cerrados pueden entrar en un informe externo.
- **Fuera:** publicación externa, permisos nuevos, el panel para universidades (incremento 7) y abrir el módulo de seguimiento antes de tiempo (R-02).

### I2-12 · Cierre del incremento 2
- **Requisito previo:** S-03 cerrada con la red privada de S-13 antes de incorporar datos de estudiantes reales.
- **Qué:** 3–5 estudiantes reales (en la ventana de acuerdos) preparan y exportan su propuesta; se observa si sirve en el canal oficial (H-05).
- **Hecho cuando:** se cumple el «Listo cuando» y se registran las conclusiones sobre las hipótesis H-02, H-04, H-05 y H-07.

## 6. Incremento 3 · Oferta y comparación

**Objetivo:** el estudiante ve su oferta real de destinos y los compara por viabilidad académica antes de solicitar.

**Listo cuando:** estudiantes reales comparan su oferta en la ventana de elección.

### I3-01 · Oferta: modelo
- **Módulos:** `institutions`. **Crítico:** sí (migraciones).
- **Qué:** `programme`, `call`, `agreement` y `offer` (ARQUITECTURA, apartado 13), con plazos y fuente.

### I3-02 · Fuentes de oferta
- **Crítico:** sí (fuentes nuevas).
- **Qué:** el Excel público de la EPS de la UAM y su ficha por destino; para la URJC, **localizar una fuente pública** (I-02). Las convocatorias, con sus plazos.

### I3-03 · Destinos en estudio
- **Módulos:** `mobility`. **Crítico:** sí (datos personales).
- **Qué:** la lista privada del estudiante, **sin crear un expediente por destino** (DOMINIO, lección 5).

### I3-04 · Cribado de todos los destinos
- **Módulos:** `engine`. **Crítico:** sí (motor y coste).
- **Qué:** para cada destino de la oferta, un indicador barato: cobertura de guías, número de candidatas y periodo e idioma compatibles o desconocidos. El análisis completo solo se hace bajo demanda o con techo de coste.

### I3-05 · Comparación
- **Módulos:** `apps/web`. **Crítico:** sí (textos de estado).
- **Qué:** una tabla de destinos en estudio con su viabilidad, sus dudas y sus plazos con fuente.

### I3-06 · Cierre del incremento 3 y de la primera iteración
- **Qué:** observación en la ventana de elección y, después, **acabado visual** (M6).

## 7. Líneas paralelas

### 7.1 Línea S · Seguridad y operación

«Obligatorio antes de estudiantes reales» = antes de cerrar I2.

| ID | Qué | Cuándo | Crítico |
| --- | --- | --- | --- |
| S-01 | IP real del cliente tras el proxy de Container Apps para el límite de intentos (`advanced.ipAddress` de Better Auth), con prueba | Antes de estudiantes reales | Sí |
| S-02 | Usuario de base de datos con permisos mínimos para la aplicación y otro para migrar | Antes de estudiantes reales | Sí |
| S-03 | `pruebas`: AR-14; red privada en S-13 | Cerrar antes de I2-12 y antes de que entren datos de estudiantes reales en cualquier entorno | Sí |
| S-04 | Comprobar o desactivar el método `otp` de la verificación en dos pasos | Antes de estudiantes reales | Sí |
| S-05 | Recuperación de contraseña por correo | Antes de estudiantes reales | Sí |
| S-06 | Regenerar los códigos de respaldo | Antes de estudiantes reales | Sí |
| S-07 | Retención y borrado: borrado de cuenta a petición y limpieza de `rate_limit`, `session` y `verification`. La auditoría no se toca, porque solo guarda identificadores y al borrar la cuenta se rompe el vínculo. Para respaldarlo: una **prueba** de que, tras borrar la cuenta, nada en `audit.event` identifica a la persona; el **plazo de conservación** de la auditoría, pendiente de la consulta legal (Q-06); y una **vía privilegiada documentada** para borrar por obligación legal | Antes de estudiantes reales | Sí |
| S-08 | Alta atómica: reparar a un usuario sin membresía | Antes de estudiantes reales | Sí |
| S-09 | Presupuesto de Azure con alertas y panel de coste | Ya | Sí |
| S-10 | Prueba de restauración de copias (RPO de 24 h) | Antes de producción | Sí |
| S-11 | Sentry para errores de la web y del worker, sin datos personales | Antes de estudiantes reales | Sí |
| S-12 | Fijar las acciones de GitHub por SHA y actualizar dependencias de forma automática (Dependabot) | Ya | No |
| S-13 | Entorno de producción separado de `pruebas` y dominio propio (tras M1). PostgreSQL privado y entornos en red privada desde su creación | Red privada antes de I2-12 y de cualquier dato de estudiantes reales. Producción y dominio antes del lanzamiento público | Sí |
| S-14 | Textos legales: privacidad, aviso legal y cookies, tras la consulta profesional (D13, I-06) | Antes del lanzamiento público | Sí |
| S-15 | Auditoría protegida en la base (AR-10): un disparador rechaza modificar o borrar filas de `audit.event`, con una prueba de integración que lo intenta. **Mientras la aplicación se conecte como administrador (`eaadmin`), solo protege frente a errores**, porque el administrador puede desactivar el disparador. La protección frente a la propia aplicación llega con el usuario sin privilegios de S-02 | En paralelo; hecho antes de cerrar el incremento 1 | Sí |
| S-16 | Aviso diario del worker (#72): un flujo de GitHub, después de la ejecución de las 03:00 UTC, comprueba con la identidad de Azure que `ea-pruebas-jobs-env` sigue en modo `WorkloadProfiles` y que la última ejecución de `ea-pruebas-worker` es de las últimas 26 h y terminó bien. Si no, abre o actualiza una issue de aviso. Sin coste | Ya | Sí |
| S-17 | **Ensayo aislado (#464, D45).** Con datos ficticios, probar caducidad y borrado verificable e idempotente por tipo de dato y finalidad. Comprobar usos concurrentes, falta de finalidad y límites de D18. Mantener la continuidad de cada uso solo mientras esté justificado y permitido. Conservar los plazos, los permisos y el comportamiento reales hasta Q-06 y #56. Borrado de datos mutables de movilidad y endurecimiento de privacidad (#129). **Primera fase, sin migraciones y sin tocar nada pendiente de Q-06:** (1) al borrar la cuenta (S-07) se eliminan, de forma atómica e idempotente, `mobility.student_context`, `mobility.destination_interest` y `mobility.proposal_draft` del usuario, mediante un punto de extensión de `@ea/identity` que `@ea/mobility` rellena desde `apps/web` (ADR-014); (2) `GET /api/estudiante/propuestas/versiones/[versionId]/exportar` pasa a ser de solo lectura (`404` si el PDF aún no existe; solo `POST` lo genera); (3) las lecturas y escrituras por identificador de destinos, borradores, versiones y exportaciones responden siempre `403` sin revelar si el UUID existe; (4) el aviso de `/cuenta/seguridad` describe con exactitud qué se elimina y qué no. **Diferido a Q-06 (#56):** `mobility.proposal_version`, `mobility.proposal_export`, los blobs `exports/` de `@ea/files` y el disparador `proposal_version_immutable` no se modifican ni se debilitan hasta la consulta legal. D09 | Antes de estudiantes reales (primera fase); el resto, tras Q-06 | Sí |
| S-18 | Verificación de PR por riesgo ([#295](https://github.com/erasmust/plataforma/issues/295)). La guía y la plantilla indican las pruebas y revisiones por nivel, cuándo hace falta el visto bueno humano, cómo delegar la integración y cómo prevenir errores repetidos. La CI de solo lectura comprueba el nivel y los cuatro campos de trazabilidad al abrir, editar, actualizar o reabrir la PR. Se exime a los bots | Ya | Sí |
| S-19 | Segunda opinión opcional con Antigravity ([#299](https://github.com/erasmust/plataforma/issues/299), PR-19). Para una PR amarilla o roja abierta en este repositorio, comprobar que el diff y los archivos corresponden a las revisiones exactas de base y cabeza. Validar las herramientas, la respuesta y la vigencia de ambas revisiones antes de mostrar la opinión en español o publicarla. El coordinador solo puede publicarla por orden expresa y una vez por SHA de cabeza. Probar cambios de revisión y fallos con ejecutables simulados y completar una prueba real sobre una PR estable sin publicar. La opinión es consultiva y queda fuera de CI. | Tras S-18, bajo demanda | Sí |
| S-20 | Protección antes de usar datos reales (#334). Cuatro entregas independientes. Verificar las cabeceras de protección en el navegador. Revocar las demás sesiones al activar el segundo factor y comprobar la vigencia de las sesiones de equipo. Igualar la respuesta al consultar un perfil ajeno o inexistente. Limitar cada descarga a la dirección validada, incluidas las redirecciones. En cada entrega comprobar el caso permitido y la denegación con recursos ficticios. | Ya, antes de estudiantes reales | Sí |
| S-21 | Mantenimiento (#335). Documentar los límites vigentes y medir la complejidad con avisos sin bloquear la CI. Dividir una función por vez con pruebas que demuestren el mismo comportamiento. Quedan fuera trasladar la ingesta y cambiar las tablas. | Ya | Según módulo. Siempre crítico si cambia la CI |
| S-22 | Evidencia de recorridos (#297). Asociar pantallas y actores a pruebas o exclusiones justificadas. Empezar por registro, Inicio y propuesta. Conservar capturas de datos ficticios incluso en recorridos correctos, sin fuentes reales. Documentar la versión, el fallo previo, la recuperación y los límites de lo probado. | Empezar en local. Los cambios de configuración requieren autorización | Sí |
| S-23 | Evaluación de agentes (#298). Comparar cinco casos fijos con datos ficticios y criterios independientes del cambio evaluado. Medir reproducción previa, respeto del alcance, conservación de controles, petición de autorización y rigor del texto académico. Registrar resultado por caso y consumo. | Ya, sin servicios de pago | Sin cambios de producto |
| S-24 | Nombre público (#288, MA-05). Usar Erasmust en correos y altas nuevas del segundo factor. Comprobar con cuentas ficticias que funcionan el alta, el acceso previo y la recuperación. Aplicar el nombre en los PDF de versiones nuevas. Probar también el primer PDF de una versión anterior y la descarga de uno ya generado. | Ya, sin cambiar configuración externa | Sí |
| S-25 | Controles preventivos de integración (#296, PR-20). Desactivar la persistencia de credenciales en el paso de descarga del repositorio de CI y comprobar en pruebas los flujos vigentes. Verificar permisos explícitos, acciones fijadas por SHA, descarga sin credenciales persistentes, ausencia de `pull_request_target` y de filtros de rutas o condiciones que omitan los trabajos `ci` o `pr-body`. Comprobar `pr-body` al abrir, editar, actualizar y reabrir una PR. Conservar las condiciones del despliegue existente. | Tras S-18 | Sí |
| S-26 | Presupuesto de tiempo del trabajo `ci` ([#398](https://github.com/erasmust/plataforma/issues/398), PR-23). Ampliar de 10 a 20 minutos exclusivamente `timeout-minutes` del trabajo `ci` en `.github/workflows/ci.yml`, sin modificar otros ajustes ni omitir pruebas. Riesgo rojo (D09): requiere verificación independiente del diff exacto, CI en verde y verificación de la ejecución tras integrar en `main`. | Tras incorporar este plan | Sí |
| S-27 | Pruebas de extremo a extremo y de integración en paralelo en local ([#542](https://github.com/erasmust/plataforma/issues/542)). Dar a cada ejecución su puerto, su base y sus archivos, y repartir la batería en fragmentos con una sola compilación. En integración, cada fragmento usa un PostgreSQL efímero. La CI conserva las mismas pruebas; su reparto es de S-28. | Ya | No |
| S-28 | Repartir las pruebas de navegador de la CI ([#609](https://github.com/erasmust/plataforma/issues/609), PR-24). Ejecutarlas en dos trabajos paralelos, con todas las pruebas de antes. `ci` sigue siendo el control obligatorio de `main` y solo pasa si terminan bien los demás trabajos. Riesgo rojo (D09): requiere revisión independiente, CI en verde y comprobar la ejecución tras integrar en `main`. | Ya | Sí |

### 7.2 Fase M · Marca, diseño y experiencia

**Quién:** Fernán y Juan. Los agentes ayudan a investigar, proponer y documentar, pero **no deciden nada de marca** y **no inventan logos, colores ni nombres en la interfaz**. Desde MA-04, la interfaz usa los tokens de `brand/tokens.json`.

**Gestión centralizada:**
- **Decisiones de marca:** en DECISIONES.md, sección «Marca», con IDs `MA-xx`.
- **Archivos de trabajo:** en Figma Education (equipo compartido, decisión MA-01).
- **Entregables finales:** en `brand/` dentro del repositorio: logos en SVG, exportaciones, `tokens.json` y `brand/README.md` como guía de marca.
- **La guía de marca es la única fuente de verdad visual.**

**Calendario:**
- empieza ya, en paralelo, sin bloquear el incremento 1;
- M1–M4 deben estar hechos antes del cierre del incremento 3;
- M5 acompaña a los incrementos 2 y 3;
- M6 es el acabado.

| ID | Entregable | Hecho cuando |
| --- | --- | --- |
| **M0 · Organización** | Herramienta elegida; carpeta `brand/` creada; quién decide y cómo se registra | Decisión `MA-01` registrada |
| **M1 · Nombre** | Criterios; 5–10 candidatos; búsqueda en EUIPO y OEPM; dominios (`.es`, `.com`, `.eu`) y redes; **riesgo de usar «Erasmus»**, marca de la Comisión Europea; consulta legal (I-06) | Nombre elegido (`MA-02`) y dominio reservado tras su aprobación (PR-22). Nombre ratificado: Erasmust. Reserva [verificada en privado](https://github.com/erasmust/plataforma/issues/58#issuecomment-7886551728) |
| **M2 · Estrategia y voz** | Propósito, público, personalidad, voz y tono en español (y en inglés), mensajes clave y **palabras prohibidas** (aprobado, convalidado, reconocido, garantizado…) | `brand/README.md`, primera versión |
| **M3 · Identidad visual** | Logo (versiones, mínimos, favicon e icono), color con contraste AA comprobado, tipografía de licencia abierta, iconografía y estilo de ilustración o fotografía | Archivos finales en `brand/` |
| **M4 · Sistema de diseño** | Tokens (color, tipografía, espaciado, radios, sombras, modo claro y modo oscuro) en `brand/tokens.json`; inventario de componentes; **representación de los estados académicos** (recomendada, condicional, sin evaluar, a revisar) con texto, icono y color, nunca solo color | Tokens listos para M6 |
| **M5 · Experiencia de usuario** | Entrevistas con 5–8 estudiantes (H-01, H-02); recorridos del estudiante en los incrementos 2 y 3; bocetos de las pantallas clave; pruebas de uso; glosario de interfaz coherente con el vocabulario de cada institución | Recorridos y bocetos aprobados antes de I2-09 e I3-05 |
| **M6 · Acabado visual** (código) | Aplicar tokens y componentes, el logo y la traducción al inglés; revisión de accesibilidad (WCAG 2.2 AA) manual y automática | Fin de la primera iteración |

### 7.3 Interfaz del estudiante, sección a sección (M6)

Concreta M6 a partir de la propuesta de UI y UX (#148). Cada sección sigue el mismo orden: ficha con el contrato de datos y los estados, maqueta en el prototipo y código. **Se empieza por el Inicio (`/estudiante`)**; el Motor, el Explorador y Mis propuestas tendrán sus propios paquetes cuando el Inicio esté terminado. En pantalla solo aparece lo que tiene datos reales: las secciones sin backend (mensajes, histórico, asistente, becas) no se muestran.

| ID | Paquete | Hecho cuando |
| --- | --- | --- |
| **M6-01 · Marca en la web** | `brand/logo/` y `brand/tokens.json` (MA-03) en claro y oscuro; tokens en `globals.css` con `light-dark()` sobre las variables de shadcn/ui; Lexend, Vollkorn y JetBrains Mono con `next/font`; favicon | La web usa la paleta, los tipos y el favicon de la marca en los dos modos, con lint, tipos, pruebas y compilación en verde |
| **M6-02 · Marco de `/estudiante`** | Barra lateral con logo (Inicio, Explorador, Motor y Propuestas), cajón en el móvil, bloque «Tu contexto» con datos reales y selector de tema (claro, oscuro o sistema) | Todas las pantallas del estudiante dentro del marco; teclado y axe sin errores |
| **M6-03 · Datos del Inicio** | `getStudentHome` en `apps/web` sobre los paquetes existentes; funciones puras del próximo paso, el resumen por destino, la matriz N:M y el lado de cada cita. | Pruebas de todos los casos (N:M, guía cambiada, análisis en curso o fallido, guía sin publicar, primera visita, IA apagada); 0 migraciones |
| **M6-03b · Datos de demostración** | `pnpm seed:demo -- --email <cuenta local>` monta para una cuenta local el escenario del prototipo (cuatro destinos, análisis N:M con bloque condicional, guía cambiada, análisis en cola, plazo a 9 días, propuesta con versión y cambios sin guardar) con instituciones, guías y normas ficticias. Las guías entran por `recordSyntheticCapture` de `@ea/sources` (mismo camino que una descarga real; rechazada en producción y para fuentes fuera de `.test`) y los análisis siguen un guion fijo con `FakeAiAdapter` (sin IA ni coste) | Solo contra una base local y nunca en producción; prueba de integración del escenario completo sobre `getStudentHome`; 0 migraciones |
| **M6-04 · Interfaz del Inicio** | Estado, próximo paso, avisos, selector de destino y balanza, matriz y evidencia, propuesta, plazos con fuente y primera visita. Se entrega por bloques, una PR por bloque revisada por Juan antes del siguiente. Solo muestra lo que tiene dato real: sin nombre del estudiante, buscador, mensajes ni precedentes hasta que exista su módulo. Erasmo llega con M6-30 | Capturas a 1440 y 390 px, Playwright con casos negativos, axe y guardia de palabras prohibidas |
| **M6-05 · Añadir a mi propuesta** | Desde la evidencia se añade el bloque entero al borrador, con `expectedRevision`, aviso de conflicto y aviso de asignatura ya incluida; nunca se crea una versión automáticamente | Pruebas de conflicto `409`, sustitución y permisos |
| **M6-06 · Portada pública (landing)** | Portada editorial en `/` (#152, aprobada por Fernán y Juan) en papel crema con tokens `MA-03` y alternancia claro/oscuro/sistema, marco propio en `SiteChrome`, narrativa del proceso de movilidad, vista previa interactiva genérica del espacio del estudiante sin datos institucionales fijos, animaciones editoriales universales con controles manuales de pausa (`WCAG 2.2 Nivel A`), diseño responsive a medida para escritorio, tablet y móvil, y fotografía arquitectónica europea con licencia libre verificada (`apps/web/public/images/landing/ATTRIBUTION.md`) | Todos los textos en `messages/es.json`, aviso fijo sin palabras prohibidas, 0 migraciones, `lint`, `typecheck`, pruebas unitarias y Playwright + axe sin violaciones en escritorio (claro y oscuro), tablet y móvil |
| **M6-07 · Paleta de órdenes del estudiante** | ⌘K o Ctrl+K y un botón en la barra superior de `/estudiante` (#168, aprobada por Juan el 08/12/2026). Busca **solo en local**, entre lo que ya llega con `getStudentHome` y la navegación: ir a un destino en estudio, a una asignatura o a una celda (abre su evidencia), a las secciones, y lanzar acciones que ya existen (abrir el borrador del destino en foco, analizar un destino sin analizar). `<dialog>` propio con `combobox` y `listbox`, búsqueda sin acentos, flechas, Intro y Escape; sin librerías de terceros ni buscador en el servidor | Teclado y lector de pantalla (axe sin errores), foco devuelto al cerrar, `prefers-reduced-motion`, textos en `messages/es.json`; 0 migraciones y ninguna ruta nueva |
| **M6-08 · «Desde tu última visita»** | Una línea bajo el titular del Inicio con lo nuevo desde la visita anterior: análisis terminados, guías cambiadas y plazos que se acercan, cada uno con su enlace (#169, aprobada por Juan el 08/12/2026). Guarda **solo** el instante de la última visita al Inicio, por estudiante y en el servidor (nunca un historial ni `localStorage`); no aparece en la primera visita ni si no hay novedades. **Cambio crítico (D09):** migración, permisos de `ea_app` y dato personal mínimo | Migración con su prueba de permisos; el borrado de cuenta (S-07) elimina el dato y su retención queda documentada en ARQUITECTURA; pruebas de la comparación (con y sin novedades, primera visita) y e2e con axe |
| **M6-09 · Motor** | `/estudiante/analisis` y `/estudiante/analisis/[id]` con el aspecto del artboard «Motor» (#175, aprobada por Juan el 08/12/2026), por bloques revisados uno a uno según su ficha: cabecera con titular, estado y acciones; «Cómo ha llegado el motor» con cifras reales (sin precedentes y con el paso de candidatas sin cifra, porque no se guarda); bloques y detalle con citas lado a lado, normas, razonamiento y dudas (sin resaltado de términos); cambios en el tiempo a partir de los eventos de invalidación; estados en curso, fallido, a revisar e IA apagada; lista de análisis, móvil con hoja inferior y órdenes de la paleta. Solo lo que tiene dato real | Capturas a 1440 y 390 px en claro y oscuro, Playwright con axe y guardia de palabras prohibidas en cada bloque; 0 migraciones |
| **M6-10 · Explorador** | `/estudiante/comparar` con el aspecto del artboard «Explorador» (#175, ficha D24): destinos de la convocatoria con cobertura de guías, viabilidad orientativa, normas con cita, candidatas, plazos con fuente, notas, ordenar y filtrar (URL), añadir a «en estudio», acceso directo a «Analizar» / «Abrir en el motor» sin guardado previo, teclado, hoja móvil y paleta ⌘K. Refinamiento de primera visita (#223, D20/D24): entrada desde Inicio («Explorar destinos» coordinado con #221 conservando las prioridades existentes), recordatorio real de grado, periodo y selección de origen (ECTS solo si demostrables y comparables, enlace a `/estudiante/asignaturas`), buscador destacado con atajo `/` y lista en panel acotado con desplazamiento interno responsive sin perder el fallback sin JS, y diferenciación de estados vacíos (sin oferta publicada conservando perfil y selección, sin destinos en estudio, sin coincidencias). El «Atlas» solo si hay un dato que lo sostenga | Igual que M6-09; además pruebas de selección vacía o antigua, oferta vacía, teclado, foco, scroll en escritorio y móvil, análisis directo sin guardado previo y axe WCAG 2.2 AA en claro y oscuro; 0 migraciones |
| **M6-11 · Mis propuestas** | `/estudiante/propuestas` y `/estudiante/propuestas/[id]` con el aspecto del artboard «Propuestas» (#175): propuestas por destino, bloques con su balanza de créditos, comprobaciones con normas y dudas existentes, versiones inmutables y PDF NO OFICIAL, y quitar un bloque del borrador | Igual que M6-09. El nombre del PDF de una misma versión debe coincidir con el de Documentos (D32, #62) |
| **M6-12 · Perfil del estudiante («Construye tu perfil»)** | Primera visita a `/estudiante` con «Construye tu perfil», una única acción principal «Completar mi perfil» y el recorrido hacia elegir asignaturas y destinos (#220, relacionado con I2-08, M6-02 y M6-04; portada `/` sin tocar). Onboarding dedicado en `/estudiante/contexto` con una pregunta por pantalla (universidad, titulación filtrada con plan y cohorte opcionales solo cuando haya opciones acreditadas, curso académico opcional admitiendo cursos futuros y valores previos válidos, periodo e idiomas con «Otro»), sin avance automático, progreso visible, retroceso sin pérdida inadvertida, confirmación antes de descartar selecciones dependientes al cambiar universidad o titulación, resumen editable, confirmación de guardado y vuelta a Inicio. Tras guardar, Inicio muestra el perfil completado y «Elegir asignaturas» si hay ediciones publicadas (o explica la disponibilidad si aún no hay asignaturas). En visitas siguientes, `/estudiante/contexto` abre el resumen editable del perfil guardado, conserva asignaturas y valores previos, mantiene funcional la selección de asignaturas y sus enlaces directos (`#asignaturas`) sin rediseñar el paso dos, e incluye privacidad, borrado y manejo de catálogo vacío y errores recuperables. Reutiliza APIs (`/api/estudiante/contexto`), permisos (`student.context.manage`), datos y tokens `MA-03` (claro y oscuro); actualiza accesos y paleta | Pruebas unitarias y E2E en escritorio y móvil, claro y oscuro, teclado, lector de pantalla (axe WCAG 2.2 AA), movimiento reducido, casos de primera visita, retroceso, cambio de universidad/titulación, edición sin pérdida de asignaturas, error recuperable con reintento, catálogo sin asignaturas y aislamiento negativo; 0 migraciones |
| **M6-13 · Selector de asignaturas de origen** | Pantalla dedicada en `/estudiante/asignaturas` tras completar el perfil (#221, relacionado con #220, I2-08, M6-03 y M6-04; Explorador sin rediseñar). Muestra exclusivamente materias acreditadas de la titulación y, cuando conste, del plan del perfil mediante relaciones reales (`plan_course`) y ediciones publicadas con fuente (`course_edition`), nunca por mera pertenencia a la misma universidad ni con datos ficticios de muestra. Panel de altura acotada con desplazamiento interno, buscador ancho y visible (nombre/código, insensible a tildes, atajo `/` y resaltado), filtros de curso o periodo solo cuando existan datos acreditados que segmenten el catálogo, ficha publicada con enlace a la fuente oficial cuando exista, selección persistente al filtrar, resumen lateral en escritorio y barra inferior con modal en móvil. Total de créditos exacto por sistema (o desglose verificable si faltan créditos o hay sistemas distintos). Diferencia catálogo pendiente (conservando perfil completo), filtros sin coincidencias y selección previa indisponible sin borrado inadvertido. «Guardar selección» actualiza solo las asignaturas mediante `PATCH /api/estudiante/contexto` con control de concurrencia optimista (`409` sin sobrescribir cambios concurrentes del perfil ni de otra pestaña, también protegido en `PUT`), autorización `student.context.manage` por propietario (`UserResource`), confirmación antes de vaciar selección previa o salir con cambios sin guardar, y recuperación tras error. Resuelve la navegación `Inicio → elegir asignaturas → guardar → Inicio → explorar destinos` (`/estudiante/comparar`), accesos de perfiles previos y el fragmento antiguo `/estudiante/contexto#asignaturas`. Tokens `MA-03` en claro y oscuro. **Cambio crítico (D09):** permisos, datos personales, concurrencia y textos académicos | Pruebas unitarias, de integración (acreditación por grado/plan, permisos y casos negativos por actor, concurrencia optimista `409` en `PUT` y `PATCH`, preservación de selección previa indisponible) y E2E en escritorio y móvil, claro y oscuro, movimiento reducido, teclado/foco/scroll y axe WCAG 2.2 AA sin violaciones ni palabras prohibidas; 0 migraciones |
| **M6-14 · Plazos** | Agenda de consulta de los destinos en estudio en `/estudiante/plazos` (#284, D27). Reutiliza I3-03 a I3-05 y la lectura común de Inicio y Explorador (#282). Acceso desde la navegación del estudiante, la paleta de enlaces (M6-07) e Inicio. | Se pueden identificar el trámite, la convocatoria, la fecha y su fuente. Pruebas de los casos siguientes, aislamiento por estudiante, teclado, Playwright y axe en escritorio y móvil, en claro y oscuro. D09 por visibilidad y textos. |
| **M6-15 · Documentos** | Índice privado de versiones de propuestas en `/estudiante/documentos` (#289, D28). Entrada desde «Tramitar» y la paleta. Reutiliza I2-10 y M6-11. | Recuperar una versión entre varios destinos y descargar su PDF NO OFICIAL sin tocar el borrador. Pruebas de aislamiento y accesibilidad según el alcance. |
| **M6-16 · Identidad en la web** | Tokens, tipos, logotipo e icono de MA-04 en `brand/` y en la web, en claro y oscuro ([#541](https://github.com/erasmust/plataforma/issues/541)). La portada conserva su composición. | Los valores de la web coinciden con `brand/tokens.json`, los textos alcanzan AA en ambos modos y los recorridos vigentes pasan. |
| **M6-17 · Marco del estudiante** | Barra lateral con cinco secciones y sus apartados (#418). Barra superior e inferior en el móvil. | El recorrido completo funciona con teclado y en móvil, conserva enlaces, foco y permisos, y evita opciones vacías. |
| **M6-18 · Acceso** | Entrar, registro, recuperación y segundo factor con el mismo marco (#177). Sin cambios en la autenticación ni en los mensajes que evitan revelar cuentas. | Los recorridos de acceso pasan en móvil y escritorio, con errores anunciados y foco visible. |
| **M6-19 · Inicio** | Siguiente paso, destino principal, próximas fechas y propuesta en una sola vista, con los datos de `StudentHome`. | Cada estado, desde la primera visita hasta la propuesta guardada, muestra una acción principal. |
| **M6-20 · Destinos** | Tabla de encaje por asignatura, guardados y comparación sobre el Explorador. | Se comparan destinos con teclado y en móvil. Lo desconocido se distingue de lo incompatible. |
| **M6-21 · Plan de estudios** | Asignaturas, análisis y propuestas con la estructura de MA-04. | Seleccionar, analizar, editar y descargar funciona de principio a fin con sus citas y dudas. |
| **M6-22 · Calendario, documentos, fuentes y perfil** | Las pantallas restantes del área del estudiante con la misma estructura. | Los recorridos vigentes pasan en ambos modos y tamaños. |
| **M6-23 · Identidad del recorrido 10** | Tokens, Geist y logotipo a un tono (MA-06) en `brand/` y en la web, en claro y oscuro. | Los valores coinciden con `brand/tokens.json`, los textos alcanzan AA y los campos 3:1 en ambos modos. |
| **M6-24 · Marco e Inicio** | Barra lateral e Inicio con la composición del prototipo y los datos de `StudentHome`. Inicio enseña «Actividad» y deja la tabla de todos los destinos para Destinos. Las citas de una asignatura se abren en un panel lateral, y lo nuevo desde la última visita (M6-08) pasa a Avisos. | Juan compara Inicio con el original en escritorio y móvil, y los recorridos vigentes pasan. |
| **M6-25 · Resto de secciones** | Destinos, Plan de estudios con motor y propuesta, Calendario, Fuentes, Perfil, Ajustes y acceso, una a una. | Cada sección pasa sus pruebas y una revisión independiente. Juan ve el conjunto antes de integrarlo. |
| **M6-26 · Bienvenida** | Quien entra sin perfil pasa por tres pasos: titulación, cuándo y asignaturas. Usa el perfil actual, sin datos nuevos. Solo se ofrecen universidades con titulaciones publicadas. La universidad propuesta según el correo queda fuera. | El estudiante completa los tres pasos con teclado y en móvil, y llega a Inicio con el perfil guardado. Puede saltar las asignaturas y seguir después. Editar el perfil sigue funcionando. |
| **M6-27 · Lectura acotada de Inicio** | Inicio criba solo los destinos que sigue el estudiante ([#494](https://github.com/erasmust/plataforma/issues/494)). Comparar y la API mantienen el cribado completo. La auditoría distingue los dos alcances. | La respuesta de Inicio es idéntica a la del cribado completo en los casos de #494. Las pruebas negativas de permisos pasan. |
| **M6-28 · Cobertura del catálogo** | La lista pública indica cuántas titulaciones tiene cada universidad ([#564](https://github.com/erasmust/plataforma/issues/564)). | Las universidades sin titulaciones lo dicen antes de entrar. Se mantienen todas y su orden. |
| **M6-29 · Claridad de las pantallas** | Un solo siguiente paso en Inicio, qué paso falta, fechas coherentes, borrador y versión sin contradicción, y textos más sencillos. | Inicio no muestra dos prioridades distintas. Los recorridos vigentes pasan en escritorio y móvil. |
| **M6-30 · Erasmo** | Asistente por reglas, sin IA, que responde con los datos del estudiante y lo ya publicado, cita incluida, y le lleva a la pantalla ([#618](https://github.com/erasmust/plataforma/issues/618), D47). Botón propio en todas las pantallas del estudiante, salvo la bienvenida, y entrada desde el buscador. El servidor no guarda la pregunta, no cambia datos y no decide. | Las afirmaciones académicas llevan cita o dicen «no se puede comprobar». Pasan los casos negativos de permisos, teclado, móvil y axe. El botón no tapa ningún control al llegar al final de la página. |
| **M6-31 · Tablas A y B del acuerdo** | En la propuesta, lo que se cursa en destino (A) y las asignaturas de origen (B) en el orden del formulario del acuerdo de aprendizaje, cada una con su botón de copiar ([#625](https://github.com/erasmust/plataforma/issues/625), D50). Editar la propuesta sigue en M7-03. | Lo copiado empieza por «NO OFICIAL», dice «No consta» si falta el semestre y señala las equivalencias condicionales, sin evaluar o desactualizadas. Pasan teclado, móvil y axe. |
| **M6-35 · Tu llegada** | Desde Plazos, qué hacer antes de salir y al llegar a Bergen o Cracovia: fechas, residencia, salud, registros y móvil, cada dato con su cita, más un archivo para el calendario ([#321](https://github.com/erasmust/plataforma/issues/321)). No recomienda proveedores ni guarda el viaje. | Un destino sin fuentes no recibe datos de otro. Lo caducado se marca y sale del calendario. Con el periodo desconocido o el curso completo no se da por hecho el contrato. Antes de publicarla: acuerdo de los fundadores, fuentes aprobadas y una persona que las revise cada semestre (D44). |
| **M6-41 · Ficha de destino** | Datos de la estancia por ámbito (UE, país, región, ciudad, universidad y origen), con herencia, contradicciones y huecos. Cada dato lleva cita literal o registro de un conjunto abierto con su licencia, una estimación dice su método y una fuente sin fecha o desfasada lleva aviso. Lo derivado de una licencia que se hereda va en un archivo aparte. Archivos revisables en PR, sin migración: pasan a la base de datos cuando los edite alguien que no programe. Importador, comprobador de citas y cobertura con `pnpm facts:*`. No toca Destinos ni las ofertas. **Sin activar:** la estimación de gasto por país con EUROSTUDENT 8. Falta la página donde conste la licencia de sus datos. Al encontrarla, se apunta en `SURVEY_LICENSE_PAGE`, se añade el aviso de licencia al README y se importa. | Las pruebas rechazan datos sin cita, fecha o ámbito, caducados al entrar, con correos o teléfonos, o con textos largos. Gana el ámbito más concreto y se ven las fuentes que discrepan, sin medias. De la BDNS solo entran bases y extractos, nunca resoluciones ni anexos, tampoco en un commit. Dos cifras en otra moneda o periodo no se comparan ni se suman, y se avisa. Cada fuente nueva tiene el visto bueno de Fernán o Juan antes de publicarse. |

#### Alcance de M6-14

- **Qué se consulta.** Todos los plazos con fuente de los destinos en estudio. Inicio conserva su resumen de tres y M6-08 mantiene su umbral. La agenda distingue próximos, fechas por comprobar y pasados. Muestra el destino, la convocatoria, el curso y la oferta cuando consten, junto al intervalo, la cita y el enlace si es público.
- **A qué oferta corresponde.** Usar la oferta guardada si sigue disponible. Si falta, avisar sin sustituirla. Sin elección, identificar las convocatorias alternativas como opciones de consulta. Si varias ofertas comparten un hito de la misma convocatoria, mostrarlo una vez e indicar a cuáles afecta. Consultar otra opción conserva el interés y la prioridad.
- **Cómo interpretar la fecha.** Conservar la solicitud y la subsanación aunque coincidan en el día. Usar la fecha de Madrid como en Inicio. Para plazos relativos sin inicio comprobable o sin calendario aplicable, conservar la cita y explicar qué falta. Si las fuentes de un mismo trámite discrepan y no consta cuál sustituye a cuál, mostrar ambas sin fijar un cierre. No inventar horas ni deducir presentación o recepción.
- **Cómo comprobarlo.** Probar más de tres fechas, ofertas en ambos órdenes, una elección antigua, día de cierre, cambio de año y ausencia de fecha. Verificar los estados sin perfil, sin destinos, sin plazos y de error de lectura. Solo se consultan datos autorizados del titular, también con un enlace directo. Comprobar la coincidencia con Inicio y Explorador para los mismos datos.
- **Fuera.** Elegir o guardar una vía nueva (#272), tareas personales, incidencias, recordatorios, exportación de calendario e historial de cambios de fuente (#276). Sin escrituras de seguimiento, nuevas fuentes, permisos o migraciones.

#### Alcance de M6-15

Documentos reúne las versiones guardadas de todos los destinos. Mantener el índice independiente de su ubicación para poder reutilizarlo desde Mis propuestas. La edición y el guardado siguen en M6-11.

- **Qué se recupera.** Versiones del titular que ya devuelve I2-10, incluso si se borró el borrador o se creó otro para el mismo destino. Identificar cada versión por su identificador, no por el número, que se repite entre destinos. Ordenar por fecha de guardado y desempatar de forma estable. Mostrar el destino y el título guardados, el número y la fecha. Indicar curso y periodo cuando consten.
- **Cómo se encuentra.** Filtrar por destino y buscar por nombre o código de asignatura de ambos lados sin distinguir mayúsculas ni tildes. Conservar la selección si sigue visible. Distinguir la ausencia de versiones, una búsqueda sin coincidencias y un fallo de lectura. Al volver del detalle en móvil, recuperar el foco en la fila elegida.
- **Qué se consulta.** Resumir los bloques de la versión con todas sus materias y las dudas que estaban abiertas cuando se guardó. No recalcular con el perfil, las guías ni el borrador de hoy. Indicar «NO OFICIAL» y mantener el aviso de que la universidad decide.
- **Cuándo se descarga.** Listar, buscar y seleccionar no crea archivos. Solo la acción expresa sobre la versión elegida solicita el PDF a la exportación existente. Distinguir las descargas por destino y versión mediante un nombre local estable, con un código institucional cuando sea necesario. Excluir el título libre, notas, dudas, identificadores de usuario y correos del nombre. Ante un fallo, conservar la selección y permitir reintentar. No atribuir una entrega o recepción al inicio de una descarga.
- **Cómo se contrasta.** Comparar con Mis propuestas la recuperación de una v2 entre cinco versiones de tres destinos y de dos v1 de destinos distintos. Registrar aciertos, pasos y tiempo por separado. Distinguir las comprobaciones automáticas de la prueba con personas. Verificar borrado y recreación de borrador, lectura sin exportación, descarga repetida idéntica, destinos homónimos, versiones antiguas, bloques con varias materias y datos opcionales ausentes. Probar visitante, otra cuenta y acceso directo, además de teclado y axe en móvil y escritorio en ambos temas.
- **Límites.** D09 por visibilidad y textos. Reutilizar los permisos y la exportación de I2-10, sin migraciones ni cambios en el generador, sus metadatos (#288) o los PDF emitidos. Quedan fuera las subidas (D13), envíos y adjuntos, documentos oficiales, cambios de conservación, simulación de sustituciones (#275) y seguimiento de trámites (#276).

### 7.4 Ensayos de movilidad y cobertura

En cada issue registrar el caso, el resultado observable, las dudas y el siguiente paso. Usar recorridos en papel o comprobaciones en local, sin datos de estudiantes ni contacto con terceros. Los casos ficticios se identificarán como tales. Para fuentes reales, respetar procedencia, acceso y vigencia. Incorporar conectores, guardar información nueva o abrir permisos exige detallar y aprobar el desarrollo correspondiente. Se mantienen las condiciones del apartado 8.

| Paquete | Qué comprobar | Evidencia para terminar el ensayo |
| --- | --- | --- |
| M5-01 | Dos ofertas del mismo destino (#272), condiciones y salvedades (#273) y ficha por campus (#315). | Distinguir las dos vías, elegir explícitamente una y explicar qué se conserva. Cada condición debe tener su cita o quedar por comprobar. |
| I1-20 | Revisar las doce fuentes pendientes de la UAM (#250), la vigencia y las contradicciones (#318) y el alojamiento y los servicios por campus (#316). | Ficha por fuente con ámbito, acceso y coste de revisión. Probar qué se muestra con información ausente, caducada o discrepante. Sin altas de fuentes. |
| M5-02 | Simular preferencias (#274), sustitución de una asignatura (#275), trámites y responsables (#276) y comparación de gastos y ayudas (#277). | Mostrar qué cambiaría antes de viajar, qué documentos y plazos requieren revisión y qué gastos quedan sin cubrir o por comprobar. Sin ofertas comerciales. |
| M5-03 | Ensayar preferencias (#317) y precedentes con contexto y vigencia (#319). | Explicar una sugerencia y contrastar un caso vigente, otro caducado y otro sin datos. La universidad decide. Sin modificar el motor. |
| M5-04 | Simular la revisión por un centro (#278) y coordinar el recorrido (#306). Asignar y reasignar (#309), compartir y retirar una versión (#310), gestionar una bandeja (#311), conversar (#312), solicitar cambios por materia (#313) y avisar (#314). | Cronometrar la revisión de un caso ficticio. Registrar por actor qué se puede ver antes y después de retirar el acceso o reasignar. Ningún mensaje debe conceder permisos ni convertir la revisión en una decisión de la universidad. |
| M5-05 | Simular en el backend la movilidad desde la elección (#320) hasta el regreso (#322), incluida la llegada y una incidencia (#321). Empezar por tareas y recordatorios privados (#462, D44), después preparar la revisión semestral por el equipo de las fuentes oficiales de llegada y regreso (#463). | Registrar por etapa la acción, el responsable, la evidencia y el trámite pendiente. Con datos ficticios, verificar titularidad, denegación ajena, caducidad y reapertura por etapa (#129). Separar recordatorios, trámites y hechos oficiales. Simular enlaces rotos, pendientes y de acceso restringido por ámbito sin contactar servicios ni actualizar la fecha de verificación sin evidencia. Sin permisos universitarios. |
| M5-06 | Simular administración de centros y vigencias (#323), indicadores agregados (#324) y continuidad con el canal oficial (#325). | Explicar el efecto del vencimiento, mostrar utilidad y coste sin exponer a una persona e identificar el paso que corresponde al campus. Sin conexiones ni permisos reales. |
| M5-07 | Evaluar riesgos del apoyo voluntario entre estudiantes (#326). | Ejemplos ficticios de exposición de identidad, moderación y retirada. Anotar medidas y dudas antes de plantear un servicio. Sin contactar a personas. |
| M5-08 | Preparar con #62 los guiones para I2-12 (#36) e I3-06 (#42). | Definir con ejemplos ficticios qué observar en la propuesta y la elección de destino. El cierre exige las ventanas reales y las condiciones para trabajar con estudiantes. |

El ensayo M5-04 se conserva. Sus casos de reparto, bandeja, conversación y retirada sirven de pruebas de aceptación en I5 (§8.1). La revisión por materia (#313) y los avisos (#314) siguen en simulación.

### 7.5 M7 · Recorrido del estudiante (#408, D36)

**Objetivo.** Desde el grado y las materias elegidas, comparar destinos, montar un semestre y descargar una propuesta justificada para coordinación. La universidad decide. Empezar por Ingeniería del Software de la URJC y Ciencia e Ingeniería de Datos de la UAM. Comprobar el recorrido completo con un grado y un destino con oferta, convenio y guías revisadas antes de atribuir cobertura real. Registrar por separado lo comprobado en cada piloto (#24 y #336).

**Orden.** Trabajar en paralelo en la comparación, el semestre y la estructura de navegación. La propuesta se conecta al semestre. Priorizar tabla y fichas antes de conectar el mapa, obligatorio para la primera versión pública. Preparar la aportación opcional de guías en una segunda fase. Cada issue delimita qué puede empezar con datos ficticios. Mantener las condiciones de lanzamiento del apartado 9.

**Interfaz.** Juan trabaja en la maqueta y Fernán coordina la implementación. Se pueden adaptar navegación, distribución e interacción con los valores centralizados de MA-04. Aplazar precedentes, interfaz de mensajes y estancia. El backend interno de conversación avanza por separado (§8.1). M7-03 conserva la descarga exclusiva del titular. Las decisiones sobre #60, #25 y #62 se tramitan aparte.

#### M7-01 · Comparar ofertas y explicar la cobertura (#415, P0)

Reutilizar el Explorador para tabla, ficha y comparación por oferta, campus y periodo. Mostrar las fuentes, qué falta y cuántos destinos se analizaron.

- **Inicio.** Tras integrar el plan M7, usar datos ficticios. Para datos reales hacen falta ofertas y guías revisadas.
- **Aceptación.** Probar dos ofertas de una universidad, un destino sin datos y otro descartado por norma. Mostrar «Sin analizar» con motivo cuando corresponda. Toda cifra debe tener evidencia. Verificar la identidad y las revisiones de D39, las citas por afirmación y los vínculos por edición. Cubrir en pruebas de backend los puntos 1–4 de #396 recogidos en D39.

#### M7-02 · Generar el semestre recomendado y sus alternativas (#416, P0)

Usar el motor vigente con las materias seleccionadas y destacar la mejor combinación entre las evaluadas. Explicar el criterio, los créditos por lado, las citas y las alternativas disponibles.

- **Inicio.** Tras integrar el plan M7, comenzar con casos ficticios fuera de las reservas del motor. Sin proveedor de pago.
- **Aceptación.** Probar empates, ausencia de combinaciones y cobertura parcial. Impedir doble cómputo y mezcla de campus o periodos. Mantener D30 para elegir candidatas. Al comparar semestres de la misma selección y ámbito, aplicar las restricciones acreditadas y maximizar los créditos de origen con recomendación justificada y total acreditado (D20). En caso de empate, considerar la calidad solo con una métrica fiable, después menos dudas y por último menor carga extra en destino. Conservar empates con sus diferencias y explicar los límites del orden (D36). Conservar «Sin evaluar» en las alternativas sin evaluación (D21). Coordinar con #404, #410 y #29.

#### M7-03 · Editar el semestre y preparar la propuesta (#417, P0)

Llevar una combinación al borrador. Permitir cambiar materias, revisar dudas y guardar una nueva versión con PDF «NO OFICIAL» que descarga el titular para coordinación (D19 y D23). Quedan fuera el envío y el acceso de terceros.

- **Inicio.** Integración tras M7-02 y validaciones de #411. Antes se pueden preparar casos ficticios.
- **Dudas y PDF (#460, D43).** Ensayar con datos ficticios la exportación de la propuesta, justificaciones, fuentes y únicamente las dudas abiertas elegidas por el titular. Excluir las notas privadas, las dudas resueltas y cualquier selección ajena, obsoleta o revocada. Sin selección, no exportar dudas. Al sustituir una materia conservar las dudas vinculadas a la anterior, sin reasignarlas. El titular decide si las conserva o las elimina.
- **Comparación (#461, D43).** Ensayar altas, bajas y cambios de asignatura, edición, versión de guía, créditos, periodo, campus, universidad, curso y equivalencias, incluso con el mismo código. Distinguir datos ausentes de diferencias acreditadas. Verificar el permiso para ambas versiones antes de comparar. Mantener las versiones anteriores intactas y coordinar con #313 y #320. Ninguno de los dos ensayos habilita envíos ni amplía la visibilidad.
- **Aceptación.** Sustituir una materia y comprobar que totales y citas coinciden en pantalla y PDF. Conservar la versión previa. Al copiar o editar comprobar D21, incluido «Sin evaluar» y «Sin evaluar · añadido por ti» en los bloques manuales. Probar acceso ajeno denegado y repetir el guardado. La universidad decide.

#### M7-04 · Organizar la navegación del estudiante (#418, P1)

Reunir Inicio, Destinos, Plan de estudios, Calendario y Fuentes sobre las rutas actuales. Mantener accesibles perfil, selección, análisis, propuestas y documentos.

- **Inicio.** Tras integrar el plan M7, reservar navegación sin solapar las vistas de comparación. La estructura puede avanzar con la identidad vigente.
- **Aceptación.** Completar el recorrido con teclado y en móvil, conservar enlaces y permisos, recuperar el foco y evitar opciones vacías. Usar los valores visuales vigentes centralizados y coordinar la maqueta con Juan.

#### M7-05 · Explorar destinos en un mapa funcional (#419, P1)

Preparar la relación entre oferta, ciudad, campus y coordenadas con procedencia. Agrupar puntos según zoom y sincronizar filtros, selección y fichas entre mapa y lista.

- **Inicio.** Tras integrar el plan M7, empezar con datos ficticios. Datos reales sujetos a fuente y licencia aprobadas. Obligatorio para la primera versión pública.
- **Aceptación.** Probar dos campus, puntos coincidentes, ubicación ausente, móvil, teclado y fallo del mapa. Mantener la lista operativa. Permitir zoom y desplazamiento, abrir la ficha del campus seleccionado y volver a la comparación conservando filtros. Exigir datos abiertos con atribución y mapa base sin coste por visita. Revisar la migración con D09.

#### M7-06 · Aportar una guía mediante enlace oficial o PDF (#420, P2)

Diseñar la aportación opcional cuando falte una guía. Priorizar enlace oficial y admitir PDF como alternativa. Identificar procedencia, versión y estado «Sin verificar».

- **Inicio.** Tras integrar el plan M7, preparar el flujo ficticio. Activación condicionada a Q-06 para documentos de terceros, retención, permisos, tratamiento seguro y revisión independiente D09.
- **Aceptación.** Ensayar con documentos ficticios la revisión, el rechazo, la retirada de datos personales, el borrado y el acceso denegado a terceros. Impedir uso académico y difusión antes de revisión. Excluir expedientes.

#### M7-07 · Guardar destinos y recuperar una comparación (#421, P1)

Guardar y recuperar la selección propia según la identidad de D39.

- **Inicio.** Tras definir la identidad de oferta en M7-01. Revisar permisos y persistencia antes de integrar.
- **Aceptación.** Probar dos sedes y dos semestres de una universidad, guardado idempotente, retirada, recuperación de la ficha correcta y borrado de cuenta. Con dos titulares ficticios, verificar que retirar una oferta o borrar una cuenta conserva intactos los guardados del otro titular. Comprobar los avisos de revisión y la conservación del original y de los destinos anteriores. Probar una oferta caducada. Denegar por igual el acceso ajeno y a un recurso inexistente. Comprobar que se rechazan los privilegios extra según D39.

## 8. Incrementos 4–8

**No se programa nada de estos incrementos antes de detallarlos aquí.**

| Incremento | Alcance | Condición para empezar |
| --- | --- | --- |
| **4 · Escala de datos** | Más titulaciones y universidades de Madrid; detección de cambios; panel de cobertura; precedentes (declarados e institucionales) | Coste por titulación conocido (I1-14) y S-03 hecha |
| **5 · Colaboración** | Compartir una versión exacta; invitar a coordinación con ámbito y vigencia; comentarios; revisión, que **nunca** es aprobación; correo | Contacto con alguna coordinación (D01). Única excepción para desarrollo interno en §8.1 |
| **6 · Seguimiento** | Seguimiento personal de plazos, tareas, hechos externos constatados y espacio personal. La consulta de convocatorias existentes se detalla en M6-14 (D27) | — |
| **7 · Universidad** | Administración institucional, panel de la ORI, indicadores agregados sin datos individuales y SSO si hace falta | Interés institucional real (H-10) |
| **8 · Integraciones y servicios** | OLA y EWP según admisión; servicios y comunidad (D10) | Admisión en EWP u otro acuerdo |

### 8.1 I5 · Conversación privada con coordinación de origen (#431, D37)

Fernán adelanta estos cinco paquetes en paralelo a M7, antes de terminar I4 y sin exigir contacto previo para las pruebas. **Solo backend interno con identidades y datos ficticios en pruebas locales aisladas.** Sin interfaz, rutas web, cuentas existentes, correo ni activación en entornos compartidos. Cada paquete requiere pruebas negativas por actor, auditoría D09, revisión independiente y los controles de PR-17.

| Paquete y dependencia | Alcance y aceptación |
| --- | --- |
| I5-01 · Asignación (#436). Tras integrar #431 | Por movilidad, titular, centro de origen y vigencia. Solo reparto habilitado en el centro con segundo factor puede asignar o sustituir. Ve únicamente datos de reparto. Exigir un caso vigente y un destinatario habilitado en ese centro durante la asignación. Denegar si la habilitación caducó o corresponde a otro centro. Probar dos movilidades del mismo titular, inicio futuro, caducidad, baja, centro ajeno, ausencia de segundo factor, reintento y concurrencia. Una sola asignación vigente. El relevo corta el acceso anterior incluso con sesión abierta (#309, #323). |
| I5-02 · Bandeja mínima (#434). Tras I5-01 | Listar y consultar solo casos propios vigentes de coordinación con segundo factor, incluso sin propuesta. Filtrar antes de contar y paginar. Responder igual ante casos ajenos e inexistentes. Probar otro centro, antiguo responsable y terceros. Sin mensajes ni datos académicos (#311). |
| I5-03 · Pregunta y respuesta (#433). Tras I5-01 e I5-02 | Texto asíncrono por tramo entre titular y responsable. Preguntar sin borrador, cerrar sesión y responder después. Comprobar rol, vigencia y segundo factor de coordinación en cada operación. Probar reintento sin duplicados, revocación durante el envío y aislamiento entre movilidades y tramos (#312). |
| I5-04 · Ficha revocable (#432). Tras I5-01 e I2-10. Bandeja tras I5-02 | El titular previsualiza y concede a su responsable la misma selección de una versión exacta. Ante vínculo ambiguo, denegar. Revalidar asignación, habilitación y segundo factor en cada lectura de coordinación. Probar el acceso directo sin segundo factor. Excluir título libre, notas privadas, dudas no elegidas, índice, PDF y otras versiones. Probar versiones de igual número, retirada, caducidad y relevo. Leer no habilita revisión (#310, #311). |
| I5-05 · Conversación sobre una materia (#435). Tras I5-03 e I5-04 | Vincular solo una materia de la ficha compartida. Las respuestas heredan la restricción. Retirar durante una respuesta impide enviarla y oculta a coordinación la rama completa, incluso en enlaces, búsquedas y recuentos. Conservar la conversación general autorizada (#310, #312). |

Se mantienen #278, #306 y #309–#314. Antes de abrir el canal real hacen falta contacto con coordinación, responsable de atención, condiciones de conservación y borrado (#56, #129), garantías de la línea S y decisión expresa de apertura. Quedan fuera adjuntos, grupos, revisión académica y avisos. Mensajes y fichas no producen decisiones oficiales.

## 9. Decisiones pendientes que bloquean paquetes

| ID | Decisión | Bloquea | Recomendación | Quién |
| --- | --- | --- | --- | --- |
| Q-01 | Fuentes de guías de los pilotos (resultado de I1-04) | I1-09 | **Decidida:** las dos se pueden conectar, con condiciones (FU-01 y FU-02 en DECISIONES) | Juan, 30/11/2026 |
| Q-02 | Destinos piloto | I1-11 | Pilotos iniciales de 3–5 por titulación, con guías públicas. Ampliación URJC acordada en D26 (I1-18). **Decidida** (Juan y Fernán, 30/11): UAM y URJC, en DOMINIO (apartados 2 y 3) | Fernán y Juan |
| Q-03 | Proveedor de IA, embeddings y techo de gasto | I2-02b, I2-05 e I2-06b (`I2-02a` e `I2-06a` desbloqueados sin proveedor real, AR-15 y AR-16) | Decidir con números (I2-01, #25) | Fernán y Juan |
| Q-04 | Herramienta de diseño | M1–M4 | **Decidida (MA-01):** Figma Education como espacio compartido de trabajo (con verificación SheerID y uso no comercial mientras seamos estudiantes) y `brand/` en Git como única fuente de verdad | Fernán y Juan, 01/12/2026 |
| Q-05 | Nombre definitivo | S-13, dominio y correo propio | **Decidida:** Erasmust (MA-02) | Fernán y Juan |
| Q-06 | Consulta legal sobre la ingesta, los documentos de terceros y el nombre (D13, I-06) | Lanzamiento público y activación de aportaciones reales en M7-06 | Nombre ratificado. La consulta sobre ingesta sigue pendiente antes de abrir a estudiantes fuera de las pruebas | Fernán y Juan |
| Q-07 | Formato de exportación | I2-10 | **Decidida (D19):** PDF marcado «No oficial»; DOCX y XLSX solo si la coordinación lo pide | Fernán, 02/12/2026 |
| Q-08 | Tercera persona | — | — | Equipo |
| Q-09 | Plazos de retención de las guías originales | I1-16 | **Decidida:** 30 días tras publicar o rechazar, con un máximo de 90 desde la captura y una red de seguridad a los 120 (D18). Se revisa en la consulta legal (Q-06) | Fernán y Juan, 30/11/2026 |

## 10. Fuera de alcance (hasta que una decisión diga lo contrario)

- Subir expedientes u otros documentos personales. La única aportación prevista es la guía docente bajo D13 y M7-06.
- Extraer datos de zonas que exigen iniciar sesión, o saltarse protecciones o reservas.
- Republicar guías completas.
- Aprobar, convalidar, reconocer, adjudicar, matricular o firmar, ni mostrarlo como hecho salvo un hecho externo constatado.
- Integraciones con SIGMA, MoveON, OLA o EWP antes del incremento 8.
- Aplicación móvil nativa, pagos, publicidad, redes sociales o comunidad antes del incremento 8.
- Datos de ejemplo de una institución en el código o en el esquema (DOMINIO, lección 4).
- Usar datos personales reales en pruebas, demos o registros.
- Cambiar de stack, añadir servicios de pago o crear entornos nuevos sin decisión registrada.
