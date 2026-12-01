import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const ESTADOS = ['Pendiente', 'Depositado', 'Acreditado', 'Rechazado'];

export function abrirDb(ruta = './data/cheques.db') {
  if (ruta !== ':memory:') mkdirSync(dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS cheques (
      id                   TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
      numero_cheque        TEXT NOT NULL UNIQUE,
      banco_emisor         TEXT NOT NULL,
      cliente_razon_social TEXT NOT NULL,
      cuit                 TEXT,
      monto                REAL NOT NULL CHECK (monto > 0),
      fecha_emision        TEXT NOT NULL,
      fecha_vencimiento    TEXT NOT NULL,
      estado               TEXT NOT NULL DEFAULT 'Pendiente'
                           CHECK (estado IN ('Pendiente','Depositado','Acreditado','Rechazado')),
      imagen_url           TEXT,
      datos_ia             TEXT,                -- respuesta cruda de Claude (JSON)
      confianza_ia         REAL,                -- 0 a 1
      inconsistencia       INTEGER NOT NULL DEFAULT 0,
      observaciones        TEXT,
      creado_en            TEXT NOT NULL DEFAULT (datetime('now')),
      actualizado_en       TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS historial_estados (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      cheque_id       TEXT NOT NULL REFERENCES cheques(id) ON DELETE CASCADE,
      estado_anterior TEXT,
      estado_nuevo    TEXT NOT NULL,
      motivo          TEXT,
      origen          TEXT NOT NULL DEFAULT 'manual',
      cambiado_en     TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Cada vez que cambia el estado se guarda en el historial (auditoría)
    CREATE TRIGGER IF NOT EXISTS trg_historial_estado
    AFTER UPDATE OF estado ON cheques
    WHEN OLD.estado IS NOT NEW.estado
    BEGIN
      INSERT INTO historial_estados (cheque_id, estado_anterior, estado_nuevo)
      VALUES (NEW.id, OLD.estado, NEW.estado);
      UPDATE cheques SET actualizado_en = datetime('now') WHERE id = NEW.id;
    END;

    -- Alta del cheque: queda registrado como el primer movimiento
    CREATE TRIGGER IF NOT EXISTS trg_historial_alta
    AFTER INSERT ON cheques
    BEGIN
      INSERT INTO historial_estados (cheque_id, estado_anterior, estado_nuevo, origen, motivo)
      VALUES (NEW.id, NULL, NEW.estado, 'ia', 'Cheque cargado');
    END;

    CREATE VIEW IF NOT EXISTS v_proximos_vencimientos AS
      SELECT numero_cheque, cliente_razon_social, banco_emisor, monto, fecha_vencimiento,
             CAST(julianday(fecha_vencimiento) - julianday(date('now')) AS INTEGER) AS dias_restantes
      FROM cheques WHERE estado = 'Pendiente' ORDER BY fecha_vencimiento;
  `);
  return db;
}

const aObjeto = (fila) => (fila ? { ...fila, inconsistencia: Boolean(fila.inconsistencia) } : null);

export function listarCheques(db) {
  return db.prepare('SELECT * FROM cheques ORDER BY fecha_vencimiento ASC').all().map(aObjeto);
}

export function buscarCheque(db, numero) {
  return aObjeto(db.prepare('SELECT * FROM cheques WHERE numero_cheque = ?').get(numero));
}

export function insertarCheque(db, c) {
  db.prepare(
    `INSERT INTO cheques (numero_cheque, banco_emisor, cliente_razon_social, cuit, monto, fecha_emision,
       fecha_vencimiento, imagen_url, datos_ia, confianza_ia, inconsistencia, observaciones)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(c.numero_cheque, c.banco_emisor, c.cliente_razon_social, c.cuit, c.monto, c.fecha_emision,
        c.fecha_vencimiento, c.imagen_url ?? null, c.datos_ia ?? null, c.confianza_ia, c.inconsistencia ? 1 : 0, c.observaciones ?? null);
  return buscarCheque(db, c.numero_cheque);
}

export function cambiarEstado(db, numero, estado, motivo = null) {
  const actual = buscarCheque(db, numero);
  if (!actual) return null;
  db.prepare('UPDATE cheques SET estado = ? WHERE numero_cheque = ?').run(estado, numero);
  if (motivo) {
    db.prepare(`UPDATE historial_estados SET motivo = ? WHERE id = (SELECT max(id) FROM historial_estados WHERE cheque_id = ?)`).run(motivo, actual.id);
  }
  return buscarCheque(db, numero);
}

export function historial(db, numero) {
  return db.prepare(
    `SELECT h.estado_anterior, h.estado_nuevo, h.motivo, h.origen, h.cambiado_en
     FROM historial_estados h JOIN cheques c ON c.id = h.cheque_id
     WHERE c.numero_cheque = ? ORDER BY h.id`
  ).all(numero).map((f) => ({ ...f }));
}

export function resumen(db, diasAlerta = 7) {
  const porEstado = db.prepare('SELECT estado, COUNT(*) AS cantidad, COALESCE(SUM(monto),0) AS total FROM cheques GROUP BY estado').all().map((f) => ({ ...f }));
  const porBanco = db.prepare('SELECT banco_emisor AS banco, COUNT(*) AS cantidad, SUM(monto) AS total FROM cheques GROUP BY banco_emisor ORDER BY total DESC').all().map((f) => ({ ...f }));
  const proximos = db.prepare('SELECT * FROM v_proximos_vencimientos WHERE dias_restantes <= ?').all(diasAlerta).map((f) => ({ ...f }));
  const inconsistentes = db.prepare('SELECT COUNT(*) AS n FROM cheques WHERE inconsistencia = 1').get().n;
  return { por_estado: porEstado, por_banco: porBanco, proximos_vencimientos: proximos, inconsistentes };
}
