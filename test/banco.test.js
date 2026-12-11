// Banco local: inserção de entradas do log, inclusive conflitos (mesmo autor e seq).

import { describe, it, expect } from 'vitest';
import { abrirBanco, inserirEntradas, entradasDoGrupo } from '../src/db/banco.js';

const H = (c) => c.repeat(43);
const G = H('g');
const entrada = (id, seq = 1) => ({ id, autor: H('a'), seq, hlc: '1700000000000-000000', tipo: 'msg.criar', dados: { texto: id } });

let n = 0;
const banco = () => abrirBanco(`banco-teste-${n++}`);
const ids = async (db) => (await entradasDoGrupo(db, G)).map((e) => e.id).sort();

describe('inserirEntradas', () => {
  it('ignora duplicatas e devolve só as novas', async () => {
    const db = banco();
    expect(await inserirEntradas(db, G, [entrada(H('b'), 1), entrada(H('c'), 2)])).toHaveLength(2);
    expect(await inserirEntradas(db, G, [entrada(H('b'), 1)])).toEqual([]);
  });

  it('conflito: fica a de menor id, em qualquer ordem de chegada (os peers convergem)', async () => {
    const menor = entrada(H('b'));
    const maior = entrada(H('c'));

    // Chegou a maior primeiro: a menor a substitui.
    const db1 = banco();
    await inserirEntradas(db1, G, [maior]);
    const c1 = { removidas: [], reenviar: [] };
    expect(await inserirEntradas(db1, G, [menor], c1)).toEqual([menor]);
    expect(c1).toEqual({ removidas: [maior.id], reenviar: [menor] });

    // Chegou a menor primeiro: a maior é recusada, e a menor volta para ser reenviada.
    const db2 = banco();
    await inserirEntradas(db2, G, [menor]);
    const c2 = { removidas: [], reenviar: [] };
    expect(await inserirEntradas(db2, G, [maior], c2)).toEqual([]);
    expect(c2).toEqual({ removidas: [], reenviar: [menor] });

    expect(await ids(db1)).toEqual([menor.id]);
    expect(await ids(db2)).toEqual([menor.id]);
  });

  it('conflito dentro do mesmo lote também converge', async () => {
    const db = banco();
    const c = { removidas: [], reenviar: [] };
    await inserirEntradas(db, G, [entrada(H('c')), entrada(H('b'))], c);
    expect(await ids(db)).toEqual([H('b')]);
    expect(c.removidas).toEqual([H('c')]);
  });
});
