# Operación y despliegue

[Volver al proyecto](../README.md) · [Desarrollo local](../CONTRIBUTING.md)

## Despliegue

Entorno de pruebas en Azure (suscripción Azure for Students a nombre de Fernán, región `spaincentral`, grupo de recursos `ea-pruebas`, que se crea a mano). La suscripción necesita registrados los proveedores de recursos que se usan, entre ellos `Microsoft.Storage`. Lo hace una vez un propietario de la suscripción, porque la identidad del despliegue solo tiene permisos sobre `ea-pruebas`. La suscripción está en el directorio de la URJC, que **no admite invitados externos**: no se pueden dar permisos a Juan (ni a nadie de fuera de la URJC), así que **los cambios de suscripción los hace Fernán**, como registrar proveedores, los permisos y las alertas. La alerta de Azure Service Health `ea-service-health-r09` (R-09) y el presupuesto mensual `ea-presupuesto-mensual` (S-09: 20 €/mes con alertas al 50 %, 80 % y 100 % de gasto real y 100 % previsto, más el panel de coste `ea-panel-coste`) avisan por correo a los dos. Todo se define en `infra/` (Bicep) y lo despliega `.github/workflows/deploy.yml`.

- **Imágenes:** `ghcr.io/erasmust/plataforma-web:<sha del commit>` (`apps/web/Dockerfile`) y `ghcr.io/erasmust/plataforma-worker:<sha del commit>` (`apps/worker/Dockerfile`). Los paquetes de GHCR deben ser públicos para que Azure pueda descargarlos (se ajusta una vez por paquete, en su configuración).
- **Web:** Azure Container Apps (0,25 vCPU, 0,5 GiB, de 0 a 2 réplicas; la primera petición tras un rato inactiva tarda unos segundos).
- **Proceso en segundo plano:** Azure Container Apps Job `ea-pruebas-worker` (0,25 vCPU, 0,5 GiB), en su propio entorno estándar `ea-pruebas-jobs-env`, porque el de la web es *express* y no admite Jobs (AR-11). Se ejecuta una vez al día (`cronExpression` en `infra/worker.parameters.json`, en UTC) y se puede lanzar a mano con `az containerapp job start --name ea-pruebas-worker --resource-group ea-pruebas`. Cada ejecución hace los trabajos pendientes y termina, así que no cuesta nada en reposo.
- **Archivos:** Azure Blob Storage (Standard LRS, `spaincentral`), contenedor privado `files`, sin acceso anónimo y con 7 días de borrado reversible. El worker lo usa con una cadena de conexión guardada como secreto del job. En local, `FILES_DRIVER=local` guarda en disco.
- **Base de datos:** PostgreSQL Flexible Server 17 (`Standard_B1ms`), base `erasmus`. En `pruebas` el cortafuegos admite conexiones desde Azure y desde los runners con aperturas temporales `/32` (AR-14).
- **Correo:** Azure Communication Services con dominio gestionado por Azure; la cadena de conexión no sale de Azure.
- **Registros:** Log Analytics, 30 días y tope de 1 GB al día.
- **Errores (S-11):** Sentry captura errores del servidor de Next.js y del worker. El evento lleva la clase de error permitida, el componente y las posiciones del código que se pueden conservar. Se descartan los mensajes libres, las peticiones, los datos de usuario, los breadcrumbs y los adjuntos. La captura funciona sin replay, trazas ni perfiles.

El despliegue automático se lanza cuando la CI termina en verde sobre `main`. Publica las imágenes, despliega `infra/platform.bicep`, aplica las migraciones y despliega `infra/web.bicep`. Tras comprobar las reglas del cortafuegos, verifica `/api/health` y que la web puede consultar PostgreSQL mediante un intento de acceso con una cuenta ficticia e inexistente. Si `DEPLOY_WORKER` vale `true`, un trabajo aparte despliega `infra/worker.bicep`, vuelve a comprobar las reglas, ejecuta el worker y comprueba que completó `system.ping` y `system.files_check`. También comprueba que el contenedor de archivos rechaza el listado anónimo. La URL y las comprobaciones quedan en el resumen de la ejecución.

### Cortafuegos de PostgreSQL (S-03)

- **Pruebas (AR-14).** Bicep declara `AllowAllAzureServicesAndResourcesWithinAzureIps` (`0.0.0.0`–`0.0.0.0`) y exige TLS. Antes de las pruebas de humo, `node infra/postgres-firewall.mjs check` comprueba la regla para Azure, borra las antiguas `ea-outbound-*` y espera la propagación si borró alguna. La comprobación falla si otra regla permite más de una IP. [Decisión AR-14](../docs/DECISIONES.md#cortafuegos-de-postgresql-en-pruebas-ar-14), [propagación del cortafuegos](https://learn.microsoft.com/en-us/azure/postgresql/security/security-firewall-rules).
- **Aperturas de runners.** `deploy` y `admin-team-role` comparten el grupo de concurrencia `deploy-pruebas` para usar el cortafuegos de forma exclusiva. Cada apertura borra las reglas de ambos flujos que quedaron huérfanas, identificadas por sus nombres generados, y al terminar se elimina la regla de la ejecución.
- **Red privada.** S-13 entrega PostgreSQL privado y entornos en red privada desde su creación. La red privada debe estar operativa antes de I2-12 y antes de incorporar datos de estudiantes reales en cualquier entorno. [Plan de seguridad y operación](../docs/PLAN.md#71-línea-s--seguridad-y-operación).

Comprobación diaria del worker (S-16): el flujo `worker-watch` corre cada día a las 05:30 UTC, y también a mano desde Actions. Comprueba que `ea-pruebas-jobs-env` sigue en modo `WorkloadProfiles` y que la última ejecución del worker es de las últimas 26 h y terminó bien. Si no, abre o comenta la issue «Aviso: el worker o su entorno de Azure no están bien», que llega a quien vigile el repositorio. Solo lee Azure.

### Copias de seguridad y prueba de restauración (S-10)

- **Política y objetivo (RPO ≤ 24 h):** PostgreSQL Flexible Server 17 conserva copias automáticas durante 7 días (`backupRetentionDays: 7` en `infra/platform.bicep`) con archivado continuo de WAL para restauración a un momento dado (*Point-in-Time Restore*, PITR). Blob Storage mantiene 7 días de borrado reversible (`deleteRetentionPolicy.days: 7`) para archivos inmutables.
- **Cómo lanzar la prueba de restauración:** pestaña Actions → flujo `backup-restore-drill` → «Run workflow» sobre `main`. Es siempre manual para no crear recursos de pago de forma desatendida. Admite dos modos:
  - `check-only` (sin coste): valida la retención de PostgreSQL (≥ 7 días), la frescura de la última copia diaria (≤ 30 h), una ventana PITR dentro del RPO de 24 h, el borrado reversible de Blob Storage (≥ 7 días) y la ausencia de servidores temporales huérfanos.
  - `restore-drill` (simulacro completo): ejecuta `infra/postgres-restore-drill.mjs` para restaurar un servidor temporal aislado (`ea-pruebas-pg-restore-<runId>-<attempt>`) a hace 15 minutos (o a un instante UTC concreto dentro de las últimas 24 h), activa `require_secure_transport=on`, abre una única regla `/32` solo en el servidor temporal, ejecuta `infra/verify-restored-db.mjs` sobre TLS (`sslmode=verify-full`) y borra siempre el servidor temporal al terminar en un paso `always()`.
- **Qué comprueba la verificación (sin datos personales):** presencia de los 10 esquemas de la aplicación, migraciones de Drizzle y `jobs.version`, disparadores de inmutabilidad y solo inserción activos (`audit_event_append_only`, `rule_append_only`, `course_edition_guard`, `course_edition_embedding_append_only`, `proposal_version_immutable`, `analysis_memory_guard`, `ai_run_append_only`, `ai_budget_reservation_append_only`, `ai_budget_settlement_append_only` y `ai_budget_reconciliation_append_only`), acceso del rol `ea_app` sin privilegios elevados y rechazo (`42501`) al intentar borrar de `audit.event`. El servidor vivo y su cortafuegos nunca se modifican.
- **Recuperación ante un incidente real:** Azure **no copia** en un servidor restaurado ni los parámetros personalizados (`require_secure_transport=on`) ni las reglas de cortafuegos ni la red privada (`S-13`). Tras restaurar, hay que volver a aplicar esos parámetros y el acceso de red, comprobar `ea_app` con `infra/verify-restored-db.mjs` y actualizar después la conexión de web y worker.

Configuración del entorno de GitHub `pruebas` (solo nombres):

- Variables: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` (identidad gestionada federada, con Contributor solo sobre `ea-pruebas`). Variable del repositorio `DEPLOY_WORKER` (`true` para desplegar el worker).
- Secretos: `PG_ADMIN_PASSWORD` (la contraseña existente de `eaadmin`, para infraestructura, migraciones y administración), `PG_APP_PASSWORD` (contraseña de `ea_app`, nueva e independiente de la anterior) y `BETTER_AUTH_SECRET` (al menos 32 caracteres, `openssl rand -base64 32`). `ADMIN_TARGET_EMAIL` se configura al usar `admin-team-role`.
- Secreto opcional: `SENTRY_DSN`. Para activarlo, crea el proyecto de Sentry en una organización con residencia de datos **UE (Fráncfort)** y plan gratuito **Developer**. Activa «Prevent Storing of IP Addresses» en la configuración de privacidad del proyecto y guarda el DSN con `gh secret set SENTRY_DSN --env pruebas`. El siguiente despliegue lo pasa a la web y al worker como secreto de ejecución. Si está vacío, ausente o tiene un formato inválido, la captura queda desactivada sin enviar tráfico ni registrar el valor. [Residencia de datos de Sentry](https://sentry.io/changelog/data-storage-location-in-germany-is-generally-available/), [ajustes de privacidad del proyecto](https://docs.sentry.io/api/projects/update-a-project/).

Antes de integrar S-02, guarda una contraseña aleatoria para `PG_APP_PASSWORD` en el entorno de GitHub `pruebas` con `gh secret set PG_APP_PASSWORD --env pruebas`. Si falta, el flujo `deploy` falla antes de modificar Azure y las revisiones en servicio siguen usando su configuración actual. Tras guardar el secreto, vuelve a lanzar `deploy` sobre `main`. El flujo construye `DATABASE_ADMIN_URL` para migrar y `DATABASE_URL` para aprovisionar y comprobar `ea_app`. Bicep configura solo `DATABASE_URL` en la web y el worker, y los smoke tests de la cola usan ese mismo rol. Para una rotación posterior de `PG_APP_PASSWORD`, actualiza el secreto y ejecuta el despliegue completo. La contraseña de PostgreSQL cambia al migrar, por lo que las revisiones previas pueden perder nuevas conexiones hasta que se actualicen.

Lanzamiento manual: pestaña Actions, flujo `deploy`, «Run workflow» sobre `main`.

Dar o quitar el rol de equipo en la nube: la persona se registra antes en la web y confirma su correo. Un propietario guarda su correo en el secreto `ADMIN_TARGET_EMAIL` del entorno `pruebas` (`gh secret set ADMIN_TARGET_EMAIL --env pruebas`) y lanza el flujo `admin-team-role` (Actions → «Run workflow», operación `grant` o `revoke`). El correo nunca aparece en el registro, que es público, y el flujo abre y cierra una regla temporal del cortafuegos para llegar a la base de datos.

## Primera guía UAM en pruebas (I1-14)

El equipo da de alta la universidad con su propia sesión y 2FA en `/equipo/instituciones`. Copia el UUID desde su enlace en `/catalogo`. Comprueba en SIGMA el plan, el curso y la asignatura, así como las condiciones de FU-02. Conserva la `guideUrl` exacta que devuelve el descubrimiento para esa asignatura en español. La ficha de alta y el estado de la primera muestra están en [#24](https://github.com/erasmust/plataforma/issues/24). [Condiciones de las fuentes](../docs/DECISIONES.md#fuentes)

En una ventana coordinada, el operador ejecuta este bloque desde la raíz de la revisión desplegada, con Node 24, las dependencias instaladas y acceso autorizado a PostgreSQL de **pruebas**. La sesión debe tener ya configurada `DATABASE_URL` con el rol de aplicación `ea_app`. El comando usa la cola de ese entorno. La imagen del worker solo contiene su ejecutable compilado.

```bash
read -r -p 'UUID de la UAM en este entorno: ' INSTITUTION_ID
read -r -p 'guideUrl de la guía seleccionada: ' GUIDE_URL
export INSTITUTION_ID GUIDE_URL
pnpm --filter @ea/worker exec node --import tsx --input-type=module <<'JS'
import assert, { AssertionError } from "node:assert/strict";
import { closeDb } from "@ea/db";
import { listInstitutionsByIds } from "@ea/institutions";
import { closeJobs, enqueue } from "@ea/jobs";
import {
  buildUamGuideUrl, listSourceSummaries, parseUamGuideUrl, registerSource,
  sourceFetchJob, UAM_CONNECTOR_ID, UAM_LEGAL_NOTICE_URL, UAM_MIN_INTERVAL_SECONDS,
} from "@ea/sources";

try {
  const { DATABASE_URL, INSTITUTION_ID, GUIDE_URL } = process.env;
  assert(DATABASE_URL && new URL(DATABASE_URL).username === "ea_app", "Se necesita la conexión de ea_app.");
  assert(INSTITUTION_ID, "Falta el UUID de la institución.");
  const [issuer] = await listInstitutionsByIds([INSTITUTION_ID]);
  const domain = url => new URL(url).hostname.replace(/^www\./, "");
  assert(issuer && domain(issuer.website) === domain(UAM_LEGAL_NOTICE_URL),
    "Comprueba el UUID y la web oficial de la UAM en el registro de este entorno.");
  const guide = parseUamGuideUrl(GUIDE_URL);
  assert(guide?.formFields.idiomaPais === "es.ES" && buildUamGuideUrl({ formFields: guide.formFields }) === GUIDE_URL,
    "Usa la URL canónica del descubrimiento de FU-02 en español.");

  let source;
  let previous;
  try {
    source = await registerSource({
      institutionId: INSTITUTION_ID, url: GUIDE_URL, kind: "html", connector: UAM_CONNECTOR_ID,
      minIntervalSeconds: UAM_MIN_INTERVAL_SECONDS, legalNoticeUrl: UAM_LEGAL_NOTICE_URL,
    });
  } catch (error) {
    if (error.cause?.code !== "23505") throw error;
    previous = (await listSourceSummaries()).find(row => row.source.url === GUIDE_URL);
    source = previous?.source;
  }
  assert(source?.institutionId === INSTITUTION_ID && source.kind === "html" && source.connector === UAM_CONNECTOR_ID,
    "El registro existente no corresponde a esta institución y conector.");
  assert(source.status === "active" && source.tdmReservation !== "reserved" && source.robotsStatus !== "disallowed"
    && source.minIntervalSeconds >= UAM_MIN_INTERVAL_SECONDS && source.legalNoticeUrl === UAM_LEGAL_NOTICE_URL,
    "Revisa las condiciones de la fuente en /equipo/fuentes.");
  if (previous?.lastAttempt?.attemptedAt || previous?.captureCount) {
    console.log({ sourceId: source.id, outcome: "already_attempted" });
  } else {
    const result = await enqueue(sourceFetchJob, { sourceId: source.id });
    console.log({ sourceId: source.id, ...result });
  }
} catch (error) {
  console.error(error instanceof AssertionError ? error.message : error.name);
  process.exitCode = 1;
} finally {
  await closeJobs();
  await closeDb();
}
JS
```

La URL es única en el registro. Si el proceso se interrumpe tras crearla, repetir el bloque recupera la misma fuente. `enqueued: true` devuelve el `jobId`. `duplicate` indica que la cola ya tiene un trabajo pendiente, activo o en reintento para ese `sourceId`. `already_attempted` indica que ya hay un intento o una captura y corresponde revisar su resultado en `/equipo/fuentes`.

### Comprobar la captura y publicar la edición

Anota el SHA realmente desplegado en pruebas. La corrección de la muestra SIGMA 20054 se sigue en [la PR #202](https://github.com/erasmust/plataforma/pull/202). Registra en [#19](https://github.com/erasmust/plataforma/issues/19) el resultado de la extracción real en esa revisión.

1. Guarda el `sourceId` y el `jobId` de la primera ejecución. El worker procesa la cola en su ejecución programada. Si el equipo acuerda adelantarla, el operador puede usar el lanzamiento manual descrito en [Despliegue](#despliegue). El worker procesará también los demás trabajos pendientes.
2. Desde el mismo checkout y la misma conexión de aplicación, el operador puede consultar el `jobId` de captura con este bloque de lectura.

   ```bash
   read -r -p 'jobId de sources.fetch: ' FETCH_JOB_ID
   export FETCH_JOB_ID
   pnpm --filter @ea/worker exec node --import tsx --input-type=module -e '
   import { closeJobs, getJobInfo } from "@ea/jobs";
   import { sourceFetchJob } from "@ea/sources";
   try {
     const job = await getJobInfo(sourceFetchJob, process.env.FETCH_JOB_ID);
     console.log(job?.status ?? "not_found");
   } finally {
     await closeJobs();
   }'
   ```

3. En `/equipo/fuentes`, comprueba el resultado del último intento. Un trabajo puede terminar con `done` aunque la guía devuelva 404. Una descarga nueva y utilizable encola `sources.extract` para su `captureId`. Verifica en `/equipo/revision` que hay extracción, que las citas corresponden a los campos y que se han eliminado los datos personales.
4. El equipo con 2FA contrasta los campos con el original, comprueba el curso, el periodo y la asociación a la versión vigente del plan, y toma la decisión de publicación o rechazo en `/equipo/revision`. Para la edición publicada, abre la titulación en `/catalogo` como visitante y verifica la fecha de captura y el enlace oficial.

## Lote completo de guías UAM EPS 350 · plan 771 (I1-09, FU-02)

FU-02 usa el perfil `1.7.0`, que lee también los títulos de nivel inferior que el docente pega dentro del temario o de los resultados y da a cada parte su cita. Esas guías pasan siempre a revisión (`pasted_headings`), y la lectura se detiene donde se hayan retirado datos personales o un título parezca un nombre u otro apartado. Si una línea suelta nombra a un docente, el texto siguiente que pueda ser parte del nombre se retira. La guía pasa a revisión (`ambiguous_name_boundary`) salvo que siga un tema numerado u otro apartado. Usa el normalizador `uam-sigma-html-norm@1.4.3`. El lote puede reanudar capturas retenidas con las versiones `1.3.0`, `1.4.0`, `1.4.1` y `1.4.2`. Mantiene intactos los bytes de la captura y la huella de archivo. Entre 5 y 8 MiB brutos puede omitir los datos Base64 de imágenes JPEG o PNG en atributos `src` antes de analizar el HTML. Siguen vigentes los topes de 5 MiB tras ese paso y 128 niveles. En la pestaña en español se da prioridad al encabezado con código de asignatura frente a los encabezados de temas y se retiran los campos de nombres, incluidas las columnas y los valores partidos. Comprueba el código, el título y el localizador en el HTML original. Las rutas de las citas se calculan antes de retirar datos personales. Si falta un selector fiable, conserva el texto y sus posiciones para el cotejo y revisa la alerta `unlocatable_evidence` antes de usar esa cita. Una huella de reserva `raw-bytes@1` exige comprobar la incidencia por separado.

Para el idioma, contrasta cada cita con el rótulo, el valor y las condiciones del apartado 1.7 del panel español. Si falta, comprueba los datos de identificación. Distingue la docencia del idioma de los materiales o de la memoria. Revisa las condiciones por grupo, los valores incompatibles entre sí y los rótulos que queden sin valor al retirar contactos. La huella normalizada incluye la interpretación de las declaraciones. Al reextraer un original retenido, conserva su huella histórica y contrasta por separado la nueva extracción, sus citas y la cola de revisión.

El comando `pnpm sources:uam-batch` (también compilado en la imagen del worker como `node dist/uam-pilot-batch.js`) descubre, registra canónicamente, captura, extrae y verifica por código individual todas las guías de un centro, plan y curso académico de UAM SIGMA en español (`es.ES`), aplicando las condiciones de `FU-02`:

- Solo acepta entradas académicas acotadas (`--academic-year`, `--centre`, `--plan`, `--expected-count`, `--institution-id` opcional), nunca URLs ni hosts externos arbitrarios.
- Exige el rol de aplicación `ea_app` (y `sslmode=verify-full` fuera de `localhost`), nunca modifica catálogo ni planes y nunca aprueba, publica ni rechaza automáticamente.
- Respeta `robots.txt`, reservas TDM y el ritmo global de una petición cada `5 s` hacia `secretaria-virtual.uam.es` entre el listado y todas las guías (también entre ejecuciones consecutivas).
- Es idempotente y reanudable: si se interrumpe tras descargar una guía sin extraerla, encola únicamente `sources.extract` (0 peticiones HTTP a la UAM); si una guía ya está capturada y extraída con la versión vigente o ya fue revisada, no la vuelve a descargar.

### Reconciliación declarativa en `ea-pruebas-worker` (`SOURCE_SYNC_TARGETS`)

El parámetro opcional `sourceSyncTargetsJson` de `infra/worker.bicep` (configurado en `infra/worker.parameters.json`, fuera de la lógica de negocio y sin secretos) declara los lotes académicos públicos que `ea-pruebas-worker` reconcilia en cada ejecución normal (`node dist/main.js`, diaria a las `03:00 UTC` o lanzada con `az containerapp job start --name ea-pruebas-worker --resource-group ea-pruebas`):

- En `pruebas` coexisten los tres objetivos aprobados en `SOURCE_SYNC_TARGETS`, aislados entre sí (un fallo transitorio en un servidor nunca bloquea al resto):
  - **UAM guías (`uam-sigma-html`, `FU-02`):** centro `350`, plan `771`, curso `2026-27`, `expectedCount: 40`, `maxNewFetchesPerRun: 40`, `retryFailed: true`, `retryUnavailable: false` (~4–6 min en frío a `5 s`).
  - **URJC guías (`urjc-guias-pdf`, `FU-01`):** plan `2034` (Grado en Ingeniería del Software, Móstoles), curso `2026-27`, `expectedCount: 40`, `maxNewFetchesPerRun: 15`, `retryFailed: true`, `retryUnavailable: false`. Cada PDF requiere arranque de sesión + `POST pdfGuia.jsp` a `10 s` (~20–24 s/guía), así que `15` guías tardan ~6 min (completando las 40 en 3 ejecuciones idempotentes).
  - **UAM EPS oferta (`uam-eps-offer-xlsx`, `FU-11`, I3-02):** curso `2027-28`, hoja `GCID`, `expectedRowCount: 16`, `retryFailed: true`, `retryUnavailable: false`, `revalidateConditional: true`. Descubre el XLSX vigente desde la portada española (`https://www.uam.es/eps/internacional/salientes-erasmus`), aplica `5 s` sobre `www.uam.es`, revalida con `Last-Modified` / HTTP `304 Not Modified` y huella AR-13 (`uam-eps-offer-xlsx-norm@1.1.0`), extrae sin metadatos ni PII y verifica las 16 filas de `GCID` para curación humana (~10 s por ejecución; el conjunto de los tres objetivos en frío tarda ~10–11 min, con margen amplio frente a `replicaTimeout: 1800 s`).
- Antes de drenar la cola, descubre los recursos válidos (`es.ES` en UAM; `Finalizada` deduplicadas en URJC; XLSX `2027-28` en la portada EPS para `FU-11`), registra los ausentes y encola solo los pendientes (o solo `sources.extract` si una captura quedó sin extracción). Comparte el `HostRateLimiter` (`5 s` en `secretaria-virtual.uam.es` y `www.uam.es`, `10 s` en `servicios.urjc.es` incluido el arranque de sesión) y la caché de `robots.txt` con `sources.fetch`, y usa el Blob privado ya configurado (`FILES_DRIVER=azure`).
- Al terminar `drain()`, verifica cada objetivo contra `listReviewQueue()` (la misma consulta de `/equipo/revision`) y registra en Log Analytics (`ea-pruebas-logs`) los resúmenes `sources.uam_batch.verified`, `sources.urjc_batch.verified` y `sources.uam_offer.verified` junto con el detalle por código (`sources.uam_batch.guide`, `sources.urjc_batch.guide`, `sources.uam_offer.row`) sin docentes, sin cookies de sesión, sin originales y sin secretos. Nunca crea convenios ni ofertas ni toma decisiones humanas de revisión o publicación.
- Con `recheckAfterDays` (7–365, `30` en `pruebas`), cada ejecución vuelve a pedir las guías ya leídas cuya última visita supera ese plazo, empezando por la más antigua. Como máximo son 5 por objetivo y nunca más de lo que dejan las guías nuevas en `maxNewFetchesPerRun`. Si el texto normalizado no cambia, solo se anota la visita. Si cambia, se guarda otra captura, que entra en `/equipo/revision`. El registro `sync_planned` cuenta estas visitas en `rechecked`. Sin el parámetro no se repite ninguna.
  - Si la última lectura es de una versión anterior del conector, se vuelve a leer su original con la actual para saber si la guía ha cambiado. Si el original ya se borró, no se puede saber y la captura nueva va a revisión.
  - En la UAM, una respuesta de la que no se lee ningún texto de la guía, como un aviso de mantenimiento, se anota como `GUIDE_TEXT_MISSING` y no sustituye a la lectura anterior. Una lectura parcial que no se puede comparar queda como `GUIDE_TEXT_INDETERMINATE`.
  - Si la visita falla, se conserva la lectura anterior y se repite cuando vuelve a pasar el plazo. Si el original ya se borró y el fallo es transitorio, se reintenta en la siguiente ejecución. El resumen `verified` cuenta en `lastVisitFailed` las guías ya leídas cuya última visita acabó en `failed`, también si fue en una ejecución anterior. El detalle por guía da el resultado y el código de cualquier visita. Si la cifra crece mucho, el portal puede haber cambiado.
- Si una guía que aún no se ha leído falla por error transitorio (`5xx`/red), la siguiente ejecución del worker reintenta solo esa guía sin redescargar las ya capturadas y extraídas. Si alguna devuelve `404` o queda bloqueada por `robots.txt`/TDM, no se reintenta en bucle.

### Destinos preparados sin activar (`SOURCE_SYNC_TARGETS`, FU-05 y FU-07)

El worker admite también destinos como objetivos. Hoy **ninguno está activo**: `infra/worker.parameters.json` sigue con los tres objetivos de arriba. Activar uno exige la decisión explícita de Fernán o Juan.

Un objetivo de destino declara el conector, el curso y una lista cerrada de asignaturas. En `courses`, cada código lleva la edición que publica el portal: el semestre en Bergen (`2026H` o `2027V`) y el identificador del documento en AGH. No se consulta ningún índice. El worker rechaza direcciones, claves desconocidas, ediciones de otro curso y códigos repetidos, aunque cambien las mayúsculas.

Se comporta como los demás objetivos: registra lo que falta, reanuda, respeta `recheckAfterDays` y el tope por ejecución, y deja todo en `/equipo/revision` sin publicar nada. El tope es por servidor: si varias entradas usan el mismo conector, la suma no puede superarlo. Las descargas que quedaron en cola la noche anterior también cuentan.

| Destino | Ritmo | Guías | Tope por ejecución | Noches | Tiempo por noche |
| --- | --- | --- | --- | --- | --- |
| Bergen (`FU-05`) | 10 s | 40 | 10 | 4 | ~2 min |
| AGH (`FU-07`) | 5 s | 59 | 15 | 4 | ~1,5 min |

**Tiempo.** Los destinos empiezan cuando UAM, URJC y la oferta han terminado. Tienen 5 min por ejecución y no empiezan ninguna guía después del minuto 20. Cada guía siguiente es del servidor que menos tiempo ha usado: si Bergen no contesta, AGH termina su tanda esa misma noche, y al revés. Al llegar al límite termina la guía en curso, el resto queda en cola para la noche siguiente y salen los resúmenes de todos los objetivos. El límite vale para lo que haya en cola, aunque se haya retirado el objetivo o la lista no se pueda leer.

Las 4 noches suponen que los dos servidores responden. Cada guía que falla o queda en cola las alarga.

| Ejecución (estimación) | Objetivos actuales | Destinos | Total | Despliegue (600 s) | Worker (1.800 s) |
| --- | --- | --- | --- | --- | --- |
| UAM y URJC ya leídas, con relecturas | ~200 s | ~220 s | ~420 s | Cabe | Cabe |
| Lo mismo y los destinos no contestan | ~200 s | ~320–370 s simulados | ~520–570 s, o más | **No asegurado** | Cabe |
| UAM y URJC en frío | ~660 s | ~220 s | ~880 s | **No cabe**, tampoco sin destinos | Cabe |

No hay un máximo exacto para los destinos: son 5 min más lo que tarde la guía en curso, que con reintentos, esperas de `Retry-After` y redirecciones puede ser de varios minutos. Los ~200 s son un cálculo (los listados y hasta 5 relecturas por universidad al ritmo de cada servidor), no una medida. `deploy.yml` espera unos 600 s a que acabe el worker. Si un destino no contesta justo durante un despliegue, ese paso puede fallar por tiempo aunque el worker termine bien. Comprueba entonces la ejecución antes de repetirlo.

**Antes de activar:**

1. Confirma que hay una sola institución en el entorno con la web del destino (`uib.no`, `agh.edu.pl`). El dominio debe ser exacto. Si hay varias, añade `institutionId`. Si falta, el objetivo falla con `sources.destination_batch.sync_failed` y los demás continúan.
2. **AGH necesita una decisión añadida.** Estas 59 guías son del catálogo en inglés para intercambio (`UBPO`, «AGH University Database of Electives»). La condición aprobada en FU-07 cita la facultad `63`, que es otra unidad.
3. **Pendiente en los lectores de Bergen y AGH.** En una relectura, un aviso de mantenimiento con HTTP 200 se guarda como captura nueva y ocupa el lugar de la última lectura buena. El lector de la UAM lo evita con `keepsLastReading`: anota `GUIDE_TEXT_MISSING` y conserva la lectura. Hace falta lo mismo en estos dos. Hasta entonces, el JSON de abajo va sin `recheckAfterDays`: cada guía se lee una vez y no se detectan sus cambios. Después, añade `"recheckAfterDays": 30`.

   Si el aviso llega en la **primera** lectura, la guía queda en `extraction_invalid` y no se vuelve a pedir sola: `retryFailed` no la cubre, porque la descarga fue correcta. Para repetirla, cuando hayan pasado 7 días desde esa lectura:
   1. Busca los códigos con `extraction_invalid` en `sources.destination_batch.guide` y comprueba en `/equipo/revision` que la captura es un aviso.
   2. En el objetivo de ese destino, deja en `courses` solo esos códigos y añade `"recheckAfterDays": 7`, el mínimo admitido. Se repiten hasta 5 por ejecución.
   3. Cuando salgan bien, recupera la lista completa y quita `recheckAfterDays`. La captura del aviso se conserva y la nueva espera revisión.
4. Añade los objetos elegidos al final de la lista de `sourceSyncTargetsJson.value`, que es una cadena JSON, y actualiza la prueba que fija su contenido en `apps/worker/src/uam-pilot-batch.test.ts`. Un error en cualquier objetivo anula la lista completa (`sources.sync_targets.parse_failed`).

<!-- destination-targets: apps/worker/src/destination-sync.test.ts reads this block -->
```json
[
  {
    "connector": "bergen-uib-html",
    "academicYear": "2026-27",
    "maxNewFetchesPerRun": 10,
    "retryFailed": true,
    "retryUnavailable": false,
    "courses": {
      "AIKI100": "2026H", "AIKI110": "2027V", "AIKI200": "2027V", "AIKI210": "2026H",
      "INF100": "2027V", "INF100-KI": "2027V", "INF101": "2027V", "INF102": "2026H",
      "INF105": "2026H", "INF112": "2027V", "INF113": "2026H", "INF115": "2027V",
      "INF122": "2026H", "INF140": "2026H", "INF141": "2027V", "INF142": "2027V",
      "INF143A": "2027V", "INF161": "2026H", "INF170": "2026H", "INF207": "2027V",
      "INF210": "2027V", "INF214": "2026H", "INF218": "2027V", "INF219": "2027V",
      "INF220": "2026H", "INF221": "2027V", "INF222": "2027V", "INF223": "2027V",
      "INF224": "2027V", "INF225": "2026H", "INF226": "2026H", "INF227": "2027V",
      "INF234": "2026H", "INF235": "2026H", "INF236": "2027V", "INF237": "2027V",
      "INF240A": "2026H", "INF241": "2027V", "INF242": "2026H", "INF243": "2027V"
    }
  },
  {
    "connector": "agh-sylabus-html",
    "academicYear": "2026-27",
    "maxNewFetchesPerRun": 15,
    "retryFailed": true,
    "retryUnavailable": false,
    "courses": {
      "UBPOJOS.A100000.03170.26": "4d1d3af5-31eb-45b5-9b3e-a979bdb8bd2c",
      "UBPOJOS.A100000.03175.26": "2805bb68-defd-4ef4-bd48-3970f2a2c721",
      "UBPOJOS.A100000.03177.26": "278d24fb-1ccf-4ef4-a50c-af030c1516fb",
      "UBPOJOS.A100000.04256.26": "1447bcd5-032a-4a49-90f4-6a0c53849557",
      "UBPOJOS.A100000.04789.26": "ba918946-0d8e-4457-b208-ebfa6302ba8c",
      "UBPOJOS.A100000.04819.26": "0d12783c-dc2d-46d0-aaf4-424241b47112",
      "UBPOJOS.A100000.04869.26": "e8efa4de-aa5e-496e-8910-3896147feb31",
      "UBPOJOS.A100000.05813.26": "4c3c0095-4e8a-4875-8708-835886879f2b",
      "UBPOJOS.A100000.05910.26": "c7e33e4a-9c1b-4bc0-81f3-2805331a3729",
      "UBPOJOS.A100000.06500.26": "34ff0f58-e1c1-4063-831f-ed20c8a6fa00",
      "UBPOJOS.A100000.06833.26": "c2244141-3c3c-46ee-928f-d6b80836a12c",
      "UBPOJOS.A100000.07163.26": "5cb2abbc-2c1b-46d1-886d-de01d6338edc",
      "UBPOJOS.A100000.08968.26": "d8b53b06-52d5-4160-b949-ee03bec7b106",
      "UBPOJOS.A100000.12643.26": "736c5d18-ebe2-456d-9323-fde1d73d7cd7",
      "UBPOJOS.A100000.13970.26": "b8eb8be9-7009-4d24-a5d5-1fd6bea57d2b",
      "UBPOJOS.A100000.14698.26": "fe1b25f0-ae44-48e3-9831-8b6349b0171b",
      "UBPOJOS.A100000.16504.26": "4a8c71ec-b526-471a-9a8b-c5da593e2d21",
      "UBPOJOS.A100000.17126.26": "e8341caa-1fe0-4a69-a9da-17fdf017f0e0",
      "UBPOJOS.A100000.17133.26": "0ca5c234-9bfe-4d64-a19c-8f14b3079767",
      "UBPOJOS.A100000.18719.26": "990de10a-b9b7-4a4a-b230-a91b5ea5a1f2",
      "UBPOJOS.A100000.18724.26": "678f1686-e6a2-4748-9dd4-14c135e6517a",
      "UBPOJOS.A100000.19080.26": "ea618f8b-6806-47cd-9942-b0953a1a0587",
      "UBPOJOS.A100000.19086.26": "0573e95f-dad8-4e47-aa51-c22cf5c9dbb2",
      "UBPOJOS.A100000.19843.26": "bdfe697c-58c5-4448-acf2-d41ec42968bd",
      "UBPOJOS.A200000.03175.26": "97fd93a6-8cc3-44f1-83f5-a1c6118652a0",
      "UBPOJOS.A200000.04261.26": "c81fbb93-930f-4203-9052-d74cb05f8d8b",
      "UBPOJOS.A200000.04281.26": "734d3423-3c40-4f6d-a57a-a81e231df62f",
      "UBPOJOS.A200000.04820.26": "1f2da804-ccd3-487d-a9c1-d7630867c092",
      "UBPOJOS.A200000.05079.26": "92e164f4-98c9-4146-9ae3-a2fd561f82fa",
      "UBPOJOS.A200000.05088.26": "0e4ac252-7263-48d2-9ddb-459f1b11f40d",
      "UBPOJOS.A200000.06511.26": "be783af8-0ee5-4311-9b5b-f61ccb253914",
      "UBPOJOS.A200000.06571.26": "6856f89b-6c8b-4187-a840-d554b22c4555",
      "UBPOJOS.A200000.07042.26": "d9c143aa-8fcd-4ae8-9864-b7d1df049a0e",
      "UBPOJOS.A200000.07196.26": "a64b2fc9-5aa1-4c13-a8c8-0d7cd90eac6a",
      "UBPOJOS.A200000.08866.26": "808e0738-4c59-4f8c-9fb7-967f8673e164",
      "UBPOJOS.A200000.13372.26": "e2668b69-8068-4b8d-bf16-f7f2236fe600",
      "UBPOJOS.A200000.13905.26": "6990081c-d79d-453f-a34d-c5ddf1a09613",
      "UBPOJOS.A200000.15057.26": "20bc5205-9f08-4fe6-9670-ce7d6b929e09",
      "UBPOJOS.A200000.15971.26": "b3d1601e-858c-4b54-a8c4-c94d933e901c",
      "UBPOJOS.A200000.15973.26": "1cf71652-b6df-49d5-b644-cdcf130d5a79",
      "UBPOJOS.A200000.17119.26": "d8a9dade-62ed-483e-a508-aada6abbb9ae",
      "UBPOJOS.A200000.17130.26": "817ae326-7805-4d2b-a871-09261d526096",
      "UBPOJOS.A200000.17131.26": "851090c1-74f3-4f19-9a41-3f2d447fa2f8",
      "UBPOJOS.A200000.18723.26": "ddd9b340-6dd7-442e-bcbc-e6302a8b2d34",
      "UBPOJOS.A200000.18726.26": "24645012-99a4-42bd-9e6b-52408c0c54a7",
      "UBPOJOS.A200000.19083.26": "9ef9470d-a8b2-41ea-8e82-1bcab9a93284",
      "UBPOJOS.A200000.19084.26": "45104684-0fd0-4f70-aa04-b0f00e8df56f",
      "UBPOJOS.A200000.19085.26": "45c7a09a-7d19-413a-ab25-96111690b05e",
      "UBPOJOS.A200000.19845.26": "c5c159b7-a00c-4762-ab16-eb3d56c9d39b",
      "UBPOJOS.A200000.20185.26": "7805b708-77d0-41bc-a10a-1b5ccd41d3c0",
      "UBPOJOS.A200040.05817.26": "1a8216eb-97c3-4c97-ae43-3a11f10f709f",
      "UBPOJOS.A300000.04272.26": "c1d212de-329b-421a-8caf-0dcf17e4bd67",
      "UBPOJOS.A300000.04288.26": "b9029168-fb57-486d-af87-3cf8c9f4d1c6",
      "UBPOJOS.A300000.04406.26": "81941e02-0249-4a84-a182-9ee51f25d638",
      "UBPOJOS.A300000.05093.26": "6d37c5e2-9c06-4c8a-9e28-781733411fb0",
      "UBPOJOS.A300000.12714.26": "26a51d8c-4d03-49dc-9499-e31e14b8811f",
      "UBPOJOS.A300000.15589.26": "2c376edd-a457-4cdb-a925-eb1aa221f45a",
      "UBPOJOS.A300000.17118.26": "a61fdb8f-f49a-432b-bf9c-9206fc91a2f5",
      "UBPOJOS.A300000.17120.26": "1d9ba182-fe42-46d6-9dea-3f92aeaff0c2"
    }
  }
]
```

**Después de cada ejecución, en Log Analytics:**

- `sources.destination_batch.sync_planned`: la primera noche, `enqueuedFetch` es 10 en Bergen y 15 en AGH, y `deferredByLimit` es 30 y 44. La cuarta, `deferredByLimit` es 0.
- `sources.destination_batch.verified`: tras la cuarta noche, `captured` es 40 y 59, `totalPiiLeaks` es 0 e `inReviewQueue` coincide con las capturas sin decidir. `extractionInvalid` y `absent` deberían ser 0. El detalle por código está en `sources.destination_batch.guide`.
- `queues drained`: `destinationsCut` es `false`, o no aparece si no había destinos en cola. Si es `true`, se llegó al límite de tiempo con guías pendientes y `duplicateFetch` contará la noche siguiente lo que quedó en cola.
- `worker finished` antes de 1.800 s. En `/equipo/revision`, coteja una muestra con el original antes de publicar.

Para desactivar un destino, quita su objeto. Las descargas que quedaran en cola se terminan en las ejecuciones siguientes, con el mismo límite de tiempo. Las capturas y sus revisiones se conservan.

### Ejecución manual puntual en `ea-pruebas-worker` (sin abrir el cortafuegos)

La imagen desplegada `ghcr.io/erasmust/plataforma-worker:<sha>` incluye `dist/uam-pilot-batch.js` y ya recibe por secreto `DATABASE_URL` (`ea_app`), `FILES_DRIVER=azure` y `AZURE_STORAGE_CONNECTION_STRING` (contenedor privado `files`). Una persona autorizada sobre el grupo de recursos `ea-pruebas` puede lanzar una ejecución del lote reutilizando exactamente esa identidad y la duración configurada (`replicaTimeout: 1800 s`, frente a ~4–6 min para 40 guías a 5 s):

```bash
# 1. Leer la imagen desplegada actual y lanzar el lote completo (descubrimiento + captura + extracción + verificación)
IMAGE=$(az containerapp job show --name ea-pruebas-worker --resource-group ea-pruebas --query properties.template.containers[0].image --output tsv)
az containerapp job start \
  --name ea-pruebas-worker \
  --resource-group ea-pruebas \
  --image "$IMAGE" \
  --command node \
  --args dist/uam-pilot-batch.js run --academic-year 2026-27 --centre 350 --plan 771 --expected-count 40 --format markdown
```

*(Nota: al usar sobrescritura de plantilla en Azure Container Apps Jobs, conservar las variables y `secretRef` existentes del job — `NODE_ENV`, `DATABASE_URL`, `FILES_DRIVER`, `FILES_CONTAINER`, `AZURE_STORAGE_CONNECTION_STRING` — o pasar `--yaml` derivado de la definición actual del job sin imprimir ningún secreto.)*

### Ejecución en dos pasos desde sesión autorizada con `ea_app`

1. **Comprobación previa (solo lectura):**
   ```bash
   pnpm sources:uam-batch preflight --academic-year 2026-27 --centre 350 --plan 771 --expected-count 40
   ```
2. **Descubrimiento, registro canónico y encolado idempotente (guarda manifiesto sin secretos ni docentes):**
   ```bash
   MANIFEST="/tmp/uam-771-$(date -u +%Y%m%dT%H%M%SZ).json"
   pnpm sources:uam-batch enqueue --academic-year 2026-27 --centre 350 --plan 771 --expected-count 40 --manifest "$MANIFEST"
   ```
   - Para recuperar fallos transitorios (`failed`/`retryable_error`) sin redescargar lo ya capturado: añadir `--retry-failed` (y `--retry-unavailable` solo si además se desea reintentar un `404`/`410`). Nunca reintenta fuentes `reserved` o `robots_disallowed`.
   - Para comprobar cambios explícitamente en todas las guías sin duplicar capturas si el texto normalizado AR-13 no cambió: añadir `--refresh`.
3. **Drenado en el worker desplegado (`pruebas`):** ejecutar `az containerapp job start --name ea-pruebas-worker --resource-group ea-pruebas` (o esperar la ejecución programada).
4. **Verificación real contra `/equipo/revision` (`listReviewQueue`):**
   ```bash
   pnpm sources:uam-batch verify --academic-year 2026-27 --centre 350 --plan 771 --expected-count 40 --manifest "$MANIFEST" --offline --format markdown
   ```
   - **Manifiestos de ambos pilotos.** Usar los mismos parámetros de curso, centro cuando corresponda y plan con los que se obtuvo el lote. Si se rechaza el archivo, comprobar que el listado y los pares de código y URL coincidan entre encolado y verificación. Un identificador por sí solo no acredita el trabajo de una guía. Si falta esa prueba se omite su estado, aunque la guía se pueda consultar por su URL.
   - El manifiesto diferencia por código individual cinco estados: `ready_for_review` (lista), `in_review` (en revisión por calidad o nota), `reviewed` (captura con decisión final sin extracción posterior), `extraction_invalid` (extracción faltante, desactualizada, posterior a la decisión de su captura, código mezclado o fuga PII) y `absent` (no registrada, pendiente, fallida, 404 o bloqueada por política).
   - Código de salida `0`: todas las guías esperadas están en `/equipo/revision` sin duplicados ni fugas PII y sin decisión humana previa. Código `2`: quedan códigos pendientes, ausentes o inválidos (detallados en `blockingReasons`).
5. **Revisión humana:** con cuenta de equipo y 2FA, abrir `/equipo/revision` (o cada enlace `/equipo/revision?captura=<captureId>#selected-capture` del manifiesto), contrastar campos, citas y ausencia de PII frente al original y decidir publicación o rechazo cuando proceda.

## Lote completo de guías URJC plan 2034 (I1-09, FU-01)

El comando `pnpm sources:urjc-batch` (compilado en la imagen del worker como `node dist/urjc-pilot-batch.js`, compartiendo el motor común de lotes con UAM) descubre las guías `Finalizada` del plan `2034` (Grado en Ingeniería del Software en Móstoles, curso `2026-27`), deduplica códigos, las registra canónicamente sobre `servicios.urjc.es`, las captura y extrae en PDF, y verifica identidad, captura, extracción, evidencia limpia (`IX.-Profesorado` y pie de firma eliminados) y estado por código frente a `listReviewQueue()` aplicando las condiciones de `FU-01`:

- Solo acepta parámetros académicos acotados (`--academic-year` `AAAA-AA`, `--plan`, `--expected-count`, `--max-new-fetches`, `--institution-id` opcional), nunca URLs ni hosts arbitrarios (ni `gestion3.urjc.es`).
- Exige el rol de aplicación `ea_app` (y `sslmode=verify-full` fuera de `localhost`), nunca modifica catálogo ni planes (el plan `2034` sigue pendiente de `validFrom` oficial acreditado e `I-03`) y nunca aprueba, publica ni rechaza automáticamente.
- Respeta `robots.txt`, reservas TDM y el ritmo compartido de `1 petición / 10 s` hacia `servicios.urjc.es` entre descubrimiento, arranque de sesión (`GET /guiasdocentes/`) y descargas `POST pdfGuia.jsp`, con normalización AR-13 (`urjc-guias-pdf-norm@1.10.0`) para evitar capturas duplicadas cuando solo cambia el pie de firma. Las capturas conservadas con la huella de `1.1.0`, `1.2.0`, `1.3.0`, `1.4.0`, `1.5.0`, `1.5.0+partial`, `1.6.0`, `1.6.0+partial`, `1.7.0`, `1.7.0+partial`, `1.8.0`, `1.8.0+partial`, `1.9.0` o `1.9.0+partial` siguen siendo aptas para extracción desde el original mientras lo permita D18.
- Es idempotente y reanudable: tras una interrupción con PDF ya capturado sin extraer encola solo `sources.extract` (0 peticiones HTTP a URJC); `verify --offline` funciona tanto con `--manifest` como directamente sobre las fuentes canónicas registradas en PostgreSQL (0 peticiones HTTP a URJC, útil dentro del contenedor de `ea-pruebas-worker`).

```bash
# Verificación técnica offline desde operador autorizado en ea-pruebas-worker (0 peticiones HTTP a URJC)
IMAGE=$(az containerapp job show --name ea-pruebas-worker --resource-group ea-pruebas --query properties.template.containers[0].image --output tsv)
az containerapp job start \
  --name ea-pruebas-worker \
  --resource-group ea-pruebas \
  --image "$IMAGE" \
  --command node \
  --args dist/urjc-pilot-batch.js verify --academic-year 2026-27 --plan 2034 --expected-count 40 --offline --format markdown

# Avance puntual acotado (p. ej. 15 guías por tanda dentro del presupuesto de 1800 s)
az containerapp job start \
  --name ea-pruebas-worker \
  --resource-group ea-pruebas \
  --image "$IMAGE" \
  --command node \
  --args dist/urjc-pilot-batch.js run --academic-year 2026-27 --plan 2034 --expected-count 40 --max-new-fetches 15 --format markdown
```

*(Conservar siempre las variables y `secretRef` existentes del job al sobrescribir la plantilla, sin imprimir secretos ni abrir el cortafuegos. Desde una sesión autorizada con `ea_app` también se puede usar `pnpm sources:urjc-batch preflight|enqueue|run|verify` con los mismos argumentos.)*

En FU-01, el rótulo aislado «Código Ético» en una sección omitida no identifica otra asignatura. Antes de revisar la guía, comprueba los códigos y las citas de la identificación original.

Si FU-01 detecta un título incompleto, una fila de identificación dañada o una retirada dudosa, la captura lleva la versión `urjc-guias-pdf-norm@1.11.0+partial`. Se puede reanudar la extracción. Antes de decidir, coteja con el original el texto a ambos lados de la retirada y comprueba que las citas sean literales. Verifica cada dato en la misma fila que su etiqueta. Ante `multiple_course_codes`, mantén la guía en revisión aunque solo haya quedado un código legible. Ante `GUIDE_TEXT_INDETERMINATE`, revisa las dos versiones y la disponibilidad del original según D18. Si cualquiera de las dos lecturas es parcial, el empate no acredita que el temario siga igual. Si cambia la versión y los bytes son distintos, el cotejo de un empate entre lecturas completas requiere releer el original anterior dentro del plazo D18.

En «IV.-Contenidos», coteja la descripción completa de la tutoría o las dos columnas de las tres actividades en la misma página. Comprueba los rótulos, los ejercicios y los talleres en el orden de lectura del PDF. Verifica que la cita se corta donde se retira un contacto y que cada tramo ocupa el intervalo indicado en la sección saneada. Revisa también la continuación en la página siguiente y tras una cabecera repetida. Mantén en revisión el texto dudoso y los calendarios sin evidencia propia.

El perfil URJC `1.13.0` reconoce la plantilla de 2026/27, con «IV.B.-Actividades formativas» tras el temario y «Tiempo de trabajo del alumnado». Con `1.9.0`, la fila de tutorías de esa tabla y la mención al «Código Ético» dejaban sin leer la guía entera. Las guías leídas con versiones anteriores necesitan repetir la extracción. El perfil descarta un par de márgenes solo en PDF de al menos tres páginas cuando ambos repiten texto y coordenadas en todas ellas. La cabecera debe ser la primera línea y preceder a «Guía docente» o «Teaching guide» en la portada. El pie institucional sin paginar debe cerrar la portada y ocupar la última o penúltima línea en las demás páginas. Además, excluye de contenidos y resultados el título de portada acreditado cuando se repite aislado en el margen superior a la misma altura, columna y tipografía en todas las páginas interiores, conservando las apariciones legítimas en el cuerpo, las posiciones de cita tras la cabecera y la revisión automática (`repeated_header_only`) si el campo queda vacío. Se conservan las coincidencias en el cuerpo y se mantienen las reglas de saneamiento de las etiquetas docentes. Desde `1.12.0`, una tabla del temario con bordes dibujados se lee celda a celda, por filas y de izquierda a derecha. Ese orden solo se acepta si, tras retirar los datos personales, el texto tiene las mismas palabras que la lectura por renglones y no cambia ningún otro dato académico, cita ni aviso. El recuento de datos retirados sí puede variar. En caso contrario se conserva la lectura por renglones y las columnas pueden salir mezcladas. La huella de texto usa siempre la lectura por renglones. Un PDF preparado con muchos trazos repetidos puede agotar la memoria al leer los bordes. Antes de aceptar PDF aportados (M7-06), esa lectura necesita un límite de memoria y de tiempo. Si no se acredita la continuidad de la cita, mantenla en revisión.

Comprueba que el título tenga una declaración completa en la portada o la identificación. Una frase igual en el temario no acredita el título. Compara los renglones de la cita con el PDF y verifica que el valor mostrado conserve comas y guiones. En contenidos y resultados de aprendizaje, revisa cada tramo por separado. Ante `unlocatable_evidence`, comprueba página, rótulo y posiciones en la sección saneada. Dos apartados con el mismo rótulo pueden coincidir hasta en el intervalo y el texto. Mantén en revisión las citas que no se puedan distinguir.

El perfil reconoce la portada y los campos en inglés y en español. Coteja el idioma declarado, el periodo y los créditos con sus citas. Un intervalo de créditos exige revisión. Si dos declaraciones de créditos o de idioma discrepan, se guardan las dos citas y el campo queda vacío. Comprueba que se conserven los temas numerados y las líneas a la altura de la firma vertical, y que se hayan retirado los directorios de profesorado y tutores en ambos idiomas. Según la plantilla pueden aparecer, por ejemplo, en los apartados VII o IX. Comprueba también los rótulos dentro de otros apartados.

En ambos perfiles, la incidencia `ambiguous_name_boundary` indica que se ha retirado una posible continuación de un nombre. La línea podría ser un título académico. Coteja en privado la continuidad del texto con el original antes de utilizarlo y mantén la guía en revisión si quedan dudas. Desde FU-01 `1.11.0`, una duda que solo aparece en los apartados finales que no se leen (de «IV.B.-Actividades formativas» a «IX.-Profesorado») no genera la incidencia si siguen al temario con los títulos completos de la plantilla, una vez y en orden. Los datos personales se retiran igual. Un nombre o un contacto en el temario o los resultados puede no llevar aviso si no tiene etiqueta o si esta cae en el apartado siguiente: búscalo también en las guías sin incidencias.

Para reextraer una captura retenida con el perfil URJC `1.13.0` en un entorno aislado con PostgreSQL local y almacenamiento en disco, ejecuta solo `sources.extract` para su `captureId`. El trabajo usa `extractCaptureWithConnector`, lee los bytes por su clave y guarda una extracción nueva cuando cambia la versión. Los reintentos de la misma versión reutilizan el resultado. La verificación offline contrasta la extracción vigente y la cola. Antes de decidir en el back-office, coteja las citas con las páginas del original y deja en revisión las ambigüedades y las diferencias de código entre el PDF y el listado.

## Importar guías de origen de varios planes (I1-17)

En un checkout limpio usa Node 24 y ejecuta `pnpm install --frozen-lockfile`. Los comandos se ejecutan desde una terminal ordinaria y la captura y extracción son deterministas. Para operar basta el acceso existente a PostgreSQL y al almacenamiento de originales del entorno. Usa `umask 077` al generar los manifiestos y los informes.

### Inventario y manifiesto de ingestión

Define `PRIVATE_DIR` como una ruta absoluta fuera del repositorio. Usa un directorio para cada inventario y reserva una ventana para los hosts que compartan la VM y el worker de `pruebas` antes de abrir los portales.

```bash
umask 077
install -d -m 700 "$PRIVATE_DIR/uam" "$PRIVATE_DIR/urjc"
pnpm sources:uam-inventory --academic-year 2026-27 --output-dir "$PRIVATE_DIR/uam"
pnpm sources:urjc-inventory --output-dir "$PRIVATE_DIR/urjc" --phase all --max-details 20 --max-plans 10
```

UAM guarda el avance en `inventory.json`. Repite el comando con el mismo curso y directorio para continuar. Puedes usar `--admissions-url` con la URL oficial del anexo del curso y `--catalog-only` para inventariar sin consultar los listados de SIGMA.

En `inventory.json`, revisa `skippedListings` en cada ficha de `cards` e índice de `supplemental`. La clave identifica la página de procedencia. Cada incidencia `excluded_interface_language` conserva en `evidence` los valores del enlace público (`entradaPublica`, `_centro`, `_planEstudio`, `_anoAcademico` e `idiomaPais`). Se exige un único valor válido por parámetro y se guarda una vez por página cada combinación de centro, plan, año e interfaz. El año del enlace puede diferir del curso del inventario (`academicYear`). El idioma de la interfaz no acredita el de docencia ni la vigencia del plan.

Una lista vacía indica que el lector no detectó exclusiones verificables. Si falta el campo en una ficha v1 antigua o fallida, se desconoce el resultado. Reanudar conserva las fichas ya leídas sin volver a descargarlas para completar el campo. La incidencia queda fuera del manifiesto y de los recuentos de cobertura. Solo un enlace español admitido puede dar lugar a la consulta del listado, aunque en la misma ficha figure otra interfaz.

Si SIGMA devuelve un listado sin códigos válidos, el total queda en `null` con la incidencia de plan `listing_denominator_unverified`. También quedan sin acreditar los ceros de inventarios v1 anteriores y los totales inferiores al número de códigos distintos que identifican las guías y sus incidencias. Cada ejecución completa vuelve a consultar una vez cada listado pendiente del inventario, con la cadencia y los reintentos HTTP habituales. Omite los planes con total acreditado y los fallos permanentes. Si la nueva respuesta pierde códigos válidos o guías ya identificadas, conserva el avance y deja el total abierto hasta que un listado los reúna. Si la discrepancia persiste, revisa las referencias del plan antes de repetir la consulta.

Comprueba `incidents` en el resumen y en `preflight`, incluso si `nextCursor` es nulo. Consulta `plans[].incidents` en el manifiesto para distinguir las incidencias del plan (`code: null`) de las de cada asignatura.

Para URJC, repite el comando en el mismo directorio o trabaja por [fases](#inventario-de-grados-y-dobles-grados-urjc-i1-17-fu-01). `--offline` reconstruye el manifiesto URJC desde sus recibos saneados.

Si el listado URJC falla o está vacío, el total queda sin acreditar. Tanto esos fallos como las filas sin identificador válido conservan su motivo y evidencia con `code: null`. En los recibos y manifiestos v1 antiguos, el código de incidencia `PLAN` tiene el mismo significado. Puedes usar el manifiesto original en `preflight` y en el informe sin editarlo ni cambiar su huella.

Usa el `manifest.json` de cada inventario o congela ambos en una sola entrada. Mantén esa copia mientras uses sus cursores.

```bash
MANIFEST="$PRIVATE_DIR/origin-$(date -u +%Y%m%dT%H%M%SZ).json"
jq -se 'if all(.[]; .version == 1) then {version: 1, plans: (map(.plans) | add)} else error("Versión de manifiesto sin admitir") end' \
  "$PRIVATE_DIR/uam/manifest.json" "$PRIVATE_DIR/urjc/manifest.json" > "$MANIFEST"
```

Cada plan del manifiesto conserva `connectorId`, `academicYear`, `centerCode` (nulo en URJC), `planCode`, `listingUrl`, `expectedCount`, `evidence`, `relation`, `variantLabel`, `guides` e `incidents`. `relation` indica el método de cruce del plan (#347, D31). `official_itinerary` es un vínculo acreditado por el itinerario oficial de la ficha. `portal_variant` es una hipótesis del selector por coincidencia de título, pendiente de acreditar. `unknown` indica que no consta el método. `variantLabel` es la etiqueta del selector de FU-01, también en los itinerarios, y no acredita ningún vínculo. Los manifiestos v1 sin estos campos se leen como `unknown` sin editarlos ni cambiar su huella. Por ahora el inventario UAM no declara método, así que sus planes figuran como `unknown`. Una cifra oficial sin acreditar se representa con `expectedCount: null`. Cada guía aporta `code`, `title` y `guideUrl` canónica, y las de URJC declaran `status: "Finalizada"`. Los planes sin identificador verificado se conservan en el inventario general hasta poder conciliarlos.

### Encolado y reanudación

Desde la sesión autorizada que ya puede conectar con PostgreSQL de `pruebas` como `ea_app`, comprueba el manifiesto y encola una página:

```bash
pnpm sources:origin-batch preflight --manifest "$MANIFEST" --limit 15
pnpm sources:origin-batch enqueue --manifest "$MANIFEST" --limit 15
```

`preflight` solo lee el archivo local. `enqueue` consulta y registra las URLs de la página y usa `sources.fetch` y `sources.extract`. Deja el procesamiento al `ea-pruebas-worker` existente, con los secretos y el almacenamiento privado de su configuración habitual. Puedes comprobar su ejecución programada en el historial del job. Usa primero una página de muestra y contrasta sus resultados persistidos antes de encolar otra.

Para avanzar, copia `nextCursor` del encolado anterior a `NEXT_CURSOR`. Si el comando se interrumpió antes de devolverlo, repite la misma página.

```bash
pnpm sources:origin-batch enqueue --manifest "$MANIFEST" --limit 15 --cursor "$NEXT_CURSOR"
```

En una sesión con la imagen del worker y su configuración de archivos privados también se puede encolar y procesar directamente:

```bash
node dist/origin-guide-batch.js run --manifest "$MANIFEST" --limit 15 --max-jobs 40 --budget-seconds 420
```

- El cursor `nextCursor` pertenece al SHA-256 del archivo. Pásalo en `--cursor` para avanzar. `null` indica que se ha recorrido el manifiesto. Si cambia el archivo, repite `preflight` y empieza de nuevo. La URL canónica y los trabajos por identificador permiten repetir una página.
- `run` procesa trabajos de I1-17 que estén listos, incluidos los pendientes de páginas anteriores. Los límites son 100 guías por página, 200 intentos de trabajo y 1200 segundos por ejecución. Al agotarse el presupuesto se cancela el HTTP y se dejan los trabajos pendientes en la cola. Una extracción ya iniciada puede terminar. Los contadores de encolado o de drenado describen actividad, y la cobertura se comprueba después en la base de datos.
- Si el lote estaba en ejecución en la misma base, el segundo comando devuelve código `75`. Repite la misma página al terminar el primero. El worker normal y los CLI de guías comparten el bloqueo de petición y el ritmo por host cuando usan esa base. Los descubrimientos que se ejecuten desde instalaciones con otra base se coordinan en ventanas exclusivas para ese servidor.
- Una captura válida pendiente de extracción encola solo `sources.extract`. Usa `--retry-failed` en una nueva pasada para fallos transitorios. Registra como incidencias las guías no disponibles o con reserva, con seguimiento en el inventario privado.
- Si FU-01 devuelve `INVALID_GUIDE_PDF`, el intento registra el error y conserva la captura anterior, si existe. El lote omite ese intento al reintentar fallos transitorios. Inspecciona la respuesta y la vigencia del enlace antes de plantear otra petición. Un HTTP 200 tampoco acredita que la guía esté disponible. Si hay una reserva, mantén solo la referencia permitida.
- Las URLs idénticas se capturan una vez. Una asociación compartida debe referenciar la misma URL y código que figuran en el plan de origen de esa guía dentro del manifiesto. Si el mismo código aparece en varias URLs, el equipo coteja huellas y citas antes de reutilizar una edición o registrar la discrepancia.

### Recuperar un intento concreto

Usa esta vía únicamente tras diagnosticar la causa y comprobar que la URL, el acceso público y las condiciones de la fuente siguen vigentes. Reserva el servidor, con al menos 10 s por petición a FU-01 y 5 s a FU-02, incluidas las comprobaciones y la sesión. Evita solapar lectores, ejecuciones programadas y despliegues. Comprueba qué trabajos están pendientes antes de empezar.

Prepara un manifiesto privado que valide **una sola guía canónica**. Usa el UUID del último intento de esa fuente en el mismo entorno. El intento debe corresponder a una única captura descargada con huella bruta, pendiente, conservada y sin extracción, o al error `INVALID_GUIDE_PDF` de FU-01 sin captura útil. Las reservas, la purga, una intervención del equipo o un intento posterior impiden reutilizar la autorización.

```bash
pnpm sources:origin-batch preflight --manifest "$ONE_GUIDE"
pnpm sources:origin-batch enqueue --manifest "$ONE_GUIDE" --recover-attempt "$ATTEMPT_ID"
```

Solo `enqueue` admite esta opción. Omite `--cursor` y `--retry-failed`. El comando deja el trabajo al consumidor existente. Una clave duplicada indica que ya hay trabajo para esa fuente. Comprueba su resultado antes de decidir cómo continuar. El drenado de `run` abarca todos los trabajos listos del lote, aunque el manifiesto tenga una sola guía. `--max-jobs` limita el número de intentos y no selecciona un UUID.

Comprueba el resultado del trabajo y de su extracción en PostgreSQL, incluidas las huellas, la versión, el código, los localizadores y la revisión pendiente. Un trabajo obsoleto puede terminar sin descargar nada. El conector permite un intento por ejecución, con las peticiones de política y sesión correspondientes. Si falla antes de confirmar la captura, la cola puede reintentar el trabajo. Si falla el encadenado después de la confirmación, el mismo trabajo puede reanudar solo la extracción. La reconciliación reconoce al trabajo de descarga mientras pg-boss lo conserva. Si ya no figura allí, comprueba los registros persistidos y la decisión de revisión antes de encolar de nuevo. Conserva el historial y comunica las discrepancias al equipo.

### Cobertura e incidencias

Para el [verificador de cobertura](../scripts/origin-plan-coverage.ts), guarda en `bindings.json` los UUID del entorno. `institutions` vincula cada `connectorId` con el UUID de su institución. Cada objeto de `plans` copia `connectorId`, `centerCode`, `planCode`, `academicYear` y `listingUrl` del manifiesto y añade el `studyPlanId` curado. Si un plan está pendiente de curar, omite su vínculo. El informe contrasta la captura, la extracción, el estado de revisión y las ediciones persistidas con el manifiesto de entrada. Cada plan añade `provenance` con su método, evidencia y etiqueta. El resumen `provenance` cuenta por separado los planes y vínculos curados de cada método. Nunca suma las hipótesis ni los planes indeterminados a los acreditados.

```bash
umask 077
BINDINGS="$PRIVATE_DIR/bindings.json"
COVERAGE_REPORT="${MANIFEST%.json}-coverage.json"
INCIDENTS_REPORT="${MANIFEST%.json}-incidents.json"
node --experimental-transform-types scripts/origin-plan-coverage.ts "$MANIFEST" "$BINDINGS" > "$COVERAGE_REPORT"
jq '[.plans[] | {connectorId, planCode, method: .provenance.method, officialCountDelta, incidents, rows: [.rows[] | select(.issues | length > 0) | {code, issues}]}]' \
  "$COVERAGE_REPORT" > "$INCIDENTS_REPORT"
```

### Revisar una guía compartida

En `/equipo/revision`, con permiso de publicación y 2FA, coteja cada asociación con la fuente oficial antes de marcar su plan. Comprueba centro, titulación, código y vigencia. Si coinciden las etiquetas, usa el identificador y la ficha con su cita para distinguir versiones. Dejar la lista vacía permite publicar sin añadir asociaciones. Las asociaciones existentes se conservan.

Al reutilizar la edición vigente, un conflicto de procedencia deja la captura abierta y revierte los vínculos de esa operación. Coteja la captura, la huella del archivo o la huella de texto con idéntico normalizador. Confirma también emisor, conector y código. Cuando se trate de variantes con contenido diferente, mantén la incidencia abierta hasta aclarar cuál corresponde al curso y al plan. El vínculo actual relaciona plan y asignatura y por sí solo no distingue variantes por curso, campus o idioma.

Comprueba en el catálogo que la asignatura se encuentra desde cada plan seleccionado. Ejecuta de nuevo el informe de cobertura y comprueba la edición y sus citas en el análisis del estudiante de prueba.

### Ensayo con fixtures

Con las dependencias en la caché local puedes instalarlas en el checkout limpio con `pnpm install --offline --frozen-lockfile`. Usa PostgreSQL aislado de desarrollo con los roles de prueba de [Desarrollo local](../CONTRIBUTING.md#comandos-de-desarrollo). Las pruebas sustituyen los portales por fixtures y solo la integración conecta con la base local `ea_test`.

```bash
pnpm exec vitest run \
  packages/core/sources/src/connectors/uam-inventory.test.ts \
  packages/core/sources/src/connectors/urjc-inventory.test.ts \
  apps/worker/src/origin-guide-manifest.test.ts
pnpm test:integration \
  tests/integration/origin-guide-batch.test.ts \
  tests/integration/origin-plan-coverage.test.ts
```

El ensayo cubre reanudar el inventario UAM desde un checkpoint, reconstruir dos veces el mismo manifiesto URJC, importar por páginas, recuperar una captura interrumpida antes de extraerla y cotejar la cobertura persistida. La segunda ejecución permite comprobar la ausencia de descargas y capturas duplicadas.

## Cobertura de guías de destino por lote (I1-11)

El operador puede comprobar un inventario privado de FU-03 a FU-10 con el rol de aplicación y la misma base que recibió las capturas. El comando realiza una consulta de lectura. Funciona sin acceso a los portales, sin originales y sin ejecutar el worker.

Prepara un JSON privado de versión 1 por emisor y conector. Incluye `version` numérica, `institutionId` (UUID de la institución en ese entorno), `connectorId` y `guides` (de 1 a 5.000 objetos con `url` HTTPS canónica de la guía y `code` opcional o nulo). Toma el código del inventario oficial. Conserva el orden y las URL de ediciones diferentes aunque compartan código. La consulta rechaza URL duplicadas y orígenes ajenos al conector.

```bash
umask 077
pnpm --silent sources:destination-coverage "$INVENTARIO_PRIVADO" > "$INFORME_PRIVADO"
```

- Cruza `rows[].position` con el inventario empezando en 1. `not_in_scope` agrupa ausencias y discrepancias de emisor, formato o conector. Comprueba el vínculo antes de registrar una fuente. `no_capture` indica una fuente sin captura de esa URL.
- Cuenta la última captura de la URL y su última extracción. Una captura posterior no disponible deja la anterior fuera del recuento. `queued` incluye descargas pendientes de extracción. Usa `extractedInQueue` para saber cuántas de esas capturas tienen extracción y siguen abiertas.
- `identity` distingue código coincidente, distinto, ausente en la ficha o sin referencia para comparar. Queda a nulo sin extracción o en catálogos privados. `privateCatalogue` cuenta el documento una vez. `flagged` refleja el control automático de calidad. Ninguno de estos indicadores sustituye la revisión académica.

Para los destinos piloto de la URJC, conserva el semestre y el nivel del listado Erasmus de Dresde, la edición de Jönköping y la cohorte y facultad de Łódź. Las guías públicas por sí solas no acreditan el convenio ni sus plazas. Mantén la oferta en curación manual según I-02. El informe omite identificadores de la base, URL y textos de las guías. Conserva tanto el informe como el inventario fuera del repositorio.

## Comprobación de destinos de la EPS de la UAM (I1-11)

Para revisar una nueva extracción de Bergen o AGH, conserva la captura original y coteja los fragmentos de periodo e idioma con la página completa. Ambos perfiles de extracción están en `1.4.1`. Los normalizadores son `1.2.0` para Bergen y `1.3.0` para AGH. La versión de normalización registrada en cada captura se mantiene. Comprueba también las declaraciones en el encabezado, en la etiqueta y en el resto del documento. Un valor vacío con citas puede indicar una condición o discrepancia que el equipo debe resolver. Si el selector falta, revisa el apartado y el intervalo citado antes de usar el dato.

Antes de contrastar una guía con la [oferta de movilidad de la EPS](https://www.uam.es/eps/internacional/salientes-erasmus), comprueba el curso de la hoja de FU-11 y conserva la fila, la titulación, el código Erasmus y el centro. Un mismo código puede aparecer en varias hojas con facultades distintas. El número de filas tampoco equivale al número de universidades ni acredita que sus plazas sean acumulables.

| Fuente | Unidad de captura | Comprobación antes de usarla |
| --- | --- | --- |
| [Brno FIT](https://www.fit.vut.cz/study/courses/.en?year=2027&type=Bc&eng=1) · FU-03 | Una URL por ficha | En el listado de grado en inglés de 2027/28 hay tres códigos con dos URL cada uno. Conserva ambas hasta comparar sus ediciones. La celda de centro del convenio está vacía en `GCID!C33`. |
| [Bergen](https://www.uib.no/en/studies/courses?subject=2) · FU-05 | Ficha y semestre cuando conste | El índice temático solo identifica candidatas. Conserva el curso sin determinar si falta evidencia de semestre. Una respuesta 200 sin descripción requiere revisión. |
| [Pázmány ITK](https://itk.ppke.hu/en/courses-in-english) · FU-06 | Un PDF por catálogo | Cuenta las fichas privadas por extracción y código. Verifica sus citas por página. No crees una captura por asignatura ni publiques el catálogo. La edición 2026/27 no acredita docencia en 2027/28. |
| [AGH](https://sylabusy.agh.edu.pl/en/1/2/22/1/4/63/147) · FU-07 | Una URL por documento del plan | Distingue el ciclo de la cohorte del semestre de docencia. La lengua de una optativa se comprueba en su ficha, incluso si el grupo exige elegir una en inglés. |
| [Milán](https://onlineservices.polimi.it/manifesti/manifesti/controller/ManifestoPublic.do?evn_default=EVENTO&aa=2026&k_cf=225&k_corso_la=358&lang=EN&tipoCorso=ALL_TIPO_CORSO&semestre=ALL_SEMESTRI) · FU-09 | Una ficha detallada por clase | El mismo código puede tener varias clases. Conserva los CFU exactos. El parámetro `lang=EN` corresponde a la interfaz. Comprueba programa y campus antes de vincular a `GII` o `GITT`. |

En Milán, coteja en privado cada cita de temario y resultados con su sección original, incluidas las tablas contiguas. Con FU-09 1.2.2, comprueba los créditos y el título de las filas con celdas combinadas y revisa los avisos `unlocatable_evidence` aunque quede otra sección íntegra. Si una de las dos lecturas es parcial y las huellas de texto empatan, `GUIDE_TEXT_INDETERMINATE` deja el cambio sin determinar. Conserva la captura y la revisión previas.

Para repetir la comprobación, sigue las [condiciones de cada fuente](../docs/DECISIONES.md) y la receta de Bergen de abajo. Usa un único lector por servidor entre descubrimiento, captura y reintentos. Para cada URL coteja el emisor y el conector en `listSourceSummaries` antes de encolar. Si ya hay una captura descargada sin extracción, encola solo `sources.extract` para su identificador. Ante una reserva o bloqueo interrumpe el acceso y registra la incidencia.

Comprueba la huella de cada original disponible, la extracción vigente y sus fragmentos, y coteja el identificador de captura con `listReviewQueue` en la misma base de datos. Separa las fichas con dudas de código, idioma, vigencia o privacidad. La revisión académica en pruebas sigue requiriendo sesión de equipo con 2FA. Aplica la retención D18 también a los almacenes locales.

## Primer conjunto de destino University of Bergen (`N BERGEN01`, I1-11 · FU-05)

El enlace con la oferta piloto aprobada de la UAM EPS (`FU-11`, hoja `GCID` 2027/28, fila `26`) corresponde a `N BERGEN01` · `University of Bergen` · `Department of Informatics` (`2` plazas de grado, `10` meses). Las guías públicas de `www.uib.no/en/studies/courses` disponibles a 10/12/2026 corresponden al curso `2026-27` (`2026H` otoño 2026 y `2027V` primavera 2027); `2027H` (inicio 2027/28) devuelve en `www.uib.no` el aviso oficial *«No course description available»*. No se extrapola ninguna guía `2026-27` como `2027-28`, ni se presupone reconocimiento ni elegibilidad de asignaturas de máster para grado.

### Ficha de alta institucional en `/equipo/instituciones` (con 2FA)

Antes de encolar fuentes en `pruebas`, una persona del equipo con 2FA da de alta la institución y su centro usando estas fuentes públicas verificadas:

| Entidad | Campos para `/equipo/instituciones` | Fuente oficial y cita literal |
| --- | --- | --- |
| Institución | `code`: `uib` · `name`: `University of Bergen` · `country`: `Noruega` · `website`: `https://www.uib.no/en` · `erasmusCode`: `N BERGEN01` | `https://www.uib.no/en` · *«The University of Bergen (UiB) is an internationally recognised research university.»* (código Erasmus `N BERGEN01` acreditado en `FU-11`, `GCID!A26:C26`) |
| Centro | `name`: `Department of Informatics` (asociado al UUID de University of Bergen) | `https://www.uib.no/en/faculty-of-science-and-technology/the-department-of-informatics` · *«The Department of Informatics at UiB is an academic hub for computer science and information technology in Norway.»* |

### Registro y encolado idempotente en `pruebas` (sin tocar `SOURCE_SYNC_TARGETS`)

Una vez creada la institución y copiado su UUID desde `/catalogo`, el operador con sesión autorizada de `ea_app` (`DATABASE_URL` con `sslmode=verify-full`) registra y encola las 10 asignaturas piloto del `Department of Informatics` con el conector existente `bergen-uib-html` (`minIntervalSeconds = 10`, `ETag`/`Last-Modified`, robots/TDM y limpieza PII, `@1.2.0`):

```bash
read -r -p 'UUID de University of Bergen en este entorno: ' INSTITUTION_ID
export INSTITUTION_ID
pnpm --filter @ea/worker exec node --import tsx --input-type=module <<'JS'
import assert, { AssertionError } from "node:assert/strict";
import { closeDb } from "@ea/db";
import { listInstitutionsByIds } from "@ea/institutions";
import { closeJobs, enqueue } from "@ea/jobs";
import {
  BERGEN_CONNECTOR_ID,
  BERGEN_LEGAL_NOTICE_URL,
  BERGEN_MIN_INTERVAL_SECONDS,
  buildBergenCourseUrl,
  listSourceSummaries,
  parseBergenCourseUrl,
  registerSource,
  sourceFetchJob,
} from "@ea/sources";

const PILOT_SET = [
  ["INF214", "2026H"], ["INF234", "2026H"], ["INF226", "2026H"],
  ["INF252", "2026H"], ["INF236", "2027V"], ["INF264", "2026H"],
  ["INF265", "2027V"], ["INF161", "2026H"], ["INF113", "2026H"],
  ["INF115", "2027V"],
];

try {
  const { DATABASE_URL, INSTITUTION_ID } = process.env;
  assert(DATABASE_URL && new URL(DATABASE_URL).username === "ea_app", "Se necesita la conexión de ea_app.");
  assert(INSTITUTION_ID, "Falta el UUID de University of Bergen.");
  const [issuer] = await listInstitutionsByIds([INSTITUTION_ID]);
  assert(
    issuer && issuer.erasmusCode === "N BERGEN01" && new URL(issuer.website).hostname.endsWith("uib.no"),
    "Comprueba el UUID, el código Erasmus N BERGEN01 y la web oficial uib.no en /equipo/instituciones.",
  );

  const existing = await listSourceSummaries();
  for (const [courseCode, startSemester] of PILOT_SET) {
    const url = buildBergenCourseUrl({ courseCode, startSemester });
    const parsed = parseBergenCourseUrl(url);
    assert(parsed?.canonicalUrl === url, `URL canónica inválida para ${courseCode}`);

    let source;
    let previous;
    try {
      source = await registerSource({
        institutionId: INSTITUTION_ID,
        url,
        kind: "html",
        connector: BERGEN_CONNECTOR_ID,
        minIntervalSeconds: BERGEN_MIN_INTERVAL_SECONDS,
        legalNoticeUrl: BERGEN_LEGAL_NOTICE_URL,
      });
    } catch (error) {
      if (error.cause?.code !== "23505") throw error;
      previous = existing.find((row) => row.source.url === url);
      source = previous?.source;
    }
    assert(source?.institutionId === INSTITUTION_ID && source.connector === BERGEN_CONNECTOR_ID);
    assert(source.minIntervalSeconds >= BERGEN_MIN_INTERVAL_SECONDS);
    if (previous?.lastAttempt?.attemptedAt || previous?.captureCount) {
      console.log({ courseCode, startSemester, sourceId: source.id, outcome: "already_attempted" });
    } else {
      const queued = await enqueue(sourceFetchJob, { sourceId: source.id });
      console.log({ courseCode, startSemester, sourceId: source.id, ...queued });
    }
  }
} catch (error) {
  console.error(error instanceof AssertionError ? error.message : error.name);
  process.exitCode = 1;
} finally {
  await closeJobs();
  await closeDb();
}
JS
```

Después se ejecuta el ciclo normal del worker (`az containerapp job start --name ea-pruebas-worker --resource-group ea-pruebas` o la ejecución programada a las `03:00 UTC`). El worker descarga las 10 guías a 1 petición cada 10 s (~2 min), almacena los originales en el contenedor privado `files/captures/`, encadena `sources.extract`, revalida con HTTP `304 Not Modified` en ejecuciones posteriores y deja cada captura en `/equipo/revision` (con `INF113` e `INF115` en `in_review` por idioma condicional `doubtful:languages:conditional_language`) para revisión y decisión humana con 2FA.

## Retención de originales de fuentes (I1-16)

- Para descargar originales desde `/equipo/revision`, configura en la web el mismo almacenamiento privado que en el worker. En local, usa una ruta absoluta común en `FILES_LOCAL_DIR`. En Azure, la web necesita el adaptador `azure` y acceso al contenedor privado. Si la web carece de almacenamiento configurado, el detalle sigue mostrando la URL pública y los fragmentos limpios.

- Cada arranque diario del worker encola `sources.purge_originals`. La fecha de vencimiento es la primera entre 30 días tras publicar o rechazar y 90 días desde la captura. Una captura sin decisión final vence a los 90 días.
- Los bytes compartidos se conservan mientras alguna captura vigente los referencie. Cuando se eliminan, el worker conserva las filas de captura y registra una marca por captura en `sources.capture_purge` y un evento de auditoría con el identificador de captura y el motivo.
- En disco local, vincula cada `FILES_LOCAL_DIR` con una única base de datos persistente. El mismo trabajo retira a los 90 días desde su última modificación los originales sin referencias activas y los temporales de escritura que dejó una interrupción. La comprobación se limita al espacio `captures/`. Para mantener D18 en un entorno sin acceso a las fuentes, invoca `purgeOriginals()` desde un proceso programado con el perfil local de esa base y ese directorio. Un worker en modo `--watch` solo drena trabajos existentes.
- Azure aplica una red de seguridad a los blobs bajo `files/captures/` con más de 120 días desde su creación. El *soft delete* retrasa siete días el borrado definitivo tras la eliminación en Azure, tanto si la inicia el worker como si la inicia la política. [Ciclo de vida de Azure Blob Storage](https://learn.microsoft.com/azure/storage/blobs/lifecycle-management-policy-delete).

## Inventario de grados y dobles grados URJC (I1-17, FU-01)

Desde la raíz del repositorio, con las dependencias instaladas, prepara un directorio con permisos `0700`. Reutiliza el mismo directorio al continuar un inventario.

```bash
install -d -m 700 "$INVENTORY_DIR"
pnpm sources:urjc-inventory --output-dir "$INVENTORY_DIR" --phase directory --max-details 20
pnpm sources:urjc-inventory --output-dir "$INVENTORY_DIR" --phase plans --max-plans 10
pnpm sources:urjc-inventory --output-dir "$INVENTORY_DIR" --offline
```

`directory` abre los directorios y fichas académicas enlazadas del portal oficial. `plans` comprueba el curso `2026-27`, cruza los planes con el selector de FU-01 y consulta el estado de cada código. `--offline` reconstruye los resultados desde los recibos saneados sin modificarlos. Un recibo anterior a #347 solo recupera su método de cruce si el checkpoint vuelve a conciliar el mismo plan con idéntica evidencia. En otro caso queda `unknown`. Ejecuta las fases con red dentro de la ventana coordinada para URJC. El comando aplica un intervalo de 10 segundos por host y conserva el último inicio de petición para reanudarlo.

`inventory.json` reúne itinerarios, variantes, citas e incidencias y conserva las anclas que localizan la evidencia. `manifest.json` registra el denominador del listado y las guías `Finalizada` acreditadas por código, con URL compatibles con `sources:origin-batch`. `shared-editions.json` conserva la evidencia de la asociación y las URL candidatas para resolver casos ambiguos. Los recibos contienen los campos académicos seleccionados. La descarga de guías y su revisión siguen el circuito de fuentes.

## Retención y borrado de cuentas (S-07)

- **Borrado de cuenta a petición:** desde `/cuenta/seguridad`, exigiendo contraseña actual y confirmación explícita. Elimina `identity.user` (y en cascada `session`, `account`, `two_factor` y `membership`) además de los tokens pendientes en `identity.verification`.
- **Guardados de ofertas (M7-07).** La limpieza de movilidad retira las referencias del titular. La baja comprueba de nuevo los guardados en la transacción de identidad. Si esta falla, la cuenta sigue disponible para reintentar la baja. La limpieza previa de movilidad ya confirmada permanece efectiva.
- **Lo que se conserva:** los análisis (`engine.analysis`, con sus bloques, afirmaciones y dudas), las versiones guardadas de las propuestas (`mobility.proposal_version`) y sus PDF (`mobility.proposal_export` y los ficheros de `exports/`) siguen asociados al identificador opaco de la cuenta. En las cuentas que son o han sido del equipo también quedan sus revisiones (`sources.capture_review.decided_by`) y las ediciones que publicaron (`catalog.course_edition.published_by`). Su conservación y eventual borrado quedan pendientes de la consulta legal (`Q-06`).
- **Limpieza periódica:** cada ejecución diaria del worker encola y drena `identity.prune_expired` (también ejecutable a mano con `pnpm admin:prune-identity`), borrando filas caducadas de `identity.session` y `identity.verification` y cubetas de `identity.rate_limit` con más de 24 h.
- **Auditoría (`audit.event`):** no se toca al borrar una cuenta porque solo guarda identificadores opacos (sin correos, nombres ni secretos), de modo que al eliminar `identity.user` se rompe el vínculo con la persona. El **plazo de conservación de la auditoría** queda pendiente de la consulta legal (`Q-06`).
- **Vía privilegiada por obligación legal:** nunca existe borrado de auditoría desde la web ni con cuentas sin privilegios (`ea_app`). Si una obligación legal exige suprimir filas de `audit.event` de un `user_id` concreto:
  1. Verificar que la cuenta ya ha sido eliminada de `identity.user` y anotar la referencia del requerimiento legal (sin datos personales).
  2. Conectarse con la cuenta propietaria de PostgreSQL (`eaadmin`, abriendo y cerrando una regla temporal del cortafuegos si es en Azure).
  3. Ejecutar en una única transacción (desactivando el disparador `audit_event_append_only` de `S-15` únicamente dentro de esta transacción y volviendo a activarlo antes del `COMMIT`):
     ```sql
     BEGIN;
     ALTER TABLE audit.event DISABLE TRIGGER audit_event_append_only;
     DELETE FROM audit.event
      WHERE actor_user_id = '<user_id>'
         OR subject_id = '<user_id>'
         OR metadata->>'userId' = '<user_id>';
     INSERT INTO audit.event (actor_user_id, action, subject_type, subject_id, metadata)
     VALUES (NULL, 'audit.legal_erasure', 'legal_order', '<referencia-sin-pii>', '{}'::jsonb);
     ALTER TABLE audit.event ENABLE TRIGGER audit_event_append_only;
     COMMIT;
     ```
