// Nó sempre ligado: persistência em disco do banco (diário + anexos).

import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrirBanco, inserirEntradas, entradasDoGrupo } from '../src/db/banco.js';
import { espelharBanco } from '../src/no/persistencia.js';

const H = (c) => c.repeat(43);
const pastas = [];
const novaPasta = () => {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'faladai-no-'));
  pastas.push(p);
  return p;
};
afterEach(() => {
  for (const p of pastas.splice(0)) fs.rmSync(p, { recursive: true, force: true });
});

let n = 0;
async function abrir(dir) {
  const db = abrirBanco(`no-teste-${n++}`);
  const espelho = await espelharBanco(db, dir);
  return { db, espelho };
}

describe('persistência do nó', () => {
  it('o que foi gravado volta ao reiniciar: tabelas, entradas, anexos; apagados não voltam', async () => {
    const dir = novaPasta();
    const { db, espelho } = await abrir(dir);
    await db.identidade.add({ id: 'eu', pub: 'P', priv: 'K', nome: 'Nó' });
    await db.identidade.update('eu', { nome: 'Nó da turma' });
    await db.grupos.put({ id: H('g'), secret: H('s'), entrouEm: 1 });
    await db.grupos.put({ id: H('x'), secret: H('s'), entrouEm: 2 });
    await db.grupos.delete(H('x'));
    const e = { id: H('e'), autor: H('a'), seq: 1, hlc: '1700000000000-000000', tipo: 'msg.criar', dados: {} };
    await inserirEntradas(db, H('g'), [e]);
    await db.arquivos.put({ hash: H('h'), blob: new Blob(['conteúdo'], { type: 'text/plain' }), mime: 'text/plain', nome: 'a.txt', origem: 'baixado' });
    await db.arquivos.put({ hash: H('i'), blob: new Blob(['some']), mime: '', nome: 'b', origem: 'baixado' });
    await espelho.ocioso();
    await db.arquivos.delete(H('i'));
    await db.config.put({ chave: 'prefs', status: 'online' });
    db.close();

    const { db: db2 } = await abrir(dir);
    expect(await db2.identidade.get('eu')).toMatchObject({ nome: 'Nó da turma', pub: 'P' });
    expect((await db2.grupos.toArray()).map((g) => g.id)).toEqual([H('g')]);
    expect(await entradasDoGrupo(db2, H('g'))).toEqual([e]);
    const arq = await db2.arquivos.get(H('h'));
    expect(await arq.blob.text()).toBe('conteúdo');
    expect(arq).toMatchObject({ mime: 'text/plain', nome: 'a.txt' });
    expect(await db2.arquivos.get(H('i'))).toBeUndefined();
    expect(fs.existsSync(path.join(dir, 'arquivos', H('i')))).toBe(false);
    expect(await db2.config.get('prefs')).toMatchObject({ status: 'online' });
    // O diário foi compactado: uma linha por registro vivo.
    expect(fs.readFileSync(path.join(dir, 'banco.jsonl'), 'utf8').trim().split('\n')).toHaveLength(5);
  });

  it('linha cortada no fim do diário (queda) e anexo sem conteúdo são ignorados', async () => {
    const dir = novaPasta();
    fs.mkdirSync(path.join(dir, 'arquivos'));
    fs.writeFileSync(
      path.join(dir, 'banco.jsonl'),
      [
        JSON.stringify({ t: 'grupos', put: { id: H('g'), secret: H('s') } }),
        JSON.stringify({ t: 'arquivos', put: { hash: H('h'), mime: '', nome: 'sumiu' } }),
        JSON.stringify({ t: 'arquivos', put: { hash: '../../etc/passwd', mime: '' } }),
        '{"t":"grupos","put":{"id":"cor',
      ].join('\n'),
    );
    const { db } = await abrir(dir);
    expect(await db.grupos.count()).toBe(1);
    expect(await db.arquivos.count()).toBe(0);
  });
});
