// Carga cheques de EJEMPLO para probar el dashboard sin usar la API de Claude.
import { abrirDb, insertarCheque, cambiarEstado, buscarCheque } from '../src/db.js';

const db = abrirDb(process.env.DB_PATH ?? './data/cheques.db');
const hoy = new Date();
const f = (dias) => new Date(hoy.getTime() + dias * 86400000).toISOString().slice(0, 10);

// Genera un CUIT con dígito verificador válido a partir de 10 dígitos
function cuit(base10) {
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = [...base10].reduce((a, d, i) => a + pesos[i] * Number(d), 0);
  let v = 11 - (suma % 11); if (v === 11) v = 0;
  return `${base10.slice(0, 2)}-${base10.slice(2)}-${v}`;
}

const demo = [
  ['00481235', 'Banco Nación', 'Ferretería Del Centro S.R.L.', '3071234567', 185000, -20, 2, 'Pendiente', 0.96],
  ['00922310', 'Banco Galicia', 'Distribuidora Sierras S.A.', '3070111222', 420500, -15, 5, 'Pendiente', 0.91],
  ['00133487', 'Banco Santander', 'Construcciones Ruiz', '2030555666', 98000, -30, 9, 'Pendiente', 0.78],
  ['00774120', 'Banco Nación', 'Agro Insumos del Sur', '3069888777', 660000, -40, -3, 'Depositado', 0.97],
  ['00655009', 'Banco Macro', 'Transporte Ledesma', '3065432198', 230000, -50, -10, 'Acreditado', 0.94],
  ['00311876', 'Banco Galicia', 'Panadería La Espiga', '2728999111', 54000, -45, -8, 'Rechazado', 0.88],
];
for (const [n, banco, cliente, base, monto, em, ve, estado, conf] of demo) {
  if (buscarCheque(db, n)) continue;
  insertarCheque(db, {
    numero_cheque: n, banco_emisor: banco, cliente_razon_social: cliente, cuit: cuit(base), monto,
    fecha_emision: f(em), fecha_vencimiento: f(ve), confianza_ia: conf,
    inconsistencia: conf < 0.8, observaciones: conf < 0.8 ? 'Confianza de la IA baja: revisar a mano' : null,
  });
  if (estado !== 'Pendiente') cambiarEstado(db, n, estado);
}
console.log('Cheques de ejemplo cargados.');
