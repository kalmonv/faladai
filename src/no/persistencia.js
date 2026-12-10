// Persistência do nó sempre ligado (Node): o App usa o mesmo banco Dexie do navegador, sobre o
// fake-indexeddb (em memória). Este módulo espelha cada gravação num diário em disco e, ao iniciar,
// recarrega o banco a partir dele.
//
// <dir>/banco.jsonl     uma linha por operação: { t: tabela, put: registro } ou { t, del: chave }
// <dir>/arquivos/<hash> conteúdo dos anexos (o registro no diário guarda só os metadados)
//
// O diário é compactado (só o estado final) a cada início. O conteúdo dos anexos não fica no banco:
// ele guarda só os metadados, e quem lê recebe um Blob apoiado no arquivo em disco (fs.openAsBlob),
// sem carregar tudo na memória. (O fake-indexeddb não sabe copiar Blobs apoiados em arquivo.)

import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const DIARIO = 'banco.jsonl';
const PASTA_ARQUIVOS = 'arquivos';
const NOME_SEGURO = /^[A-Za-z0-9_-]{43}$/;
// Fotografias do estado têm Maps e Sets (não viram JSON) e são refeitas sozinhas: não vão para o disco.
const SO_NA_MEMORIA = new Set(['fotos']);

const chaveDe = (tabela, registro) => registro[tabela.schema.primKey.keyPath];
const texto = (k) => JSON.stringify(k);

/**
 * Carrega o diário de `dir` para dentro de `db` (que deve estar vazio) e passa a registrar as gravações.
 * Devolve { gravando: Promise de gravações de anexos pendentes, fechar() }.
 */
export async function espelharBanco(db, dir) {
  fs.mkdirSync(path.join(dir, PASTA_ARQUIVOS), { recursive: true });
  const caminho = path.join(dir, DIARIO);
  const arquivo = (hash) => path.join(dir, PASTA_ARQUIVOS, hash);

  // 1. Lê o diário e fica com o estado final de cada registro.
  const tabelas = db.tables.filter((t) => !SO_NA_MEMORIA.has(t.name));
  const estado = new Map(tabelas.map((t) => [t.name, new Map()]));
  if (fs.existsSync(caminho)) {
    for (const linha of fs.readFileSync(caminho, 'utf8').split('\n')) {
      if (!linha.trim()) continue;
      let op;
      try {
        op = JSON.parse(linha);
      } catch {
        continue; // última linha cortada por uma queda: ignora
      }
      const tab = estado.get(op.t);
      if (!tab) continue;
      if ('del' in op) tab.delete(texto(op.del));
      else tab.set(texto(chaveDe(db.table(op.t), op.put)), op.put);
    }
  }

  // 2. Anexos: o conteúdo vem do disco; sem o arquivo (queda no meio da gravação), o registro some.
  const blobs = new Map(); // hash -> Blob (do disco; ou na memória enquanto é gravado)
  const arquivos = estado.get('arquivos');
  if (arquivos) {
    for (const [k, r] of [...arquivos]) {
      if (!NOME_SEGURO.test(r.hash ?? '') || !fs.existsSync(arquivo(r.hash))) {
        arquivos.delete(k);
        continue;
      }
      blobs.set(r.hash, await fs.openAsBlob(arquivo(r.hash), { type: r.mime ?? '' }));
    }
  }

  // 3. Coloca no banco e reescreve o diário compactado.
  await db.open();
  for (const [nome, tab] of estado) if (tab.size) await db.table(nome).bulkPut([...tab.values()]);
  const linhas = [];
  for (const [t, tab] of estado) for (const r of tab.values()) linhas.push(JSON.stringify({ t, put: semBlob(r) }));
  fs.writeFileSync(`${caminho}.tmp`, linhas.length ? linhas.join('\n') + '\n' : '');
  fs.renameSync(`${caminho}.tmp`, caminho);

  // 4. Daqui em diante, cada gravação vai para o diário.
  let gravando = Promise.resolve();
  const anotar = (op) => fs.appendFileSync(caminho, JSON.stringify(op) + '\n');
  const salvarBlob = (hash, blob, mime) => {
    gravando = gravando.then(async () => {
      const destino = arquivo(hash);
      if (!fs.existsSync(destino)) {
        // Em partes: um anexo de 1 GB não passa inteiro pela memória.
        await pipeline(Readable.fromWeb(blob.stream()), fs.createWriteStream(`${destino}.tmp`));
        fs.renameSync(`${destino}.tmp`, destino);
      }
      // Gravado: troca a cópia na memória pela do disco.
      if (blobs.get(hash) === blob) blobs.set(hash, await fs.openAsBlob(destino, { type: mime ?? blob.type ?? '' }));
    });
    return gravando;
  };

  for (const tabela of tabelas) {
    const t = tabela.name;
    const gravar = (r) => {
      if (t !== 'arquivos') return anotar({ t, put: r });
      const blob = blobs.get(r.hash);
      if (!NOME_SEGURO.test(r.hash ?? '') || !blob) return;
      // O registro só entra no diário depois do conteúdo estar no disco.
      salvarBlob(r.hash, blob, r.mime).then(() => anotar({ t, put: semBlob(r) }), (err) => console.warn('[nó] anexo', err));
    };
    tabela.hook('creating', function (_pk, obj) {
      if (t === 'arquivos' && obj.blob) {
        blobs.set(obj.hash, obj.blob);
        delete obj.blob; // o banco guarda só os metadados
      }
      this.onsuccess = () => gravar(obj);
    });
    tabela.hook('updating', function (mods, pk) {
      this.onsuccess = (atualizado) => gravar(atualizado);
      if (t === 'arquivos' && mods.blob) {
        blobs.set(pk, mods.blob);
        return { blob: undefined };
      }
    });
    tabela.hook('deleting', function (pk) {
      this.onsuccess = () => {
        anotar({ t, del: pk });
        if (t === 'arquivos' && NOME_SEGURO.test(pk)) {
          blobs.delete(pk);
          fs.rmSync(arquivo(pk), { force: true });
        }
      };
    });
    if (t === 'arquivos') tabela.hook('reading', (r) => (r && blobs.has(r.hash) ? { ...r, blob: blobs.get(r.hash) } : r));
  }

  return {
    /** Espera os anexos pendentes chegarem ao disco. */
    ocioso: async () => {
      let antes;
      do {
        antes = gravando;
        await antes;
      } while (antes !== gravando);
    },
  };
}

function semBlob(r) {
  if (!('blob' in r)) return r;
  const { blob, ...resto } = r;
  return resto;
}
