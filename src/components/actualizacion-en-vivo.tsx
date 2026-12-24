"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { afectaRuta } from "@/lib/revision-rutas";
import { useRevision } from "@/store/revision";

// Escucha los cambios de la base y refresca la pantalla solo si le afectan.
// Con la pestaña oculta espera a que vuelva a verse.
export function ActualizacionEnVivo() {
  const router = useRouter();
  useEffect(() => {
    const events = new EventSource("/api/events");
    let temporizador: ReturnType<typeof setTimeout> | null = null;
    let visto: Record<string, number> | null = null;
    const pendientes = new Set<string>();
    // Lo cambiado desde que se abrió el panel: al volver atrás, el navegador
    // puede mostrar una copia anterior a esos cambios.
    const cambiadas = new Set<string>();

    const refrescar = () => {
      if (document.hidden) return;
      const toca = afectaRuta(window.location.pathname, pendientes);
      pendientes.clear();
      if (toca) router.refresh();
    };
    const programar = () => {
      if (temporizador) clearTimeout(temporizador);
      temporizador = setTimeout(refrescar, 300);
    };
    const alCambiar = (event: Event) => {
      const tablas = JSON.parse((event as MessageEvent).data) as Record<string, number>;
      if (visto) for (const [tabla, version] of Object.entries(tablas)) if (version !== visto[tabla]) { pendientes.add(tabla); cambiadas.add(tabla); }
      visto = tablas;
      useRevision.setState({ tablas });
      if (pendientes.size) programar();
    };
    const alMostrar = () => { if (!document.hidden && pendientes.size) programar(); };
    const alVolver = () => { for (const t of cambiadas) pendientes.add(t); if (pendientes.size) programar(); };

    events.addEventListener("revision", alCambiar);
    document.addEventListener("visibilitychange", alMostrar);
    window.addEventListener("popstate", alVolver);
    return () => {
      events.close();
      if (temporizador) clearTimeout(temporizador);
      document.removeEventListener("visibilitychange", alMostrar);
      window.removeEventListener("popstate", alVolver);
    };
  }, [router]);
  return null;
}
