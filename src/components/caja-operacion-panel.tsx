"use client";
import { useEffect, useState, useTransition } from "react";
import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { operarCaja } from "@/app/caja-actions";
import { ExtraccionCaja } from "@/components/extraccion-caja";
import { money } from "@/lib/format";
import type { cajaTurnos, cajaTraspasos, cajaExtracciones, cambiosPrecio } from "@/db/schema";
import type { resumenCaja, PlanApertura } from "@/lib/caja";
import type { ConfigCaja, MedioDeclarable } from "@/lib/caja-config";

type Turno = typeof cajaTurnos.$inferSelect;
type Traspaso = typeof cajaTraspasos.$inferSelect;
export type AperturaVisible = {
  requiereConteo: boolean;
  fondoFijo: number | null;
  caso: string | null;
  franja: string | null;
  // Solo administración
  fondo?: number | null;
  origen?: PlanApertura["origen"];
  aRendir?: number;
  anterior?: PlanApertura["anterior"];
};
export type ReglasTurno = Pick<ConfigCaja, "modoCierre" | "mediosCierre" | "traspaso" | "olvido"> & { vencido: boolean; venceEn: string | null };
type Props = {
  cajaId: number;
  turno: Turno | null;
  apertura: AperturaVisible | null;
  reglas: ReglasTurno | null;
  cierrePorMotivarId: number | null;
  traspaso: Traspaso | null;
  extracciones: (typeof cajaExtracciones.$inferSelect)[];
  resumen: Awaited<ReturnType<typeof resumenCaja>> | null;
  cambios: (typeof cambiosPrecio.$inferSelect)[];
  sucursal: string;
  usuario: string;
  esResponsable: boolean;
  esAdmin: boolean;
};
const NOMBRE_MEDIO: Record<MedioDeclarable, string> = { tarjeta: "Tarjeta (cierre de lote)", qr: "QR / billeteras" };
const hora = (iso: string | null) => iso ? new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(iso)) : "";
function MontoContado({ etiqueta, name = "monto", onChange }: { etiqueta: string; name?: string; onChange?: (v: string) => void }) {
  return <label className="label block">{etiqueta}
    <input name={name} type="number" min="0" step="0.01" inputMode="decimal" required className="input mt-1" placeholder="0,00" onChange={onChange ? e => onChange(e.target.value) : undefined} />
  </label>;
}
function Diferencia({ declarado, esperado }: { declarado: string; esperado: number }) {
  if (declarado === "" || !Number.isFinite(Number(declarado))) return <p className="text-xs text-slate-500">Esperado: {money(esperado)}</p>;
  const d = Math.round((Number(declarado) - esperado) * 100) / 100;
  return <p className={`text-xs ${d === 0 ? "text-emerald-700" : "font-semibold text-rose-700"}`}>Esperado: {money(esperado)} · Diferencia: {money(d)}</p>;
}
export function CajaOperacionPanel({ cajaId, turno, apertura, reglas, cierrePorMotivarId, traspaso, extracciones, resumen, cambios, sucursal, usuario, esResponsable, esAdmin }: Props) {
  const [modo, setModo] = useState<"ingreso" | "traspaso" | "ingreso_cerrada" | "cancelar_traspaso" | null>(null);
  const [error, setError] = useState("");
  const [confirmacion, setConfirmacion] = useState<string | null>(null);
  const [declarado, setDeclarado] = useState<Record<string, string>>({});
  const [ocupado, iniciar] = useTransition();
  const router = useRouter();
  // Los detalles se pueden plegar para que la Caja no sea tan larga; la preferencia queda en este navegador.
  const [abierto, setAbierto] = useState(true);
  useEffect(() => { try { if (localStorage.getItem("almack:caja-detalles") === "ocultos") setAbierto(false); } catch {} }, []);
  function alternarDetalles() {
    setAbierto(a => { try { localStorage.setItem("almack:caja-detalles", a ? "ocultos" : "visibles"); } catch {} return !a; });
  }
  function ejecutar(datos: Parameters<typeof operarCaja>[0], mensaje?: (r: Awaited<ReturnType<typeof operarCaja>>) => string | null) {
    setError("");
    iniciar(async () => {
      const r = await operarCaja({ ...datos, cajaId });
      if (!r.ok) { setError(r.error); return; }
      setConfirmacion(mensaje?.(r) ?? ("contado" in r && r.contado !== undefined ? `Enviaste un conteo de ${money(r.contado)}. El registro quedó bloqueado para edición.` : null));
      setModo(null);
      setDeclarado({});
      router.refresh();
    });
  }
  const traspasoSinConteo = reglas?.traspaso === "sin_conteo";
  const traspasoRecibeSinConteo = !!traspaso && traspaso.detalleSalida.includes("sinConteo");
  const bloqueada = !!reglas?.vencido && reglas.olvido !== "alerta";
  // Quien no puede usar la caja siempre ve el aviso: el panel no se pliega.
  const plegable = !!turno && !turno.arqueoEn && !traspaso && !bloqueada && (esResponsable || esAdmin);
  const visible = abierto || !plegable;
  const hayAvisos = confirmacion !== null || cierrePorMotivarId !== null || !!error;
  const esperadoVisible = reglas?.modoCierre === "visible" && !!resumen;
  const anterior = apertura?.anterior ?? null;
  return <div className="mb-4 space-y-3">
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-navy px-4 py-3 text-white">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-widest text-lime">{sucursal}</p>
          <h2 className="font-semibold">{turno ? "Caja abierta · turno #" + turno.id : "Caja cerrada"}</h2>
          {turno && <p className="text-sm text-slate-300">Responsable: {turno.responsable}{turno.franja ? ` · Franja ${turno.franja}` : ""}{!visible && esAdmin && resumen ? ` · Efectivo esperado: ${money(resumen.esperado)}` : ""}</p>}
        </div>
        {plegable && <button type="button" onClick={alternarDetalles} aria-expanded={abierto} aria-controls="caja-detalles"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20">
          <ChevronDown className={`h-4 w-4 transition-transform ${abierto ? "rotate-180" : ""}`} aria-hidden />
          {abierto ? "Ocultar detalles" : "Ver detalles"}
        </button>}
      </div>
      {(visible || hayAvisos) && <div id="caja-detalles" className="space-y-4 p-4">
        {confirmacion !== null && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{confirmacion}</p>}
        {cierrePorMotivarId !== null && <form className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3" action={fd => ejecutar({ operacion: "motivo_cierre", turnoId: cierrePorMotivarId, motivo: String(fd.get("motivo") ?? "") }, () => "Motivo guardado.")}>
          <p className="text-sm font-medium">El cierre ya fue enviado. Escribí el motivo de la diferencia.</p>
          <input name="motivo" required maxLength={500} className="input" placeholder="Motivo del cierre" />
          <button disabled={ocupado} className="btn-primary">Guardar motivo</button>
        </form>}
        {visible && !turno && apertura && <>
          {esAdmin && <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
            <p>Próxima apertura: <strong>{apertura.fondo === null || apertura.fondo === undefined ? "la define el primer conteo" : money(apertura.fondo)}</strong>
              {" · "}{apertura.origen === "fijo" ? `fondo fijo (${apertura.caso})` : apertura.origen === "ultimo_cierre" ? "saldo del último cierre" : "primera apertura"}
              {apertura.franja ? ` · franja ${apertura.franja}` : ""}</p>
            {anterior && apertura.origen === "fijo" && <p className="text-slate-600">Saldo del último cierre: {money(anterior.disponible)}.</p>}
            {!!apertura.aRendir && <p className="font-medium text-amber-800">{apertura.aRendir > 0 ? `Al abrir quedarán ${money(apertura.aRendir)} pendientes de rendir.` : `Al abrir faltarán ${money(-apertura.aRendir)} para completar el fondo fijo.`}</p>}
            {anterior?.automatico && <p className="text-amber-800">El último cierre fue automático, sin conteo.</p>}
          </div>}
          {apertura.requiereConteo ? <form className="space-y-3" action={fd => ejecutar({ operacion: "abrir", monto: Number(fd.get("monto")) }, () => "Caja abierta.")}>
            <p className="text-sm text-slate-600">Contá el efectivo de la caja antes de abrir.{!esAdmin && " El saldo esperado solo lo ve administración."}</p>
            <MontoContado etiqueta="Monto contado para abrir" />
            <button disabled={ocupado} className="btn-primary">Confirmar recepción y abrir</button>
          </form> : <div className="space-y-3">
            <p className="text-sm text-slate-600">Esta caja abre con un fondo fijo de <strong>{money(apertura.fondoFijo ?? 0)}</strong>{apertura.caso ? ` (${apertura.caso})` : ""}. No hace falta contar.</p>
            <button disabled={ocupado} className="btn-primary" onClick={() => ejecutar({ operacion: "abrir" }, () => "Caja abierta.")}>Abrir caja</button>
          </div>}
          {esAdmin && anterior && <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">
            <ExtraccionCaja turnoId={anterior.turnoId} disponible={anterior.disponible} />
            <button className="btn-ghost border border-slate-200" aria-expanded={modo === "ingreso_cerrada"} onClick={() => setModo(modo === "ingreso_cerrada" ? null : "ingreso_cerrada")}>Ingresar cambio</button>
          </div>}
          {esAdmin && anterior && modo === "ingreso_cerrada" && <form className="space-y-2" action={fd => ejecutar({ operacion: "ingreso_cerrada", turnoId: anterior.turnoId, monto: Number(fd.get("monto")), motivo: String(fd.get("motivo") ?? "") })}>
            <label className="label">Importe ingresado<input name="monto" type="number" min="0.01" step="0.01" required className="input" /></label>
            <label className="label">Motivo<input name="motivo" required maxLength={500} className="input" /></label>
            <button disabled={ocupado} className="btn-primary">Registrar ingreso</button>
          </form>}
        </>}
        {visible && turno && <>
          {reglas?.vencido && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">La caja superó su horario ({hora(reglas.venceEn)}).{bloqueada ? " No se puede vender hasta contar y cerrarla." : " Administración fue avisada."}</p>}
          {esAdmin && resumen && <div className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg bg-slate-50 p-3">Fondo registrado<br /><strong>{money(turno.fondoInicial)}</strong>{turno.fondoOrigen === "fijo" && <span className="block text-xs text-slate-500">Fondo fijo: {turno.fondoCaso}</span>}</div>
            <div className="rounded-lg bg-slate-50 p-3">Ventas en efectivo<br /><strong>{money(resumen.efectivo)}</strong></div>
            <div className="rounded-lg bg-slate-50 p-3">Ingresos y retiros<br /><strong>{money(resumen.ingresos - resumen.retiros)}</strong></div>
            <div className="rounded-lg bg-lime/20 p-3">Efectivo esperado<br /><strong>{money(resumen.esperado)}</strong></div>
            {turno.diferenciaApertura !== null && <p className="sm:col-span-2">Diferencia de apertura: {money(turno.diferenciaApertura)} · Declarado: {money(turno.fondoContado ?? turno.fondoInicial)}</p>}
            {turno.fondoContado === null && turno.fondoOrigen === "fijo" && <p className="sm:col-span-2">Apertura sin conteo.</p>}
          </div>}
          {traspaso ? <>
            {traspaso.salienteUsuario === usuario && <p className="text-sm">Entregaste la caja{traspasoRecibeSinConteo ? " sin conteo" : `. Declaraste ${money(traspaso.contadoSalida)}`}. Esperá a que otra persona confirme la recepción.</p>}
            {traspaso.salienteUsuario !== usuario && (traspasoRecibeSinConteo
              ? <div className="space-y-2"><p className="text-sm">{traspaso.saliente} te entrega la caja. Este perfil no pide conteo: al confirmar quedás como responsable.</p><button disabled={ocupado} className="btn-primary" onClick={() => ejecutar({ operacion: "recibir_traspaso", turnoId: turno.id }, () => "Recibiste la caja.")}>Recibir caja</button></div>
              : <form className="space-y-3" action={fd => ejecutar({ operacion: "recibir_traspaso", turnoId: turno.id, monto: Number(fd.get("monto")) })}>
                <p className="text-sm">Hay un traspaso pendiente. Contá el efectivo antes de asumir la responsabilidad.</p><MontoContado etiqueta="Monto recibido" />
                <button disabled={ocupado} className="btn-primary">Confirmar recepción</button>
              </form>)}
          </> : <>
            {!esResponsable && !esAdmin && <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800"><p className="font-semibold">Esta caja pertenece a otro usuario: {turno.responsable}.</p><p>No podés cobrar ni operar en ella. Para usarla, ingresá con el usuario de {turno.responsable}{reglas?.traspaso === "cerrar_abrir" ? " o pedile que la cierre para abrirla con tu usuario" : " o pedile que te la entregue con “Entregar caja”"}.</p></div>}
            {!esResponsable && esAdmin && !turno.arqueoEn && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">La caja está a cargo de <strong>{turno.responsable}</strong>. Como administrador podés cobrar en este turno: las ventas quedan a tu nombre. Contar, cerrar o entregar la caja solo lo puede hacer {turno.responsable}.</p>}
            {/* Todas las acciones del turno en una sola fila: las del responsable y las de administración. */}
            {!turno.arqueoEn && (esResponsable || esAdmin) && <div className="flex flex-wrap items-center gap-2">
              {esResponsable && <>{reglas?.traspaso !== "cerrar_abrir" && !bloqueada && <button disabled={ocupado} className="btn-ghost border border-slate-200" aria-expanded={modo === "traspaso"} onClick={() => setModo(modo === "traspaso" ? null : "traspaso")}>Entregar caja</button>}<button disabled={ocupado} className="btn-primary" onClick={() => ejecutar({ operacion: "iniciar_arqueo", turnoId: turno.id }, () => null)}>Contar y cerrar</button></>}
              {esAdmin && <ExtraccionCaja turnoId={turno.id} disponible={resumen?.esperado ?? 0} />}
              {esAdmin && <button className="btn-ghost border border-slate-200" aria-expanded={modo === "ingreso"} onClick={() => setModo(modo === "ingreso" ? null : "ingreso")}>Ingresar cambio</button>}
            </div>}
            {esResponsable && reglas?.traspaso === "cerrar_abrir" && !turno.arqueoEn && <p className="text-xs text-slate-500">Para cambiar de responsable, contá y cerrá la caja; quien sigue hace una apertura nueva.</p>}
            {esResponsable && modo === "traspaso" && !turno.arqueoEn && (traspasoSinConteo
              ? <div className="space-y-2"><p className="text-sm">Se registra el cambio de responsable sin contar. Las operaciones quedan bloqueadas hasta que otra persona reciba la caja.</p><button disabled={ocupado} className="btn-primary" onClick={() => ejecutar({ operacion: "iniciar_traspaso", turnoId: turno.id }, () => "Entregaste la caja.")}>Entregar sin conteo</button></div>
              : <form className="space-y-3" action={fd => ejecutar({ operacion: "iniciar_traspaso", turnoId: turno.id, monto: Number(fd.get("monto")) })}>
                <p className="text-sm">Al enviar, se bloquean las operaciones hasta que otra persona cuente y reciba la caja.</p><MontoContado etiqueta="Monto entregado" /><button disabled={ocupado} className="btn-primary">Enviar entrega</button>
              </form>)}
            {esAdmin && modo === "ingreso" && !turno.arqueoEn && <form className="space-y-2" action={fd => ejecutar({ operacion: "movimiento", turnoId: turno.id, tipo: "ingreso", monto: Number(fd.get("monto")), motivo: String(fd.get("motivo") ?? "") }, () => "Ingreso registrado.")}><label className="label">Importe<input name="monto" type="number" min="0.01" step="0.01" required className="input" /></label><label className="label">Motivo<input name="motivo" maxLength={500} required className="input" /></label><button disabled={ocupado} className="btn-primary">Registrar ingreso</button></form>}
            {esResponsable && turno.arqueoEn && <form className="space-y-3" action={fd => ejecutar({
              operacion: "cerrar", turnoId: turno.id, monto: Number(fd.get("monto")),
              medios: Object.fromEntries((reglas?.mediosCierre ?? []).map(m => [m, Number(fd.get(`medio_${m}`))])),
            })}>
              <p className="text-sm">Las ventas están bloqueadas durante el arqueo.{esperadoVisible ? "" : " El importe esperado no se muestra."}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div><MontoContado etiqueta="Efectivo contado" onChange={v => setDeclarado(d => ({ ...d, efectivo: v }))} />{esperadoVisible && <Diferencia declarado={declarado.efectivo ?? ""} esperado={resumen!.esperado} />}</div>
                {(reglas?.mediosCierre ?? []).map(m => <div key={m}><MontoContado etiqueta={`Total ${NOMBRE_MEDIO[m]}`} name={`medio_${m}`} onChange={v => setDeclarado(d => ({ ...d, [m]: v }))} />{esperadoVisible && <Diferencia declarado={declarado[m] ?? ""} esperado={resumen!.porMedio[m]} />}</div>)}
              </div>
              <div className="flex gap-2"><button disabled={ocupado} className="btn-primary">Cerrar caja</button><button type="button" disabled={ocupado} className="btn-ghost" onClick={() => ejecutar({ operacion: "cancelar_arqueo", turnoId: turno.id }, () => null)}>Cancelar arqueo</button></div>
            </form>}
            {!esResponsable && esAdmin && turno.arqueoEn && <p className="text-sm text-slate-600">{turno.responsable} está contando el efectivo para cerrar la caja.</p>}
          </>}
          {esAdmin && traspaso && <div className="rounded-lg bg-amber-50 p-3 text-sm"><p>Traspaso pendiente · Esperado: {money(traspaso.esperado)} · {traspasoRecibeSinConteo ? "Sin conteo" : `Declarado al entregar: ${money(traspaso.contadoSalida)}`}</p><button className="btn-ghost mt-2" onClick={() => setModo("cancelar_traspaso")}>Cancelar traspaso</button>{modo === "cancelar_traspaso" && <form className="mt-2 flex gap-2" action={fd => ejecutar({ operacion: "cancelar_traspaso", turnoId: turno.id, motivo: String(fd.get("motivo") ?? "") }, () => "Traspaso cancelado.")}><input className="input" name="motivo" required maxLength={500} placeholder="Motivo de la cancelación" /><button disabled={ocupado} className="btn-primary">Confirmar</button></form>}</div>}
          {esAdmin && resumen && resumen.movimientos.length > 0 && <details><summary className="cursor-pointer text-sm">Movimientos del turno</summary>{resumen.movimientos.map(m => <p key={m.id} className="border-b border-slate-100 py-2 text-sm">{m.motivo} · {m.responsable} · {m.tipo === "retiro" ? "−" : "+"}{money(m.monto)}</p>)}</details>}
        </>}
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      </div>}
    </section>
    {visible && esAdmin && <div className="grid gap-3 sm:grid-cols-2">
      <Link href="/admin/caja/historial" className="card block px-4 py-3 text-sm font-medium text-navy">Historial de aperturas, traspasos y cierres ↗</Link>
      <Link href="/admin/caja/control" className="card block px-4 py-3 text-sm font-medium text-navy">Alertas y efectivo a rendir ↗</Link>
    </div>}
    {visible && esAdmin && extracciones.length > 0 && <details className="card px-4 py-3"><summary className="cursor-pointer text-sm">Últimas extracciones</summary>{extracciones.map(e => <p key={e.id} className="py-2 text-sm">{e.motivo} · {money(e.monto)} · {e.responsable}</p>)}</details>}
    {visible && esAdmin && cambios.length > 0 && <details className="card px-4 py-3"><summary className="cursor-pointer text-sm">Cambios de precio ({cambios.length})</summary>{cambios.map(c => <p key={c.id} className="py-2 text-sm">Venta #{c.ventaId} · {c.usuario} · {money(c.totalAnterior)} → {money(c.totalNuevo)}</p>)}</details>}
  </div>;
}
