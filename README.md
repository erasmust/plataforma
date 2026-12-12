<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/logo/logotipo-oscuro.svg">
    <img src="brand/logo/logotipo.svg" width="246" alt="erasmust">
  </picture>
</p>

<h1 align="center">Tu movilidad internacional, junto a tu universidad</h1>

<p align="center">
  Erasmust nace con un propósito sin ánimo de lucro. Queremos que cada estudiante pueda preparar su movilidad en un solo lugar, desde la elección de destino hasta el regreso, con ayuda académica gratuita y en coordinación con su universidad.
</p>

<p align="center">
  <a href="https://ea-pruebas-web.agreeabledesert-6e0f563e.spaincentral.azurecontainerapps.io/#presentacion"><strong>Ver un ejemplo en la web de pruebas</strong></a>
  · <a href="#colaborar-desde-una-universidad">Colaborar desde una universidad</a>
  · <a href="CONTRIBUTING.md#cómo-arrancar">Probar en local</a>
</p>

## ¿Qué podría cursar en destino?

Empezamos con estudiantes que preparan una movilidad desde Madrid. La demostración sigue una decisión concreta. Si dos asignaturas tienen los mismos créditos, ¿qué habría que confirmar antes de proponerlas a coordinación?

La aplicación está **en pruebas**. Las imágenes muestran casos ficticios. La cobertura de cada titulación, convocatoria y semestre depende de las fuentes verificadas. Puedes consultar el [estado del proyecto](docs/ESTADO.md) y la [visión completa](docs/VISION.md).

<p align="center">
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-6B1D2F?logo=nextdotjs&amp;logoColor=FFFDF9&amp;labelColor=3C3935">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-6B1D2F?logo=typescript&amp;logoColor=FFFDF9">
  <img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-6B1D2F?logo=nodedotjs&amp;logoColor=FFFDF9&amp;labelColor=3C3935">
  <img alt="PostgreSQL 17" src="https://img.shields.io/badge/PostgreSQL-17-6B1D2F?logo=postgresql&amp;logoColor=FFFDF9&amp;labelColor=3C3935">
</p>

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset=".github/media/course-evidence-mobile.png">
    <img src=".github/media/student-home.png" width="100%" alt="Aplicación con datos ficticios. El Inicio compara créditos entre destinos y el detalle de cada asignatura reúne citas y dudas para coordinación.">
  </picture>
</p>

*Capturas de la aplicación con el escenario de demostración. [Inicio en escritorio](.github/media/student-home.png) · [Evidencia en el móvil](.github/media/course-evidence-mobile.png)*

## Una asignatura, dos guías y una pregunta

En el ejemplo ficticio de Bolonia, **Redes I** y **Reti di Calcolatori** tienen 6 ECTS cada una. La guía de origen exige prácticas de laboratorio. La de destino menciona «Architettura TCP/IP», pero deja abierta la cuestión de las prácticas. La recomendación figura como **condicional** y el estudiante se lleva una pregunta concreta a coordinación.

- **Antes de elegir destino**, compara tus asignaturas, el periodo y el idioma. Puedes ver qué encaja, qué queda pendiente y qué dato falta para decidir.
- **Al revisar una coincidencia**, abre la celda de la matriz. Encontrarás las citas de las guías, el enlace al original y las normas de tu centro que se han podido comprobar.
- **Cuando prepares tu propuesta**, añade los bloques que quieras al borrador, guarda una versión y exporta un PDF «NO OFICIAL» para hablar con tu coordinación.

**Esto es una recomendación. Decide tu universidad.**

## De las guías a «Mis propuestas»

¿Puedes proponer una asignatura de destino de 5 ECTS por una de origen de 6? En esta maqueta, la diferencia queda a la vista junto a la pregunta que conviene resolver. Pulsa la imagen para ver la presentación en la web de pruebas.

[![Maqueta con datos ficticios. Bases de datos, 6 ECTS en origen y 5 en destino, con la pregunta abierta para coordinación.](apps/web/public/images/landing/presentation.webp)](https://ea-pruebas-web.agreeabledesert-6e0f563e.spaincentral.azurecontainerapps.io/#presentacion)

## Colaborar desde una universidad

Queremos comprobar con coordinación y las oficinas de movilidad si una propuesta con fuentes se puede revisar sin rehacerla. Para empezar bastan una titulación, las instrucciones públicas del centro y dos casos ficticios. Mediríamos el trabajo del estudiante y el de quien revisa por separado.

Donde haya un acuerdo, queremos que el estudiante pueda entrar desde su campus y volver al canal oficial para cada trámite. También buscamos que pueda preparar su propuesta por su cuenta donde la cobertura esté verificada y la apertura autorizada. El centro conserva la decisión académica.

[Consultar la propuesta de colaboración y aportar observaciones](https://github.com/erasmust/plataforma/issues/278). En este espacio público comparte solo ejemplos ficticios o enlaces públicos, sin expedientes, datos de contacto ni documentos personales.

## Contribuir

¿Has encontrado una recomendación difícil de interpretar, un fallo al navegar con teclado o una guía cuya evidencia no se entiende? Abre una issue con los pasos para reproducirlo usando datos ficticios. Si quieres trabajar en el código, la guía de contribución te lleva desde una copia limpia hasta el mismo Inicio que ves arriba.

[Guía de contribución y arranque local](CONTRIBUTING.md) · [Issues](https://github.com/erasmust/plataforma/issues) · [Estado del proyecto](docs/ESTADO.md) · [Arquitectura](docs/ARQUITECTURA.md)

Para mantenimiento y herramientas de desarrollo, consulta la [guía de operación](infra/README.md) y el [punto de entrada para agentes](AGENTS.md).

## Licencia

El código propio está disponible bajo **PolyForm Shield 1.0.0**. Puedes estudiarlo, modificarlo y distribuirlo para los usos permitidos. La licencia restringe usarlo para ofrecer un producto o servicio competidor, incluso si es gratuito. Al distribuir copias, acompáñalas del texto o del enlace a la licencia y conserva los avisos exigidos. [Leer la licencia completa](LICENSE)

Las dependencias, tipografías y fotografías de terceros conservan sus licencias respectivas. [Guía de marca](brand/README.md) · [Atribuciones y licencias de las fotografías](apps/web/public/images/landing/ATTRIBUTION.md)

<sub>Proyecto de Fernán y Juan · <a href="brand/README.md">Identidad visual</a> · <a href="apps/web/public/images/landing/ATTRIBUTION.md">Créditos fotográficos</a></sub>
