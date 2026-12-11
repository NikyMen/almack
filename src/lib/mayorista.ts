// Reglas de venta mayorista. Sin dependencias de Node: se usa en el servidor
// (venderEnCaja, Stock) y en el punto de venta del navegador.
import { z } from "zod";

const redondear = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const cantidad = z.number().finite().positive("Las cantidades tienen que ser mayores a cero.").max(1e7);
const precio = z.number().finite().positive("Los precios tienen que ser mayores a cero.").max(1e12)
  .refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Usá precios con hasta dos decimales.");

export const escalaSchema = z.object({ desde: cantidad, precio });
export type Escala = z.infer<typeof escalaSchema>;

export const condicionesSchema = z.object({
  escalas: z.array(escalaSchema).max(10, "Cargá hasta 10 escalas.").default([]),
  minimo: z.number().finite().min(0).max(1e7).default(0),
  unidadesBulto: z.number().finite().min(0).max(1e6).default(0),
  soloBulto: z.boolean().default(false),
}).superRefine((c, ctx) => {
  const desdes = c.escalas.map(e => e.desde);
  if (new Set(desdes).size !== desdes.length) ctx.addIssue({ code: "custom", message: "Hay dos escalas con la misma cantidad." });
  const ordenadas = [...c.escalas].sort((a, b) => a.desde - b.desde);
  for (let i = 1; i < ordenadas.length; i++)
    if (ordenadas[i].precio >= ordenadas[i - 1].precio) ctx.addIssue({ code: "custom", message: `La escala desde ${ordenadas[i].desde} debe tener un precio menor que la anterior.` });
  if (c.soloBulto && !(c.unidadesBulto > 0)) ctx.addIssue({ code: "custom", message: "Indicá cuántas unidades trae el bulto para vender solo bultos cerrados." });
});
export type CondicionesMayorista = z.infer<typeof condicionesSchema>;

export const SIN_CONDICIONES: CondicionesMayorista = { escalas: [], minimo: 0, unidadesBulto: 0, soloBulto: false };

export function validarCondiciones(valor: unknown): CondicionesMayorista {
  const r = condicionesSchema.safeParse(valor);
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? "Revisá las condiciones mayoristas.");
  return { ...r.data, escalas: [...r.data.escalas].sort((a, b) => a.desde - b.desde) };
}

export function leerEscalas(json: string | null | undefined): Escala[] {
  try {
    const r = z.array(escalaSchema).safeParse(JSON.parse(json || "[]"));
    return r.success ? [...r.data].sort((a, b) => a.desde - b.desde) : [];
  } catch { return []; }
}

// Precio unitario: la escala más alta alcanzada; por debajo de la primera, el precio de venta.
export function precioMayorista(precioVenta: number, escalas: Escala[], cant: number) {
  let resultado = precioVenta;
  for (const e of escalas) if (cant + 1e-9 >= e.desde) resultado = e.precio;
  return resultado;
}

// Próxima escala, para avisar en caja cuánto falta para bajar el precio.
export function proximaEscala(escalas: Escala[], cant: number) {
  return escalas.find(e => e.desde > cant + 1e-9) ?? null;
}

const esMultiplo = (cant: number, bulto: number) => {
  const cociente = cant / bulto;
  return Math.abs(cociente - Math.round(cociente)) < 1e-6;
};

// Problema de una línea del pedido o null si se puede vender.
export function problemaLinea(nombre: string, cant: number, c: Pick<CondicionesMayorista, "minimo" | "unidadesBulto" | "soloBulto">) {
  if (c.minimo > 0 && cant + 1e-9 < c.minimo) return `"${nombre}" se vende desde ${c.minimo} en mayorista.`;
  if (c.soloBulto && c.unidadesBulto > 0 && !esMultiplo(cant, c.unidadesBulto)) return `"${nombre}" se vende por bulto cerrado de ${c.unidadesBulto}.`;
  return null;
}

export function problemaTotal(total: number, minimoCompra: number) {
  if (minimoCompra > 0 && redondear(total) + 1e-9 < minimoCompra) return `La compra mayorista mínima es de $${minimoCompra.toLocaleString("es-AR")}.`;
  return null;
}
