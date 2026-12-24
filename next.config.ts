import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Aísla los artefactos de dev: next build ya no puede borrar archivos en uso.
  distDir: process.env.NODE_ENV === "development" ? ".next-dev" : ".next",
  // ExcelJS carga sus dependencias de archivos con Node (fstream/rimraf).
  serverExternalPackages: ["@libsql/client", "libsql", "baileys", "pino", "qrcode", "exceljs"],
  // Next no comprime las respuestas JSON de las rutas API: guarda su Content-Type
  // como lista y el compresor no lo reconoce. Fijado acá sí, y el catálogo de la
  // caja baja de 1 MB a unos 100 KB.
  async headers() {
    return [{ source: "/api/caja/catalogo", headers: [{ key: "Content-Type", value: "application/json" }] }];
  },
  experimental: {
    // Las fotos de producto viajan dentro de la server action del formulario de
    // Stock. El default (1 MB) cortaba cualquier foto sacada con el celular.
    serverActions: { bodySizeLimit: "10mb" },
  },
};

export default nextConfig;
