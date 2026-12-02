// Lectura del cheque con Groq (API compatible con OpenAI), alternativa gratuita a Claude.
// Misma interfaz que claude.js: extraerCheque({ base64, mediaType }) -> { datos, modelo, uso }.
import { HERRAMIENTA, PROMPT, ErrorClaude } from './claude.js';

const MODELO_POR_DEFECTO = 'qwen/qwen3.8-27b'; // modelo con visión y tool use; se puede cambiar con GROQ_MODEL

export async function extraerChequeGroq({ base64, mediaType }, opciones = {}) {
  const apiKey = opciones.apiKey ?? process.env.GROQ_API_KEY;
  const model = opciones.model ?? process.env.GROQ_MODEL ?? MODELO_POR_DEFECTO;
  const baseUrl = (opciones.baseUrl ?? process.env.GROQ_BASE_URL ?? 'https://api.groq.com/openai/v1').replace(/\/$/, '');
  if (!apiKey) throw new ErrorClaude('Falta GROQ_API_KEY en el servidor', 500);

  let res;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 1024,
        tools: [{ type: 'function', function: { name: HERRAMIENTA.name, description: HERRAMIENTA.description, parameters: HERRAMIENTA.input_schema } }],
        tool_choice: { type: 'function', function: { name: HERRAMIENTA.name } },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: PROMPT },
              { type: 'image_url', image_url: { url: `data:${mediaType};base64,${base64}` } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    throw new ErrorClaude(`No se pudo conectar con la API de Groq: ${e.message}`, 502);
  }

  const cuerpo = await res.json().catch(() => ({}));
  if (!res.ok) throw new ErrorClaude(cuerpo?.error?.message ?? `La API de Groq respondió ${res.status}`, 502);

  const llamada = cuerpo.choices?.[0]?.message?.tool_calls?.find((t) => t.function?.name === HERRAMIENTA.name);
  if (!llamada) throw new ErrorClaude('Groq no devolvió datos estructurados del cheque', 502);
  let datos;
  try { datos = JSON.parse(llamada.function.arguments); }
  catch { throw new ErrorClaude('Groq devolvió datos con formato inválido', 502); }
  return { datos, modelo: cuerpo.model ?? model, uso: cuerpo.usage ?? null };
}
