// Configuración de perfiles de caja. Sin dependencias de Node: se usa en el
// servidor, en la migración y en los formularios del navegador.
import { z } from "zod";

export const ZONA_CAJA = "America/Argentina/Buenos_Aires";
// Argentina no aplica horario de verano desde 2009: el inicio del día local es UTC-3.
const OFFSET_AR = "-03:00";

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Usá el formato HH:MM.");
const monto = z.number().finite().min(0).max(1e12).refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Usá hasta dos decimales.");

export const franjaSchema = z.object({
  nombre: z.string().trim().min(1, "Poné un nombre a cada franja.").max(40),
  desde: hora,
  hasta: hora,
});
export const casoFondoSchema = z.object({
  nombre: z.string().trim().min(1, "Poné un nombre a cada caso de fondo fijo.").max(60),
  monto,
  // Todas las condiciones marcadas tienen que cumplirse. Un caso sin condiciones se aplica siempre.
  primeraDelDia: z.boolean().default(false),
  dias: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  franjas: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  trasRetiroAdmin: z.boolean().default(false),
});
export const MEDIOS_DECLARABLES = ["tarjeta", "qr"] as const;
export type MedioDeclarable = (typeof MEDIOS_DECLARABLES)[number];

export const configCajaSchema = z.object({
  franjas: z.array(franjaSchema).max(12).default([]),
  casos: z.array(casoFondoSchema).max(20).default([]),
  // Con fondo fijo, la apertura puede omitir el conteo.
  conteoAperturaFijo: z.enum(["con_conteo", "sin_conteo"]).default("con_conteo"),
  modoCierre: z.enum(["ciego_motivo", "ciego", "visible"]).default("ciego_motivo"),
  // El efectivo siempre se cuenta; estos medios se declaran además.
  mediosCierre: z.array(z.enum(MEDIOS_DECLARABLES)).default([]),
  traspaso: z.enum(["doble_conteo", "cerrar_abrir", "sin_conteo"]).default("doble_conteo"),
  olvido: z.enum(["alerta", "bloqueo", "cierre_automatico"]).default("alerta"),
  tolerancia: monto.default(0),
  // Mayorista: precios por escala de cantidad, mínimos y bultos por producto.
  venta: z.enum(["minorista", "mayorista"]).default("minorista"),
  // Monto mínimo de cada venta mayorista; 0 = sin mínimo.
  minimoCompra: monto.default(0),
}).superRefine((c, ctx) => {
  const nombres = new Set<string>();
  for (const f of c.franjas) {
    if (f.desde === f.hasta) ctx.addIssue({ code: "custom", message: `La franja "${f.nombre}" debe tener horarios distintos.` });
    const clave = f.nombre.toLowerCase();
    if (nombres.has(clave)) ctx.addIssue({ code: "custom", message: `La franja "${f.nombre}" está repetida.` });
    nombres.add(clave);
  }
  for (const caso of c.casos) for (const f of caso.franjas)
    if (!nombres.has(f.toLowerCase())) ctx.addIssue({ code: "custom", message: `El caso "${caso.nombre}" usa una franja que no existe: ${f}.` });
});
export type ConfigCaja = z.infer<typeof configCajaSchema>;
export type CasoFondo = z.infer<typeof casoFondoSchema>;
export type Franja = z.infer<typeof franjaSchema>;

// Reproduce el funcionamiento anterior a los perfiles, sin aprobaciones.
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

export const DIAS_SEMANA = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
export const ETIQUETAS = {
  conteoAperturaFijo: { con_conteo: "Contar igual el efectivo", sin_conteo: "Abrir sin conteo" },
  modoCierre: { ciego_motivo: "A ciegas, motivo si falta", ciego: "A ciegas, sin motivo", visible: "Muestra esperado y diferencia" },
  traspaso: { doble_conteo: "Doble conteo (saliente y entrante)", cerrar_abrir: "Cerrar y abrir nueva", sin_conteo: "Traspaso sin conteo" },
  olvido: { alerta: "Solo alerta", bloqueo: "Alerta y bloqueo hasta cerrar", cierre_automatico: "Cierre automático sin conteo" },
  medios: { tarjeta: "Tarjeta (cierre de lote)", qr: "QR / billeteras" },
  venta: { minorista: "Minorista (precio de venta)", mayorista: "Mayorista (escalas, mínimos y bultos)" },
} as const;

// ---------------------------------------------------------------------------
// Hora local de la caja
// ---------------------------------------------------------------------------
const formato = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA_CAJA, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" });
const DIAS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function partesLocales(fecha: Date) {
  const p = Object.fromEntries(formato.formatToParts(fecha).map(x => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, minutos: Number(p.hour) * 60 + Number(p.minute), diaSemana: DIAS_EN.indexOf(p.weekday) };
}
const aMinutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
function instanteLocal(fecha: string, minutos: number, diasExtra = 0) {
  const base = new Date(`${fecha}T00:00:00${OFFSET_AR}`).getTime();
  return new Date(base + (diasExtra * 1440 + minutos) * 60_000);
}
export function inicioDelDia(fecha: Date) {
  return instanteLocal(partesLocales(fecha).fecha, 0);
}
export function franjaActual(franjas: Franja[], fecha: Date): Franja | null {
  const { minutos } = partesLocales(fecha);
  return franjas.find(f => {
    const d = aMinutos(f.desde), h = aMinutos(f.hasta);
    return d < h ? minutos >= d && minutos < h : minutos >= d || minutos < h;
  }) ?? null;
}
// Momento en que la caja debería estar cerrada: el fin de su franja o la medianoche del día de apertura.
export function vencimientoTurno(franja: Franja | null, apertura: Date) {
  const { fecha, minutos } = partesLocales(apertura);
  if (!franja) return instanteLocal(fecha, 0, 1);
  const d = aMinutos(franja.desde), h = aMinutos(franja.hasta);
  if (d < h) return instanteLocal(fecha, h);
  return minutos >= d ? instanteLocal(fecha, h, 1) : instanteLocal(fecha, h);
}
export type ContextoApertura = { ahora: Date; franja: Franja | null; esPrimeraDelDia: boolean; huboRetiroAdmin: boolean };
export function casoAplicable(casos: CasoFondo[], c: ContextoApertura): CasoFondo | null {
  const dia = partesLocales(c.ahora).diaSemana;
  return casos.find(caso =>
    (!caso.primeraDelDia || c.esPrimeraDelDia)
    && (!caso.dias.length || caso.dias.includes(dia))
    && (!caso.franjas.length || (!!c.franja && caso.franjas.some(f => f.toLowerCase() === c.franja!.nombre.toLowerCase())))
    && (!caso.trasRetiroAdmin || c.huboRetiroAdmin)
  ) ?? null;
}
