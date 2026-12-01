import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearApp } from '../src/app.js';
import { extraerCheque } from '../src/claude.js';
import { cuitValido } from '../src/cuit.js';
import { validarCheque } from '../src/validar.js';

// PNG de 1x1 píxel
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const dia = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

let claudeFalso, urlFalsa, app, base, tmp;
let respuesta = null;   // lo que "responde" Claude en cada test
let ultimoPedido = null; // lo que le mandó nuestro servidor

const cheque = (extra = {}) => ({
  numero_cheque: '00123456', banco_emisor: 'Banco Nación', cliente_razon_social: 'Ferretería Del Centro S.R.L.',
  cuit: '30-71234567-1', monto: 150000, fecha_emision: dia(-10), fecha_vencimiento: dia(30), confianza: 0.95, observaciones: null, ...extra,
});

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'cheques-'));
  claudeFalso = createServer(async (req, res) => {
    const partes = []; for await (const p of req) partes.push(p);
    ultimoPedido = { headers: req.headers, url: req.url, body: JSON.parse(Buffer.concat(partes).toString()) };
    res.writeHead(respuesta.estado ?? 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(respuesta.cuerpo));
  });
  await new Promise((r) => claudeFalso.listen(0, r));
  urlFalsa = `http://127.0.0.1:${claudeFalso.address().port}`;

  const extractor = (img) => extraerCheque(img, { apiKey: 'sk-test', model: 'claude-haiku-5-5', baseUrl: urlFalsa });
  app = crearApp({ dbPath: ':memory:', uploadsDir: join(tmp, 'uploads'), publicDir: './public', extractor });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});

after(() => { app.server.close(); claudeFalso.close(); rmSync(tmp, { recursive: true, force: true }); });

const claudeResponde = (input) => { respuesta = { cuerpo: { model: 'claude-haiku-5-5', content: [{ type: 'tool_use', name: 'registrar_cheque', input }], usage: { input_tokens: 900, output_tokens: 120 } } }; };
const subir = (cuerpo = { imagen_base64: PNG, media_type: 'image/png' }) =>
  fetch(`${base}/cheques/nuevo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
const post = (ruta, cuerpo) => fetch(`${base}${ruta}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });

test('cheque válido: se lee con Claude, se valida y se guarda como Pendiente', async () => {
  claudeResponde(cheque());
  const r = await subir();
  const d = await r.json();
  assert.equal(r.status, 201);
  assert.equal(d.cheque.estado, 'Pendiente');
  assert.equal(d.cheque.numero_cheque, '00123456');
  assert.equal(d.cheque.inconsistencia, false);
  assert.deepEqual(d.alertas, []);
  // la imagen quedó guardada y se puede ver
  assert.ok(existsSync(join(tmp, 'uploads', d.cheque.imagen_url.split('/').pop())));
  assert.equal((await fetch(base + d.cheque.imagen_url)).status, 200);
});

test('el pedido a la API de Claude tiene el formato correcto (imagen + tool use forzado)', async () => {
  assert.equal(ultimoPedido.url, '/v1/messages');
  assert.equal(ultimoPedido.headers['x-api-key'], 'sk-test');
  assert.equal(ultimoPedido.headers['anthropic-version'], '2023-06-01');
  const b = ultimoPedido.body;
  assert.equal(b.model, 'claude-haiku-5-5');
  assert.deepEqual(b.tool_choice, { type: 'tool', name: 'registrar_cheque' });
  const img = b.messages[0].content.find((c) => c.type === 'image');
  assert.equal(img.source.type, 'base64');
  assert.equal(img.source.media_type, 'image/png');
  assert.equal(img.source.data, PNG);
});

test('cheque repetido: 409 y no se duplica', async () => {
  claudeResponde(cheque());
  const r = await subir();
  assert.equal(r.status, 409);
  const lista = await (await fetch(`${base}/cheques/listar`)).json();
  assert.equal(lista.filter((c) => c.numero_cheque === '00123456').length, 1);
});

test('faltan datos obligatorios: 422, va a revisión manual y NO se guarda', async () => {
  claudeResponde(cheque({ numero_cheque: '00999999', monto: null, banco_emisor: null, confianza: 0.4 }));
  const r = await subir();
  const d = await r.json();
  assert.equal(r.status, 422);
  assert.deepEqual(d.faltantes.sort(), ['banco_emisor', 'monto']);
  const lista = await (await fetch(`${base}/cheques/listar`)).json();
  assert.ok(!lista.some((c) => c.numero_cheque === '00999999'));
});

test('inconsistencias: se guarda pero marcado (CUIT inválido, vencido, confianza baja)', async () => {
  claudeResponde(cheque({ numero_cheque: '00777777', cuit: '30-71234567-8', fecha_emision: dia(-60), fecha_vencimiento: dia(-5), confianza: 0.6 }));
  const r = await subir();
  const d = await r.json();
  assert.equal(r.status, 201);
  assert.equal(d.cheque.inconsistencia, true);
  assert.ok(d.alertas.some((a) => a.includes('CUIT')));
  assert.ok(d.alertas.some((a) => a.includes('vencido')));
  assert.ok(d.alertas.some((a) => a.includes('Confianza')));
});

test('cambio de estado: se actualiza y queda en el historial', async () => {
  const r = await post('/cheques/estado', { numero_cheque: '00123456', estado: 'Depositado' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).cheque.estado, 'Depositado');
  const h = await (await fetch(`${base}/cheques/historial?numero_cheque=00123456`)).json();
  assert.deepEqual(h.map((x) => x.estado_nuevo), ['Pendiente', 'Depositado']);
  assert.equal(h[1].estado_anterior, 'Pendiente');
});

test('estado inválido o cheque inexistente', async () => {
  assert.equal((await post('/cheques/estado', { numero_cheque: '00123456', estado: 'Volando' })).status, 400);
  assert.equal((await post('/cheques/estado', { numero_cheque: 'no-existe', estado: 'Pendiente' })).status, 404);
});

test('la API de Claude caída devuelve 502 y no rompe el servidor', async () => {
  respuesta = { estado: 500, cuerpo: { error: { message: 'overloaded' } } };
  const r = await subir();
  assert.equal(r.status, 502);
  assert.equal((await fetch(`${base}/health`)).status, 200);
});

test('Claude no devuelve datos estructurados: 502', async () => {
  respuesta = { cuerpo: { content: [{ type: 'text', text: 'no sé' }] } };
  assert.equal((await subir()).status, 502);
});

test('entradas inválidas: tipo de imagen, falta imagen, JSON roto', async () => {
  assert.equal((await subir({ imagen_base64: PNG, media_type: 'application/pdf' })).status, 400);
  assert.equal((await subir({ media_type: 'image/png' })).status, 400);
  const r = await fetch(`${base}/cheques/nuevo`, { method: 'POST', body: '{roto' });
  assert.equal(r.status, 400);
});

test('resumen: totales por estado, por banco y próximos vencimientos', async () => {
  const d = await (await fetch(`${base}/cheques/resumen?dias=7`)).json();
  assert.ok(d.por_estado.find((e) => e.estado === 'Depositado').cantidad >= 1);
  assert.ok(d.por_banco.length >= 1);
  assert.ok(d.inconsistentes >= 1);
  assert.ok(d.proximos_vencimientos.some((c) => c.numero_cheque === '00777777')); // vencido pero Pendiente
});

test('seguridad: no se puede salir de la carpeta pública', async () => {
  const r = await fetch(`${base}/..%2f..%2fpackage.json`);
  assert.notEqual(r.status, 200);
  assert.equal((await fetch(`${base}/`)).status, 200); // el dashboard sí
});

test('validación de CUIT y normalización', () => {
  assert.equal(cuitValido('30-71234567-1'), true);
  assert.equal(cuitValido('30-71234567-8'), false);
  assert.equal(cuitValido('123'), false);
  const { datos, faltantes } = validarCheque({ ...cheque(), cuit: '30712345671', monto: '150.000,50'.replace(/\./g, '').replace(',', '.') });
  assert.equal(datos.cuit, '30-71234567-1');
  assert.equal(datos.monto, 150000.5);
  assert.equal(faltantes.length, 0);
});
