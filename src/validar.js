import { cuitValido, normalizarCuit } from './cuit.js';

const REQUERIDOS = ['numero_cheque', 'banco_emisor', 'cliente_razon_social', 'monto', 'fecha_emision', 'fecha_vencimiento'];
const DIAS_MAX_PAGO_DIFERIDO = 360;
const CONFIANZA_MINIMA = 0.8;

function esFechaISO(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const dias = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);

/**
 * Normaliza lo que devolvió la IA y decide:
 *  - faltantes: campos obligatorios que no se pudieron leer (el cheque NO se guarda, va a revisión manual)
 *  - alertas: cosas raras (se guarda igual, marcado como inconsistencia)
 */
export function validarCheque(crudo, hoy = new Date().toISOString().slice(0, 10)) {
  const texto = (v) => (v == null ? null : String(v).trim() || null);
  const monto = typeof crudo.monto === 'number' ? crudo.monto : Number(String(crudo.monto ?? '').replace(/[^\d.-]/g, ''));

  const datos = {
    numero_cheque: texto(crudo.numero_cheque)?.replace(/\s+/g, '') ?? null,
    banco_emisor: texto(crudo.banco_emisor),
    cliente_razon_social: texto(crudo.cliente_razon_social),
    cuit: normalizarCuit(crudo.cuit),
    monto: Number.isFinite(monto) && monto > 0 ? Math.round(monto * 100) / 100 : null,
    fecha_emision: esFechaISO(crudo.fecha_emision) ? crudo.fecha_emision : null,
    fecha_vencimiento: esFechaISO(crudo.fecha_vencimiento) ? crudo.fecha_vencimiento : null,
    confianza_ia: typeof crudo.confianza === 'number' ? Math.min(1, Math.max(0, crudo.confianza)) : null,
    observaciones_ia: texto(crudo.observaciones),
  };

  const faltantes = REQUERIDOS.filter((k) => datos[k] == null);
  const alertas = [];

  if (datos.cuit && !cuitValido(datos.cuit)) alertas.push('CUIT con dígito verificador inválido');
  if (!datos.cuit) alertas.push('No se pudo leer el CUIT');
  if (datos.fecha_emision && datos.fecha_vencimiento) {
    if (datos.fecha_vencimiento < datos.fecha_emision) alertas.push('La fecha de vencimiento es anterior a la emisión');
    else if (dias(datos.fecha_emision, datos.fecha_vencimiento) > DIAS_MAX_PAGO_DIFERIDO)
      alertas.push(`Plazo mayor a ${DIAS_MAX_PAGO_DIFERIDO} días (máximo de un cheque de pago diferido)`);
  }
  if (datos.fecha_vencimiento && datos.fecha_vencimiento < hoy) alertas.push('El cheque ya está vencido al momento de cargarlo');
  if (datos.confianza_ia != null && datos.confianza_ia < CONFIANZA_MINIMA)
    alertas.push(`Confianza de la IA baja (${Math.round(datos.confianza_ia * 100)}%): revisar a mano`);
  if (datos.observaciones_ia) alertas.push(`La IA observó: ${datos.observaciones_ia}`);

  return { datos, faltantes, alertas };
}
