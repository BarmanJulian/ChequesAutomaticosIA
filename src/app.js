import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { extname, join, normalize, resolve } from 'node:path';
import { abrirDb, ESTADOS, listarCheques, buscarCheque, insertarCheque, cambiarEstado, historial, resumen } from './db.js';
import { extraerCheque, tipoImagenValido, MAX_BYTES_IMAGEN, ErrorClaude } from './claude.js';
import { validarCheque } from './validar.js';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.json': 'application/json' };
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
const MAX_BODY = Math.ceil(MAX_BYTES_IMAGEN * 1.4) + 4096; // base64 pesa ~33% más

class ErrorHttp extends Error {
  constructor(estado, mensaje, extra = {}) { super(mensaje); this.estado = estado; this.extra = extra; }
}

async function leerJson(req) {
  const partes = [];
  let total = 0;
  for await (const p of req) {
    total += p.length;
    if (total > MAX_BODY) throw new ErrorHttp(413, 'La imagen es demasiado grande (máximo 5 MB)');
    partes.push(p);
  }
  try { return JSON.parse(Buffer.concat(partes).toString('utf8') || '{}'); }
  catch { throw new ErrorHttp(400, 'El cuerpo no es un JSON válido'); }
}

export function crearApp({ dbPath = './data/cheques.db', uploadsDir = './uploads', publicDir = './public', extractor = extraerCheque } = {}) {
  const db = abrirDb(dbPath);
  const raizPublic = resolve(publicDir);
  const raizUploads = resolve(uploadsDir);

  async function nuevoCheque(req) {
    const { imagen_base64: b64, media_type: mediaType } = await leerJson(req);
    if (!b64 || typeof b64 !== 'string') throw new ErrorHttp(400, 'Falta imagen_base64');
    if (!tipoImagenValido(mediaType)) throw new ErrorHttp(400, 'media_type debe ser image/jpeg, image/png, image/webp o image/gif');
    const base64 = b64.replace(/^data:[^,]+,/, '');
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length === 0) throw new ErrorHttp(400, 'La imagen está vacía');
    if (bytes.length > MAX_BYTES_IMAGEN) throw new ErrorHttp(413, 'La imagen supera los 5 MB');

    // 1) Claude lee el cheque
    let lectura;
    try { lectura = await extractor({ base64, mediaType }); }
    catch (e) {
      if (e instanceof ErrorClaude) throw new ErrorHttp(e.estado === 500 ? 500 : 502, e.message);
      throw e;
    }

    // 2) Validación y normalización
    const { datos, faltantes, alertas } = validarCheque(lectura.datos);
    if (faltantes.length) {
      throw new ErrorHttp(422, 'No se pudieron leer todos los datos obligatorios: revisión manual', { faltantes, datos_extraidos: datos, alertas });
    }
    if (buscarCheque(db, datos.numero_cheque)) {
      throw new ErrorHttp(409, `El cheque ${datos.numero_cheque} ya está cargado`, { datos_extraidos: datos });
    }

    // 3) Guardar imagen + datos
    await mkdir(raizUploads, { recursive: true });
    const archivo = `${randomUUID()}${EXT[mediaType]}`;
    await writeFile(join(raizUploads, archivo), bytes);
    const cheque = insertarCheque(db, {
      ...datos,
      imagen_url: `/uploads/${archivo}`,
      datos_ia: JSON.stringify({ modelo: lectura.modelo, uso: lectura.uso, respuesta: lectura.datos }),
      inconsistencia: alertas.length > 0,
      observaciones: alertas.join(' | ') || null,
    });
    return { estado: 201, cuerpo: { ok: true, cheque, alertas } };
  }

  async function rutas(req, res, url) {
    const { pathname } = url;
    if (req.method === 'GET' && pathname === '/health') return { cuerpo: { ok: true } };
    if (req.method === 'GET' && pathname === '/cheques/listar') return { cuerpo: listarCheques(db) };
    if (req.method === 'GET' && pathname === '/cheques/resumen') return { cuerpo: resumen(db, Number(url.searchParams.get('dias') ?? 7)) };
    if (req.method === 'GET' && pathname === '/cheques/historial') {
      const numero = url.searchParams.get('numero_cheque');
      if (!numero || !buscarCheque(db, numero)) throw new ErrorHttp(404, 'Cheque no encontrado');
      return { cuerpo: historial(db, numero) };
    }
    if (req.method === 'POST' && pathname === '/cheques/nuevo') return nuevoCheque(req);
    if (req.method === 'POST' && pathname === '/cheques/estado') {
      const { numero_cheque: numero, estado, motivo } = await leerJson(req);
      if (!ESTADOS.includes(estado)) throw new ErrorHttp(400, `estado debe ser uno de: ${ESTADOS.join(', ')}`);
      const cheque = cambiarEstado(db, numero, estado, motivo);
      if (!cheque) throw new ErrorHttp(404, 'Cheque no encontrado');
      return { cuerpo: { ok: true, cheque } };
    }
    return null;
  }

  async function estatico(res, pathname) {
    const esUpload = pathname.startsWith('/uploads/');
    const raiz = esUpload ? raizUploads : raizPublic;
    const relativo = esUpload ? pathname.slice('/uploads/'.length) : (pathname === '/' ? 'index.html' : pathname.slice(1));
    const ruta = resolve(raiz, normalize(relativo));
    if (!ruta.startsWith(raiz)) return false; // evita path traversal
    try {
      const contenido = await readFile(ruta);
      res.writeHead(200, { 'content-type': MIME[extname(ruta)] ?? 'application/octet-stream' });
      res.end(contenido);
      return true;
    } catch { return false; }
  }

  const server = createServer(async (req, res) => {
    const enviar = (estado, cuerpo) => {
      res.writeHead(estado, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(cuerpo));
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      const r = await rutas(req, res, url);
      if (r) return enviar(r.estado ?? 200, r.cuerpo);
      if (req.method === 'GET' && (await estatico(res, url.pathname))) return;
      enviar(404, { ok: false, error: 'No encontrado' });
    } catch (e) {
      if (e instanceof ErrorHttp) return enviar(e.estado, { ok: false, error: e.message, ...e.extra });
      console.error(e);
      enviar(500, { ok: false, error: 'Error interno del servidor' });
    }
  });
  server.on('close', () => db.close());
  return { server, db };
}
