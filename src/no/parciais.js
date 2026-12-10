// Downloads em andamento do nó (Node): `<pasta>/<hash>.part`, com a mesma interface de src/net/parciais.js.
//
// `esperar` é chamado antes de apagar um parcial: o espelho do banco (persistencia.js) copia o anexo
// para o disco depois do put, lendo do Blob apoiado neste arquivo, então ele só pode sumir depois disso.

import fs from 'node:fs';
import path from 'node:path';

const NOME_SEGURO = /^[A-Za-z0-9_-]{43}$/;

export function criarParciaisDisco(pasta, { esperar = async () => {} } = {}) {
  fs.mkdirSync(pasta, { recursive: true });
  const caminho = (hash) => {
    if (!NOME_SEGURO.test(hash ?? '')) throw new Error('Hash inválido');
    return path.join(pasta, `${hash}.part`);
  };
  return {
    async abrir(hash) {
      const c = caminho(hash);
      const offset = fs.existsSync(c) ? fs.statSync(c).size : 0;
      return { destino: c, offset, prefixo: c };
    },
    arquivo: (hash, mime) => fs.openAsBlob(caminho(hash), { type: mime ?? '' }),
    async apagar(hash) {
      await esperar();
      fs.rmSync(caminho(hash), { force: true });
    },
    async limpar(manter = new Set()) {
      await esperar();
      for (const nome of fs.readdirSync(pasta)) {
        if (nome.endsWith('.part') && !manter.has(nome.slice(0, -5))) fs.rmSync(path.join(pasta, nome), { force: true });
      }
    },
  };
}
