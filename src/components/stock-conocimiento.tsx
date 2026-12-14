"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, FileImage, Pencil, Plus, Search, Trash2, Loader2, X } from "lucide-react";
import { fechaHora } from "@/lib/format";
import type { Candidato } from "@/lib/recepcion";
import type { proveedorFormatos, stockConocimiento } from "@/db";
import { activarRegla, borrarFormatoComprobante, borrarRegla, buscarProductosRegla, guardarFormatoComprobante, guardarRegla } from "@/app/admin/(protected)/stock/conocimiento/actions";

type Fechas = { ultimoUsoEn: string | null; actualizadoEn: string | null };
type ReglaVista = Omit<typeof stockConocimiento.$inferSelect, "ultimoUsoEn" | "creadoEn" | "actualizadoEn"> & Fechas & { creadoEn: string | null; proveedor: string; producto: string; sku: string; productoActivo: boolean };
type FormatoVista = Omit<typeof proveedorFormatos.$inferSelect, "ultimoUsoEn" | "actualizadoEn"> & Fechas & { proveedor: string };
type Filtros = { proveedorId: number | null; q: string; origen: string; estado: string };
type Proveedor = { id: number; nombre: string };

export function StockConocimiento({ vista, proveedores, filtros, reglas, formatos, total, pagina, paginas }: {
  vista: "reglas" | "formatos"; proveedores: Proveedor[]; filtros: Filtros; reglas: ReglaVista[]; formatos: FormatoVista[]; total: number; pagina: number; paginas: number;
}) {
  const href = (cambios: Record<string, string | number | null>) => {
    const params = new URLSearchParams();
    const base: Record<string, string | number | null> = { vista, proveedor: filtros.proveedorId, q: filtros.q, origen: filtros.origen, estado: filtros.estado === "activas" ? "" : filtros.estado, pagina: null, ...cambios };
    for (const [k, v] of Object.entries(base)) if (v !== null && v !== "" && !(k === "vista" && v === "reglas")) params.set(k, String(v));
    const s = params.toString();
    return `/admin/stock/conocimiento${s ? `?${s}` : ""}`;
  };
  return <div className="space-y-4">
    <nav className="flex gap-2" aria-label="Secciones">
      <Link href={href({ vista: "reglas", origen: "", estado: "" })} className={vista === "reglas" ? "btn-primary" : "btn-ghost"}><BookOpen className="h-4 w-4" /> Reglas de productos</Link>
      <Link href={href({ vista: "formatos", origen: "", estado: "" })} className={vista === "formatos" ? "btn-primary" : "btn-ghost"}><FileImage className="h-4 w-4" /> Formatos de comprobante</Link>
    </nav>
    <form className="card flex flex-wrap items-end gap-3 p-4 text-sm" action="/admin/stock/conocimiento">
      {vista === "formatos" && <input type="hidden" name="vista" value="formatos" />}
      <label>Proveedor<select name="proveedor" className="input mt-1" defaultValue={filtros.proveedorId ?? ""}><option value="">Todos</option>{proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
      <label className="min-w-56 flex-1">Buscar<input name="q" className="input mt-1" defaultValue={filtros.q} placeholder={vista === "reglas" ? "Texto del comprobante, código o producto" : "Nombre o indicaciones"} /></label>
      {vista === "reglas" && <>
        <label>Origen<select name="origen" className="input mt-1" defaultValue={filtros.origen}><option value="">Todos</option><option value="aprendida">Aprendidas</option><option value="manual">Cargadas a mano</option></select></label>
        <label>Estado<select name="estado" className="input mt-1" defaultValue={filtros.estado}><option value="activas">Activas</option><option value="inactivas">Desactivadas</option><option value="todas">Todas</option></select></label>
      </>}
      <button className="btn-ghost"><Search className="h-4 w-4" /> Filtrar</button>
    </form>
    {vista === "reglas" ? <Reglas reglas={reglas} proveedores={proveedores} proveedorFiltro={filtros.proveedorId} total={total} /> : <Formatos formatos={formatos} proveedores={proveedores} proveedorFiltro={filtros.proveedorId} total={total} />}
    {paginas > 1 && <nav className="flex items-center justify-center gap-3" aria-label="Páginas">
      {pagina > 1 && <Link className="btn-ghost" href={href({ pagina: pagina - 1 })}>← Anteriores</Link>}
      <span className="text-sm text-slate-600">Página {pagina} / {paginas}</span>
      {pagina < paginas && <Link className="btn-ghost" href={href({ pagina: pagina + 1 })}>Siguientes →</Link>}
    </nav>}
  </div>;
}

// ---------------------------------------------------------------------------

type ReglaForm = { id?: number; proveedorId: string; codigo: string; descripcion: string; producto: { id: number; nombre: string; sku: string } | null; factor: string; unidadMedida: string };

function Reglas({ reglas, proveedores, proveedorFiltro, total }: { reglas: ReglaVista[]; proveedores: Proveedor[]; proveedorFiltro: number | null; total: number }) {
  const router = useRouter();
  const [form, setForm] = useState<ReglaForm | null>(null);
  const [mensaje, setMensaje] = useState("");
  const [pendiente, start] = useTransition();
  const accion = (fn: () => Promise<{ ok: boolean; error?: string }>) => start(async () => { const r = await fn(); if (!r.ok) setMensaje(r.error ?? "No se pudo guardar."); else { setMensaje(""); router.refresh(); } });
  return <section className="card p-5">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold">Reglas de productos · {total}</h2><p className="text-sm text-slate-500">Qué producto es cada renglón que manda un proveedor. Se aprenden al confirmar cada carga y se aplican solas en la próxima foto.</p></div>
      <button className="btn-primary" onClick={() => { setForm({ proveedorId: proveedorFiltro ? String(proveedorFiltro) : "", codigo: "", descripcion: "", producto: null, factor: "1", unidadMedida: "unidad" }); setMensaje(""); }}><Plus className="h-4 w-4" /> Nueva regla</button>
    </div>
    {mensaje && <p role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{mensaje}</p>}
    {form && <ReglaEditor form={form} setForm={setForm} proveedores={proveedores} pendiente={pendiente} onGuardar={() => accion(async () => {
      if (!form.producto) return { ok: false, error: "Elegí el producto del stock." };
      const r = await guardarRegla({ id: form.id, proveedorId: Number(form.proveedorId), codigo: form.codigo, descripcion: form.descripcion, productoId: form.producto.id, factor: Number(form.factor), unidadMedida: form.unidadMedida });
      if (r.ok) setForm(null);
      return r;
    })} />}
    {reglas.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">No hay reglas con estos filtros. Se crean solas al confirmar cargas de stock con proveedor.</p> :
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="border-b text-left text-xs uppercase text-slate-500"><th className="py-2 pr-3">Proveedor</th><th className="py-2 pr-3">En el comprobante</th><th className="py-2 pr-3">Producto</th><th className="py-2 pr-3">Bulto</th><th className="py-2 pr-3">Usos</th><th className="py-2 pr-3">Última modificación</th><th className="py-2" /></tr></thead>
        <tbody>{reglas.map(r => <tr key={r.id} className={`border-b align-top ${r.activa ? "" : "opacity-60"}`}>
          <td className="py-2 pr-3">{r.proveedor}</td>
          <td className="py-2 pr-3"><span className="block">{r.descripcionOrigen}</span>{r.codigoOrigen && <span className="font-mono text-xs text-slate-500">{r.codigoOrigen}</span>}</td>
          <td className="py-2 pr-3"><span className="block">{r.producto}</span><span className="font-mono text-xs text-slate-500">{r.sku}</span>{!r.productoActivo && <span className="badge ml-1 bg-rose-50 text-rose-700">Inactivo</span>}</td>
          <td className="py-2 pr-3 tabular-nums">{r.factor !== 1 ? `×${r.factor}` : "—"}{r.unidadMedida === "kg" ? " kg" : ""}</td>
          <td className="py-2 pr-3 tabular-nums">{r.usos}<span className="block text-xs text-slate-500">{r.ultimoUsoEn ? fechaHora(new Date(r.ultimoUsoEn)) : "sin usar"}</span></td>
          <td className="py-2 pr-3 text-xs text-slate-600">{r.actualizadoEn ? fechaHora(new Date(r.actualizadoEn)) : "—"}<span className="block">{r.actualizadoPor || r.creadoPor} · {r.origen === "manual" ? "a mano" : "aprendida"}{r.activa ? "" : " · desactivada"}</span></td>
          <td className="py-2 text-right whitespace-nowrap">
            <button className="btn-ghost px-2 py-1" aria-label="Editar regla" disabled={pendiente} onClick={() => setForm({ id: r.id, proveedorId: String(r.proveedorId), codigo: r.codigoOrigen, descripcion: r.descripcionOrigen, producto: { id: r.productoId, nombre: r.producto, sku: r.sku }, factor: String(r.factor), unidadMedida: r.unidadMedida })}><Pencil className="h-3.5 w-3.5" /></button>
            <button className="btn-ghost px-2 py-1 text-xs" disabled={pendiente} onClick={() => accion(() => activarRegla(r.id, !r.activa))}>{r.activa ? "Desactivar" : "Activar"}</button>
            <button className="btn-ghost px-2 py-1 text-rose-600" aria-label="Borrar regla" disabled={pendiente} onClick={() => { if (confirm(`¿Borrar la regla “${r.descripcionOrigen}” → ${r.producto}? Si el renglón vuelve a aparecer se va a comparar por parecido y se aprende de nuevo al confirmar.`)) accion(() => borrarRegla(r.id)); }}><Trash2 className="h-3.5 w-3.5" /></button>
          </td>
        </tr>)}</tbody>
      </table></div>}
  </section>;
}

function ReglaEditor({ form, setForm, proveedores, pendiente, onGuardar }: { form: ReglaForm; setForm: (f: ReglaForm | null) => void; proveedores: Proveedor[]; pendiente: boolean; onGuardar: () => void }) {
  const [buscar, setBuscar] = useState("");
  const [resultados, setResultados] = useState<Candidato[]>([]);
  useEffect(() => {
    if (buscar.trim().length < 2) { setResultados([]); return; }
    let vigente = true;
    const t = window.setTimeout(async () => { const r = await buscarProductosRegla(buscar); if (vigente) setResultados(r); }, 250);
    return () => { vigente = false; window.clearTimeout(t); };
  }, [buscar]);
  return <form className="mb-5 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm" onSubmit={e => { e.preventDefault(); onGuardar(); }}>
    <h3 className="font-semibold">{form.id ? "Editar regla" : "Nueva regla"}</h3>
    <div className="grid gap-3 sm:grid-cols-3">
      <label>Proveedor<select className="input mt-1" value={form.proveedorId} onChange={e => setForm({ ...form, proveedorId: e.target.value })} required><option value="" disabled>Elegí</option>{proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
      <label>Cómo figura en el comprobante<input className="input mt-1" value={form.descripcion} onChange={e => setForm({ ...form, descripcion: e.target.value })} required maxLength={200} /></label>
      <label>Código en el comprobante (opcional)<input className="input mt-1 font-mono" value={form.codigo} onChange={e => setForm({ ...form, codigo: e.target.value })} maxLength={60} /></label>
    </div>
    <p className="text-xs text-slate-500">Si el comprobante trae código, la regla se reconoce por el código; si no, por el texto (sin importar mayúsculas, acentos ni puntuación).</p>
    <div>
      <span>Producto del stock</span>
      {form.producto ? <p className="mt-1 rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800"><strong>{form.producto.nombre}</strong> · {form.producto.sku} <button type="button" className="ml-2 underline" onClick={() => setForm({ ...form, producto: null })}>Cambiar</button></p> : <>
        <input className="input mt-1" value={buscar} onChange={e => setBuscar(e.target.value)} placeholder="Buscar por nombre o código" autoFocus />
        {resultados.length > 0 && <div className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white">{resultados.map(c => <button key={c.id} type="button" className="flex w-full justify-between gap-3 px-3 py-2 text-left hover:bg-slate-50" onClick={() => { setForm({ ...form, producto: { id: c.id, nombre: c.nombre, sku: c.sku }, unidadMedida: c.unidadMedida === "kg" ? "kg" : form.unidadMedida }); setBuscar(""); }}><span>{c.nombre}</span><span className="font-mono text-xs text-slate-500">{c.sku}</span></button>)}</div>}
      </>}
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <label>Unidades por bulto<input className="input mt-1" type="number" min={form.unidadMedida === "kg" ? 0.001 : 1} step={form.unidadMedida === "kg" ? "0.001" : "1"} value={form.factor} onChange={e => setForm({ ...form, factor: e.target.value })} required /><span className="mt-1 block text-xs text-slate-500">1 si el comprobante ya viene en unidades. La cantidad se multiplica y el costo se divide.</span></label>
      <label>Se vende por<select className="input mt-1" value={form.unidadMedida} onChange={e => setForm({ ...form, unidadMedida: e.target.value })}><option value="unidad">Unidad</option><option value="kg">Peso (kg)</option></select></label>
    </div>
    <div className="flex gap-2"><button className="btn-primary" disabled={pendiente}>{pendiente ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Guardar regla</button><button type="button" className="btn-ghost" onClick={() => setForm(null)}>Cancelar</button></div>
  </form>;
}

// ---------------------------------------------------------------------------

function Formatos({ formatos, proveedores, proveedorFiltro, total }: { formatos: FormatoVista[]; proveedores: Proveedor[]; proveedorFiltro: number | null; total: number }) {
  const router = useRouter();
  const [editando, setEditando] = useState<FormatoVista | "nuevo" | null>(null);
  const [mensaje, setMensaje] = useState("");
  const [pendiente, start] = useTransition();
  const actual = editando === "nuevo" ? null : editando;
  return <section className="card p-5">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold">Formatos de comprobante · {total}</h2><p className="text-sm text-slate-500">Cómo es cada ticket, remito o factura del proveedor. Las indicaciones se le pasan a la IA al leer la foto.</p></div>
      <button className="btn-primary" onClick={() => { setEditando("nuevo"); setMensaje(""); }}><Plus className="h-4 w-4" /> Nuevo formato</button>
    </div>
    {mensaje && <p role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{mensaje}</p>}
    {editando && <form key={actual?.id ?? "nuevo"} className="mb-5 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm" onSubmit={e => {
      e.preventDefault(); const fd = new FormData(e.currentTarget);
      start(async () => { const r = await guardarFormatoComprobante(fd); if (!r.ok) setMensaje(r.error); else { setMensaje(""); setEditando(null); router.refresh(); } });
    }}>
      <div className="flex items-center justify-between"><h3 className="font-semibold">{actual ? "Editar formato" : "Nuevo formato"}</h3><button type="button" aria-label="Cerrar" onClick={() => setEditando(null)}><X className="h-4 w-4" /></button></div>
      {actual && <input type="hidden" name="id" value={actual.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Proveedor<select name="proveedorId" className="input mt-1" defaultValue={actual?.proveedorId ?? proveedorFiltro ?? ""} required><option value="" disabled>Elegí</option>{proveedores.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
        <label>Nombre<input name="nombre" className="input mt-1" defaultValue={actual?.nombre ?? ""} required maxLength={120} placeholder="Ej.: Remito Distribuidora Sur" /></label>
      </div>
      <label className="block">Indicaciones para la IA<textarea name="instrucciones" className="input mt-1 min-h-24" defaultValue={actual?.instrucciones ?? ""} maxLength={2000} placeholder="Ej.: la descripción ocupa dos renglones; ignorá la columna Bonif.; el costo es la columna Neto sin IVA." /></label>
      <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <input type="checkbox" name="codigoProveedor" value="1" className="mt-0.5" defaultChecked={actual?.codigoProveedor ?? false} />
        <span><span className="font-medium">Los códigos de este comprobante son internos del proveedor</span>
          <span className="block text-xs text-slate-500">No son el código de barras de tus productos: se reconoce cada renglón por nombre (y por las reglas aprendidas), el renglón muestra el SKU de tu stock y nunca se usan como SKU de un producto nuevo.</span></span>
      </label>
      <label className="block">Descripción del comprobante<textarea name="notas" className="input mt-1 min-h-16" defaultValue={actual?.notas ?? ""} maxLength={2000} placeholder="Cómo reconocerlo: encabezado, columnas…" /></label>
      <div className="flex flex-wrap items-end gap-4">
        <label>Foto de ejemplo<input name="ejemplo" type="file" accept=".jpg,.jpeg,.png,.webp,.gif" className="mt-1 block text-xs" /></label>
        {actual?.ejemplo && <><a href={actual.ejemplo} target="_blank" rel="noreferrer" className="text-xs underline">Ver ejemplo actual</a><label className="flex items-center gap-1 text-xs"><input type="checkbox" name="quitarEjemplo" value="1" /> Quitar foto</label></>}
      </div>
      <button className="btn-primary" disabled={pendiente}>{pendiente ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Guardar formato</button>
    </form>}
    {formatos.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">No hay formatos con estos filtros. Al leer un comprobante sin formato se ofrece guardarlo.</p> :
      <div className="grid gap-3 lg:grid-cols-2">{formatos.map(f => <article key={f.id} className="flex gap-3 rounded-xl border border-slate-200 p-3">
        {f.ejemplo ? <a href={f.ejemplo} target="_blank" rel="noreferrer" className="shrink-0">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={f.ejemplo} alt={`Ejemplo de ${f.nombre}`} className="h-24 w-20 rounded-lg border object-cover" loading="lazy" /></a> : <div className="flex h-24 w-20 shrink-0 items-center justify-center rounded-lg border border-dashed text-slate-300"><FileImage className="h-6 w-6" /></div>}
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium">{f.nombre} <span className="ml-1 rounded bg-slate-100 px-2 py-0.5 text-xs">{f.proveedor}</span>{f.origen === "detectado" && <span className="ml-1 rounded bg-sky-50 px-2 py-0.5 text-xs text-sky-700">detectado</span>}{f.codigoProveedor && <span className="ml-1 rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800">códigos del proveedor</span>}</p>
          <p className="mt-1 line-clamp-3 whitespace-pre-line text-xs text-slate-600">{f.instrucciones || "Sin indicaciones para la IA."}</p>
          <p className="mt-1 text-xs text-slate-500">{f.ultimoUsoEn ? `Usado ${fechaHora(new Date(f.ultimoUsoEn))}` : "Sin usar"}{f.actualizadoEn ? ` · modificado ${fechaHora(new Date(f.actualizadoEn))}` : ""}</p>
          <div className="mt-2 flex gap-2">
            <button className="btn-ghost px-2 py-1 text-xs" onClick={() => { setEditando(f); setMensaje(""); }}><Pencil className="h-3 w-3" /> Editar</button>
            <button className="btn-ghost px-2 py-1 text-xs text-rose-600" disabled={pendiente} onClick={() => { if (confirm(`¿Borrar el formato “${f.nombre}”? Las cargas que lo usaron conservan sus datos.`)) start(async () => { await borrarFormatoComprobante(f.id); router.refresh(); }); }}><Trash2 className="h-3 w-3" /> Borrar</button>
          </div>
        </div>
      </article>)}</div>}
  </section>;
}
