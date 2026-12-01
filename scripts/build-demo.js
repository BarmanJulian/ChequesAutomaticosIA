// Genera la demo web estática en docs/ (para GitHub Pages: rama main, carpeta /docs).
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';

const html = readFileSync('public/index.html', 'utf8');
const marca = '<script>\n// ---------- State';
if (!html.includes(marca)) throw new Error('No se encontró el punto de inyección en public/index.html');
const inyeccion = "<script>window.DEMO = true; window.__demoReady = import('./demo-api.js');</script>\n";
writeFileSync('docs/index.html', html.replace(marca, inyeccion + marca));
for (const f of ['claude.js', 'validar.js', 'cuit.js']) copyFileSync(`src/${f}`, `docs/${f}`);
copyFileSync('scripts/demo-api.js', 'docs/demo-api.js');
writeFileSync('docs/.nojekyll', '');
console.log('Demo generada en docs/');
