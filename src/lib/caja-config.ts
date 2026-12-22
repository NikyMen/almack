// Configuración de perfiles de caja. Sin dependencias de Node: se usa en el
// servidor, en la migración y en los formularios del navegador.
// Los perfiles guardados con más campos se siguen leyendo: el resto se ignora.
import { z } from "zod";

const monto = z.number().finite().min(0).max(1e12).refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Usá hasta dos decimales.");

export const configCajaSchema = z.object({
  // Mayorista: precios por escala de cantidad, mínimos y bultos por producto.
  venta: z.enum(["minorista", "mayorista"]).default("minorista"),
  // Monto mínimo de cada venta mayorista; 0 = sin mínimo.
  minimoCompra: monto.default(0),
});
export type ConfigCaja = z.infer<typeof configCajaSchema>;
export const CONFIG_POR_DEFECTO: ConfigCaja = configCajaSchema.parse({});

export function leerConfigCaja(json: string | null | undefined): ConfigCaja {
  try {
    const r = configCajaSchema.safeParse(JSON.parse(json || "{}"));
    return r.success ? r.data : CONFIG_POR_DEFECTO;
  } catch { return CONFIG_POR_DEFECTO; }
}
export function validarConfigCaja(valor: unknown): ConfigCaja {
  const r = configCajaSchema.safeParse(valor);
  if (!r.success) throw new Error(r.error.issues[0]?.message ?? "Revisá la configuración.");
  return r.data;
}

export const ETIQUETAS_VENTA = { minorista: "Minorista (precio de venta)", mayorista: "Mayorista (escalas, mínimos y bultos)" } as const;
