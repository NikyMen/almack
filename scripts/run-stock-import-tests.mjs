import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";

let estado = 0;
for (const prueba of ["test-stock-import", "test-stock-rendimiento"]) {
  const file = `stock-import-test-${randomUUID()}.db`;
  const env = { ...process.env, TURSO_DATABASE_URL: `file:${file}` };
  delete env.TURSO_AUTH_TOKEN;
  const test = spawnSync(process.execPath, ["--import", "tsx", `scripts/${prueba}.mjs`], { env, stdio: "inherit" });
  for (const suffix of ["", "-wal", "-shm", "-journal"]) if (existsSync(file + suffix)) unlinkSync(file + suffix);
  estado ||= test.status ?? 1;
}
process.exitCode = estado;
