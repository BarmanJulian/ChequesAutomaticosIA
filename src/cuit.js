// Validación de CUIT/CUIL argentino (11 dígitos, dígito verificador módulo 11).
export function normalizarCuit(valor) {
  if (valor == null) return null;
  const d = String(valor).replace(/\D/g, '');
  if (d.length !== 11) return String(valor).trim() || null;
  return `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}`;
}

export function cuitValido(valor) {
  const d = String(valor ?? '').replace(/\D/g, '');
  if (d.length !== 11) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((acc, p, i) => acc + p * Number(d[i]), 0);
  let verificador = 11 - (suma % 11);
  if (verificador === 11) verificador = 0;
  if (verificador === 10) return false;
  return verificador === Number(d[10]);
}
