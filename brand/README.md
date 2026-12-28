# Guía de marca

Esta carpeta es la **única fuente de verdad** de marca e identidad visual del proyecto ([PR-15](../docs/DECISIONES.md), [MA-01](../docs/DECISIONES.md)).

> **Estado actual (26/12/2026):** la identidad vigente es [MA-06](../docs/DECISIONES.md), que sustituye a Albaricoque 1.0 (MA-04) en modo claro y oscuro. El nombre público es **Erasmust** (MA-02). En el logotipo se escribe «erasmust».

## Reglas de gobierno

- **Quién decide:** Fernán y Juan, en la issue de cada paquete de la fase M (`#57`–`#63`).
- **Papel de los agentes:** ayudan a investigar, documentar y aplicar tokens ya aprobados, pero nunca deciden marca ni inventan nombres, logos, colores o tipografías.
- **Registro:** cada decisión de marca se anota en [docs/DECISIONES.md](../docs/DECISIONES.md) (sección «Marca», `MA-xx`) y los entregables aprobados se versionan aquí.
- **Repositorio público (PR-11):** no se guardan aquí enlaces de invitación, credenciales ni capturas de fuentes externas.

## Cómo explicar el proyecto

Para redactar una presentación, partir de la [visión](../docs/VISION.md) y contrastar cada capacidad con el [estado del proyecto](../docs/ESTADO.md). La revisión de la voz en español e inglés sigue en [M2](https://github.com/erasmust/plataforma/issues/59).

| Público | Pregunta que debe resolver el mensaje | Ejemplo que se puede enseñar |
| --- | --- | --- |
| Estudiante | ¿Qué podría cursar y qué necesito confirmar? | En una demostración, dos materias comparten créditos y queda por comprobar el laboratorio. |
| Coordinación | ¿Por qué se propone esta combinación? | Un borrador con la cita de cada guía y la duda pendiente. La universidad decide. |
| Oficina de movilidad | ¿Cómo encajaría en nuestro proceso? | Un ensayo propuesto con casos ficticios para localizar pasos repetidos y el canal oficial. |

El propósito sin ánimo de lucro y la aspiración de acompañar hasta el regreso explican el rumbo. Al presentar el trabajo en pruebas, distinguir las funciones demostrables de una futura integración con el campus. Evitar promesas de ahorro, convenios o cobertura general sin evidencia.

## Contenido de `brand/`

| Ruta | Qué contiene | Paquete |
| --- | --- | --- |
| `brand/README.md` | Esta guía | M0 · M2 · M3 |
| `brand/logo/logotipo.svg` | Firma completa: símbolo Lazo y palabra «erasmust». Desde 128 px de ancho | M3 |
| `brand/logo/isotipo.svg` | Símbolo Lazo. Favicon y espacios reducidos, desde 24 px | M3 |
| `brand/logo/*-oscuro.svg` | Las dos piezas para fondo oscuro | M3 |
| `brand/logo/*-monocromo.svg`, `*-blanco.svg` | Las dos piezas a una tinta | M3 |
| `brand/tokens.json` | Tokens de diseño en formato DTCG: colores en claro y oscuro, estados académicos, tipos, escala, radios, espaciado y bordes | M4 |

Los SVG están **trazados** (las letras son curvas), así que no dependen de tener la fuente instalada.

## Identidad visual (MA-06)

### Logo

- Usar los SVG de `brand/logo/`. La palabra está trazada y no se recompone con una fuente.
- Firma completa desde 128 px de ancho. Por debajo, el símbolo Lazo, con un mínimo de 24 px.
- Sobre fondo oscuro, la versión `-oscuro`. A una tinta, la monocroma o la blanca.

### Color

Cada token tiene un valor en claro y otro en oscuro (`brand/tokens.json`).

| Token | Claro | Oscuro | Uso |
| --- | --- | --- | --- |
| `background` | `#F5F6F7` | `#0F1214` | Fondo de la aplicación |
| `surface` | `#FFFFFF` | `#15191C` | Tarjetas, paneles y campos |
| `soft` | `#F3F5F6` | `#1D2327` | Bloques destacados y filas al pasar el ratón |
| `stone` | `#E9ECEE` | `#1C2226` | Menú al pasar el ratón y esqueletos de carga |
| `selected` | `#E2E7EA` | `#262E33` | Sección abierta del menú |
| `border` | `#E3E6E9` | `#283036` | Bordes decorativos |
| `border-strong` | `#CBD1D6` | `#3A444B` | Contorno de botones y fichas. No sirve para campos |
| `border-control` | `#69737C` | `#8D979F` | Borde de campos (3:1) |
| `foreground` | `#14181D` | `#E9ECEE` | Texto principal |
| `ink-muted` | `#59636E` | `#9EA8B1` | Texto secundario |
| `action` | `#0D4C5E` | `#BFE0EA` | Acción principal |
| `action-hover` | `#0A3D4C` | `#D8EDF3` | Acción principal al pasar el ratón |
| `action-active` | `#0A3D4C` | `#D8EDF3` | Acción principal al pulsar |
| `on-action` | `#FFFFFF` | `#0E1C21` | Texto sobre la acción principal |
| `accent-soft` | `#E9F2F5` | `#17303A` | Selección y fondos de énfasis |
| `tint` | `#DCEAEF` | `#1D3A45` | Énfasis al pasar el ratón |
| `accent-text` | `#0E5E75` | `#7FC6DA` | Enlaces, foco y datos |
| `fit-partial` | `#7FB2C2` | `#467D8D` | Parte por aclarar en barras y anillos, siempre con su cifra |
| `fit-rest` | `#E3E8EB` | `#2C363C` | Resto de barras y anillos |
| `art` | `#F2A65A` | `#C98242` | **Solo decorativo** |
| `sun` | `#C04A24` | `#E27B55` | El día de hoy en el calendario |
| `on-sun` | `#FFFFFF` | `#0E1C21` | Texto sobre `sun` |
| `coral` | `#C5502B` | `#E27B55` | Acento terracota: marcas y filetes, nunca texto |
| `logo` | `#A82E1B` | `#FFFFFF` | Logotipo e isotipo |

Los colores de las ilustraciones no se usan en controles ni en textos.

### Estados académicos

Siempre **icono + texto + color**. El color nunca va solo. «Recomendada» comparte el petróleo de la acción, así que se distingue por su icono y su palabra.

| Estado | Texto (claro / oscuro) | Fondo (claro / oscuro) | Barra (claro / oscuro) |
| --- | --- | --- | --- |
| Recomendada | `#0D4C5E` / `#BFE0EA` | `#E9F2F5` / `#17303A` | `#0E5E75` / `#7FC6DA` |
| Condicional | `#704100` / `#FFDA89` | `#FFF0CB` / `#43321C` | `#B4761A` / `#DDA44C` |
| Sin evaluar | `#4D4D54` / `#D8D6DE` | `#F0EFF2` / `#33323A` | `#757581` / `#9E9DAA` |
| A revisar | `#194577` / `#AED4FF` | `#E6F0FF` / `#182F50` | `#3F71A9` / `#6DA1E0` |
| No confirmado | `#703567` / `#EBC0E5` | `#F8E7F5` / `#46263F` | `#A15D95` / `#C88DBD` |

`apps/web/src/app/brand-tokens.test.ts` comprueba el contraste AA de estos textos y de los principales pares de la interfaz.

### Tipografía

**Geist**, con licencia abierta (OFL) y cargada con `next/font`, en titulares, interfaz y texto. Cifras tabulares en códigos, créditos y fechas. El PDF de una propuesta la incrusta en regular y semibold, con los ficheros y la licencia de `packages/core/mobility/src/fonts/`.

**Pesos:** 400 en texto, 550 en etiquetas y botones, 600 en títulos.

**Escala:** 13, 14, 15 (texto normal), 16 y 17 px (título de bloque), más el título de página (24 a 26 px) y el titular de Inicio (27 a 32 px). Nada por debajo de 13 px.

### Forma

- **Radios:** 6 px (insignias), 7 px (botones, campos y celdas) y 10 px (tarjetas y paneles).
- **Espaciado:** base de 4 px.
- **Bordes en lugar de sombras.** El foco es un contorno de 2 px con el color de los enlaces.

### Lo que no se hace

Degradados, emojis, destellos, mascotas, etiquetas «IA», rejillas de tarjetas iguales y colores fuera de esta guía.

## Cómo se usan los tokens en la web

`apps/web/src/app/globals.css` declara cada token con `light-dark(claro, oscuro)` y lo expone a Tailwind (`bg-surface`, `text-accent-text`, `text-status-recommended`, `bg-status-conditional-bg`, `font-display`, `font-data`, `rounded-lg`…). Las variables de shadcn/ui (`--primary`, `--muted`…) apuntan a estos tokens, así que los componentes existentes heredan la marca en los dos modos.

- **Modo:** sigue al sistema operativo. `data-theme="light"` o `data-theme="dark"` en `<html>` fuerza uno.
- **Regla:** las pantallas usan solo tokens, nunca colores fijos (`text-green-700`, `#fff`…). Así el modo oscuro funciona sin tocar cada pantalla.
- **Cambios:** si cambia un valor, se cambia en `tokens.json` y en `globals.css` en la misma PR. Una prueba lo comprueba.

## Organización del espacio de trabajo en Figma

El trabajo de diseño se realiza en un equipo compartido de **Figma Education** (MA-01), separado de la fuente de verdad en Git. Los archivos siguen la convención `M<n>-<tema>` y contienen dos páginas base: `Exploración` (borradores y pruebas) y `Aprobado` (propuestas cerradas listas para exportar a `brand/`).

| Proyecto | Contenido |
| --- | --- |
| `00 · Base y tokens` | Fundamentos, variables, librería de componentes y tokens |
| `01 · Identidad` | Exploración de marca, logotipo, paleta, tipografía e iconografía |
| `02 · Flujos y pantallas` | Recorridos de usuario, bocetos y pantallas clave |

## Índice de la guía

1. **Nombre** (M1 · `#58`): Erasmust, ratificado por Fernán y Juan (MA-02).
2. **Estrategia y voz** (M2 · `#59`): [base narrativa](#cómo-explicar-el-proyecto) disponible, voz final pendiente. Palabras prohibidas ya vigentes: «aprobado», «convalidado», «reconocido» y «garantizado». Aviso fijo: «Esto es una recomendación. Decide tu universidad.»
3. **Identidad visual** (M3 · `#60`): logo, color y tipografía aprobados (MA-06).
4. **Sistema de diseño** (M4 · `#61`): tokens en `brand/tokens.json` y estados académicos (MA-06).
5. **Experiencia de usuario** (M5 · `#62`): recorrido de cinco secciones (M6-17 a M6-22).
6. **Acabado visual** (M6 · `#63`): en curso, sección a sección (PLAN.md, apartado 7.3).
