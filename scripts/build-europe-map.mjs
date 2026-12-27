// Draws the base map of Destinos (M7-05) from Natural Earth, which is in the
// public domain, so nothing is asked of a map service on each visit.
//
//   node scripts/build-europe-map.mjs <ne_50m_admin_0_countries.geojson>
//
// Source: https://github.com/nvkelso/natural-earth-vector, v5.1.2, geojson/.
// Writes the shape of each country in its own file, which the browser keeps,
// and the point where each country is labelled.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [file] = process.argv.slice(2);
if (!file) {
  console.error("Usage: node scripts/build-europe-map.mjs <countries.geojson>");
  process.exit(2);
}
const WEB = join(import.meta.dirname, "..", "apps/web");
const WIDTH = 1000;
const HEIGHT = 1000;
/** Units of the drawing per Earth radius, and the place of its centre. */
const SCALE = 1330;
const CENTRE = { lon: 12, lat: 53, x: 500, y: 520 };
/** Smaller islands than this area do not show at any zoom. */
const MIN_AREA = 1.2;

const rad = (degrees) => (degrees * Math.PI) / 180;

/** Lambert azimuthal equal-area: no country looks larger than it is. */
function project([lon, lat]) {
  const [l, p, p0] = [rad(lon - CENTRE.lon), rad(lat), rad(CENTRE.lat)];
  const cos =
    Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(l);
  if (cos < -0.5) return null;
  const k = Math.sqrt(2 / (1 + cos)) * SCALE;
  return [
    CENTRE.x + k * Math.cos(p) * Math.sin(l),
    CENTRE.y -
      k *
        (Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(l)),
  ];
}

/** Sutherland–Hodgman against a frame a little larger than the drawing. */
function clip(ring) {
  const edges = [
    [0, -20, 1],
    [0, WIDTH + 20, -1],
    [1, -20, 1],
    [1, HEIGHT + 20, -1],
  ];
  let points = ring;
  for (const [axis, limit, side] of edges) {
    const inside = (p) => (p[axis] - limit) * side >= 0;
    points = points.flatMap((p, i) => {
      const q = points[(i + 1) % points.length];
      const at = (limit - p[axis]) / (q[axis] - p[axis]);
      const cut = [p[0] + at * (q[0] - p[0]), p[1] + at * (q[1] - p[1])];
      if (inside(p)) return inside(q) ? [p] : [p, cut];
      return inside(q) ? [cut] : [];
    });
  }
  return points;
}

const area = (ring) =>
  Math.abs(
    ring.reduce((sum, [x, y], i) => {
      const [x2, y2] = ring[(i + 1) % ring.length];
      return sum + x * y2 - x2 * y;
    }, 0) / 2,
  );

/** Fifths of a unit: neighbours share their points, so borders still meet. */
function pathOf(ring) {
  const cells = ring.map(([x, y]) => [Math.round(x * 5), Math.round(y * 5)]);
  let d = "";
  let [px, py] = [0, 0];
  cells.forEach(([x, y], i) => {
    if (i > 0 && x === px && y === py) return;
    const step = [x - px, y - py].map((n) =>
      String(n / 5).replace(/^(-?)0\./, "$1."),
    );
    d += i === 0 ? `M${x / 5} ${y / 5}l` : `${step.join(" ")} `;
    [px, py] = [x, y];
  });
  return `${d.trimEnd()}z`;
}

const { features } = JSON.parse(readFileSync(file, "utf8"));
const shapes = [];
const places = {};
for (const { properties: p, geometry } of features) {
  const code = p.ISO_A2_EH ?? p.ISO_A2;
  const rings = (
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates
  )
    .flat()
    .map((ring) => ring.slice(0, -1).map(project))
    .filter((ring) => ring.every(Boolean))
    .map(clip)
    .filter((ring) => ring.length > 2 && area(ring) >= MIN_AREA);
  if (!/^[A-Z]{2}$/.test(code) || rings.length === 0) continue;
  shapes.push([code, rings.map(pathOf).join("")]);
  const [x, y] = project([p.LABEL_X, p.LABEL_Y]) ?? [-1, -1];
  places[code] =
    x > 0 && x < WIDTH && y > 0 && y < HEIGHT
      ? [Math.round(x), Math.round(y)]
      : null;
}
shapes.sort(([a], [b]) => (a < b ? -1 : 1));
writeFileSync(
  join(WEB, "public/images/map/europe.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}"><title>Europa</title><!-- Natural Earth 1:50m v5.1.2, public domain. Built by scripts/build-europe-map.mjs. --><g id="land">${shapes
    .map(([code, d]) => `<path id="${code}" d="${d}"/>`)
    .join("")}</g></svg>\n`,
);
writeFileSync(
  join(WEB, "src/app/estudiante/comparar/_explorer/map-places.json"),
  `${JSON.stringify(Object.fromEntries(Object.entries(places).sort(([a], [b]) => (a < b ? -1 : 1))))}\n`,
);
console.log(`${shapes.length} countries`);
