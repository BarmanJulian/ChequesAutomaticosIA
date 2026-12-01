// Backend de la DEMO WEB: reemplaza al servidor Node usando localStorage.
// Intercepta fetch('/cheques/...') y responde igual que src/app.js, reutilizando las mismas
// validaciones (validar.js) y el mismo cliente de Claude (claude.js).
import { extraerCheque, ErrorClaude, tipoImagenValido, MAX_BYTES_IMAGEN } from './claude.js';
import { validarCheque } from './validar.js';

const K = 'cheques-ia-demo-v1', K_KEY = 'cheques-ia-demo-key', K_MODEL = 'cheques-ia-demo-model', K_BASE = 'cheques-ia-demo-base', K_SIM = 'cheques-ia-demo-sim';
const ESTADOS = ['Pendiente', 'Depositado', 'Acreditado', 'Rechazado'];
const dia = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const ahora = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cuit(base10) {
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = [...base10].reduce((a, d, i) => a + pesos[i] * Number(d), 0);
  let v = 11 - (suma % 11); if (v === 11) v = 0;
  return `${base10.slice(0, 2)}-${base10.slice(2)}-${v}`;
}

function semilla() {
  const demo = [
    ['00481235', 'Banco Nación', 'Ferretería Del Centro S.R.L.', '3071234567', 185000, -20, 2, 'Pendiente', 0.96],
    ['00922310', 'Banco Galicia', 'Distribuidora Sierras S.A.', '3070111222', 420500, -15, 5, 'Pendiente', 0.91],
    ['00133487', 'Banco Santander', 'Construcciones Ruiz', '2030555666', 98000, -30, 9, 'Pendiente', 0.78],
    ['00774120', 'Banco Nación', 'Agro Insumos del Sur', '3069888777', 660000, -40, -3, 'Depositado', 0.97],
    ['00655009', 'Banco Macro', 'Transporte Ledesma', '3065432198', 230000, -50, -10, 'Acreditado', 0.94],
    ['00311876', 'Banco Galicia', 'Panadería La Espiga', '2728999111', 54000, -45, -8, 'Rechazado', 0.88],
  ];
  const s = { cheques: [], historial: {} };
  for (const [n, banco, cliente, base, monto, em, ve, estado, conf] of demo) {
    const t = ahora();
    s.cheques.push({ id: crypto.randomUUID(), numero_cheque: n, banco_emisor: banco, cliente_razon_social: cliente, cuit: cuit(base), monto,
      fecha_emision: dia(em), fecha_vencimiento: dia(ve), estado, imagen_url: null, confianza_ia: conf, inconsistencia: conf < 0.8,
      observaciones: conf < 0.8 ? 'Confianza de la IA baja: revisar a mano' : null, creado_en: t, actualizado_en: t });
    s.historial[n] = [{ estado_anterior: null, estado_nuevo: 'Pendiente', motivo: 'Cheque cargado', origen: 'ia', cambiado_en: t }];
    if (estado !== 'Pendiente') s.historial[n].push({ estado_anterior: 'Pendiente', estado_nuevo: estado, motivo: null, origen: 'manual', cambiado_en: t });
  }
  return s;
}

function cargar() {
  try { const s = JSON.parse(localStorage.getItem(K)); if (s?.cheques) return s; } catch { /* sin datos */ }
  const s = semilla(); guardar(s); return s;
}
function guardar(s) {
  try { localStorage.setItem(K, JSON.stringify(s)); }
  catch { // cuota llena: se descartan las imágenes y se reintenta
    s.cheques.forEach((c) => { c.imagen_url = null; });
    try { localStorage.setItem(K, JSON.stringify(s)); } catch { /* sin espacio */ }
  }
}

// Lecturas simuladas: cada subida muestra un caso distinto (limpio, con alertas, con datos faltantes)
const SIMULADOS = [
  (n) => ({ numero_cheque: `00${510000 + n}`, banco_emisor: 'Banco Provincia', cliente_razon_social: 'Distribuidora El Trébol S.A.', cuit: cuit('3070555444'),
    monto: 312400, fecha_emision: dia(-8), fecha_vencimiento: dia(22), confianza: 0.95, observaciones: null }),
  (n) => ({ numero_cheque: `00${520000 + n}`, banco_emisor: 'Banco Macro', cliente_razon_social: 'Obras y Servicios del Norte', cuit: '30-70555444-9',
    monto: 87500, fecha_emision: dia(-70), fecha_vencimiento: dia(-4), confianza: 0.62, observaciones: 'Monto en letras poco legible' }),
  (n) => ({ numero_cheque: `00${530000 + n}`, banco_emisor: null, cliente_razon_social: 'Taller Mecánico Rossi', cuit: null,
    monto: null, fecha_emision: dia(-5), fecha_vencimiento: dia(25), confianza: 0.4, observaciones: 'Cheque mojado, banco y monto ilegibles' }),
];

async function leer(img) {
  const apiKey = localStorage.getItem(K_KEY);
  if (apiKey) {
    return extraerCheque(img, {
      apiKey, navegador: true,
      model: localStorage.getItem(K_MODEL) || 'claude-haiku-5-5',
      baseUrl: localStorage.getItem(K_BASE) || 'https://api.anthropic.com',
    });
  }
  await sleep(900);
  const n = Number(localStorage.getItem(K_SIM) || 0);
  localStorage.setItem(K_SIM, String(n + 1));
  return { datos: SIMULADOS[n % SIMULADOS.length](n), modelo: 'simulado' };
}

const resp = (estado, cuerpo) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } });
const fallo = (estado, error, extra = {}) => resp(estado, { ok: false, error, ...extra });

async function nuevo(body) {
  const { imagen_base64: b64, media_type: mediaType } = body;
  if (!b64) return fallo(400, 'Falta imagen_base64');
  if (!tipoImagenValido(mediaType)) return fallo(400, 'media_type inválido');
  if (b64.length * 0.75 > MAX_BYTES_IMAGEN) return fallo(413, 'La imagen supera los 5 MB');

  let lectura;
  try { lectura = await leer({ base64: b64, mediaType }); }
  catch (e) { return fallo(e instanceof ErrorClaude ? e.estado === 500 ? 500 : 502 : 502, e.message); }

  const { datos, faltantes, alertas } = validarCheque(lectura.datos);
  if (faltantes.length) return fallo(422, 'No se pudieron leer todos los datos obligatorios: revisión manual', { faltantes, datos_extraidos: datos, alertas });
  const s = cargar();
  if (s.cheques.some((c) => c.numero_cheque === datos.numero_cheque)) return fallo(409, `El cheque ${datos.numero_cheque} ya está cargado`);

  const t = ahora();
  const cheque = { id: crypto.randomUUID(), ...datos, estado: 'Pendiente', imagen_url: `data:${mediaType};base64,${b64}`,
    inconsistencia: alertas.length > 0, observaciones: alertas.join(' | ') || null, creado_en: t, actualizado_en: t };
  delete cheque.observaciones_ia;
  s.cheques.push(cheque);
  s.historial[cheque.numero_cheque] = [{ estado_anterior: null, estado_nuevo: 'Pendiente', motivo: 'Cheque cargado', origen: 'ia', cambiado_en: t }];
  guardar(s);
  return resp(201, { ok: true, cheque, alertas });
}

function manejar(ruta, metodo, url, body) {
  const s = cargar();
  const ordenados = () => [...s.cheques].sort((a, b) => a.fecha_vencimiento.localeCompare(b.fecha_vencimiento));
  if (metodo === 'GET' && ruta === 'listar') return resp(200, ordenados());
  if (metodo === 'GET' && ruta === 'historial') {
    const h = s.historial[url.searchParams.get('numero_cheque')];
    return h ? resp(200, h) : fallo(404, 'Cheque no encontrado');
  }
  if (metodo === 'GET' && ruta === 'resumen') {
    const dias = Number(url.searchParams.get('dias') ?? 7), hoy = dia(0);
    const agrupar = (clave) => Object.values(s.cheques.reduce((acc, c) => { const k = c[clave]; (acc[k] ??= { [clave === 'estado' ? 'estado' : 'banco']: k, cantidad: 0, total: 0 }); acc[k].cantidad++; acc[k].total += c.monto; return acc; }, {}));
    const proximos = ordenados().filter((c) => c.estado === 'Pendiente').map((c) => ({ ...c, dias_restantes: Math.round((new Date(c.fecha_vencimiento) - new Date(hoy)) / 86400000) })).filter((c) => c.dias_restantes <= dias);
    return resp(200, { por_estado: agrupar('estado'), por_banco: agrupar('banco_emisor').sort((a, b) => b.total - a.total), proximos_vencimientos: proximos, inconsistentes: s.cheques.filter((c) => c.inconsistencia).length });
  }
  if (metodo === 'POST' && ruta === 'estado') {
    const c = s.cheques.find((x) => x.numero_cheque === body.numero_cheque);
    if (!ESTADOS.includes(body.estado)) return fallo(400, `estado debe ser uno de: ${ESTADOS.join(', ')}`);
    if (!c) return fallo(404, 'Cheque no encontrado');
    if (c.estado !== body.estado) {
      s.historial[c.numero_cheque].push({ estado_anterior: c.estado, estado_nuevo: body.estado, motivo: body.motivo ?? null, origen: 'manual', cambiado_en: ahora() });
      c.estado = body.estado; c.actualizado_en = ahora();
      guardar(s);
    }
    return resp(200, { ok: true, cheque: c });
  }
  return null;
}

const original = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href);
  const m = url.pathname.match(/\/cheques\/(\w+)$/);
  if (!m) return original(input, init);
  const metodo = (init.method ?? 'GET').toUpperCase();
  let body = {};
  try { body = init.body ? JSON.parse(init.body) : {}; } catch { return fallo(400, 'El cuerpo no es un JSON válido'); }
  if (metodo === 'POST' && m[1] === 'nuevo') return nuevo(body);
  return manejar(m[1], metodo, url, body) ?? fallo(404, 'No encontrado');
};

// ---- Interfaz propia de la demo ----
window.renderDemoPanel = () => {
  const hayClave = Boolean(localStorage.getItem(K_KEY));
  return `<div class="alert-box" style="margin:0 0 14px">
    <b>Modo demo.</b> ${hayClave ? 'Se usará <b>Claude de verdad</b> con tu clave.' : 'La lectura es <b>simulada</b>: cada subida muestra un caso distinto (cheque limpio, con alertas y con datos faltantes).'}
    <div style="margin-top:8px">Para leer con Claude: pegá tu clave de API de Anthropic (queda solo en este navegador; usá una con límite de gasto).</div>
    <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">
      <input id="demoKey" type="password" placeholder="sk-ant-..." autocomplete="off" style="flex:1;min-width:180px;padding:6px 8px;border:1px solid #C7BFAE;border-radius:3px" />
      <button class="btn-update" style="margin:0;padding:6px 12px" onclick="guardarClaveDemo()">Guardar</button>
      ${hayClave ? '<button class="btn-update" style="margin:0;padding:6px 12px;background:#A13D2B" onclick="borrarClaveDemo()">Quitar clave</button>' : ''}
    </div></div>`;
};
window.guardarClaveDemo = () => { const v = document.getElementById('demoKey').value.trim(); if (v) { localStorage.setItem(K_KEY, v); render(); } };
window.borrarClaveDemo = () => { localStorage.removeItem(K_KEY); render(); };
window.reiniciarDemo = () => { localStorage.removeItem(K); localStorage.removeItem(K_SIM); location.reload(); };

const barra = document.createElement('div');
barra.style.cssText = 'background:#1F2D3D;color:#F4F1EA;padding:8px 32px;font-size:12px;display:flex;gap:12px;flex-wrap:wrap;align-items:center;justify-content:space-between';
barra.innerHTML = `<span>🧪 <b>Demo online</b> · los datos son de ejemplo y se guardan solo en tu navegador</span>
  <span><a href="https://github.com/BarmanJulian/ChequesAutomaticosIA" style="color:#C98A2B">Código en GitHub</a> · <a href="#" onclick="reiniciarDemo();return false" style="color:#C98A2B">Reiniciar datos</a></span>`;
document.body.prepend(barra);
