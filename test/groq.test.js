import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { extraerChequeGroq } from '../src/groq.js';
import { proveedorActivo } from '../src/extractor.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

async function conServidor(respuesta, fn) {
  let pedido;
  const srv = createServer(async (req, res) => {
    const partes = []; for await (const p of req) partes.push(p);
    pedido = { url: req.url, auth: req.headers.authorization, body: JSON.parse(Buffer.concat(partes).toString()) };
    res.writeHead(respuesta.estado ?? 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(respuesta.cuerpo));
  });
  await new Promise((r) => srv.listen(0, r));
  try { return await fn(`http://127.0.0.1:${srv.address().port}`, () => pedido); }
  finally { srv.close(); }
}

test('Groq: manda la imagen en formato OpenAI y devuelve los datos de la tool call', async () => {
  const datos = { numero_cheque: '00123456', monto: 1000, confianza: 0.9 };
  const cuerpo = { model: 'qwen/qwen3.8-27b', choices: [{ message: { tool_calls: [{ function: { name: 'registrar_cheque', arguments: JSON.stringify(datos) } }] } }], usage: { total_tokens: 10 } };
  await conServidor({ cuerpo }, async (base, pedido) => {
    const r = await extraerChequeGroq({ base64: PNG, mediaType: 'image/png' }, { apiKey: 'gsk-test', baseUrl: base });
    assert.deepEqual(r.datos, datos);
    assert.equal(pedido().url, '/chat/completions');
    assert.equal(pedido().auth, 'Bearer gsk-test');
    assert.equal(pedido().body.tool_choice.function.name, 'registrar_cheque');
    assert.ok(pedido().body.messages[0].content.some((c) => c.image_url?.url.startsWith('data:image/png;base64,')));
  });
});

test('Groq: error de la API y falta de clave se informan con estado claro', async () => {
  await conServidor({ estado: 429, cuerpo: { error: { message: 'rate limit' } } }, async (base) => {
    await assert.rejects(extraerChequeGroq({ base64: PNG, mediaType: 'image/png' }, { apiKey: 'k', baseUrl: base }), (e) => e.estado === 502 && /rate limit/.test(e.message));
  });
  await assert.rejects(extraerChequeGroq({ base64: PNG, mediaType: 'image/png' }, { apiKey: '' }), (e) => e.estado === 500);
});

test('proveedor: LLM_PROVIDER manda; si no, el que tenga clave', () => {
  assert.equal(proveedorActivo({ LLM_PROVIDER: 'groq', ANTHROPIC_API_KEY: 'x' }), 'groq');
  assert.equal(proveedorActivo({ GROQ_API_KEY: 'x' }), 'groq');
  assert.equal(proveedorActivo({ ANTHROPIC_API_KEY: 'x', GROQ_API_KEY: 'y' }), 'claude');
  assert.equal(proveedorActivo({}), 'claude');
});

test('Groq: si la tool call viene vacía, reintenta en modo JSON', async () => {
  const respuestas = [
    { model: 'm', choices: [{ message: { tool_calls: [{ function: { name: 'registrar_cheque', arguments: '{}' } }] } }] },
    { model: 'm', choices: [{ message: { content: '```json\n{"numero_cheque":"00123456","banco_emisor":"Santander","monto":12.61,"confianza":0.8}\n```' } }] },
  ];
  const pedidos = [];
  const srv = createServer(async (req, res) => {
    const partes = []; for await (const p of req) partes.push(p);
    pedidos.push(JSON.parse(Buffer.concat(partes).toString()));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(respuestas[pedidos.length - 1]));
  });
  await new Promise((r) => srv.listen(0, r));
  try {
    const r = await extraerChequeGroq({ base64: PNG, mediaType: 'image/png' }, { apiKey: 'k', baseUrl: `http://127.0.0.1:${srv.address().port}` });
    assert.equal(r.datos.numero_cheque, '00123456');
    assert.equal(pedidos.length, 2);
    assert.equal(pedidos[1].response_format.type, 'json_object');
    assert.ok(!JSON.stringify(pedidos[0].tools[0].function.parameters).includes('"null"'));
  } finally { srv.close(); }
});
