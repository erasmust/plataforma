# Erasmust · Visión

**Erasmust nace con un propósito sin ánimo de lucro.** Queremos que cada estudiante pueda preparar y seguir su movilidad internacional en un solo lugar, junto a su universidad y sin pagar por la ayuda académica. El recorrido empieza al plantearse un destino y termina al volver y completar los trámites de reconocimiento.

La primera pregunta es concreta. *¿Podría cursar en destino la asignatura que más me importa este semestre?* Queremos que el estudiante encuentre la fuente, sepa qué falta por comprobar y llegue a coordinación con una propuesta que se pueda revisar. **La universidad toma la decisión académica.**

## Problema

Quien elige destino puede tener que reunir información de varias fuentes para preparar su acuerdo. Entre ellas están las siguientes.
- plazas y requisitos;
- guías docentes en varios idiomas;
- las reglas de su centro;
- precedentes, cuando sean accesibles y se conozca su alcance.

*Una restricción descubierta después de ordenar los destinos puede cambiar la elección.* Por ejemplo, la asignatura que más importa podría impartirse en otro semestre. Queremos saber en qué momento se descubre, qué trabajo hay que repetir y si coordinación recibe suficiente contexto para revisar la propuesta. Aún falta medir la frecuencia y el coste de estos problemas (H-01, H-02 y H-06).

## Para quién

- **Primero:** estudiantes de universidades de Madrid que preparan una movilidad al extranjero (D03).
- **Titulaciones de prueba** (D14). Ingeniería del Software (URJC) y Ciencia e Ingeniería de Datos (UAM). Trabajar con sus fuentes públicas no implica que exista un convenio con estos centros.
- **Después:** movilidad entrante y otros programas.

## Cómo queremos colaborar con las universidades

- **Estudiante.** Donde la cobertura esté verificada y la apertura autorizada, podrá preparar su propuesta por su cuenta. La ayuda académica es gratuita en la etapa inicial (D01 y D06).
- **Coordinación.** Queremos que pueda comprobar de dónde sale cada propuesta, localizar las dudas y conservar su criterio sobre la revisión completa. El uso del servicio por un estudiante no da acceso a sus borradores.
- **Oficina de movilidad.** Con acuerdo del centro, la entrada preferente sería desde el campus. La preparación conservaría el contexto al pasar de una etapa a otra y señalaría el canal oficial para cada trámite. Falta validar con cada centro qué puede integrarse y quién mantendría la información.
- **Sostenibilidad.** Buscamos mantener la gratuidad para el estudiante compartiendo trabajo y costes efectivos con las instituciones que quieran participar. El presupuesto, el reparto, la forma jurídica y la continuidad de la gratuidad requieren una decisión conjunta. Las [decisiones vigentes](DECISIONES.md) distinguen el compromiso inicial (D06) de los recursos de partida (D16).

## Qué estamos construyendo

Responde a una pregunta: *«Con mi titulación, mi plan y mi periodo, ¿qué podría cursar en cada destino, con qué evidencia y qué me falta por confirmar?»*

1. **Explorar** los destinos ofertados y su viabilidad académica antes de solicitar plaza. El estudiante no sube nada: la plataforma obtiene las guías y él solo selecciona (D13).
2. **Comparar con recomendaciones fundamentadas.** Examinar combinaciones de asignaturas, también de varias a varias, con sus evidencias y dudas a la vista. La función prevista de la IA es analizar, ordenar y recomendar, sujeta a evaluación (D05, I2-11).
3. **Preparar una propuesta de trabajo** con fuentes, fecha y dudas. El PDF lleva la marca «NO OFICIAL» (D19). *Queremos comprobar qué se puede reutilizar en el canal que indique la universidad y qué habría que volver a introducir* (H-05).
4. **Recordar.** Cada análisis guarda su fuente, su versión y su fecha. Lo aprendido se reutiliza y se revisa cuando cambia una guía o una regla (D04).
5. **Dar continuidad al trabajo.** Más adelante, facilitar la colaboración con coordinación y el seguimiento de plazos y cambios durante la estancia y al regreso. Los servicios y la comunidad tienen un horizonte más largo (D10).

Construimos la plataforma por incrementos. El primer hito busca demostrar el valor académico (D02, D12). La cobertura efectiva depende de la titulación, el plan, la convocatoria, el periodo y las fuentes disponibles. El [estado del proyecto](ESTADO.md) distingue lo que está en pruebas de lo que falta por validar.

## Qué queremos contrastar con estudiantes y universidades

*Hipótesis de continuidad.* Si el estudiante puede seguir una misma asignatura desde la primera comparación hasta una corrección, podrá explicar su elección y preparar una pregunta concreta sin reconstruir el trabajo. La prueba empieza con una titulación, una convocatoria y dos casos ficticios equivalentes. El [plan](PLAN.md) determina cuándo se puede probar con estudiantes reales.

| Momento | Pregunta que debería poder responder el estudiante | Qué observar |
| --- | --- | --- |
| Descubrir y elegir | ¿En qué oferta podría cursar mi materia prioritaria durante mi semestre? | Distingue la vía, el idioma de acceso y la docencia. Explica una duda sin descartar la opción por falta de datos (#272–#274). |
| Solicitar y recibir plaza | Si cambio el orden, ¿qué tengo que justificar y qué sigue pendiente? | Conserva las alternativas y distingue el borrador, la solicitud y la admisión en destino. |
| Preparar la propuesta y salir | ¿Qué versión llevo a coordinación y qué debo hacer por el canal oficial? | Identifica la fuente, la pregunta pendiente, el responsable y el hecho que activa cada plazo (#276). |
| Durante la estancia | Si se cancela una clase, ¿qué tengo que cambiar? | Conserva la versión previa, detecta el doble uso de créditos y localiza los trámites afectados (#275). |
| Regresar y conservar lo aprendido | ¿Dónde compruebo el resultado y qué puede servir al siguiente grupo? | Distingue la constancia oficial de una recomendación o un antecedente. Solo se reutiliza evidencia con ámbito y vigencia, sin identificar a nadie. |

**Primera prueba con un centro** ([#278](https://github.com/erasmust/plataforma/issues/278)). Reconstruir una devolución sin datos personales. Acordar una titulación, una persona responsable, una fecha y un canal de revisión. Contrastar dos casos ficticios con las instrucciones públicas del centro. Una sesión de trabajo no equivale a un convenio. La colaboración en la plataforma, el seguimiento y las integraciones conservan las condiciones de los incrementos 5 a 8.

**Coste por propuesta útil.** Contar cada caso una sola vez si coordinación puede revisar la propuesta sin rehacerla. Separar el desembolso del coste completo, incluidas las horas aportadas. Contabilizar los intentos fallidos y dejar el coste unitario sin estimar si no hay casos útiles. Probar los gastos personales de la estancia por separado (#277).

**Criterio para avanzar.** Medir el tiempo activo del estudiante y de coordinación por separado, las devoluciones y los campos repetidos. Detener el ensayo ante un error crítico o una falsa garantía. Revisar el enfoque si se traslada trabajo al centro, falta un responsable de las fuentes o no se pueden cubrir los costes. Estos criterios se proponen para deliberación y mantienen vigentes D01 y D06.

## Qué no hace

- No aprueba equivalencias, acuerdos ni reconocimientos: decide la universidad (D05).
- No adjudica plazas, no matricula, no firma y no concede becas.
- No presenta una recomendación como una garantía.
- La solicitud, la firma y el registro siguen el procedimiento de cada universidad.

## Ambición

Madrid es la meta aspiracional, y cada paso depende de los resultados y de las condiciones (D08). La ampliación a otras regiones y programas dependerá de la cobertura y de lo que aprendamos con estudiantes y centros.

## Límites

- Recomendar no es aprobar.
- Guardar no es presentar, y presentar no es aprobar.
- Reglas y vocabulario propios de cada institución.
- Lo desconocido no es incompatible.
- Lo público no da permiso para republicar.
- Ningún dato personal sin base legal.

## De dónde nace el proyecto

Somos dos estudiantes. La experiencia de Juan al preparar su movilidad nos llevó a empezar por la elección académica. Queremos contrastarla con otras experiencias, incluidas las de quienes desistieron, y con el trabajo diario de coordinación y de las oficinas de movilidad.
