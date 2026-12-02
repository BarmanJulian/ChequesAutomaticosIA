// Elige quién lee los cheques: LLM_PROVIDER=groq|claude, o el que tenga clave configurada (Claude primero).
import { extraerCheque } from './claude.js';
import { extraerChequeGroq } from './groq.js';

export function proveedorActivo(env = process.env) {
  const forzado = env.LLM_PROVIDER?.toLowerCase();
  if (forzado === 'groq' || forzado === 'claude') return forzado;
  if (env.ANTHROPIC_API_KEY) return 'claude';
  if (env.GROQ_API_KEY) return 'groq';
  return 'claude';
}

export const extractorPorDefecto = (img) => (proveedorActivo() === 'groq' ? extraerChequeGroq(img) : extraerCheque(img));
