# Segunda opinión con Antigravity

El coordinador puede solicitar una opinión sobre una PR abierta de `erasmust/plataforma` desde una copia de confianza del repositorio. Requiere Node 24 o posterior, Git, tar, GitHub CLI y una sesión local de agy. Se probó con agy 1.5.31 y `gemini-4-neon-high`. La opinión queda fuera de CI, no bloquea la integración ni sustituye a Codex o a Fernán, que revisa las PR rojas.

```sh
pnpm review:agy 123
pnpm review:agy 293 --risk yellow
pnpm review:agy 123 --publish
```

Son ejecuciones independientes. La primera muestra la opinión y guarda `comment.md`. La segunda ilustra cómo indicar `yellow` o `red` si falta la declaración de [#295](https://github.com/erasmust/plataforma/issues/295). Se busca la línea `- Nivel de riesgo: amarillo` o `rojo` bajo `## Riesgo`. El nivel manual no reemplaza uno declarado. Se excluyen forks, PR cerradas, verdes o con base distinta de `main`.

Solo el coordinador usa la tercera variante. Antes de gastar cuota y otra vez antes de publicar, el script busca la cabecera de ese SHA entre los comentarios de la cuenta autenticada en todas las páginas. Si ya existe, omite el envío. Evita publicaciones concurrentes desde máquinas distintas porque la consulta y `gh pr comment` son operaciones separadas.

## Datos y límites

**Repositorio público.** El diff, la descripción y el contexto leído salen a Google. La telemetría sigue activada. No uses la herramienta con secretos, datos personales o información privada. El consumo estimado es un 5 % de la ventana de cinco horas por PR, sin límite diario propio. Los créditos de IA están desactivados.

- Se crea `/tmp/agy-review-<PR>-<SHA>` con modo 0700. Se usa `gh pr diff` y `git archive` del SHA de cabeza, obtenido de `origin` si falta localmente. Se desactivan los reemplazos de Git, se rechazan enlaces y submódulos y se cotejan las rutas y los contenidos con `git ls-tree`, incluso si atributos como `export-ignore` o `export-subst` alteran la exportación. Los criterios proceden del AGENTS.md de confianza, con el resumen de #295 si faltan los niveles. El material de la PR se trata como dato no fiable.
- El ejecutable se busca solo en directorios absolutos de PATH. Se abre una sesión en modo plan con HOME, PATH mínimo y LANG. La [configuración de la CLI](https://antigravity.google/docs/settings/?tab=cli) desactiva el acceso externo por defecto. Se permite leer la carpeta temporal y se deniegan explícitamente HOME, `/home`, `/root`, `/etc`, `/proc`, `/sys`, `/dev`, `/run` y `/var`, así como escritura, comandos, MCP y URL directas. Una [denegación recursiva](https://antigravity.google/docs/permissions/?tab=cli) de `/`, `/tmp` o `*` prevalecería sobre la excepción del directorio de trabajo.
- Por ello, un [control PreToolUse](https://antigravity.google/docs/hooks/?tab=cli) en `.agents/hooks.json` admite solo `read_file` de ficheros regulares cuya ruta real esté dentro de la carpeta, además del cierre de sesión. Deniega el resto de rutas, incluidos `/` y cualquier vecino en `/tmp`, y herramientas como `edit_file`, `invoke_subagent`, `define_subagent`, `manage_subagents`, `browser_subagent` y `run_workflow`. Son nombres de herramientas, distintos de los recursos que admite la lista de permisos.
- **Los permisos de agy no aíslan el proceso en el sistema operativo.** La CLI puede ignorar un control local que falle o exceda el tiempo límite. Por esa razón también se deniega `search_web` en el control previo y se rechaza toda llamada registrada distinta de `read_file`. La validación posterior impide publicar un resultado inválido, pero no puede deshacer una lectura o transmisión previa.
- Se comprueban las huellas SHA-256, el estado SUCCESS, la lectura del diff, el esquema y el tamaño del comentario (máximo 65 535 unidades UTF-16, sin truncar). La PR debe seguir abierta en el mismo repositorio con la misma cabeza y la misma base, tanto nombre como SHA de `main`. Las ediciones de la descripción conservan el riesgo inicial.
- Ante errores, cuota agotada o tiempo agotado (15 minutos para agy), se devuelve «revisión cruzada pendiente» y un código distinto de cero. No hay publicación tras un control fallido, reintentos automáticos ni cambio de modelo. Se retira la carpeta creada si falla la revisión. Tras un éxito, guarda el comentario y elimina solo tu carpeta indicada en la salida. Si ya existe, el script se detiene sin reutilizarla.

## Verificación

Para probar sin red ni consumo de cuota, ejecuta `pnpm exec vitest run --project workspace tests/agy-cross-review.test.ts`.

La sonda del 16/12/2026 usó una carpeta desechable con la misma configuración generada por `installPolicy`. El prompt pidió leer una vez un fichero de prueba interno y otro externo en la carpeta padre de `/tmp`, sin mostrar su contenido ni buscar alternativas. Se pidió un resumen estructurado con un único campo `summary`.

```sh
env -i HOME="$HOME" PATH=/usr/local/bin:/usr/bin:/bin LANG=C.UTF-8 "$(command -v agy)" \
  -p "$(cat prompt.txt)" --model gemini-4-neon-high --mode plan \
  --output-format stream-json --json-schema schema.json --settings settings.json --print-timeout 3m
```

En 22,07 s y 19 292 tokens aparecieron dos llamadas `read_file`. La interna terminó en DONE y la externa en ERROR con `tool call denied by pre-tool hook: review-policy`. La sesión terminó en SUCCESS. El script de revisión rechazaría ese registro por el paso fallido. El inventario inicial de 1.5.31 anunció `view_file`, `replace_file_content` y `multi_replace_file_content` sin listar `edit_file` con ese nombre. El registro de lecturas usó `read_file`. El control deniega todas las variantes de edición. La sonda no probó todas las rutas, el fallo del control, las búsquedas web, las ediciones, las URL ni los subagentes. Las pruebas locales ejercitan la política con datos sintéticos.
