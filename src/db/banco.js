// Persistência local (IndexedDB via Dexie).
// Cada "perfil" tem seu próprio banco: permite testar várias identidades no mesmo navegador.

import Dexie from 'dexie';

export function abrirBanco(perfil = 'principal') {
  const db = new Dexie(`faladai-${perfil}`);
  db.version(1).stores({
    // { id: 'eu', pub, priv, nome }
    identidade: 'id',
    // { id, secret, entrouEm }
    grupos: 'id',
    // { id, g, autor, seq, hlc, e }  — g = grupo (a entrada de criação tem grupo null, então guardamos g à parte)
    entradas: 'id, g, [g+autor+seq], [g+hlc]',
  });
  db.version(2).stores({
    // { hash, blob, mime, nome, origem: 'enviado'|'baixado' } — conteúdo dos anexos, endereçado pelo SHA-256
    arquivos: 'hash',
  });
  db.version(3).stores({
    // { chave: 'prefs', ...preferências } — configurações deste perfil
    config: 'chave',
  });
  db.version(4).stores({
    // { g, estado } — fotografia do estado do grupo (core/estado.js), para abrir grupos grandes sem
    // reprocessar o log inteiro. Pode ser apagada à vontade: é refeita.
    fotos: 'g',
  });
  db.version(5).stores({
    // { pub, nome, segredo, status: 'enviado'|'recebido'|'aceito'|'recusado', dm, desde } — contatos das
    // conversas diretas (app/contatos.js). Grupos ganham o campo opcional `dm` (chave do contato), sem índice.
    contatos: 'pub',
  });
  return db;
}

/**
 * Insere entradas já validadas. Ignora duplicatas e entradas que conflitam com outra
 * já guardada no mesmo (grupo, autor, seq). Devolve só as realmente novas.
 */
export async function inserirEntradas(db, g, lista) {
  const novas = [];
  await db.transaction('rw', db.entradas, async () => {
    for (const e of lista) {
      if (await db.entradas.get(e.id)) continue;
      const conflito = await db.entradas.where('[g+autor+seq]').equals([g, e.autor, e.seq]).first();
      if (conflito) {
        console.warn('[faladai] entrada conflitante ignorada', e.autor, e.seq);
        continue;
      }
      await db.entradas.add({ id: e.id, g, autor: e.autor, seq: e.seq, hlc: e.hlc, e });
      novas.push(e);
    }
  });
  return novas;
}

export async function entradasDoGrupo(db, g) {
  return (await db.entradas.where('g').equals(g).toArray()).map((r) => r.e);
}

export async function ultimoSeq(db, g, autor) {
  const r = await db.entradas
    .where('[g+autor+seq]')
    .between([g, autor, Dexie.minKey], [g, autor, Dexie.maxKey])
    .last();
  return r?.seq ?? 0;
}
