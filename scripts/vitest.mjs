// Inicia o Vitest com a letra do disco em maiúscula no Windows.
//
// Se o terminal abrir o projeto como "d:\..." (comum no VS Code), o Vitest carrega seus módulos
// internos duas vezes ("d:" e "D:") e todos os testes falham com "failed to find the runner" /
// "Cannot read properties of undefined (reading 'config')". Corrigir dentro do vitest.config.js
// é tarde demais, por isso o ajuste fica aqui, antes de o Vitest começar.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

// Tanto o diretório quanto o caminho do executável precisam da mesma letra (maiúscula).
const maiuscula = (p) => (process.platform === 'win32' && /^[a-z]:/.test(p) ? p[0].toUpperCase() + p.slice(1) : p);
const cwd = maiuscula(process.cwd());

// O executável declarado no "bin" do pacote vitest.
const pkgPath = createRequire(import.meta.url).resolve('vitest/package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const bin = maiuscula(join(dirname(pkgPath), typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.vitest));
const r = spawnSync(process.execPath, [bin, ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
process.exit(r.status ?? 1);
