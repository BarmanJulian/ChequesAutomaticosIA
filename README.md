# Gestión de cheques con IA: de la foto al dashboard

![Node.js](https://img.shields.io/badge/Node.js_22-5FA04E?style=flat&logo=nodedotjs&logoColor=white)
![Claude](https://img.shields.io/badge/Claude_(visión)-D97757?style=flat&logo=anthropic&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?style=flat&logo=sqlite&logoColor=white)
![Tests](https://img.shields.io/badge/tests-17_passing-2F6F4E?style=flat)
![Dependencias](https://img.shields.io/badge/dependencias_npm-0-3D6FA1?style=flat)

Sacás una foto del cheque y el sistema **lo lee con Claude, valida los datos, lo guarda y lo muestra en un dashboard**, sin cargar nada a mano.

![Dashboard](docs/dashboard.png)

## Demo online

**https://barmanjulian.github.io/ChequesAutomaticosIA/**

Versión web que corre **100 % en el navegador** (sin servidor): la misma interfaz, con datos de ejemplo guardados en el propio navegador. La lectura del cheque es **simulada** (cada subida muestra un caso distinto: cheque limpio, con alertas y con datos faltantes). Si se pega una clave de API de Anthropic en la pestaña *Cargar*, lee con Claude de verdad; la clave queda solo en ese navegador.

## Qué proceso automatiza

La recepción y carga de cheques en tesorería. Antes: alguien tipea número, banco, cliente, CUIT, monto y fechas, y revisa los vencimientos en una planilla. Ahora:

1. Se sube la foto del cheque.
2. **Claude (visión)** extrae los datos y devuelve un porcentaje de confianza.
3. El sistema **valida** (CUIT, fechas, plazo, duplicados) y marca inconsistencias.
4. Se guarda en la base con su imagen y su historial de estados.
5. El dashboard muestra los **próximos vencimientos** y los totales por estado y banco.

Esta es la segunda versión del proyecto [Automatizacion-de-cheques-INGENIERIA](https://github.com/BarmanJulian/Automatizacion-de-cheques-INGENIERIA) (n8n + Gemini + Neon + Cloudinary). Se rehízo como una app autónoma que corre con una sola clave de API, porque el modelo de Gemini del original fue dado de baja.

## Cómo se usa

1. **Cargar:** en la pestaña *Cargar* se elige o se saca la foto del cheque y se toca *Analizar con Claude*.
2. **Resultado:** si está todo bien, el cheque queda guardado como *Pendiente*. Si hay algo raro (CUIT inválido, cheque vencido, confianza baja) se guarda igual pero **marcado para revisar**. Si faltan datos obligatorios, **no se guarda** y va a revisión manual.
3. **Gestión:** se busca y filtra por estado, y se cambia el estado (Pendiente, Depositado, Acreditado, Rechazado). Cada cambio queda en el historial.

| Cargar y resultado | Detalle e historial |
|---|---|
| ![Cargar](docs/cargar-resultado.png) | ![Detalle](docs/detalle.png) |

## Arquitectura

```
 Navegador (public/index.html)
      │  foto (se achica a 1600 px) en base64
      ▼
 Servidor Node (src/app.js, sin dependencias)
      │  POST /cheques/nuevo
      ├──► src/claude.js ──► API de Claude (visión + tool use forzado → JSON con esquema fijo)
      ├──► src/validar.js ──► reglas: campos obligatorios, CUIT, fechas, plazo, confianza
      └──► src/db.js ──► SQLite (cheques + historial_estados, con triggers)
                         uploads/ (imágenes)
```

- **Claude con "tool use" forzado:** la respuesta siempre es un JSON con el esquema esperado, sin parsear texto libre.
- **Validaciones propias** (no se confía ciegamente en la IA): dígito verificador del CUIT, vencimiento posterior a la emisión, plazo máximo de 360 días de un cheque diferido, cheque ya vencido, confianza menor a 80 %, número duplicado.
- **SQLite con triggers:** cada cambio de estado se registra solo en `historial_estados` (auditoría).
- **Cero dependencias de npm:** usa `node:http`, `node:sqlite` y `fetch` nativos de Node.

## Cómo correrlo

Requisitos: **Node.js 22.9 o superior** y una clave de API de Anthropic (https://console.anthropic.com/settings/keys; la API se paga aparte de la suscripción de Claude).

```bash
git clone https://github.com/BarmanJulian/ChequesAutomaticosIA.git
cd ChequesAutomaticosIA
cp .env.example .env        # y pegar ahí tu ANTHROPIC_API_KEY
npm start                   # http://localhost:3000
```

Para ver el dashboard con datos de ejemplo sin gastar API: `npm run seed`. Hay cheques de prueba para subir en `docs/cheque-ejemplo.png` y `docs/cheque-ejemplo-2027.png` (este último con fecha de pago en marzo de 2027).

La demo web está en `docs/` y se regenera con `npm run build:demo` (reutiliza `public/index.html` y el mismo código de validación y de lectura).

Variables (`.env`): `ANTHROPIC_API_KEY`, `CLAUDE_MODEL` (por defecto `claude-haiku-5-5`), `GROQ_API_KEY`, `GROQ_MODEL`, `LLM_PROVIDER` (`claude` o `groq`), `PORT`, `DB_PATH`.

### Lectura con Groq (alternativa gratuita)

La lectura del cheque se puede hacer con Groq en lugar de Claude. Con una clave de https://console.groq.com/keys en `GROQ_API_KEY` alcanza (o `LLM_PROVIDER=groq` si tenés las dos claves). El modelo por defecto es `qwen/qwen3.8-27b`, con visión y tool use. Las validaciones, la base de datos y el dashboard son los mismos. Los límites del plan gratuito los define Groq y pueden cambiar.

## Probar la API con Postman

Importá `postman/Cheques-IA.postman_collection.json` (Postman de escritorio, con el servidor corriendo en `localhost:3000`) y ejecutala con el Runner. Incluye 7 peticiones con verificaciones: salud, cargar cheque (con la foto de ejemplo en base64), error por falta de imagen, listado, resumen, cambio de estado e historial.

## API

| Método | Ruta | Qué hace |
|---|---|---|
| POST | `/cheques/nuevo` | Recibe `{ imagen_base64, media_type }`, lee, valida y guarda. 201 / 409 duplicado / 422 revisión manual / 502 falla de la IA |
| GET | `/cheques/listar` | Todos los cheques |
| POST | `/cheques/estado` | Cambia el estado `{ numero_cheque, estado, motivo? }` |
| GET | `/cheques/historial?numero_cheque=` | Movimientos de un cheque |
| GET | `/cheques/resumen?dias=7` | Totales por estado y banco, y próximos vencimientos |

## Tests

```bash
npm test
```

17 pruebas automáticas del flujo completo: lectura, validaciones, duplicados, datos faltantes, historial, caída de la API y seguridad de rutas. **Las pruebas simulan la API de Claude y la de Groq** con servidores locales que devuelve respuestas fijas, así que corren sin clave ni costo. La lectura real de fotos depende del modelo y requiere la clave.

## Limitaciones

- La calidad de la lectura depende de la foto (luz, enfoque, tachaduras). Por eso existe el porcentaje de confianza y la revisión manual.
- No tiene login ni usuarios: está pensado como demo y para uso interno detrás de una red de confianza.
- Las alertas de vencimiento se ven en el dashboard; el envío automático por email del proyecto original no se incluyó.

## Autor

**Julian Barman** · JN Desarrollo de Software · [GitHub](https://github.com/BarmanJulian) · [Portafolio](https://barmanjulian.github.io/Portafolio/)
