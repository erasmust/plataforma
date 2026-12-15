# Segunda opinión con Antigravity

El coordinador puede pedir una revisión de una PR abierta de `erasmust/plataforma` desde una copia de confianza del repositorio. Requiere Node 24 o posterior, Git, tar, GitHub CLI y una sesión local de agy. Se probó con agy 1.5.31 y `gemini-4-neon-high`. La opinión queda fuera de CI, no bloquea la integración ni sustituye a Codex o a Fernán, que revisa las PR rojas.

```sh
pnpm review:agy 123
pnpm review:agy 293 --risk yellow
pnpm review:agy 123 --publish
```

Son ejecuciones independientes. La primera muestra la opinión y guarda `comment.md`. La segunda ilustra cómo indicar `yellow` o `red` si falta la declaración de [#295](https://github.com/erasmust/plataforma/issues/295). Se busca la línea `- Nivel de riesgo: amarillo` o `rojo` bajo `## Riesgo`. El nivel manual no reemplaza uno declarado. Se excluyen forks, PR cerradas y PR verdes. La propuesta de agy nunca cambia el nivel.

Solo el coordinador usa la tercera variante. Tras validar el resultado, el script comprueba los comentarios de la cuenta autenticada en todas las páginas y usa `gh pr comment` una sola vez si falta la cabecera para ese SHA. No ejecutes publicaciones concurrentes desde máquinas distintas. La comprobación y el envío son operaciones separadas.

## Datos y límites

- **Repositorio público.** El diff, la descripción y el contexto leído salen a Google. La telemetría sigue activada. No uses esta herramienta con información privada, secretos ni datos personales. La búsqueda web (`search_web`) no se puede bloquear con estos permisos. El comentario indica cuántas búsquedas hubo.
- Cada ejecución crea `/tmp/agy-review-<PR>-<SHA>` con modo 0700. Usa `gh pr diff` y `git archive` del SHA exacto. Si falta el objeto, obtiene la referencia de la PR de `origin`. Rechaza enlaces y submódulos. D09 y los niveles se leen de la copia de confianza de AGENTS.md, con el resumen de #295 si aún faltan los niveles. El material de la PR se trata como dato no fiable.
- Se abre una sesión nueva en modo plan con solo HOME, PATH mínimo y LANG. Se deniegan escritura, comandos, MCP, URL directas y lecturas del directorio personal. La sonda confirmó las tres denegaciones de escritura, comando y lectura de perfil. No hubo llamada directa a URL en el registro. Estos permisos y comprobaciones posteriores no equivalen a aislar el proceso en el sistema operativo.
- El script comprueba las huellas SHA-256, las llamadas registradas (solo lecturas dentro de la carpeta y búsquedas web), el estado SUCCESS, la respuesta contra el esquema y que la PR siga abierta en el mismo repositorio. La vigencia de la opinión depende solo del SHA de cabeza. Si cambia, se descarta la opinión. Si se edita la descripción, se conserva la revisión con el riesgo inicial. Ante errores, cuota agotada o tiempo agotado (15 minutos para agy), devuelve «revisión cruzada pendiente» y un código distinto de cero. No hay publicación tras un control fallido, reintentos automáticos ni cambio de modelo.
- La referencia de consumo es aproximadamente un 5 % de la ventana de cinco horas por PR, sin límite diario propio. Los créditos de IA están desactivados. Una nueva ejecución consume cuota otra vez.
- Al terminar con éxito, guarda el comentario que necesites y elimina solo tu carpeta temporal indicada en la salida. Si ya existe, el script se detiene sin reutilizarla. Ante fallos de revisión se retira la carpeta creada por esa ejecución.

Para probar sin red ni consumo de cuota, ejecuta `pnpm exec vitest run --project workspace tests/agy-cross-review.test.ts`.
