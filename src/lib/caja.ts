import { verificarClaveAdministrador } from "./clave-admin";
import { db, cajas, cajaTurnos, cajaMovimientos, cajaTraspasos, cajaRevisiones, cajaSaldoMovimientos, ventas, ventaItems, ventaDevoluciones, productos, stockSucursal, cajaSeguridad, cajaIntentos, cajaExtracciones, promociones, cambiosPrecio, cajaPerfiles, cajaAlertas, cajaRendiciones, cajaAccesos, productoMayorista } from "@/db";
import { cotizarPromocion } from "@/lib/promociones";
import { and, eq, or, sql, desc, asc, gt, gte, lt, ne, inArray, isNotNull } from "drizzle-orm";
import { leerConfigCaja, franjaActual, inicioDelDia, casoAplicable, vencimientoTurno, MEDIOS_DECLARABLES, type ConfigCaja, type MedioDeclarable } from "./caja-config";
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
async function turnoPorId(sucursalId: number, turnoId: number, estado: "abierta" | "cerrada", executor: CajaTx | typeof db) {
  const [turno] = await executor.select().from(cajaTurnos).where(and(eq(cajaTurnos.sucursalId, sucursalId), eq(cajaTurnos.id, turnoId), eq(cajaTurnos.estado, estado))).limit(1);
  return turno ?? null;
}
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
export function turnoVencido(turno: Pick<Turno, "venceEn">, ahora = new Date()) {
  return !!turno.venceEn && turno.venceEn.getTime() <= ahora.getTime();
}
function exigirEnHorario(turno: Turno) {
  if (turnoVencido(turno) && configDeTurno(turno).olvido !== "alerta") throw new Error("La caja superó su horario. Contá el efectivo y cerrala antes de seguir operando.");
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
async function registrarAlerta(tx: CajaTx, turno: Pick<Turno, "id" | "sucursalId" | "cajaId">, tipo: string, detalle: string, monto: number | null = null) {
  await tx.insert(cajaAlertas).values({ sucursalId: turno.sucursalId, cajaId: turno.cajaId, turnoId: turno.id, tipo, detalle, monto }).onConflictDoNothing();
}
export async function traspasoPendiente(turnoId: number, executor: CajaTx | typeof db = db) {
  const [traspaso] = await executor.select().from(cajaTraspasos).where(and(eq(cajaTraspasos.turnoId, turnoId), eq(cajaTraspasos.estado, "pendiente"))).limit(1);
  return traspaso ?? null;
}
function exigirResponsable(turno: typeof cajaTurnos.$inferSelect, usuario: string, nombre = usuario) {
  if (turno.responsableUsuario ? turno.responsableUsuario !== usuario : turno.responsable !== nombre) throw new Error("La caja está asignada a otro responsable.");
}
export async function resumenCaja(turno: Turno, executor: CajaTx | typeof db = db) {
  // `total` incluye las ventas devueltas porque su reintegro en efectivo figura como retiro;
  // `neto` es lo cobrado por cada medio sin las devoluciones, para comparar con lo declarado.
  const cobros = await executor.select({ medio: ventas.medioPago, total: sql<number>`coalesce(sum(${ventas.total}),0)`, neto: sql<number>`coalesce(sum(case when ${ventas.estado} = 'completada' then ${ventas.total} else 0 end),0)`, cantidad: sql<number>`count(*)` }).from(ventas).where(and(eq(ventas.cajaTurnoId, turno.id), or(eq(ventas.estado, "completada"), eq(ventas.estado, "devuelta")))).groupBy(ventas.medioPago);
  const movimientos = await executor.select().from(cajaMovimientos).where(eq(cajaMovimientos.turnoId, turno.id)).orderBy(desc(cajaMovimientos.id));
  const ingresos = redondear(movimientos.filter(m => m.tipo === "ingreso").reduce((a,m) => a + m.monto, 0));
  const retiros = redondear(movimientos.filter(m => m.tipo === "retiro").reduce((a,m) => a + m.monto, 0));
  const efectivo = redondear(cobros.find(c => c.medio === "efectivo")?.total ?? 0);
  const porMedio = Object.fromEntries(MEDIOS_DECLARABLES.map(m => [m, redondear(cobros.find(c => c.medio === m)?.neto ?? 0)])) as Record<MedioDeclarable, number>;
  return { cobros, movimientos, ingresos, retiros, efectivo, porMedio, esperado: redondear(turno.fondoInicial + efectivo + ingresos - retiros) };
}
// Saldo que deja un turno cerrado para la siguiente apertura: su conteo, más o menos lo que
// administración ingresó o extrajo con la caja cerrada.
async function saldoDeTurno(turno: Turno, executor: CajaTx | typeof db) {
  const extracciones = await executor.select({ monto: cajaExtracciones.monto }).from(cajaExtracciones).where(and(eq(cajaExtracciones.turnoId, turno.id), eq(cajaExtracciones.estadoCaja, "cerrada")));
  const ingresos = await executor.select({ monto: cajaSaldoMovimientos.monto }).from(cajaSaldoMovimientos).where(and(eq(cajaSaldoMovimientos.turnoId, turno.id), eq(cajaSaldoMovimientos.tipo, "ingreso")));
  const contado = turno.estado === "anulada" ? turno.efectivoEsperado ?? 0 : turno.efectivoContado ?? turno.efectivoEsperado ?? 0;
  const extraido = redondear(extracciones.reduce((total, e) => total + e.monto, 0));
  const ingresado = redondear(ingresos.reduce((total, m) => total + m.monto, 0));
  return { turnoId: turno.id, contado, extraido, ingresado, anulado: turno.estado === "anulada", automatico: turno.cierreAutomatico, disponible: redondear(contado - extraido + ingresado) };
}
// Recalcula la apertura que siguió a un cierre rectificado.
async function actualizarSiguiente(turno: Turno, tx: CajaTx) {
  let actual = turno;
  for (;;) {
    const [siguiente] = await tx.select().from(cajaTurnos).where(and(eq(cajaTurnos.cajaId, actual.cajaId), gt(cajaTurnos.id, actual.id))).orderBy(asc(cajaTurnos.id)).limit(1);
    if (!siguiente) return;
    const saldo = (await saldoDeTurno(actual, tx)).disponible;
    if (siguiente.fondoOrigen === "fijo") {
      // El fondo fijo no cambia: lo que cambia es el efectivo a rendir.
      const [rendicion] = await tx.select().from(cajaRendiciones).where(eq(cajaRendiciones.turnoAperturaId, siguiente.id)).limit(1);
      const monto = redondear(saldo - siguiente.fondoInicial);
      if (rendicion?.estado === "rendida" && rendicion.monto !== monto) throw new Error("La rendición del efectivo de la apertura siguiente ya fue confirmada. No se puede cambiar este cierre.");
      if (rendicion && monto === 0) await tx.delete(cajaRendiciones).where(eq(cajaRendiciones.id, rendicion.id));
      else if (rendicion) await tx.update(cajaRendiciones).set({ monto }).where(eq(cajaRendiciones.id, rendicion.id));
      else if (monto !== 0) await tx.insert(cajaRendiciones).values({ sucursalId: siguiente.sucursalId, cajaId: siguiente.cajaId, turnoOrigenId: actual.id, turnoAperturaId: siguiente.id, monto });
      return;
    }
    const variacion = redondear(saldo - siguiente.fondoInicial);
    const nuevoEsperado = siguiente.efectivoEsperado === null ? null : redondear(siguiente.efectivoEsperado + variacion);
    const cambios = {
      fondoInicial: saldo,
      fondoEsperado: saldo,
      diferenciaApertura: siguiente.fondoContado === null ? null : redondear(siguiente.fondoContado - saldo),
      efectivoEsperado: nuevoEsperado,
      diferencia: nuevoEsperado === null || siguiente.efectivoContado === null || siguiente.cierreAutomatico ? null : redondear(siguiente.efectivoContado - nuevoEsperado),
      // Un cierre automático asume que había lo esperado.
      ...(siguiente.cierreAutomatico && nuevoEsperado !== null ? { efectivoContado: nuevoEsperado } : {}),
    };
    await tx.update(cajaTurnos).set(cambios).where(eq(cajaTurnos.id, siguiente.id));
    // Solo los cierres anulados (registros anteriores) y los automáticos trasladan el cambio al turno que sigue.
    if (siguiente.estado !== "anulada" && !siguiente.cierreAutomatico) return;
    actual = { ...siguiente, ...cambios } as Turno;
  }
}
export type PlanApertura = Awaited<ReturnType<typeof planApertura>>;
// Decide con cuánto arranca la caja: el primer caso de fondo fijo que se cumple, o el último cierre.
export async function planApertura(sucursalId: number, cajaId: number, executor: CajaTx | typeof db = db, ahora = new Date()) {
  const config = await configDeCaja(cajaId, executor);
  const anterior = await saldoUltimoCierre(sucursalId, executor, cajaId);
  const franja = franjaActual(config.franjas, ahora);
  const [hoy] = await executor.select({ id: cajaTurnos.id }).from(cajaTurnos).where(and(eq(cajaTurnos.cajaId, cajaId), gte(cajaTurnos.abiertoEn, inicioDelDia(ahora)))).limit(1);
  const caso = casoAplicable(config.casos, { ahora, franja, esPrimeraDelDia: !hoy, huboRetiroAdmin: (anterior?.extraido ?? 0) > 0 });
  const fondo = caso ? caso.monto : anterior?.disponible ?? null;
  return {
    config, anterior, franja, caso, fondo,
    origen: (caso ? "fijo" : anterior ? "ultimo_cierre" : "inicial") as "fijo" | "ultimo_cierre" | "inicial",
    requiereConteo: !(caso && config.conteoAperturaFijo === "sin_conteo"),
    // Diferencia entre lo que dejó el cierre y el fondo fijo: queda pendiente de rendir.
    aRendir: caso && anterior ? redondear(anterior.disponible - caso.monto) : 0,
  };
}
export async function abrirCaja(sucursalId: number, responsable: string, contado?: number, opciones: { usuario?: string; usuarioId?: number; detalle?: string; cajaId?: number; ahora?: Date } = {}) {
  const usuario = opciones.usuario ?? responsable;
  const ahora = opciones.ahora ?? new Date();
  if (contado !== undefined) validarMonto(contado);
  return transaccionCaja(async tx => {
    const id = await cajaPredicado(sucursalId, opciones.cajaId, tx);
    const [caja] = await tx.select().from(cajas).where(and(eq(cajas.id, id), eq(cajas.sucursalId, sucursalId), eq(cajas.activa, true)));
    if (!caja) throw new Error("La caja no está disponible.");
    await exigirAccesoCaja(id, opciones.usuarioId, tx);
    if (await cajaAbierta(sucursalId, tx, id)) throw new Error("Esta caja ya tiene un turno abierto.");
    const plan = await planApertura(sucursalId, id, tx, ahora);
    if (plan.requiereConteo && contado === undefined) validarMonto(NaN);
    const fondoInicial = plan.fondo ?? contado!;
    const diferenciaApertura = contado !== undefined && plan.fondo !== null ? redondear(contado - plan.fondo) : null;
    const [turno] = await tx.insert(cajaTurnos).values({
      sucursalId, cajaId: id, responsable, responsableUsuario: usuario, aperturaUsuario: usuario, aperturaEstado: "aprobada",
      fondoInicial, fondoContado: contado ?? null, detalleApertura: opciones.detalle ?? "{}", fondoEsperado: plan.fondo, diferenciaApertura,
      abiertoEn: ahora, perfilConfig: JSON.stringify(plan.config), fondoOrigen: plan.origen, fondoCaso: plan.caso?.nombre ?? "",
      franja: plan.franja?.nombre ?? "", venceEn: vencimientoTurno(plan.franja, ahora),
    }).returning();
    if (plan.anterior && plan.aRendir !== 0) await tx.insert(cajaRendiciones).values({ sucursalId, cajaId: id, turnoOrigenId: plan.anterior.turnoId, turnoAperturaId: turno.id, monto: plan.aRendir });
    if (diferenciaApertura !== null && Math.abs(diferenciaApertura) > plan.config.tolerancia) await registrarAlerta(tx, turno, "diferencia_apertura", `Apertura con ${diferenciaApertura < 0 ? "faltante" : "sobrante"} de ${Math.abs(diferenciaApertura).toFixed(2)}.`, diferenciaApertura);
    return turno;
  });
}
export async function moverEfectivo(sucursalId: number, turnoId: number, responsable: string, tipo: string, monto: number, motivo: string, usuario = responsable, administrador = false) {
  validarMonto(monto, true);
  if (tipo !== "ingreso") throw new Error("Los retiros requieren la clave de administrador. Usá Extracción.");
  if (!motivo.trim() || motivo.length > 500) throw new Error("Indicá el tipo de movimiento y un motivo de hasta 500 caracteres.");
  await transaccionCaja(async tx => {
    const turno = await turnoPorId(sucursalId, turnoId, "abierta", tx);
    if (!turno || turno.id !== turnoId) throw new Error("La caja cambió o ya está cerrada. Actualizá la pantalla.");
    if (!administrador) exigirResponsable(turno, usuario, responsable);
    if (await traspasoPendiente(turnoId, tx)) throw new Error("La caja está en traspaso.");
    if (turno.arqueoEn) throw new Error("El arqueo está en curso. Cancelalo antes de registrar movimientos.");
await tx.insert(cajaMovimientos).values({ turnoId, responsable, tipo, monto, motivo: motivo.trim() });
  });
}
export async function cambiarArqueo(sucursalId: number, turnoId: number, activo: boolean, usuario?: string, nombre?: string) {
  return transaccionCaja(async tx => {
    const turno = await turnoPorId(sucursalId, turnoId, "abierta", tx);
    if (!turno || turno.id !== turnoId) throw new Error("La caja cambió o ya está cerrada. Actualizá la pantalla.");
    if (usuario) exigirResponsable(turno, usuario, nombre);
    if (await traspasoPendiente(turnoId, tx)) throw new Error("La caja está en traspaso.");
    await tx.update(cajaTurnos).set({ arqueoEn: activo ? new Date() : null }).where(eq(cajaTurnos.id, turnoId));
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
    if (!turno || turno.arqueoEn) throw new Error("Abrí la caja de la venta y terminá el arqueo antes de registrar una devolución.");
    exigirResponsable(turno, usuarioId, usuario);
    if (await traspasoPendiente(turno.id, tx)) throw new Error("La caja está en traspaso.");
    exigirEnHorario(turno);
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

export type DeclaracionMedios = Partial<Record<MedioDeclarable, number>>;
// El cierre no se aprueba: queda cerrado y, si la diferencia supera la tolerancia, genera una alerta.
export async function cerrarCaja(sucursalId: number, turnoId: number, responsable: string, contado: number, observaciones: string, usuario = responsable, medios: DeclaracionMedios = {}) {
  validarMonto(contado);
  if (observaciones.length > 2000) throw new Error("Las observaciones no pueden superar 2000 caracteres.");
  return transaccionCaja(async tx => {
    const turno = await turnoPorId(sucursalId, turnoId, "abierta", tx);
    if (!turno || turno.id !== turnoId) throw new Error("La caja cambió o ya está cerrada. Actualizá la pantalla.");
    exigirResponsable(turno, usuario, responsable);
    if (await traspasoPendiente(turnoId, tx)) throw new Error("La caja está en traspaso.");
    if (!turno.arqueoEn) throw new Error("Iniciá el arqueo antes de cerrar la caja.");
    const config = configDeTurno(turno);
    const resumen = await resumenCaja(turno, tx);
    const diferencia = redondear(contado - resumen.esperado);
    const declarados: Record<string, { declarado: number; esperado: number; diferencia: number }> = {};
    for (const medio of config.mediosCierre) {
      const valor = medios[medio];
      if (valor === undefined) throw new Error(`Declará el total de ${medio === "qr" ? "QR" : "tarjeta"} del turno.`);
      validarMonto(valor);
      declarados[medio] = { declarado: valor, esperado: resumen.porMedio[medio], diferencia: redondear(valor - resumen.porMedio[medio]) };
    }
    const requiereMotivo = config.modoCierre === "ciego_motivo" && diferencia < 0 && !observaciones.trim();
    await tx.update(cajaTurnos).set({ estado: "cerrada", cerradoPor: responsable, cerradoEn: new Date(), efectivoContado: contado, declaradoCierre: contado, detalleCierre: JSON.stringify({ medios: declarados }), efectivoEsperado: resumen.esperado, diferencia, resumen: JSON.stringify(resumen.cobros), observaciones: observaciones.trim(), motivoCierreRequerido: requiereMotivo, arqueoEn: null }).where(eq(cajaTurnos.id, turnoId));
    const fuera = [
      ...(Math.abs(diferencia) > config.tolerancia ? [`efectivo ${diferencia.toFixed(2)}`] : []),
      ...Object.entries(declarados).filter(([, d]) => Math.abs(d.diferencia) > config.tolerancia).map(([m, d]) => `${m === "qr" ? "QR" : "tarjeta"} ${d.diferencia.toFixed(2)}`),
    ];
    if (fuera.length) await registrarAlerta(tx, turno, "diferencia_cierre", `Cierre con diferencia: ${fuera.join(" · ")}.`, diferencia);
    return { contado, requiereMotivo };
  });
}
export async function registrarMotivoCierre(sucursalId: number, turnoId: number, usuario: string, motivo: string) {
  if (!motivo.trim() || motivo.length > 500) throw new Error("Escribí un motivo de hasta 500 caracteres.");
  return transaccionCaja(async tx => {
    const [turno] = await tx.select().from(cajaTurnos).where(and(eq(cajaTurnos.id, turnoId), eq(cajaTurnos.sucursalId, sucursalId)));
    if (!turno || turno.estado !== "cerrada" || turno.responsableUsuario !== usuario || !turno.motivoCierreRequerido || turno.observaciones) throw new Error("El motivo de este cierre ya no se puede modificar.");
    await tx.update(cajaTurnos).set({ observaciones: motivo.trim(), motivoCierreRequerido: false }).where(eq(cajaTurnos.id, turnoId));
  });
}
// Correcciones de administración: quedan el valor original, el nuevo, quién y por qué.
export async function rectificarApertura(sucursalId: number, turnoId: number, administrador: string, contado: number, motivo: string) {
  validarMonto(contado);
  if (!motivo.trim() || motivo.length > 500) throw new Error("Indicá el motivo de la rectificación.");
  return transaccionCaja(async tx => {
    const [turno] = await tx.select().from(cajaTurnos).where(and(eq(cajaTurnos.id, turnoId), eq(cajaTurnos.sucursalId, sucursalId)));
    if (!turno) throw new Error("La apertura ya no está disponible.");
    await tx.insert(cajaRevisiones).values({ turnoId, administrador, tipo: "apertura", contadoAnterior: turno.fondoContado ?? turno.fondoInicial, contadoNuevo: contado, motivo: motivo.trim() });
    const diferenciaApertura = turno.fondoEsperado === null ? null : redondear(contado - turno.fondoEsperado);
    await tx.update(cajaTurnos).set({ fondoContado: contado, diferenciaApertura }).where(eq(cajaTurnos.id, turnoId));
    if (diferenciaApertura !== null && Math.abs(diferenciaApertura) > configDeTurno(turno).tolerancia) await registrarAlerta(tx, turno, "diferencia_apertura", `Apertura rectificada con diferencia de ${diferenciaApertura.toFixed(2)}.`, diferenciaApertura);
  });
}
export async function rectificarCierre(sucursalId: number, turnoId: number, administrador: string, contado: number, motivo: string) {
  validarMonto(contado);
  if (!motivo.trim() || motivo.length > 500) throw new Error("Indicá el motivo de la rectificación.");
  return transaccionCaja(async tx => {
    const turno = await turnoPorId(sucursalId, turnoId, "cerrada", tx);
    if (!turno || turno.efectivoEsperado === null) throw new Error("Ese cierre no admite rectificaciones.");
    await tx.insert(cajaRevisiones).values({ turnoId, administrador, contadoAnterior: turno.efectivoContado ?? turno.efectivoEsperado, contadoNuevo: contado, motivo: motivo.trim() });
    const diferencia = redondear(contado - turno.efectivoEsperado);
    await tx.update(cajaTurnos).set({ efectivoContado: contado, diferencia }).where(eq(cajaTurnos.id, turnoId));
    if (Math.abs(diferencia) > configDeTurno(turno).tolerancia) await registrarAlerta(tx, turno, "diferencia_cierre", `Cierre rectificado con diferencia de ${diferencia.toFixed(2)}.`, diferencia);
    await actualizarSiguiente({ ...turno, efectivoContado: contado, diferencia }, tx);
  });
}
export async function iniciarTraspaso(sucursalId: number, turnoId: number, usuario: string, responsable: string, contado?: number, detalle = "{}") {
  return transaccionCaja(async tx => {
    const turno = await turnoPorId(sucursalId, turnoId, "abierta", tx);
    if (!turno || turno.id !== turnoId) throw new Error("La caja cambió.");
    exigirResponsable(turno, usuario, responsable);
    const modo = configDeTurno(turno).traspaso;
    if (modo === "cerrar_abrir") throw new Error("Esta caja no admite traspasos: contá y cerrala; la otra persona hace una apertura nueva.");
    if (modo === "doble_conteo") validarMonto(contado ?? NaN);
    if (turno.arqueoEn || await traspasoPendiente(turnoId, tx)) throw new Error("Ya hay un arqueo o traspaso en curso.");
    const esperado = (await resumenCaja(turno, tx)).esperado;
    // Sin conteo, se registra solo el cambio de responsable.
    await tx.insert(cajaTraspasos).values({ turnoId, saliente: responsable, salienteUsuario: usuario, contadoSalida: modo === "sin_conteo" ? esperado : contado!, detalleSalida: modo === "sin_conteo" ? JSON.stringify({ sinConteo: true }) : detalle, esperado });
  });
}
export async function recibirTraspaso(sucursalId: number, turnoId: number, usuario: string, responsable: string, contado?: number, detalle = "{}", usuarioId?: number) {
  return transaccionCaja(async tx => {
    const turno = await turnoPorId(sucursalId, turnoId, "abierta", tx);
    if (!turno || turno.id !== turnoId) throw new Error("La caja cambió.");
    const traspaso = await traspasoPendiente(turnoId, tx);
    if (!traspaso) throw new Error("No hay un traspaso pendiente.");
    if (traspaso.salienteUsuario === usuario) throw new Error("La recepción debe confirmarla otra persona.");
    await exigirAccesoCaja(turno.cajaId, usuarioId, tx);
    const sinConteo = configDeTurno(turno).traspaso === "sin_conteo";
    if (!sinConteo) validarMonto(contado ?? NaN);
    const recibido = await tx.update(cajaTraspasos).set({ entrante: responsable, entranteUsuario: usuario, contadoEntrada: sinConteo ? null : contado!, detalleEntrada: sinConteo ? JSON.stringify({ sinConteo: true }) : detalle, estado: "recibido", recibidoEn: new Date() }).where(and(eq(cajaTraspasos.id, traspaso.id), eq(cajaTraspasos.estado, "pendiente")));
    if (!recibido.rowsAffected) throw new Error("El traspaso ya fue recibido.");
    await tx.update(cajaTurnos).set({ responsable, responsableUsuario: usuario }).where(eq(cajaTurnos.id, turnoId));
  });
}
export async function cancelarTraspaso(sucursalId: number, turnoId: number, administrador: string, motivo: string) {
  if (!motivo.trim() || motivo.length > 500) throw new Error("Indicá el motivo de la cancelación.");
  return transaccionCaja(async tx => {
    const turno = await turnoPorId(sucursalId, turnoId, "abierta", tx);
    if (!turno || turno.id !== turnoId) throw new Error("La caja cambió.");
    const traspaso = await traspasoPendiente(turnoId, tx);
    if (!traspaso) throw new Error("No hay un traspaso pendiente.");
    const cancelado = await tx.update(cajaTraspasos).set({ estado: "cancelado", canceladoPor: administrador, canceladoEn: new Date(), motivoCancelacion: motivo.trim() }).where(and(eq(cajaTraspasos.id, traspaso.id), eq(cajaTraspasos.estado, "pendiente")));
    if (!cancelado.rowsAffected) throw new Error("El traspaso ya cambió.");
  });
}
// Cajas que siguen abiertas después de su horario. Se revisa al cargar Caja y el Panel,
// así que no depende de una tarea programada.
export async function procesarCajasVencidas(ahora = new Date()) {
  const vencidas = await db.select().from(cajaTurnos).where(and(eq(cajaTurnos.estado, "abierta"), isNotNull(cajaTurnos.venceEn), lt(cajaTurnos.venceEn, ahora))).orderBy(asc(cajaTurnos.id)).limit(50);
  for (const vencida of vencidas) {
    await transaccionCaja(async tx => {
      const turno = await turnoPorId(vencida.sucursalId, vencida.id, "abierta", tx);
      if (!turno) return;
      const config = configDeTurno(turno);
      await registrarAlerta(tx, turno, "caja_sin_cerrar", `La caja sigue abierta después de su horario${turno.franja ? ` (franja ${turno.franja})` : ""}. Responsable: ${turno.responsable}.`);
      if (config.olvido !== "cierre_automatico" || turno.arqueoEn || await traspasoPendiente(turno.id, tx)) return;
      const resumen = await resumenCaja(turno, tx);
      // Sin conteo se asume el efectivo esperado; la alerta indica que nadie lo contó.
      await tx.update(cajaTurnos).set({ estado: "cerrada", cerradoPor: "Sistema (cierre automático)", cerradoEn: ahora, efectivoContado: resumen.esperado, declaradoCierre: null, efectivoEsperado: resumen.esperado, diferencia: null, resumen: JSON.stringify(resumen.cobros), cierreAutomatico: true }).where(and(eq(cajaTurnos.id, turno.id), eq(cajaTurnos.estado, "abierta")));
      await registrarAlerta(tx, turno, "cierre_automatico", `Cierre automático sin conteo. Se asumió el efectivo esperado de ${resumen.esperado.toFixed(2)}.`, resumen.esperado);
    });
  }
  return vencidas.length;
}
export async function marcarAlertaVista(alertaId: number, administrador: string, sucursales?: number[]) {
  if (!Number.isSafeInteger(alertaId) || alertaId <= 0) throw new Error("Alerta inválida.");
  const r = await db.update(cajaAlertas).set({ vistaPor: administrador, vistaEn: new Date() }).where(and(eq(cajaAlertas.id, alertaId), sql`${cajaAlertas.vistaEn} is null`, sucursales ? inArray(cajaAlertas.sucursalId, sucursales) : undefined));
  if (!r.rowsAffected) throw new Error("La alerta ya fue marcada como vista.");
}
export async function confirmarRendicion(rendicionId: number, administrador: string, destino: string, recibidoPor: string, sucursales?: number[]) {
  if (!Number.isSafeInteger(rendicionId) || rendicionId <= 0) throw new Error("Rendición inválida.");
  if (!destino.trim() || destino.length > 200) throw new Error("Indicá dónde quedó el efectivo (hasta 200 caracteres).");
  if (!recibidoPor.trim() || recibidoPor.length > 100) throw new Error("Indicá quién lo recibió (hasta 100 caracteres).");
  const r = await db.update(cajaRendiciones).set({ estado: "rendida", destino: destino.trim(), recibidoPor: recibidoPor.trim(), confirmadoPor: administrador, confirmadoEn: new Date() }).where(and(eq(cajaRendiciones.id, rendicionId), eq(cajaRendiciones.estado, "pendiente"), sucursales ? inArray(cajaRendiciones.sucursalId, sucursales) : undefined));
  if (!r.rowsAffected) throw new Error("La rendición ya fue confirmada.");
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
    if (await traspasoPendiente(turno.id, tx)) throw new Error("La caja está en traspaso.");
    if (turno.arqueoEn) throw new Error("La caja está en arqueo. No se pueden registrar ventas.");
    exigirEnHorario(turno);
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


export async function saldoUltimoCierre(sucursalId: number, executor: CajaTx | typeof db = db, cajaId?: number) {
  const id = await cajaPredicado(sucursalId, cajaId, executor);
  const [turno] = await executor.select().from(cajaTurnos).where(and(eq(cajaTurnos.cajaId, id), ne(cajaTurnos.estado, "abierta"))).orderBy(desc(cajaTurnos.id)).limit(1);
  return turno ? saldoDeTurno(turno, executor) : null;
}
export async function ingresarCambioCerrada(sucursalId: number, turnoId: number, administrador: string, monto: number, motivo: string) {
  validarMonto(monto, true);
  if (!motivo.trim() || motivo.length > 500) throw new Error("Indicá el motivo del ingreso.");
  return transaccionCaja(async tx => {
    const [origen] = await tx.select({ cajaId: cajaTurnos.cajaId }).from(cajaTurnos).where(and(eq(cajaTurnos.id, turnoId), eq(cajaTurnos.sucursalId, sucursalId)));
    if (!origen || await cajaAbierta(sucursalId, tx, origen.cajaId)) throw new Error("La caja debe estar cerrada.");
    const anterior = await saldoUltimoCierre(sucursalId, tx, origen.cajaId);
    if (!anterior || anterior.turnoId !== turnoId) throw new Error("El saldo cambió. Actualizá la pantalla.");
    await tx.insert(cajaSaldoMovimientos).values({ turnoId, tipo: "ingreso", monto, motivo: motivo.trim(), responsable: administrador });
  });
}
export async function extraerEfectivo(datos: { sucursalId: number; turnoId: number; usuario: string; responsable: string; clave: string; monto: number; saldoRestante: number; motivo: string; entregadoA: string; solicitudId: string }) {
  validarMonto(datos.monto, true);
  validarMonto(datos.saldoRestante);
  if (!datos.motivo?.trim() || datos.motivo.length > 500) throw new Error("Indicá un motivo de hasta 500 caracteres.");
  if (!datos.entregadoA?.trim() || datos.entregadoA.length > 100) throw new Error("Indicá quién recibe el efectivo (hasta 100 caracteres).");
  if (!/^[a-f0-9-]{36}$/i.test(datos.solicitudId)) throw new Error("Solicitud inválida. Actualizá la pantalla.");
  return transaccionCaja(async tx => {
    const [config] = await tx.select().from(cajaSeguridad).where(eq(cajaSeguridad.id, 1));
    if (!config) return { ok: false, error: "El administrador debe configurar la clave en Equipo antes de realizar extracciones." };
    const [intento] = await tx.select().from(cajaIntentos).where(eq(cajaIntentos.usuario, datos.usuario));
    const ahora = Math.floor(Date.now() / 1000);
    if (intento && intento.bloqueadoHasta > ahora) return { ok: false, error: "Demasiados intentos. Volvé a intentar en 15 minutos." };
    if (!verificarClaveAdministrador(datos.clave, config.claveHash)) {
      const fallos = (intento?.bloqueadoHasta ? 0 : intento?.fallos ?? 0) + 1;
      await tx.insert(cajaIntentos).values({ usuario: datos.usuario, fallos, bloqueadoHasta: fallos >= 5 ? ahora + 900 : 0 }).onConflictDoUpdate({ target: cajaIntentos.usuario, set: { fallos, bloqueadoHasta: fallos >= 5 ? ahora + 900 : 0 } });
      return { ok: false, error: fallos >= 5 ? "Demasiados intentos. Volvé a intentar en 15 minutos." : "Clave de administrador incorrecta." };
    }
    await tx.delete(cajaIntentos).where(eq(cajaIntentos.usuario, datos.usuario));
    const [repetida] = await tx.select().from(cajaExtracciones).where(eq(cajaExtracciones.solicitudId, datos.solicitudId));
    if (repetida) {
      if (repetida.sucursalId !== datos.sucursalId || repetida.turnoId !== datos.turnoId || repetida.responsable !== datos.responsable || repetida.monto !== datos.monto || repetida.saldoRestante !== datos.saldoRestante || repetida.motivo !== datos.motivo.trim() || repetida.entregadoA !== datos.entregadoA.trim()) throw new Error("La solicitud ya fue usada con otros datos.");
      return { ok: true, error: "" };
    }
    const [origen] = await tx.select({ cajaId: cajaTurnos.cajaId }).from(cajaTurnos).where(and(eq(cajaTurnos.id, datos.turnoId), eq(cajaTurnos.sucursalId, datos.sucursalId)));
    if (!origen) throw new Error("La caja cambió. Actualizá la pantalla.");
    const abierta = await cajaAbierta(datos.sucursalId, tx, origen.cajaId);
    if (abierta?.arqueoEn) throw new Error("El arqueo está en curso. Cancelalo antes de extraer efectivo.");
    if (abierta && await traspasoPendiente(abierta.id, tx)) throw new Error("La caja está en traspaso.");
    const anterior = abierta ? null : await saldoUltimoCierre(datos.sucursalId, tx, origen.cajaId);
    if ((abierta?.id ?? anterior?.turnoId) !== datos.turnoId) throw new Error("La caja cambió. Actualizá la pantalla antes de extraer.");
    const disponible = abierta ? (await resumenCaja(abierta, tx)).esperado : anterior?.disponible ?? 0;
    if (datos.monto > disponible) throw new Error("La extracción supera el efectivo disponible.");
    if (redondear(disponible - datos.monto) !== datos.saldoRestante) throw new Error("El saldo que queda en caja debe coincidir con el efectivo disponible menos la extracción. Actualizá la pantalla si hubo otros movimientos.");
    const estadoCaja = abierta ? "abierta" : "cerrada";
    await tx.insert(cajaExtracciones).values({ solicitudId: datos.solicitudId, sucursalId: datos.sucursalId, turnoId: datos.turnoId, estadoCaja, monto: datos.monto, saldoRestante: datos.saldoRestante, motivo: datos.motivo.trim(), entregadoA: datos.entregadoA.trim(), responsable: datos.responsable });
    if (abierta) await tx.insert(cajaMovimientos).values({ turnoId: abierta.id, tipo: "retiro", monto: datos.monto, motivo: `Extracción: ${datos.motivo.trim()}`, responsable: datos.responsable });
    return { ok: true, error: "" };
  });
}



