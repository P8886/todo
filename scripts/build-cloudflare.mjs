import { spawnSync } from 'node:child_process';
for (const filter of ['@renewlet/client', '@renewlet/cloudflare']) {
  const result = spawnSync('pnpm', ['--filter', filter, 'build'], { stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, VITE_RENEWLET_RUNTIME: 'cloudflare' } });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
