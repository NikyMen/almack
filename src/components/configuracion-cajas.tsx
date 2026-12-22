"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { asignarAccesoCaja, asignarPerfilCaja, eliminarPerfilCaja, guardarPerfilCaja } from "@/app/admin/(protected)/caja/configuracion/actions";
import { CONFIG_POR_DEFECTO, ETIQUETAS_VENTA, type ConfigCaja } from "@/lib/caja-config";
import { money } from "@/lib/format";

export type PerfilCaja = { id: number; nombre: string; porDefecto: boolean; config: ConfigCaja; cajas: number };
export type CajaConfigurable = { id: number; sucursalId: number; numero: number; nombre: string; perfilId: number | null; accesos: number[] };
export type MiembroCaja = { id: number; nombre: string; usuario: string; sucursalId: number; conPermiso: boolean };
type Borrador = { id?: number; nombre: string; config: ConfigCaja };

function EditorPerfil({ inicial, usos = 0, onCancelar, onGuardado }: { inicial: Borrador; usos?: number; onCancelar: () => void; onGuardado: () => void }) {
  const [b, setB] = useState<Borrador>(inicial);
  const [error, setError] = useState("");
  const [ocupado, iniciar] = useTransition();
  const c = b.config;
  const set = (cambios: Partial<ConfigCaja>) => setB(x => ({ ...x, config: { ...x.config, ...cambios } }));
  function guardar() {
    setError("");
    iniciar(async () => {
      const r = await guardarPerfilCaja({ id: b.id, nombre: b.nombre, config: b.config });
      if (!r.ok) setError(r.error); else onGuardado();
    });
  }
  return <form className="space-y-4 rounded-xl border border-slate-200 bg-white p-4" onSubmit={e => { e.preventDefault(); guardar(); }}>
    {inicial.id && usos > 1 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Este perfil lo usan {usos} cajas y el cambio las afecta a todas. Para configurar una sola, cancelá, usá <strong>Duplicar</strong> y asignale la copia a esa caja.</p>}
    <label className="label block">Nombre del perfil<input className="input mt-1" required maxLength={60} value={b.nombre} onChange={e => setB(x => ({ ...x, nombre: e.target.value }))} placeholder="Ej.: Caja mostrador" /></label>
    <label className="label block">Tipo de venta<select className="input mt-1" value={c.venta} onChange={e => set({ venta: e.target.value as ConfigCaja["venta"] })}>{(Object.keys(ETIQUETAS_VENTA) as ConfigCaja["venta"][]).map(k => <option key={k} value={k}>{ETIQUETAS_VENTA[k]}</option>)}</select></label>
    {c.venta === "mayorista" && <label className="label block">Compra mínima por venta (0 = sin mínimo)<input className="input mt-1" type="number" min="0" step="0.01" required value={Number.isFinite(c.minimoCompra) ? c.minimoCompra : ""} onChange={e => set({ minimoCompra: e.target.value === "" ? NaN : Number(e.target.value) })} /></label>}
    {c.venta === "mayorista" && <p className="text-xs text-slate-500">La caja cobra con las escalas de precio de cada producto y exige su cantidad mínima y bulto cerrado (se cargan en Stock → Condiciones mayoristas). Los productos sin escalas se cobran al precio de venta. No se aplican promociones ni cambios de precio en el pedido.</p>}
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    <div className="flex gap-2"><button className="btn-primary" disabled={ocupado}>Guardar perfil</button><button type="button" className="btn-ghost" disabled={ocupado} onClick={onCancelar}>Cancelar</button></div>
  </form>;
}

function useAccion() {
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [ocupado, iniciar] = useTransition();
  const router = useRouter();
  function correr(accion: () => Promise<{ ok: boolean; error: string }>, ok: string) {
    setError(""); setMensaje("");
    iniciar(async () => { const r = await accion(); if (!r.ok) setError(r.error); else { setMensaje(ok); router.refresh(); } });
  }
  const avisos = <>{error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}{mensaje && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{mensaje}</p>}</>;
  return { correr, ocupado, avisos, setMensaje, router };
}

// Perfiles reutilizables: se crean y editan acá y se asignan a cada caja.
export function PerfilesCaja({ perfiles }: { perfiles: PerfilCaja[] }) {
  const [editando, setEditando] = useState<Borrador | null>(null);
  const { correr, ocupado, avisos, setMensaje, router } = useAccion();
  return <section className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-navy">Perfiles de caja</h3>{!editando && <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setEditando({ nombre: "", config: structuredClone(CONFIG_POR_DEFECTO) })}><Plus className="h-4 w-4" /> Nuevo perfil</button>}</div>
    <p className="text-xs text-slate-500">Un perfil define si la caja vende minorista o mayorista. Si se usa en cajas de otras sucursales, el cambio también las alcanza. Aplica desde la próxima apertura.</p>
    {avisos}
    {editando && !editando.id && <EditorPerfil inicial={editando} onCancelar={() => setEditando(null)} onGuardado={() => { setEditando(null); setMensaje("Perfil creado."); router.refresh(); }} />}
    {perfiles.map(p => editando?.id === p.id
      ? <EditorPerfil key={p.id} inicial={editando} usos={p.cajas} onCancelar={() => setEditando(null)} onGuardado={() => { setEditando(null); setMensaje("Perfil guardado. Aplica desde la próxima apertura."); router.refresh(); }} />
      : <article key={p.id} className="rounded-xl border border-slate-200 p-3 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h4 className="font-semibold text-navy">{p.nombre}{p.porDefecto && <span className="ml-2 rounded-full bg-lime/20 px-2 py-0.5 text-xs font-medium text-emerald-800">Por defecto</span>}</h4><p className="text-xs text-slate-500">{p.cajas} caja{p.cajas === 1 ? "" : "s"}</p></div>
          <div className="flex gap-2"><button type="button" className="btn-ghost border border-slate-200" disabled={!!editando} onClick={() => setEditando({ id: p.id, nombre: p.nombre, config: structuredClone(p.config) })}>Editar</button><button type="button" className="btn-ghost border border-slate-200" disabled={!!editando} onClick={() => setEditando({ nombre: `${p.nombre} (copia)`.slice(0, 60), config: structuredClone(p.config) })}>Duplicar</button>{!p.porDefecto && <button type="button" className="btn-ghost border border-rose-200 text-rose-700" disabled={ocupado || !!editando} onClick={() => { if (confirm(`¿Eliminar el perfil "${p.nombre}"?`)) correr(() => eliminarPerfilCaja(p.id), "Perfil eliminado."); }}>Eliminar</button>}</div>
        </div>
        <p className="mt-2 text-slate-700">Venta: {p.config.venta === "mayorista" ? `mayorista${p.config.minimoCompra > 0 ? ` · compra mínima ${money(p.config.minimoCompra)}` : ""}` : "minorista"}</p>
      </article>)}
  </section>;
}

function FilaCaja({ caja, perfiles, miembros }: { caja: CajaConfigurable; perfiles: PerfilCaja[]; miembros: MiembroCaja[] }) {
  const { correr, ocupado, avisos } = useAccion();
  const [restringida, setRestringida] = useState(caja.accesos.length > 0);
  const [elegidos, setElegidos] = useState<number[]>(caja.accesos);
  const propios = miembros.filter(m => m.sucursalId === caja.sucursalId);
  const cambio = (restringida ? [...elegidos].sort().join(",") : "") !== [...caja.accesos].sort().join(",");
  return <article className="space-y-3 rounded-xl border border-slate-200 p-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold text-navy">{caja.nombre}</h4>
      <label className="flex items-center gap-2">Perfil
        <select className="input w-auto min-w-44" value={caja.perfilId ?? ""} disabled={ocupado} onChange={e => correr(() => asignarPerfilCaja({ cajaId: caja.id, perfilId: Number(e.target.value) }), "Perfil asignado. Aplica desde la próxima apertura.")}>{perfiles.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select>
      </label>
    </div>
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-slate-600">Miembros con acceso</legend>
      <label className="flex items-center gap-2"><input type="radio" className="accent-lime" checked={!restringida} onChange={() => setRestringida(false)} /> Todos los miembros de la sucursal con permiso de Caja</label>
      <label className="flex items-center gap-2"><input type="radio" className="accent-lime" checked={restringida} onChange={() => setRestringida(true)} /> Solo los elegidos</label>
      {restringida && (propios.length === 0 ? <p className="text-xs text-slate-500">No hay miembros activos en esta sucursal. Se crean desde Equipo.</p> : <div className="flex flex-wrap gap-2 pl-6">{propios.map(m => <label key={m.id} className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 ${m.conPermiso ? "border-slate-200" : "border-amber-200 bg-amber-50"}`} title={m.conPermiso ? undefined : "No tiene el permiso de Caja en Equipo: no podrá entrar aunque esté elegido."}><input type="checkbox" className="h-4 w-4 accent-lime" checked={elegidos.includes(m.id)} onChange={() => setElegidos(l => l.includes(m.id) ? l.filter(x => x !== m.id) : [...l, m.id])} />{m.nombre} <span className="text-xs text-slate-500">@{m.usuario}{m.conPermiso ? "" : " · sin permiso de Caja"}</span></label>)}</div>)}
      <p className="text-xs text-slate-500">Administración siempre puede operar todas las cajas. Quien ya tiene la caja a cargo puede cerrarla aunque le quiten el acceso.</p>
      {cambio && <button type="button" className="btn-primary" disabled={ocupado || (restringida && elegidos.length === 0)} onClick={() => correr(() => asignarAccesoCaja({ cajaId: caja.id, usuarioIds: restringida ? elegidos : [] }), "Acceso guardado.")}>Guardar acceso</button>}
      {restringida && elegidos.length === 0 && <p className="text-xs text-amber-800">Elegí al menos un miembro, o habilitá a todos.</p>}
    </fieldset>
    {avisos}
  </article>;
}

// Perfil y miembros habilitados de cada caja.
export function CajasConfiguracion({ cajas, perfiles, miembros }: { cajas: CajaConfigurable[]; perfiles: PerfilCaja[]; miembros: MiembroCaja[] }) {
  return <section className="space-y-3">
    <h3 className="font-semibold text-navy">Cajas</h3>
    {cajas.length === 0 ? <p className="text-sm text-slate-500">No hay cajas para configurar.</p> : cajas.map(c => <FilaCaja key={`${c.id}-${c.accesos.join(",")}`} caja={c} perfiles={perfiles} miembros={miembros} />)}
  </section>;
}

export function ConfiguracionCajas({ perfiles, cajas, miembros }: { perfiles: PerfilCaja[]; cajas: CajaConfigurable[]; miembros: MiembroCaja[] }) {
  return <div className="space-y-4">
    <div className="card p-4"><CajasConfiguracion cajas={cajas} perfiles={perfiles} miembros={miembros} /></div>
    <div className="card p-4"><PerfilesCaja perfiles={perfiles} /></div>
  </div>;
}
