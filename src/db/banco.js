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
  db.version(6).stores({
    // { pub, doc, legado, renovado, recebidoEm } — perfis conhecidos, com validade (app/perfis.js).
    // Arquivos ganham a origem 'perfil' (foto e fundo de outros, limpos quando nenhum perfil os usa).
    perfis: 'pub',
  });
  return db;
}

/**
 * Insere entradas já validadas. Ignora duplicatas. Devolve só as realmente novas.
 *
 * Conflito: duas entradas diferentes com o mesmo (grupo, autor, seq), assinadas pelo mesmo autor (de má-fé,
 * ou um seq reaproveitado). Todos ficam com a de MENOR id, seja qual for a ordem de chegada: sem essa regra,
 * cada peer guardava a primeira que viu e o estado do grupo divergia para sempre (o resumo da sincronização
 * só compara seqs, então ninguém pede a outra versão).
 * Se `conflitos` for dado, recebe: removidas (ids que saíram do banco, trocados pela vencedora) e
 * reenviar (as vencedoras, para difundir aos peers que ainda tenham a perdedora).
 */
export async function inserirEntradas(db, g, lista, conflitos = null) {
  const novas = [];
  await db.transaction('rw', db.entradas, async () => {
    for (const e of lista) {
      if (await db.entradas.get(e.id)) continue;
      const conflito = await db.entradas.where('[g+autor+seq]').equals([g, e.autor, e.seq]).first();
      if (conflito) {
        console.warn('[faladai] entradas conflitantes (mesmo autor e seq)', e.autor, e.seq);
        if (conflito.id < e.id) {
          conflitos?.reenviar.push(conflito.e); // a minha vence: quem mandou a outra precisa desta
          continue;
        }
        await db.entradas.delete(conflito.id);
        conflitos?.removidas.push(conflito.id);
        conflitos?.reenviar.push(e);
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
