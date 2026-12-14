// Compila el Worker con el mismo script de producción y lo importa para probarlo sin red.
import {execFileSync} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash, randomBytes} from 'node:crypto';
import {createD1} from './d1.mjs';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const origin = 'https://miralu.test';

export async function loadWorker() {
  const copy = join(mkdtempSync(join(tmpdir(), 'miralu-worker-')), 'worker.mjs');
  execFileSync(process.execPath, ['scripts/build.mjs', copy], {cwd: root});
  return (await import(pathToFileURL(copy).href)).default;
}

export function createEnv(extra = {}) {
  return {DB: createD1(join(root, 'drizzle')), ...extra};
}

export function call(worker, env, path, {method = 'GET', body, headers = {}} = {}) {
  const init = {method, headers: {...headers}};
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  return worker.fetch(new Request(origin + path, init), env);
}

// Crea una sesión de administración directamente en la base de prueba, como haría un inicio de sesión válido.
export function adminSession(env) {
  const token = randomBytes(32).toString('hex');
  const hash = createHash('sha256').update(token).digest('hex');
  env.DB.raw.prepare("INSERT OR IGNORE INTO inventory_admin VALUES (1,'duena','sal','hash')").run();
  env.DB.raw.prepare('INSERT INTO inventory_sessions VALUES (?,?)').run(hash, Math.floor(Date.now() / 1000) + 3600);
  return {Cookie: `__Host-miralu-admin=${token}`, Origin: origin};
}
