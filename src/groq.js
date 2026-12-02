// Lectura del cheque con Groq (API compatible con OpenAI), alternativa gratuita a Claude.
// Misma interfaz que claude.js: extraerCheque({ base64, mediaType }) -> { datos, modelo, uso }.
import { HERRAMIENTA, PROMPT, ErrorClaude } from './claude.js';

const MODELO_POR_DEFECTO = 'qwen/qwen3.8-27b'; // modelo con visión y tool use; se puede cambiar con GROQ_MODEL

export async function extraerChequeGroq({ base64, mediaType }, opciones = {}) {
  const apiKey = opciones.apiKey ?? process.env.GROQ_API_KEY;
  const model = opciones.model ?? process.env.GROQ_MODEL ?? MODELO_POR_DEFECTO;
  const baseUrl = (opciones.baseUrl ?? process.env.GROQ_BASE_URL ?? 'https://api.groq.com/openai/v1').replace(/\/$/, '');
  if (!apiKey) throw new ErrorClaude('Falta GROQ_API_KEY en el servidor', 500);

  // El plan gratuito de Groq limita los tokens de salida por minuto (1000), así que se pide poco
  const maxTokens = Number(opciones.maxTokens ?? process.env.GROQ_MAX_TOKENS ?? 400);
  const encabezados = { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` };
  const imagen = { type: 'image_url', image_url: { url: `data:${mediaType};base64,${base64}` } };
  const depurar = (etiqueta, x) => { if (process.env.DEBUG_LLM) console.log(`[groq:${etiqueta}]`, JSON.stringify(x)?.slice(0, 1500)); };

  async function llamar(cuerpoExtra, texto) {
    let res;
    try {
      res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: encabezados,
        body: JSON.stringify({ model, temperature: 0, max_tokens: maxTokens, ...cuerpoExtra, messages: [{ role: 'user', content: [{ type: 'text', text: texto }, imagen] }] }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      throw new ErrorClaude(`No se pudo conectar con la API de Groq: ${e.message}`, 502);
    }
    const cuerpo = await res.json().catch(() => ({}));
    depurar(`respuesta-${res.status}`, cuerpo);
    if (!res.ok) throw new ErrorClaude(cuerpo?.error?.message ?? `La API de Groq respondió ${res.status}`, 502);
    return cuerpo;
  }

  // Intento 1: tool use forzado (esquema simplificado: sin tipos "null", que algunos modelos abiertos no manejan bien)
  const cuerpo1 = await llamar({
    tools: [{ type: 'function', function: { name: HERRAMIENTA.name, description: HERRAMIENTA.description, parameters: esquemaSimple() } }],
    tool_choice: { type: 'function', function: { name: HERRAMIENTA.name } },
  }, PROMPT);
  let datos = null;
  const llamada = cuerpo1.choices?.[0]?.message?.tool_calls?.find((t) => t.function?.name === HERRAMIENTA.name);
  if (llamada) { try { datos = JSON.parse(llamada.function.arguments); } catch { datos = null; } }
  let usado = cuerpo1;

  // Intento 2: modo JSON, si la primera respuesta no trae nada utilizable
  if (!tieneDatos(datos)) {
    const claves = Object.keys(HERRAMIENTA.input_schema.properties).join(', ');
    const cuerpo2 = await llamar({ response_format: { type: 'json_object' } },
      `${PROMPT}\n\nRespondé SOLO con un objeto JSON con exactamente estas claves: ${claves}. Usá null en lo que no se vea.`);
    const texto = cuerpo2.choices?.[0]?.message?.content ?? '';
    try { datos = JSON.parse(texto.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()); } catch { /* queda el resultado anterior */ }
    usado = cuerpo2;
  }
  if (!datos || typeof datos !== 'object') throw new ErrorClaude('Groq no devolvió datos estructurados del cheque', 502);
  return { datos, modelo: usado.model ?? model, uso: usado.usage ?? null };
}

const OBLIGATORIOS = ['numero_cheque', 'banco_emisor', 'cliente_razon_social', 'monto', 'fecha_emision', 'fecha_vencimiento'];
function tieneDatos(d) {
  return !!d && typeof d === 'object' && OBLIGATORIOS.some((k) => d[k] !== null && d[k] !== undefined && d[k] !== '');
}

// Mismo esquema, pero con tipos simples ("string" en vez de ["string","null"]); lo opcional se indica en la descripción
function esquemaSimple() {
  const props = {};
  for (const [k, v] of Object.entries(HERRAMIENTA.input_schema.properties)) {
    const tipo = Array.isArray(v.type) ? v.type.find((t) => t !== 'null') : v.type;
    props[k] = { ...v, type: tipo, ...(Array.isArray(v.type) ? { description: `${v.description} (null si no se ve)` } : {}) };
  }
  return { ...HERRAMIENTA.input_schema, properties: props };
}
