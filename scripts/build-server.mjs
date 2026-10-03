import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const server = fileURLToPath(new URL('../apps/docker-server/', import.meta.url));
const version = JSON.parse(readFileSync(path.join(server, 'package.json'), 'utf8')).version;
mkdirSync(path.join(server, 'dist'), { recursive: true });
const result = spawnSync('go', ['build', '-trimpath', `-ldflags=-s -w -X main.Version=${version}`, '-o', path.join('dist', process.platform === 'win32' ? 'todo.exe' : 'todo'), './cmd/renewlet'], { cwd: server, stdio: 'inherit', env: { ...process.env, CGO_ENABLED: '0' } });
process.exit(result.status ?? 1);
