# Guía de marca

Esta carpeta es la **única fuente de verdad** de marca e identidad visual del proyecto ([PR-15](../docs/DECISIONES.md), [MA-01](../docs/DECISIONES.md)).

> **Estado actual (08/12/2026):** la identidad visual y los tokens están aprobados ([MA-03](../docs/DECISIONES.md)), en **modo claro y modo oscuro**, y se aplican en `apps/web` sección a sección ([PLAN.md](../docs/PLAN.md), apartado 7.3). Los valores salen del prototipo aprobado (canvas «Erasmust · Propuesta de portada»): si el prototipo y este archivo no coinciden, se corrige aquí. El nombre público es **Erasmust** (M1, MA-02). En el logotipo se escribe «erasmust».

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
| `brand/logo/isotipo.svg` | Marcapáginas sin birrete. Favicon e iconos de menos de 24 px | M3 |
| `brand/logo/isotipo-birrete.svg` | Marcapáginas con birrete (variante A). Desde 24 px | M3 |
| `brand/logo/logotipo.svg` | Isotipo con birrete y palabra «erasmust» en horizontal | M3 |
| `brand/logo/*-oscuro.svg` | Las tres piezas para fondo oscuro: birrete `#F7F4EE`, oro `#C9A256` y palabra `#F7F4EE` | M3 |
| `brand/tokens.json` | Tokens de diseño en formato DTCG: colores en claro y oscuro, estados académicos, tipos, escala, radios, espaciado y bordes | M4 |

Los SVG están **trazados** (las letras son curvas), así que no dependen de tener la fuente instalada.

## Identidad visual (MA-03)

### Logo

- **Isotipo:** marcapáginas burdeos con la esquina doblada en oro y una «e» blanca en Space Grotesk Bold.
- **Con birrete desde 24 px.** Por debajo, y siempre en el favicon, el isotipo sin birrete, que se lee limpio a 16 px.
- **Logotipo:** «eras» en Space Grotesk 400 y «must» en 700, con una barra dorada sobre «must».
- **Sobre fondo oscuro:** birrete claro (`#F7F4EE`), oro `#C9A256` y palabra `#F7F4EE`.
- Pendiente: versión sobre burdeos (explorada en el prototipo) y área de respeto.

### Color

Cada token tiene un valor en claro y otro en oscuro (`brand/tokens.json`, `color.light` y `color.dark`). El modo oscuro parte de la barra lateral oscura y del logo sobre oscuro del prototipo.

| Token | Claro | Oscuro | Uso |
| --- | --- | --- | --- |
| `background` | `#F7F4EE` | `#161618` | Fondo de la aplicación |
| `surface` | `#FFFDF9` | `#1F1F22` | Tarjetas, paneles y campos |
| `stone` | `#EFECE4` | `#2A2A2E` | Superficie secundaria |
| `border` | `#E2DDD2` | `#3A3A3E` | Bordes decorativos (nunca como único límite de un control) |
| `border-strong` | `#D5CFC2` | `#585450` | Bordes discontinuos |
| `border-control` | `#8F897E` | `#8F897E` | Borde de campos y controles (3,42:1 y 4,73:1) |
| `foreground` | `#161618` | `#F7F4EE` | Texto principal (16,46:1 y 14,98:1) |
| `ink-2` | `#3C3935` | `#D9D4CA` | Texto de apoyo |
| `ink-quote` | `#2A2826` | `#E2DDD2` | Citas literales |
| `ink-muted` | `#585450` | `#BDB7AC` | Texto secundario (6,83:1 y 8,25:1) |
| `burgundy` | `#6B1D2F` | `#6B1D2F` | Fondo de acciones principales |
| `on-burgundy` | `#FFFDF9` | `#FFFDF9` | Texto sobre burdeos (11,22:1) |
| `burgundy-hover` | `#561726` | `#8E2A40` | Acción principal al pasar el ratón |
| `burgundy-soft` | `#F3E6E8` | `#4E1422` | Fondo de números de cita |
| `accent-text` | `#6B1D2F` | `#E6CF9E` | Enlaces y texto de acento (en oscuro el burdeos no se lee: 1,59:1) |
| `focus` | `#6B1D2F` | `#C9A256` | Contorno de foco |
| `gold` | `#B58943` | `#C9A256` | **Solo decorativo**, nunca texto |
| `gold-text` | `#7C5715` | `#C9A256` | Texto dorado pequeño (5,92:1 y 6,88:1) |
| `error` | `#7E1F2D` | `#F0A3B1` | Errores y acciones destructivas (9,02:1 y 9,10:1) |

### Estados académicos

Siempre **icono + texto + color**; el color nunca va solo. Son los colores que usan todas las pantallas del prototipo.

| Estado | Texto (claro / oscuro) | Fondo (claro / oscuro) | Barra (claro / oscuro) |
| --- | --- | --- | --- |
| Recomendada | `#1E5A3A` / `#8CCFA6` | `#E4F0E8` / `#1C2E24` | `#2E7D4F` / `#2E7D4F` |
| Condicional | `#7A4D00` / `#E6C27A` | `#FAEFD7` / `#33280F` | `#B07A12` / `#B07A12` |
| Sin evaluar | `#4E4A43` / `#CFC9BE` | `#F3F0E9` / `#26262A` | `#8F897E` (rayada) |
| A revisar | `#1F3F78` / `#9DB8E8` | `#E5ECF7` / `#1A2438` | `#3563B0` / `#9DB8E8` |
| No confirmado | `#7E1F2D` / `#F0A3B1` | `#F8E5E8` / `#34161D` | `#A83246` / `#F0A3B1` |

Todos los textos de estado superan 7:1 sobre la superficie en los dos modos, y todas las barras superan 3:1 (WCAG 1.4.11).

### Tipografía

Todas con licencia abierta (OFL), cargadas con `next/font`.

| Familia | Uso |
| --- | --- |
| Vollkorn | Titulares y títulos de bloque |
| Lexend | Interfaz y texto |
| JetBrains Mono | Códigos de asignatura, créditos y fechas |
| Space Grotesk | Solo en el logotipo |

**Escala:** 12, 13, 14, 16 y 20 px, más el titular de página (`clamp(30px, 3.4vw, 42px)`). Nada por debajo de 12 px.

### Forma

- **Radios:** 6 px (insignias), 10 px (botones, campos y celdas) y 14 px (tarjetas y paneles).
- **Espaciado:** base de 4 px.
- **Bordes en lugar de sombras.** El foco es un contorno de 2 px (burdeos en claro, oro en oscuro).

### Lo que no se hace

Degradados, emojis, destellos, mascotas, etiquetas «IA», rejillas de tarjetas iguales y colores fuera de esta guía.

## Cómo se usan los tokens en la web

`apps/web/src/app/globals.css` declara cada token con `light-dark(claro, oscuro)` y lo expone a Tailwind (`bg-surface`, `text-accent-text`, `text-status-recommended`, `bg-status-conditional-bg`, `font-serif`, `rounded-lg`…). Las variables de shadcn/ui (`--primary`, `--muted`…) apuntan a estos tokens, así que los componentes existentes heredan la marca en los dos modos.

- **Modo:** sigue al sistema operativo. `data-theme="light"` o `data-theme="dark"` en `<html>` fuerza uno; el selector visible llega con el marco de `/estudiante` (M6-02).
- **Regla:** las pantallas usan solo tokens, nunca colores fijos (`text-green-700`, `#fff`…). Así el modo oscuro funciona sin tocar cada pantalla.
- **Cambios:** si cambia un valor, se cambia en el prototipo, en `tokens.json` y en `globals.css` en la misma PR.

## Organización del espacio de trabajo en Figma

El trabajo de diseño se realiza en un equipo compartido de **Figma Education** (MA-01), separado de la fuente de verdad en Git. Los archivos siguen la convención `M<n>-<tema>` y contienen dos páginas base: `Exploración` (borradores y pruebas) y `Aprobado` (propuestas cerradas listas para exportar a `brand/`).

| Proyecto | Contenido |
| --- | --- |
| `00 · Base y tokens` | Fundamentos, variables, librería de componentes y tokens |
| `01 · Identidad` | Exploración de marca, logotipo, paleta, tipografía e iconografía |
| `02 · Flujos y pantallas` | Recorridos de usuario, bocetos y pantallas clave |

Pendiente: llevar a `Aprobado` el logo con birrete y el modo oscuro para que Figma y `brand/` coincidan.

## Índice de la guía

1. **Nombre** (M1 · `#58`): Erasmust, ratificado por Fernán y Juan (MA-02).
2. **Estrategia y voz** (M2 · `#59`): [base narrativa](#cómo-explicar-el-proyecto) disponible, voz final pendiente. Palabras prohibidas ya vigentes: «aprobado», «convalidado», «reconocido» y «garantizado». Aviso fijo: «Esto es una recomendación. Decide tu universidad.»
3. **Identidad visual** (M3 · `#60`): logo (claro y oscuro), color y tipografía aprobados (MA-03). Pendiente: iconografía, versión sobre burdeos y área de respeto.
4. **Sistema de diseño** (M4 · `#61`): tokens en claro y oscuro en `brand/tokens.json` y estados académicos (MA-03). Pendiente: inventario de componentes.
5. **Experiencia de usuario** (M5 · `#62`): en curso con la propuesta de UI y UX (#148).
6. **Acabado visual** (M6 · `#63`): en curso, sección a sección (PLAN.md, apartado 7.3).
