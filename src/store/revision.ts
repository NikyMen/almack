"use client";
import { create } from "zustand";

/** Última versión de cada tabla informada por el servidor (ver ActualizacionEnVivo). */
export const useRevision = create<{ tablas: Record<string, number> }>(() => ({ tablas: {} }));
