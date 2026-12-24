// Crear un formateador es caro: se reutilizan.
const pesos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const pesosPrecisos = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 });

export function money(n: number): string {
  return pesos.format(n || 0);
}

export const formatARS = money;

export function moneyPreciso(n: number): string {
  return pesosPrecisos.format(n || 0);
}

export function fecha(d: Date | number | null | undefined): string {
  if (!d) return "—";
  const date = typeof d === "number" ? new Date(d * 1000) : d;
  return new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(date);
}

// Para auditorías: sin la hora, un historial de cambios no sirve de mucho.
export function fechaHora(d: Date | number | null | undefined): string {
  if (!d) return "—";
  const date = typeof d === "number" ? new Date(d * 1000) : d;
  return new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short" }).format(date);
}
