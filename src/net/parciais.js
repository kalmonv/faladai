// Downloads de anexos em andamento, gravados direto no disco (OPFS) em vez de juntados na memória.
//
// Cada anexo vira um arquivo `<hash>.part`. Se a conexão cair, o que chegou fica guardado e o próximo
// peer continua dali (retomada do peerlink). Quando o download termina e o hash confere, o app copia o
// conteúdo para o banco (IndexedDB) e apaga o parcial.
//
// Interface (a mesma do nó, em src/no/parciais.js):
//   abrir(hash)          → { destino, offset, prefixo }  destino para saveTo(); offset = bytes já guardados;
//                                                        prefixo = esses bytes (para recalcular o hash)
//   arquivo(hash, mime)  → Blob apoiado no arquivo em disco
//   apagar(hash)
//   limpar(manter)       apaga todos os parciais, menos os hashes em `manter`
//
// Sem OPFS gravável (createWritable chegou ao Safari só na versão 26), não há armazém: o download vai
// para a memória e fica limitado a MAX_NA_MEMORIA.

export const MAX_NA_MEMORIA = 100 * 1024 * 1024;

const nomeDe = (hash) => `${hash}.part`;

export function opfsGravavel() {
  return typeof globalThis.navigator?.storage?.getDirectory === 'function' && typeof globalThis.FileSystemFileHandle?.prototype?.createWritable === 'function';
}

/** Armazém de parciais no OPFS, separado por perfil; null se o navegador não grava no OPFS. */
export function criarParciaisOPFS(perfil) {
  if (!opfsGravavel()) return null;
  let pasta = null;
  const dir = () => (pasta ??= navigator.storage.getDirectory().then((raiz) => raiz.getDirectoryHandle(`parciais-${perfil}`, { create: true })));
  return {
    async abrir(hash) {
      const handle = await (await dir()).getFileHandle(nomeDe(hash), { create: true });
      const atual = await handle.getFile();
      return { destino: handle, offset: atual.size, prefixo: atual };
    },
    async arquivo(hash, mime) {
      const handle = await (await dir()).getFileHandle(nomeDe(hash));
      return new Blob([await handle.getFile()], { type: mime });
    },
    async apagar(hash) {
      await (await dir()).removeEntry(nomeDe(hash)).catch(() => {});
    },
    async limpar(manter = new Set()) {
      const d = await dir();
      const nomes = [];
      for await (const nome of d.keys()) nomes.push(nome);
      for (const nome of nomes) if (!manter.has(nome.replace(/\.part$/, ''))) await d.removeEntry(nome).catch(() => {});
    },
  };
}
