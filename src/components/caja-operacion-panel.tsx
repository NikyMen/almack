"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { operarCaja } from "@/app/caja-actions";

type Props = {
  cajaId: number;
  turno: { id: number; responsable: string } | null;
  titulo: string;
  puedeCerrar: boolean;
};

export function CajaOperacionPanel({ cajaId, turno, titulo, puedeCerrar }: Props) {
  const [cerrando, setCerrando] = useState(false);
  const [error, setError] = useState("");
  const [ocupado, iniciar] = useTransition();
  const router = useRouter();
  function enviar(fd: FormData) {
    setError("");
    iniciar(async () => {
      const r = await operarCaja({ operacion: turno ? "cerrar" : "abrir", cajaId, turnoId: turno?.id, monto: Number(fd.get("monto")) });
      if (!r.ok) setError(r.error);
      else router.refresh();
    });
  }
  return <section className="card mb-4 overflow-hidden">
    <div className="flex flex-wrap items-center justify-between gap-3 bg-navy px-4 py-3 text-white">
      <div className="min-w-0">
        <p className="text-xs uppercase tracking-widest text-lime">{titulo}</p>
        <h2 className="font-semibold">{turno ? "Caja abierta" : "Caja cerrada"}</h2>
        {turno && <p className="text-sm text-slate-300">{turno.responsable}</p>}
      </div>
      {turno && puedeCerrar && !cerrando && <button type="button" onClick={() => setCerrando(true)} className="rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold transition hover:bg-white/20">Cerrar caja</button>}
    </div>
    {turno && !puedeCerrar && <p className="p-4 text-sm text-rose-700">Esta caja la abrió {turno.responsable}. Para cobrar, tiene que cerrarla y la abrís con tu usuario.</p>}
    {(!turno || cerrando) && <form className="flex flex-wrap items-end gap-3 p-4" action={enviar}>
      <label className="label block min-w-48 flex-1">Conteo de efectivo
        <input name="monto" type="number" min="0" step="0.01" inputMode="decimal" required className="input mt-1" placeholder="0,00" />
      </label>
      <button disabled={ocupado} className="btn-primary">{turno ? "Cerrar caja" : "Abrir caja"}</button>
      {turno && <button type="button" disabled={ocupado} className="btn-ghost" onClick={() => { setCerrando(false); setError(""); }}>Cancelar</button>}
    </form>}
    {error && <p role="alert" className="mx-4 mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
  </section>;
}
