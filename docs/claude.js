// Lectura del cheque con Claude (visión) usando la API de Mensajes de Anthropic.
// Se usa "tool use" forzado para que la respuesta sea siempre un JSON con el esquema esperado.

const TIPOS_OK = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const MAX_BYTES_IMAGEN = 5 * 1024 * 1024; // límite de la API por imagen

export const HERRAMIENTA = {
  name: 'registrar_cheque',
  description: 'Registra los datos leídos de la imagen de un cheque argentino.',
  input_schema: {
    type: 'object',
    properties: {
      numero_cheque: { type: ['string', 'null'], description: 'Número del cheque, solo dígitos' },
      banco_emisor: { type: ['string', 'null'], description: 'Banco contra el que está librado' },
      cliente_razon_social: { type: ['string', 'null'], description: 'Nombre o razón social del librador (quien firma el cheque)' },
      cuit: { type: ['string', 'null'], description: 'CUIT/CUIL del librador, 11 dígitos' },
      monto: { type: ['number', 'null'], description: 'Importe en pesos, como número (sin símbolo ni separadores de miles)' },
      fecha_emision: { type: ['string', 'null'], description: 'Fecha de emisión, formato YYYY-MM-DD' },
      fecha_vencimiento: { type: ['string', 'null'], description: 'Fecha de pago/vencimiento, formato YYYY-MM-DD' },
      confianza: { type: 'number', minimum: 0, maximum: 1, description: 'Qué tan seguro estás de la lectura completa, de 0 a 1' },
      observaciones: { type: ['string', 'null'], description: 'Problemas de lectura: tachaduras, montos que no coinciden en letras y números, zonas ilegibles' },
    },
    required: ['numero_cheque', 'banco_emisor', 'cliente_razon_social', 'monto', 'fecha_emision', 'fecha_vencimiento', 'confianza'],
  },
};

export const PROMPT = `Leé el cheque de la imagen y registrá sus datos con la herramienta registrar_cheque.
Reglas:
- No inventes datos: si un campo no se ve o es dudoso, devolvelo en null y explicalo en "observaciones".
- Si el monto en números no coincide con el monto en letras, usá el de números y avisalo en "observaciones".
- Las fechas van en formato YYYY-MM-DD.
- "confianza" refleja qué tan legible y completo estaba el cheque (1 = perfectamente legible).`;

export class ErrorClaude extends Error {
  constructor(mensaje, estado) {
    super(mensaje);
    this.estado = estado;
  }
}

export function tipoImagenValido(mediaType) {
  return TIPOS_OK.includes(mediaType);
}

export async function extraerCheque({ base64, mediaType }, opciones = {}) {
  const apiKey = opciones.apiKey ?? process.env.ANTHROPIC_API_KEY;
  const model = opciones.model ?? process.env.CLAUDE_MODEL ?? 'claude-haiku-5-5';
  const baseUrl = (opciones.baseUrl ?? process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com').replace(/\/$/, '');
  if (!apiKey) throw new ErrorClaude('Falta ANTHROPIC_API_KEY en el servidor', 500);

  let res;
  try {
    res = await fetch(`${baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        // Solo para la demo web: permite llamar a la API directo desde el navegador
        ...(opciones.navegador ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {}),
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        tools: [HERRAMIENTA],
        tool_choice: { type: 'tool', name: HERRAMIENTA.name },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } },
              { type: 'text', text: PROMPT },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    throw new ErrorClaude(`No se pudo conectar con la API de Claude: ${e.message}`, 502);
  }

  const cuerpo = await res.json().catch(() => ({}));
  if (!res.ok) throw new ErrorClaude(cuerpo?.error?.message ?? `La API de Claude respondió ${res.status}`, 502);

  const bloque = (cuerpo.content ?? []).find((b) => b.type === 'tool_use' && b.name === HERRAMIENTA.name);
  if (!bloque) throw new ErrorClaude('Claude no devolvió datos estructurados del cheque', 502);
  return { datos: bloque.input, modelo: cuerpo.model ?? model, uso: cuerpo.usage ?? null };
}
