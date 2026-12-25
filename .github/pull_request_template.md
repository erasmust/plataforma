<!-- Escribe en español. Los agentes no figuran como autores ni coautores. Mantén los commits sin menciones a agentes y completa la trazabilidad aquí (PR-12). -->

**Paquete:** <!-- p. ej. I1-05 --> · Closes #<!-- número de la issue -->

## Qué cambia

## Riesgo

- Nivel de riesgo: <!-- verde, amarillo o rojo -->
- Justificación: <!-- ¿Qué podría romperse? Aplica el nivel más alto de AGENTS.md. -->

## Trazabilidad

<!-- Rellena cada campo en su línea. Para trabajo manual indica «humano» donde corresponda. -->
- Harness: <!-- herramienta -->
- Modelo: <!-- identificador -->
- Esfuerzo: <!-- nivel -->
- Orquestador: <!-- quién coordinó el trabajo o «humano» -->

**¿Corrige un error repetido? ¿Qué estructura lo impide ahora?** <!-- Código y tipos, después lint o test y, en último lugar, AGENTS.md. -->

## Cómo comprobarlo

### Verificación por nivel

- [ ] Todos los niveles · CI en verde.
- [ ] Amarillo y rojo · Prueba de aceptación con resultado.
- [ ] Rojo · Auditoría D09 punto por punto, con evidencia o motivo por el que no aplica.
- [ ] Rojo · Revisión independiente completada por otra persona o agente, sin bloqueos pendientes.
- [ ] Rojo · Se ha comprobado si hace falta visto bueno humano (PR-17).
  <!-- Si cambian permisos, aumenta la exposición de datos personales, hay riesgo de pérdida irreversible o se debilita un control, indica el riesgo, las pruebas y quién dio su visto bueno (Fernán o Juan, también por chat). En los demás casos basta explicar por qué no aplica. Un agente puede integrar tras comprobar los requisitos. -->

## Lista
- [ ] Hace solo lo que dice el paquete de [PLAN.md](../blob/main/docs/PLAN.md); lo que no estaba en el plan está en una issue «Propuesta».
- [ ] Varios commits, uno por cambio lógico (PR-13).
- [ ] Pruebas nuevas; si toca permisos, casos negativos por actor.
- [ ] Ningún dato de una institución inventado; todo dato académico lleva fuente.
- [ ] Sin secretos ni datos personales reales.
- [ ] ESTADO.md al día; DECISIONES, ARQUITECTURA (apartados 12–14), DOMINIO y README, si cambió lo que describen.
- [ ] Si hizo falta una decisión nueva, se ha registrado la autorización de Fernán o Juan (PR-22).
