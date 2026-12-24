import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, unlinkSync } from 'node:fs';
let estado = 0;
for (const prueba of ['test-caja-flow', 'test-caja-sync', 'test-control-cajas']) {
  const file = `caja-test-${randomUUID()}.db`;
  const env = { ...process.env, TURSO_DATABASE_URL: `file:${file}` };
  delete env.TURSO_AUTH_TOKEN;
  const run = spawnSync(process.execPath, ['--import', 'tsx', `scripts/${prueba}.mjs`], {env, stdio:'inherit'});
  for (const path of [file, `${file}-wal`, `${file}-shm`]) if (existsSync(path)) unlinkSync(path);
  estado ||= run.status ?? 1;
}
process.exitCode = estado;
