# Contribuir a Erasmust

La [visión de Erasmust](docs/VISION.md) explica qué queremos resolver con estudiantes, coordinación y oficinas de movilidad. Si contribuyes desde un centro, puedes [comentar el ensayo propuesto](https://github.com/erasmust/plataforma/issues/278) indicando qué paso obliga a repetir trabajo y qué instrucción pública lo regula. Usa casos ficticios y evita datos personales, expedientes y capturas de fuentes.

Si quieres investigar una incidencia o probar una idea, puedes reproducir el recorrido académico de demostración con una cuenta ficticia. La web y el proceso de trabajos se ejecutan en tu máquina. La configuración de ejemplo usa almacenamiento local y deja la IA desactivada.

## Cómo arrancar

Necesitas Git, Node.js 24, pnpm y Docker con Compose. La versión de Node está en [.nvmrc](.nvmrc) y la de pnpm en [package.json](package.json). Con Node 24 puedes activar pnpm con `corepack enable`.

```bash
git clone https://github.com/erasmust/plataforma.git
cd plataforma
pnpm install --frozen-lockfile
cp .env.example .env
cp .env.admin.example .env.admin
pnpm db:up
pnpm db:migrate
pnpm dev
```

Abre [la web local](http://localhost:3000). En otra terminal puedes comprobar que la web responde en [la ruta de salud](http://localhost:3000/api/health). Docker expone PostgreSQL en el puerto 5433. En PowerShell puedes usar `Copy-Item` para copiar los dos archivos de entorno.

### Explora el Inicio con datos ficticios

1. Crea una cuenta **local** con `demo@example.test` en [el registro](http://localhost:3000/registro). Abre el enlace de verificación que aparece en la consola de la web. Deja el contexto académico vacío.
2. En otra terminal, desde la raíz, ejecuta `pnpm seed:demo -- --email demo@example.test`. Para repetir la carga, usa otra cuenta local recién verificada.
3. Abre [el Inicio del estudiante](http://localhost:3000/estudiante), selecciona **Redes I** en la matriz y consulta la evidencia. Desde el panel puedes añadir el bloque a tu propuesta.

### Dónde cambiar cada cosa

| Si trabajas en… | Empieza por… |
| --- | --- |
| Pantallas y rutas | [Web](apps/web/src/app) y [textos en español](apps/web/messages/es.json) |
| Captura de guías y análisis de asignaturas | [Fuentes](packages/core/sources), [catálogo](packages/core/catalog) y [motor](packages/core/engine) |
| Borradores y versiones | [Movilidad](packages/core/mobility) |
| Trabajos en segundo plano | [Worker](apps/worker) y [cola](packages/base/jobs) |
| Componentes visuales | [Guía de marca, logotipos y tokens](brand/README.md) |

## Antes de abrir una PR

Consulta el [estado del proyecto](docs/ESTADO.md) y el [plan de trabajo](docs/PLAN.md). Elige un paquete listo con su issue asignada antes de programar. Para algo fuera de plan, abre una [issue](https://github.com/erasmust/plataforma/issues) titulada «Propuesta: …» y explica el problema, qué cambiarías y por qué.

Trabaja en una rama corta, añade pruebas para el comportamiento que cambies y usa datos ficticios. La PR enlaza su issue y se integra con la CI en verde. Para revisar modelos, límites entre módulos y casos de autorización, consulta las [recetas de arquitectura](docs/ARQUITECTURA.md). **Si trabajas con un agente, su punto de entrada es [AGENTS.md](AGENTS.md).**

### Evidencias de navegación

Al añadir una pantalla, enlázala en [el mapa de recorridos](tests/e2e/feature-map.ts) con su actor, el archivo y el título de la prueba, o explica por qué se excluye. `pnpm test tests/feature-map.test.ts` compara las páginas de la aplicación con las pruebas registradas por Playwright sin arrancar el navegador. Comprueba los enlaces del mapa. Para verificar el recorrido hay que ejecutar la prueba y revisar el resultado.

Con la base de pruebas disponible, ejecuta `pnpm test:e2e tests/e2e/visitor-and-student.spec.ts tests/e2e/student-home.spec.ts tests/e2e/student-proposals.spec.ts`. En local, abre `pnpm exec playwright show-report` y revisa los adjuntos `registration-check-email.png`, `student-home-new-account.png` y `student-proposal-unofficial-notice.png`. También están en las carpetas de cada prueba en `test-results/`. Playwright reemplaza esos resultados en la siguiente ejecución.

Usa solo datos ficticios. Mantén fuera de Git las capturas, los informes y cualquier material de fuentes. Estas capturas de recorridos correctos se generan en local y se omiten en CI. En la PR deja la revisión de Git, el entorno, el comando, lo observado y lo que no se comprobó. Para una regresión incluye el fallo en la revisión anterior y el resultado de la misma comprobación tras corregirlo.

## Comandos de desarrollo

- Para comparar agentes con datos ficticios, sigue los [cinco ejercicios de S-23](evals/README.md). Ejecuta la referencia local con `node evals/bin/eval-agents.mjs reference-run --format markdown`.
- `pnpm check`: lint, tipos, límites entre módulos y pruebas (lo que exige la CI).
- `pnpm lint`, `pnpm format`, `pnpm typecheck`, `pnpm test`, `pnpm check:boundaries`.
- `pnpm lint:complexity apps/web/src/app/estudiante/contexto/context-form.tsx` muestra avisos locales de complejidad cognitiva y longitud por función. Puedes indicar otro archivo o directorio. Compara los avisos antes y después de separar una función y comprueba el comportamiento con las mismas pruebas. El informe queda fuera de `pnpm check` y de la CI.
- `pnpm build`: compila la web y el proceso en segundo plano.
- `pnpm check` no incluye las pruebas de integración: `pnpm test:integration` las ejecuta contra PostgreSQL y recrea siempre la base `ea_test`, nunca toca la de desarrollo.
- `pnpm test:integration:parallel`: las mismas pruebas de integración, repartidas en fragmentos. Cada uno arranca un PostgreSQL efímero en memoria con Docker y lo retira al terminar. Acepta `--shards 4` y filtros de Vitest.
- `pnpm test:e2e`: pruebas de extremo a extremo con Playwright (solo Chromium). Compilan y arrancan la web y usan una base propia, `ea_e2e`, que recrean en cada ejecución; necesitan `pnpm db:up`. La primera vez, `pnpm exec playwright install chromium`. Los correos van a un archivo y las direcciones son ficticias (`@example.test`).
- `pnpm test:e2e:parallel`: la misma batería, repartida en fragmentos simultáneos con una sola compilación. Cada fragmento usa su puerto, su base (`ea_e2e_<n>`) y sus archivos en `.tmp/e2e/<n>`. Acepta `--shards 4`, archivos concretos y `--grep`. Con varios worktrees a la vez, da a cada uno un rango propio, por ejemplo `--slot 20`. Deja al menos dos núcleos libres.
- `pnpm seed:demo -- --email <correo>`: datos de demostración del Inicio del estudiante (M6-03b) para una cuenta **local** ya registrada y verificada, sin contexto académico. Crea instituciones, guías, normas, plazos, análisis y una propuesta ficticias (todo bajo el dominio reservado `.test`, sin descargas ni llamadas a la IA). Se niega en producción, con una base que no esté en esta máquina y con una cuenta que ya tenga contexto; para repetirlo, usa otra cuenta local.
- `pnpm eval:engine [-- --suite <archivo.json> | --validate-csv <pares.csv>] [--k 5,10,15,20] [--primary-k 15] [--min-recall 0.9] [--ai-disabled] [--json]` ejecuta la evaluación manual de I2-11 fuera de la CI de cada PR. El comando usa `FakeAiAdapter` incluso con una batería privada. Sin `--suite` usa escenarios sintéticos. Con `--ai-disabled` comprueba la recuperación y las abstenciones sin atribuir ganancias o pérdidas al modelo. La evaluación devuelve código 1 ante un error crítico, una interrupción del juicio solicitado o un umbral incumplido. Consulta la [receta de evaluación](docs/ARQUITECTURA.md#14-recetas-cómo-añadir-piezas-sin-inventar) para interpretar el informe.

### Añadir una ciudad a las fichas de destino

Los datos de la estancia están en `packages/core/sources/src/facts/data`, un archivo por ámbito. Una ciudad nueva hereda lo de su región, su país y la UE.

1. **Mira qué falta.** Añade la ciudad y su universidad a `places.json`, colgando de su región o su país (y el país de `eu`, salvo que allí no rijan las normas de la UE), y ejecuta `pnpm facts:coverage`. El final de la lista dice qué investigar y en qué ámbito.
2. **Investiga** y escribe un archivo JSON por ámbito, fuera del repositorio. Copia la frase justa, en su idioma, y mira antes el `robots.txt` del sitio. Sin cita, a `sin_comprobar`.

   ```json
   {
     "ambito": "ciudad:bolonia",
     "datos": [
       {
         "id": "bolonia-habitacion",
         "tema": "coste",
         "pregunta": "room_rent",
         "texto": "Una habitación cuesta de 300 a 400 € al mes.",
         "valor": { "min": 300, "max": 400, "moneda": "EUR", "periodo": "mes" },
         "fecha": { "desde": null, "hasta": null, "curso": "2026-27" },
         "cita": "Rooms cost from 300 to 400 EUR",
         "idioma": "en",
         "url": "https://www.example.test/rooms",
         "titulo": "Rooms",
         "consultado": "2026-12-30",
         "vigencia": "2027-08-31",
         "para_quien": null
       }
     ],
     "sin_comprobar": [
       { "tema": "coste", "clave": "food", "pregunta": "Cuánto cuesta comer", "donde_se_miro": "example.test/living" }
     ]
   }
   ```

   - **Ámbitos:** `ue`, `pais:IT`, `region:emilia-romana`, `ciudad:bolonia`, `universidad:unibo.it`, `origen:ES` y `origen:uam.es`. Usa el más amplio en que sea cierto. Los de origen dicen siempre `para_quien`.
   - **Opcionales:** `semestre` (`S1` o `S2`), `sobre` (si hay varias cosas bajo una pregunta), `paises` (países de destino a los que se limita), `notas` y `pruebas` (varias fuentes para un dato).
   - **Pregunta en palabras tuyas:** pon la clave en `clave` y tu frase en `pregunta`. Si dos datos hablan de lo mismo, dales el mismo `sobre`: así se ve que se contradicen.
   - **Antigüedad:** `actualidad` es `vigente`, `sin fecha` o `desfasada`. Si falta, se deduce de `vigencia` y, ante la duda, queda «sin fecha». Lo que no es vigente nunca entra en un cálculo sin aviso.
   - **Contradicciones:** `contradice` con los id de los otros datos, aunque sean de otro ámbito. Se enseñan todos y nunca su media.
   - **Alquiler:** `gastos` es `incluidos` o `aparte`. Sin él, no consta.
   - **Reparto por meses nuestro:** `reparto` con el importe publicado (`min`, `max`, `periodo`), `entre` y `supuesto`.
   - **Dato de otra ciudad:** va en el ámbito de esa ciudad, con `sirve_a` y las ciudades que lo toman como referencia.
   - **Cuantía de una beca:** siempre con curso y `certeza` (`concedida`, `anunciada` u `orientativa`).
   - **El texto no dice más que la cita.** Si añade un plazo, una excepción o un consejo, busca la frase que lo prueba y súmala, uniendo trozos con `[…]`, o quítalo. Lo que sea aviso nuestro va en `notas`.
   - **Página que no deja leer a programas:** no da datos. El hueco lleva su dirección en `bloqueada`.
   - **Sitios no permitidos:** los de `FORBIDDEN_HOSTS` (`model.ts`) no se leen para sacar datos, por sus condiciones, su reserva o porque solo permiten uso no comercial. Se puede enlazar a ellos: el hueco va a `sin_comprobar` con el enlace en `bloqueada`.
   - **Listas de personas:** no cites ni enlaces una resolución, una lista de adjudicados o una clasificación, ni una página que lleve a ellas, aunque el dato esté en la propia página. Mira sus enlaces y cita las bases o la guía. La página de una convocatoria abierta también las publicará. Si no hay otra fuente, el dato va a `sin_comprobar`.
   - **BDNS:** solo bases y extractos, nunca resoluciones ni anexos. Una fila de un anexo es un dato personal aunque no lleve nombre. Lee el documento entero y añade su número a `REVIEWED_GRANT_DOCUMENTS`. Si la cuantía concedida solo está en una resolución, va a `sin_comprobar`, sin nombrar el documento en ningún sitio, tampoco en un commit o una PR.
   - **Conjunto abierto:** en lugar de la cita, `registro` con `conjunto`, `editor`, `version`, `url`, `descargado`, `vigencia`, `licencia`, `licencia_url`, `atribucion`, `cambios` si los hay, `fila` y `dato`. Si su licencia se hereda (CC BY-SA, ODbL), los datos van en un archivo aparte con esa licencia. Apunta la página donde consta la licencia: sin ella no entra.
   - **Estimación nuestra**, solo de comida, otros gastos y total de un país, nunca de alquiler ni transporte: `estimacion` con `metodo` y `ano`, y en `pruebas` los datos de partida.
3. **Ensaya:** `pnpm facts:import <archivos>`. Dice qué rechaza y por qué, sin guardar. Corrige en la fuente, no en `data`.
4. **Guarda** con `--write`, comprueba las citas con `pnpm facts:check --scope city:bolonia` y pasa `pnpm test facts`.
5. **Abre la PR** con los datos en un commit aparte y la lista de sitios nuevos. Fernán o Juan tienen que aprobarlos antes de publicar.

Cada verano, `pnpm facts:check --renew` pone fecha nueva a las citas que siguen igual. Las que han cambiado y las de un curso concreto hay que buscarlas otra vez.

### Base de datos y cuentas

- `DATABASE_URL` (en `.env`) conecta la web, el worker y los comandos `jobs:*` como `ea_app`. `DATABASE_ADMIN_URL` (en `.env.admin`) conecta al propietario `ea` para migraciones y comandos `admin:*`. Ambos destinos señalan a la misma base y usan contraseñas distintas. Conserva los dos archivos fuera de Git.
- Si ya tienes un volumen y un `.env` anterior, conserva la URL de propietario como `DATABASE_ADMIN_URL` en `.env.admin` y sustituye `DATABASE_URL` por la de `ea_app` de `.env.example`. Si personalizaste el destino local, aplica el mismo host, puerto y base en ambas URLs. Ejecuta `pnpm db:migrate` sobre el volumen existente antes de arrancar la aplicación.
- Cola de trabajos: `pnpm jobs:smoke` encola los trabajos de prueba (`system.ping` y `system.files_check`, que guarda y relee un archivo), `pnpm jobs:status -- --job <nombre> --id <id>` dice si ya se hizo y `pnpm jobs:value-indicators [-- --academic-year <AAAA-AA> --min-group-size 5 --enqueue]` calcula o encola el informe interno de indicadores (I2-13). El umbral es fijo. El comando confirma la ejecución sin imprimir el informe ni cifras de los grupos. Fuera de `pnpm dev`, el worker se ejecuta con `node apps/worker/dist/main.js` (tras `pnpm build`): hace lo pendiente y termina.
- `pnpm db:up` / `pnpm db:down`: arranca y para PostgreSQL (Docker). `pnpm db:migrate` aplica Drizzle y pg-boss, configura los permisos de `ea_app`, envía a PostgreSQL un verificador `SCRAM-SHA-256` calculado en Node y comprueba la conexión del rol. `pnpm db:generate` genera las migraciones a partir de los `schema.ts` de cada módulo.
- El rol de equipo nunca se pide desde la web: `pnpm admin:grant-team -- --email <correo>` y `pnpm admin:revoke-team -- --email <correo>`. Para reparar cuentas que quedaran sin membresía tras un alta interrumpida (S-08): `pnpm admin:repair-memberships`. Para limpiar a mano sesiones, tokens de verificación y cubetas de límite de intentos caducados (S-07): `pnpm admin:prune-identity`.

### Primer miembro del equipo

- Crea una cuenta normal en `/registro` y confirma el correo con el enlace (en desarrollo, `EMAIL_TRANSPORT=console` lo imprime en el log de la web).
- Dale el rol desde el servidor: `pnpm admin:grant-team -- --email <correo>`.
- Al entrar en `/equipo`, la web lleva a `/cuenta/seguridad` para activar la verificación en dos pasos, obligatoria para el equipo. Después ya se puede entrar.

Las variables de entorno están documentadas en `.env.example`. En producción solo se admite el transporte de correo `azure` (`console` y `file` se rechazan).


El entorno de pruebas, las copias de seguridad y las tareas de administración están en la [guía de operación](infra/README.md).
