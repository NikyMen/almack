import { db, cajas, cajaTurnos, cajaMovimientos, cajaTraspasos, ventas, ventaItems, ventaDevoluciones, productos, stockSucursal, promociones, cambiosPrecio, cajaPerfiles, cajaAccesos, productoMayorista } from "@/db";
import { cotizarPromocion } from "@/lib/promociones";
import { and, eq, or, sql, desc, asc, inArray } from "drizzle-orm";
import { leerConfigCaja, type ConfigCaja } from "./caja-config";
import { cantidadValida, redondearCantidad } from "@/lib/cantidades";
import { leerEscalas, precioMayorista, problemaLinea, problemaTotal } from "@/lib/mayorista";
export type CajaTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
// El cliente SQLite embebido comparte conexión; serializamos sus operaciones
// de caja. En Turso, cada transacción usa el aislamiento del servidor.
let colaLocal: Promise<void> = Promise.resolve();
function transaccionCaja<T>(operacion: (tx: CajaTx) => Promise<T>): Promise<T> {
  if (!(process.env.TURSO_DATABASE_URL?.trim() || "file:gestoria.db").startsWith("file:")) return db.transaction(operacion);
  const resultado = colaLocal.then(() => db.transaction(operacion));
  colaLocal = resultado.then(() => {}, () => {});
  return resultado;
}
const redondear = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function validarMonto(n: number, positivo = false) {
  if (!Number.isFinite(n) || n < 0 || (positivo && n === 0) || n > 1e12 || Math.abs(n - redondear(n)) > 0.000001) throw new Error("Ingresá un importe válido con hasta dos decimales.");
}
async function cajaPredicado(sucursalId: number, cajaId: number | undefined, executor: CajaTx | typeof db) {
  if (cajaId !== undefined) return cajaId;
  const [primera] = await executor.select({ id: cajas.id }).from(cajas).where(and(eq(cajas.sucursalId, sucursalId), eq(cajas.numero, 1))).limit(1);
  return primera?.id ?? 0;
}
export async function cajaAbierta(sucursalId: number, executor: CajaTx | typeof db = db, cajaId?: number) {
  const id = await cajaPredicado(sucursalId, cajaId, executor);
  const [turno] = await executor.select().from(cajaTurnos).where(and(eq(cajaTurnos.sucursalId, sucursalId), eq(cajaTurnos.cajaId, id), eq(cajaTurnos.estado, "abierta")));
  return turno ?? null;
}
type Turno = typeof cajaTurnos.$inferSelect;
// Perfil asignado a la caja; sin perfil, el marcado como "por defecto".
export async function configDeCaja(cajaId: number, executor: CajaTx | typeof db = db): Promise<ConfigCaja> {
  const [asignado] = await executor.select({ config: cajaPerfiles.config }).from(cajas).innerJoin(cajaPerfiles, eq(cajas.perfilId, cajaPerfiles.id)).where(eq(cajas.id, cajaId)).limit(1);
  if (asignado) return leerConfigCaja(asignado.config);
  const [defecto] = await executor.select({ config: cajaPerfiles.config }).from(cajaPerfiles).orderBy(desc(cajaPerfiles.porDefecto), asc(cajaPerfiles.id)).limit(1);
  return leerConfigCaja(defecto?.config);
}
// Cada turno conserva la configuración con la que abrió.
export function configDeTurno(turno: Pick<Turno, "perfilConfig">) {
  return leerConfigCaja(turno.perfilConfig);
}
// `usuarioId` ausente = administración. Una caja sin miembros asignados la usan todos los de su sucursal con permiso de Caja.
export async function tieneAccesoCaja(cajaId: number, usuarioId: number | undefined, executor: CajaTx | typeof db = db) {
  if (usuarioId === undefined) return true;
  const filas = await executor.select({ usuarioId: cajaAccesos.usuarioId }).from(cajaAccesos).where(eq(cajaAccesos.cajaId, cajaId));
  return !filas.length || filas.some(f => f.usuarioId === usuarioId);
}
export async function cajasConAcceso(sucursalId: number, usuarioId: number | undefined, executor: CajaTx | typeof db = db) {
  const lista = await executor.select({ id: cajas.id }).from(cajas).where(eq(cajas.sucursalId, sucursalId));
  if (usuarioId === undefined) return new Set(lista.map(c => c.id));
  const accesos = lista.length ? await executor.select().from(cajaAccesos).where(inArray(cajaAccesos.cajaId, lista.map(c => c.id))) : [];
  return new Set(lista.filter(c => { const filas = accesos.filter(a => a.cajaId === c.id); return !filas.length || filas.some(f => f.usuarioId === usuarioId); }).map(c => c.id));
}
async function exigirAccesoCaja(cajaId: number, usuarioId: number | undefined, tx: CajaTx) {
  if (!(await tieneAccesoCaja(cajaId, usuarioId, tx))) throw new Error("No tenés acceso a esta caja. Pedile a administración que te habilite.");
}
function exigirResponsable(turno: Turno, usuario: string, nombre = usuario) {
  if (turno.responsableUsuario ? turno.responsableUsuario !== usuario : turno.responsable !== nombre) throw new Error("La caja está asignada a otro responsable.");
}
// Los movimientos cubren las devoluciones en efectivo y los ingresos o retiros de turnos anteriores.
export async function resumenCaja(turno: Turno, executor: CajaTx | typeof db = db) {
  // `total` incluye las ventas devueltas porque su reintegro en efectivo figura como retiro.
  const cobros = await executor.select({ medio: ventas.medioPago, total: sql<number>`coalesce(sum(${ventas.total}),0)`, cantidad: sql<number>`count(*)` }).from(ventas).where(and(eq(ventas.cajaTurnoId, turno.id), or(eq(ventas.estado, "completada"), eq(ventas.estado, "devuelta")))).groupBy(ventas.medioPago);
  const movimientos = await executor.select().from(cajaMovimientos).where(eq(cajaMovimientos.turnoId, turno.id));
  const neto = movimientos.reduce((a, m) => a + (m.tipo === "retiro" ? -m.monto : m.monto), 0);
  const efectivo = redondear(cobros.find(c => c.medio === "efectivo")?.total ?? 0);
  return { cobros, efectivo, esperado: redondear(turno.fondoInicial + efectivo + neto) };
}
// Lo que muestra "Estado caja" durante el turno. Las ventas devueltas no cuentan como vendidas.
export async function estadoCaja(turno: Turno) {
  const vigentes = and(eq(ventas.cajaTurnoId, turno.id), eq(ventas.estado, "completada"));
  const [medios, ultimas, resumen] = await Promise.all([
    db.select({ medio: ventas.medioPago, total: sql<number>`coalesce(sum(${ventas.total}),0)`, cantidad: sql<number>`count(*)` }).from(ventas).where(vigentes).groupBy(ventas.medioPago),
    db.select({ id: ventas.id, total: ventas.total, fecha: ventas.fecha }).from(ventas).where(vigentes).orderBy(desc(ventas.id)).limit(3),
    resumenCaja(turno),
  ]);
  return {
    abiertoEn: turno.abiertoEn, fondoInicial: turno.fondoInicial, fondoActual: resumen.esperado,
    vendido: redondear(medios.reduce((a, m) => a + m.total, 0)), cantidad: medios.reduce((a, m) => a + m.cantidad, 0),
    medios, ultimas,
  };
}
export type EstadoCaja = Awaited<ReturnType<typeof estadoCaja>>;
// La caja arranca con lo que se contó, sin compararlo con el cierre anterior.
export async function abrirCaja(sucursalId: number, responsable: string, contado: number, opciones: { usuario?: string; usuarioId?: number; cajaId?: number } = {}) {
  const usuario = opciones.usuario ?? responsable;
  validarMonto(contado);
  return transaccionCaja(async tx => {
    const id = await cajaPredicado(sucursalId, opciones.cajaId, tx);
    const [caja] = await tx.select().from(cajas).where(and(eq(cajas.id, id), eq(cajas.sucursalId, sucursalId), eq(cajas.activa, true)));
    if (!caja) throw new Error("La caja no está disponible.");
    await exigirAccesoCaja(id, opciones.usuarioId, tx);
    if (await cajaAbierta(sucursalId, tx, id)) throw new Error("Esta caja ya tiene un turno abierto.");
    const config = await configDeCaja(id, tx);
    const [turno] = await tx.insert(cajaTurnos).values({
      sucursalId, cajaId: id, responsable, responsableUsuario: usuario, aperturaUsuario: usuario, aperturaEstado: "aprobada",
      fondoInicial: contado, fondoContado: contado, fondoOrigen: "inicial", perfilConfig: JSON.stringify(config),
    }).returning();
    return turno;
  });
}
// Cierra con lo contado, haya o no diferencia. La cierra quien la abrió o administración.
export async function cerrarCaja(sucursalId: number, turnoId: number, nombre: string, contado: number, usuario = nombre, administrador = false) {
  validarMonto(contado);
  return transaccionCaja(async tx => {
    const [turno] = await tx.select().from(cajaTurnos).where(and(eq(cajaTurnos.sucursalId, sucursalId), eq(cajaTurnos.id, turnoId), eq(cajaTurnos.estado, "abierta")));
    if (!turno) throw new Error("La caja cambió o ya está cerrada. Actualizá la pantalla.");
    if (!administrador) exigirResponsable(turno, usuario, nombre);
    const resumen = await resumenCaja(turno, tx);
    // Un traspaso que haya quedado pendiente de la versión anterior no puede seguir abierto.
    await tx.update(cajaTraspasos).set({ estado: "cancelado", canceladoPor: usuario, canceladoEn: new Date(), motivoCancelacion: "Cierre de caja" }).where(and(eq(cajaTraspasos.turnoId, turnoId), eq(cajaTraspasos.estado, "pendiente")));
    await tx.update(cajaTurnos).set({ estado: "cerrada", cerradoPor: nombre, cerradoEn: new Date(), efectivoContado: contado, declaradoCierre: contado, efectivoEsperado: resumen.esperado, diferencia: redondear(contado - resumen.esperado), resumen: JSON.stringify(resumen.cobros), arqueoEn: null }).where(eq(cajaTurnos.id, turnoId));
  });
}
export async function devolverVenta(sucursalId: number, ventaId: number, usuario: string, motivo: string, referencia = "", reponerStock = true, usuarioId = usuario) {
  if (!Number.isSafeInteger(ventaId) || ventaId <= 0) throw new Error("Venta inválida.");
  if (!motivo.trim() || motivo.length > 500) throw new Error("Indicá un motivo de hasta 500 caracteres.");
  if (referencia.length > 100) throw new Error("La referencia no puede superar 100 caracteres.");
  return transaccionCaja(async tx => {
    const [venta] = await tx.select().from(ventas).where(eq(ventas.id, ventaId));
    if (!venta || venta.sucursalId !== sucursalId || venta.canal !== "local" || venta.estado !== "completada") throw new Error("La venta no admite una devolución local completa.");
    const [origen] = await tx.select({ cajaId: cajaTurnos.cajaId }).from(cajaTurnos).where(eq(cajaTurnos.id, venta.cajaTurnoId ?? 0));
    const turno = origen ? await cajaAbierta(sucursalId, tx, origen.cajaId) : null;
    if (!turno) throw new Error("Abrí la caja de la venta antes de registrar una devolución.");
    exigirResponsable(turno, usuarioId, usuario);
    if (venta.facturada) throw new Error("La venta está facturada. Resolvé primero la nota de crédito correspondiente.");
    if (!["efectivo", "qr", "tarjeta"].includes(venta.medioPago)) throw new Error("Este medio de pago requiere un proceso de devolución externo.");
    if (venta.medioPago !== "efectivo" && !referencia.trim()) throw new Error("Registrá la referencia del reintegro confirmado al cliente.");
    if (venta.medioPago === "efectivo" && (await resumenCaja(turno, tx)).esperado < venta.total) throw new Error("No hay suficiente efectivo registrado para devolver esta venta.");
    const items = await tx.select().from(ventaItems).where(eq(ventaItems.ventaId, ventaId));
    if (!items.length) throw new Error("La venta no tiene productos para restituir.");
    await tx.insert(ventaDevoluciones).values({ ventaId, turnoId: turno.id, motivo: motivo.trim(), referencia: referencia.trim(), repuestoStock: reponerStock, usuario });
    if (reponerStock) for (const item of items) {
      await tx.insert(stockSucursal).values({ productoId: item.productoId, sucursalId, cantidad: item.cantidad })
        .onConflictDoUpdate({ target: [stockSucursal.productoId, stockSucursal.sucursalId], set: { cantidad: sql`round(${stockSucursal.cantidad} + ${item.cantidad}, 3)` } });
      await tx.update(productos).set({ stock: sql`(select coalesce(sum(cantidad),0) from stock_sucursal where producto_id = ${item.productoId})` }).where(eq(productos.id, item.productoId));
    }
    if (venta.medioPago === "efectivo") await tx.insert(cajaMovimientos).values({ turnoId: turno.id, tipo: "retiro", monto: venta.total, motivo: `Devolución venta #${ventaId}: ${motivo.trim()}`, responsable: usuario });
    await tx.update(ventas).set({ estado: "devuelta" }).where(eq(ventas.id, ventaId));
    return { turnoId: turno.id, monto: venta.total };
  });
}
export type AjustePrecio = { tipo: "producto" | "total"; productoId?: number; precio?: number; actualizarStock?: boolean; nombrePromocion?: string; productoIds?: number[] };
export async function venderEnCaja(sucursalId: number, cajero: string, items: { productoId: number; cantidad: number }[], medioPago: string, opts?: { clienteId?: number | null; canal?: string; permitirSinStock?: boolean; efectivoRecibido?: number; ajustePrecio?: AjustePrecio; usuario?: string; usuarioId?: number; administrador?: boolean; cajaId?: number }) {
  if (!items.length || !["efectivo", "qr", "tarjeta"].includes(medioPago)) throw new Error("Revisá los productos y el medio de pago.");
  const ajuste = opts?.ajustePrecio;
  if (ajuste && opts?.canal === "online") throw new Error("El cambio de precio solo está disponible en Caja.");
  const cantidades = new Map<number, number>();
  for (const item of items) {
    if (!Number.isSafeInteger(item.productoId) || !Number.isFinite(item.cantidad) || item.cantidad <= 0) throw new Error("Revisá las cantidades del pedido.");
    cantidades.set(item.productoId, redondearCantidad((cantidades.get(item.productoId) ?? 0) + item.cantidad));
  }
  return transaccionCaja(async tx => {
    const posibles = opts?.cajaId === undefined
      ? await tx.select().from(cajaTurnos).where(and(eq(cajaTurnos.sucursalId, sucursalId), eq(cajaTurnos.estado, "abierta"), eq(cajaTurnos.responsableUsuario, opts?.usuario ?? cajero))).limit(2)
      : [];
    if (posibles.length > 1) throw new Error("Tenés más de una caja asignada. Registrá la venta desde la caja elegida.");
    const turno = opts?.cajaId === undefined ? posibles[0] ?? null : await cajaAbierta(sucursalId, tx, opts.cajaId);
    if (!turno && opts?.cajaId === undefined) {
      const [otra] = await tx.select({ id: cajaTurnos.id }).from(cajaTurnos).where(and(eq(cajaTurnos.sucursalId, sucursalId), eq(cajaTurnos.estado, "abierta"))).limit(1);
      if (otra) throw new Error("La caja está asignada a otro responsable.");
    }
    if (!turno) throw new Error("Abrí la caja de esta sucursal antes de cobrar.");
    // Administración puede cobrar en el turno de cualquier responsable; la venta queda a su nombre.
    if (!opts?.administrador) exigirResponsable(turno, opts?.usuario ?? cajero, cajero);
    await exigirAccesoCaja(turno.cajaId, opts?.usuarioId, tx);
    // El turno conserva el perfil con el que abrió: define si la caja vende mayorista.
    const configTurno = configDeTurno(turno);
    const mayorista = configTurno.venta === "mayorista";
    if (mayorista && ajuste) throw new Error("En la caja mayorista los precios salen de las escalas de cada producto: corregilos en Stock.");
    const lineas: { productoId: number; cantidad: number; precioUnit: number; nombre: string; precioAnterior: number }[] = [];
    let total = 0;
    // Cada consulta es un viaje a Turso: los productos se leen en una sola consulta
    // y el stock total se recalcula una sola vez al final.
    const ids = [...cantidades.keys()];
    const porId = new Map((await tx.select().from(productos).where(inArray(productos.id, ids))).map(p => [p.id, p]));
    const condiciones = mayorista ? new Map((await tx.select().from(productoMayorista).where(inArray(productoMayorista.productoId, ids))).map(c => [c.productoId, c])) : new Map<number, typeof productoMayorista.$inferSelect>();
    for (const [productoId, cantidad] of cantidades) {
      const p = porId.get(productoId);
      if (!p || !p.activo) throw new Error("Hay un producto que ya no está disponible.");
      if (!cantidadValida(cantidad, p.unidadMedida as "unidad" | "kg")) throw new Error(`Cantidad inválida de "${p.nombre}". Usá unidades enteras o kg con hasta tres decimales.`);
      validarMonto(p.precioVenta);
      const condicion = condiciones.get(productoId);
      if (condicion) { const problema = problemaLinea(p.nombre, cantidad, condicion); if (problema) throw new Error(problema); }
      const precioUnit = condicion ? precioMayorista(p.precioVenta, leerEscalas(condicion.escalas), cantidad) : p.precioVenta;
      const permitirSinStock = opts?.permitirSinStock === true && opts.canal !== "online";
      if (permitirSinStock) {
        await tx.insert(stockSucursal).values({ productoId, sucursalId, cantidad: -cantidad })
          .onConflictDoUpdate({ target: [stockSucursal.productoId, stockSucursal.sucursalId], set: { cantidad: sql`round(${stockSucursal.cantidad} - ${cantidad}, 3)` } });
      } else {
        const r = await tx.update(stockSucursal).set({ cantidad: sql`round(${stockSucursal.cantidad} - ${cantidad}, 3)` }).where(and(eq(stockSucursal.productoId, productoId), eq(stockSucursal.sucursalId, sucursalId), sql`${stockSucursal.cantidad} >= ${cantidad}`));
        if (!r.rowsAffected) throw new Error(`Sin stock suficiente de "${p.nombre}".`);
      }
      lineas.push({ productoId, cantidad, precioUnit, precioAnterior: p.precioVenta, nombre: p.nombre });
      total += precioUnit * cantidad;
    }
    await tx.update(productos).set({ stock: sql`(select coalesce(sum(ss.cantidad),0) from stock_sucursal ss where ss.producto_id = productos.id)` }).where(inArray(productos.id, ids));
    total = redondear(total);
    // Las promociones son minoristas: la caja mayorista ya cobra con sus escalas.
    const activas = mayorista ? [] : await tx.select().from(promociones).where(eq(promociones.activa, true));
    const mejor = activas.map(p => cotizarPromocion(p, lineas.map(l => ({ productoId: l.productoId, cantidad: l.cantidad, precio: l.precioUnit })))).filter((q): q is NonNullable<typeof q> => q !== null).sort((a, b) => b.discount - a.discount)[0];
    if (mejor?.discount) total = mejor.total;
    const totalAnterior = total;
    let detalleCambio: string | null = null;
    let promoNueva: { nombre: string; ids: number[]; cantidades: Record<string, number>; precioFijo: number; alcance: string } | null = null;
    if (ajuste) {
      if (ajuste.tipo !== "producto" && ajuste.tipo !== "total") throw new Error("Tipo de cambio de precio inválido.");
      validarMonto(ajuste.precio ?? NaN, true);
      if (ajuste.tipo === "producto") {
        const linea = lineas.find(l => l.productoId === ajuste.productoId);
        if (!linea) throw new Error("El producto a modificar no está en el pedido.");
        // Otra caja puede haber corregido el precio mientras este pedido estaba abierto.
        // Si la corrección ya está aplicada, cobrar sin registrar un cambio inexistente.
        if (linea.precioUnit !== ajuste.precio) {
          linea.precioUnit = ajuste.precio!;
          total = redondear(lineas.reduce((sum, l) => sum + l.precioUnit * l.cantidad, 0));
          if (ajuste.actualizarStock) {
            await tx.update(productos).set({ precioVenta: ajuste.precio! }).where(eq(productos.id, linea.productoId));
            detalleCambio = JSON.stringify({ producto: linea.nombre, productoId: linea.productoId, anterior: linea.precioAnterior, nuevo: ajuste.precio, destino: "stock" });
          } else {
            const nombre = ajuste.nombrePromocion?.trim() ?? "";
            if (!nombre || nombre.length > 100 || ajuste.precio! >= linea.precioAnterior) throw new Error("Indicá un nombre de promoción y un precio menor al original.");
            promoNueva = { nombre, ids: [linea.productoId], cantidades: { [linea.productoId]: linea.cantidad }, precioFijo: redondear(ajuste.precio! * linea.cantidad), alcance: "productos" };
            detalleCambio = JSON.stringify({ producto: linea.nombre, productoId: linea.productoId, anterior: linea.precioAnterior, nuevo: ajuste.precio, destino: "promocion", promocion: nombre });
          }
        } else if (ajuste.actualizarStock) {
          total = redondear(lineas.reduce((sum, l) => sum + l.precioUnit * l.cantidad, 0));
        } else {
          throw new Error("El precio promocional debe ser menor al precio actual del producto.");
        }
      } else {
        const ids = [...new Set(ajuste.productoIds ?? [])];
        const nombre = ajuste.nombrePromocion?.trim() ?? "";
        if (!nombre || nombre.length > 100 || ids.length === 0 || ids.some(id => !lineas.some(l => l.productoId === id)) || ajuste.precio! >= total) throw new Error("Indicá nombre, productos del carrito y un total promocional menor al original.");
        const subtotalFuera = redondear(lineas.filter(l => !ids.includes(l.productoId)).reduce((sum, l) => sum + l.precioUnit * l.cantidad, 0));
        const precioPromocion = redondear(ajuste.precio! - subtotalFuera);
        if (precioPromocion <= 0) throw new Error("El nuevo total debe cubrir los productos que no forman parte de la promoción.");
        total = ajuste.precio!;
        promoNueva = { nombre, ids, cantidades: Object.fromEntries(lineas.filter(l => ids.includes(l.productoId)).map(l => [l.productoId, l.cantidad])), precioFijo: precioPromocion, alcance: "productos" };
        detalleCambio = JSON.stringify({ destino: "promocion", promocion: nombre, productos: lineas.filter(l => ids.includes(l.productoId)).map(l => ({ id: l.productoId, nombre: l.nombre, cantidad: l.cantidad })) });
      }
    }
    if (mayorista) { const problema = problemaTotal(total, configTurno.minimoCompra); if (problema) throw new Error(problema); }
    const efectivoRecibido = medioPago === "efectivo" && opts?.efectivoRecibido !== undefined ? opts.efectivoRecibido : null;
    if (efectivoRecibido !== null) {
      validarMonto(efectivoRecibido);
      if (efectivoRecibido < total) throw new Error("El efectivo recibido no alcanza para cubrir la venta.");
    }
    const vuelto = efectivoRecibido === null ? null : redondear(efectivoRecibido - total);
    const efectivoAntes = (await resumenCaja(turno, tx)).esperado;
    // El cliente entrega efectivo y recibe vuelto: en el cajón queda el importe de la venta.
    const efectivoDespues = redondear(efectivoAntes + (medioPago === "efectivo" ? total : 0));
    const [venta] = await tx.insert(ventas).values({ sucursalId, cajaTurnoId: turno.id, cajero, total, medioPago, efectivoRecibido, vuelto, efectivoAntes, efectivoDespues, clienteId: opts?.clienteId ?? null, canal: opts?.canal === "online" ? "online" : "local", estado: "completada", mayorista }).returning({ id: ventas.id });
    await tx.insert(ventaItems).values(lineas.map(l => ({ productoId: l.productoId, cantidad: l.cantidad, precioUnit: l.precioUnit, ventaId: venta.id })));
    if (promoNueva) await tx.insert(promociones).values({ nombre: promoNueva.nombre, tipo: "precio_fijo", activa: true, productoIds: JSON.stringify(promoNueva.ids), cantidades: JSON.stringify(promoNueva.cantidades), precioFijo: promoNueva.precioFijo, alcance: promoNueva.alcance, modo: "continua" });
    if (ajuste && detalleCambio) await tx.insert(cambiosPrecio).values({ ventaId: venta.id, sucursalId, usuario: cajero, medioPago, tipo: ajuste.tipo, detalle: detalleCambio, totalAnterior, totalNuevo: total });
    return { ventaId: venta.id, total, efectivoRecibido, vuelto, efectivoAntes, efectivoDespues, mayorista };
  });
}
