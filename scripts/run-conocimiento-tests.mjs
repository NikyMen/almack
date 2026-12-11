import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";

// Base temporal: nunca toca la base local ni la de producción.
const file = `conocimiento-test-${randomUUID()}.db`;
const env = { ...process.env, TURSO_DATABASE_URL: `file:${file}`, DEEPSEEK_API_KEY: "clave-de-prueba" };
delete env.TURSO_AUTH_TOKEN;
const test = spawnSync(process.execPath, ["--import", "tsx", "scripts/test-conocimiento-stock.mjs"], { env, stdio: "inherit" });
for (const suffix of ["", "-wal", "-shm", "-journal"]) if (existsSync(file + suffix)) unlinkSync(file + suffix);
process.exitCode = test.status ?? 1;
