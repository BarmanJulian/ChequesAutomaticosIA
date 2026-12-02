import { crearApp } from './app.js';
import { extractorPorDefecto, proveedorActivo } from './extractor.js';

const puerto = Number(process.env.PORT ?? 3000);
const proveedor = proveedorActivo();
const claveFalta = proveedor === 'groq' ? !process.env.GROQ_API_KEY : !process.env.ANTHROPIC_API_KEY;
if (claveFalta) {
  console.warn(`⚠️  Falta ${proveedor === 'groq' ? 'GROQ_API_KEY' : 'ANTHROPIC_API_KEY'}: el dashboard funciona, pero no se podrán cargar cheques nuevos.`);
}
const { server } = crearApp({ dbPath: process.env.DB_PATH ?? './data/cheques.db', extractor: extractorPorDefecto });
server.listen(puerto, () => console.log(`Cheques IA corriendo en http://localhost:${puerto} (lectura con ${proveedor})`));
