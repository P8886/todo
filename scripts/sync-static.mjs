import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const target = path.resolve(root, 'apps/docker-server/internal/static/public');
const expected = path.join(root, 'apps', 'docker-server', 'internal', 'static', 'public');
if (target !== expected) throw new Error('Unexpected static output path');
const source = path.join(root, 'apps/web/dist');
if (!fs.existsSync(source)) throw new Error('Run build:client first');
fs.mkdirSync(target, { recursive: true });
for (const name of fs.readdirSync(target)) {
  if (name !== '.gitkeep') fs.rmSync(path.join(target, name), { recursive: true, force: true });
}
fs.cpSync(source, target, { recursive: true });
