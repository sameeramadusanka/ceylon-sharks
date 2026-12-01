// Generates src/components/admin/worldMap.json, the world map on the admin panel's
// Analytics tab: country outlines as SVG paths keyed by lower-case ISO 3166-1 alpha-2
// code (what GA4's countryId uses), with tiny countries such as Singapore as dots.
// Outlines: Natural Earth 1:50m (public domain) via the world-atlas package (ISC).
//
// Not part of the build; only rerun to change the map. Install the tools somewhere
// outside the repo, then point this script at that node_modules:
//   mkdir /tmp/mapgen && cd /tmp/mapgen && npm init -y && npm install \
//     world-atlas@2.0.2 topojson-client@3.1.0 topojson-simplify@3.0.3 d3-geo@3.1.1 i18n-iso-countries@7.14.0
//   node scripts/generate-world-map.mjs /tmp/mapgen/node_modules 0.05 src/components/admin/worldMap.json
// The second argument is how much detail to keep (higher = more detail, bigger file).
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [nm, quantileArg, out] = process.argv.slice(2);
const require = createRequire(join(nm, 'x.js'));
const topo = JSON.parse(readFileSync(join(nm, 'world-atlas/countries-50m.json'), 'utf8'));
const { feature } = require('topojson-client');
const { presimplify, simplify, quantile } = require('topojson-simplify');
const { geoNaturalEarth1, geoPath, geoArea, geoCentroid } = await import(require.resolve('d3-geo'));
const countries = require('i18n-iso-countries');

const pre = presimplify(topo);
const simple = simplify(pre, quantile(pre, Number(quantileArg)));
const all = feature(simple, simple.objects.countries).features.filter((f) => f.id !== '010'); // no Antarctica
// By name: some share a code (Australia and Ashmore and Cartier Is. are both 036).
const original = new Map(feature(topo, topo.objects.countries).features.map((f) => [f.properties.name, f]));

const W = 1000;
const projection = geoNaturalEarth1().fitWidth(W, { type: 'FeatureCollection', features: all });
const H = Math.ceil(geoPath(projection).bounds({ type: 'FeatureCollection', features: all })[1][1]);
const path = geoPath(projection).digits(1);

const out_ = {};
let dots = 0, skipped = [];
for (const f of all) {
  // Areas without their own ISO numeric code: Kosovo has GA's code XK; the others are drawn with the country they're part of.
  const OVERRIDES = { Kosovo: 'XK', 'N. Cyprus': 'CY', Somaliland: 'SO' };
  const a2 = OVERRIDES[f.properties.name] ?? (f.id ? countries.numericToAlpha2(f.id) : undefined);
  if (!a2) { skipped.push(f.properties.name); continue; }
  const key = a2.toLowerCase();
  const d = path(f);
  // Tiny countries (e.g. Singapore) vanish when simplified; draw them as a dot at their centre instead.
  const tiny = !d || geoArea(original.get(f.properties.name)) < 2e-5;
  // Merged areas take their country's name (e.g. N. Cyprus is drawn as part of Cyprus).
  const merged = OVERRIDES[f.properties.name] && a2 !== 'XK';
  const entry = { name: merged ? countries.getName(a2, 'en', { select: 'official' }) : f.properties.name };
  if (tiny) { const [x, y] = projection(geoCentroid(original.get(f.properties.name))); entry.dot = [Math.round(x * 10) / 10, Math.round(y * 10) / 10]; dots++; }
  else entry.path = d;
  const existing = out_[key];
  if (!existing) out_[key] = entry;
  else if (entry.path) out_[key] = { name: OVERRIDES[existing.name] ? entry.name : existing.path ? existing.name : entry.name, path: (existing.path ?? '') + entry.path };
}
const json = JSON.stringify({ viewBox: `0 0 ${W} ${H}`, countries: out_ });
writeFileSync(out, json);
console.log(`${Object.keys(out_).length} countries, ${dots} dots, ${json.length} bytes; skipped: ${skipped.join(', ')}; lk=${!!out_.lk} sg=${JSON.stringify(out_.sg && Object.keys(out_.sg))} au=${!!out_.au}`);
