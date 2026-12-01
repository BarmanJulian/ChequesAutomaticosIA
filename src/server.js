import { crearApp } from './app.js';

const puerto = Number(process.env.PORT ?? 3000);
if (!process.env.ANTHROPIC_API_KEY) {
  console.warn('⚠️  Falta ANTHROPIC_API_KEY: el dashboard funciona, pero no se podrán cargar cheques nuevos.');
}
const { server } = crearApp({ dbPath: process.env.DB_PATH ?? './data/cheques.db' });
server.listen(puerto, () => console.log(`Cheques IA corriendo en http://localhost:${puerto}`));
