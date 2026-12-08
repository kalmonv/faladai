// Estado incremental e fotografias: o resultado tem que ser o mesmo de reprocessar o log inteiro.

import { describe, it, expect } from 'vitest';
import { construirEstado, avancarEstado, restoDaFotografia } from '../src/core/estado.js';
import { formatar as hlc } from '../src/core/relogio.js';

const DONO = 'D'.repeat(43);
const ANA = 'A'.repeat(43);
const G = 'g'.repeat(43);

function gerador() {
  let t = 1;
  const seqs = new Map();
  const e = (autor, tipo, dados, ms = null) => {
    const seq = (seqs.get(autor) ?? 0) + 1;
    seqs.set(autor, seq);
    const n = t++;
    return { id: `e${String(n).padStart(4, '0')}`, grupo: G, autor, seq, hlc: hlc(1_700_000_000_000 + (ms ?? n * 1000), 0), tipo, dados };
  };
  const genesis = { ...e(DONO, 'grupo.criar', { nome: 'G', aprovacao: false }), id: G, grupo: null };
  return { e, inicio: [genesis, e(DONO, 'canal.criar', { id: 'geral', nome: 'geral' })] };
}

/** Compara o que importa (o estado tem Maps; toEqual compara o conteúdo). */
const resumo = (s) => ({
  nome: s.nome,
  canais: [...s.canais.values()],
  mensagens: [...s.mensagens.get('geral')].map((m) => ({ ...m, reacoes: [...m.reacoes].map(([k, v]) => [k, [...v]]) })),
  membros: [...s.membros.values()],
});

describe('estado incremental', () => {
  it('aplicar aos poucos dá o mesmo que reprocessar tudo', () => {
    const { e, inicio } = gerador();
    const passos = [
      [e(ANA, 'msg.criar', { canal: 'geral', texto: 'oi' })],
      [e(ANA, 'perfil.definir', { nome: 'Ana' }), e(DONO, 'msg.criar', { canal: 'geral', texto: 'olá' })],
      [e(DONO, 'reacao.add', { alvo: 'e0003', emoji: '👍' }), e(ANA, 'msg.editar', { alvo: 'e0003', texto: 'oi!' })],
      [e(DONO, 'msg.fixar', { alvo: 'e0005' }), e(DONO, 'canal.renomear', { id: 'geral', nome: 'principal' })],
      [e(ANA, 'msg.apagar', { alvo: 'e0005' })],
    ];
    let todas = [...inicio];
    let s = construirEstado(G, todas);
    for (const novas of passos) {
      todas = [...todas, ...novas];
      const antes = s;
      s = avancarEstado(s, novas);
      expect(s).not.toBeNull();
      expect(s).not.toBe(antes); // objeto novo: a interface percebe
      expect(resumo(s)).toEqual(resumo(construirEstado(G, todas)));
    }
    expect(s.total).toBe(todas.length);
  });

  it('a mensagem alterada vira um objeto novo; as outras continuam as mesmas', () => {
    const { e, inicio } = gerador();
    const m1 = e(ANA, 'msg.criar', { canal: 'geral', texto: 'um' });
    const m2 = e(ANA, 'msg.criar', { canal: 'geral', texto: 'dois' });
    const s = construirEstado(G, [...inicio, m1, m2]);
    const [a, b] = s.mensagens.get('geral');
    const s2 = avancarEstado(s, [e(DONO, 'reacao.add', { alvo: m2.id, emoji: '🎉' })]);
    const [a2, b2] = s2.mensagens.get('geral');
    expect(a2).toBe(a);
    expect(b2).not.toBe(b);
    expect(b.reacoes.size).toBe(0); // a cópia antiga não muda
    expect(s2.msgPorId.get(m2.id)).toBe(b2);
  });

  it('entrada de membros ou fora de ordem pede reprocessar', () => {
    const { e, inicio } = gerador();
    const s = construirEstado(G, [...inicio, e(ANA, 'msg.criar', { canal: 'geral', texto: 'oi' })]);
    expect(avancarEstado(s, [e(DONO, 'membro.cargo', { chave: ANA, cargo: 'admin' })])).toBeNull();
    expect(avancarEstado(s, [e(ANA, 'msg.criar', { canal: 'geral', texto: 'atrasada' }, 500)])).toBeNull();
  });
});

describe('fotografia do estado', () => {
  it('vale enquanto o log só cresceu depois dela; aplica o resto', () => {
    const { e, inicio } = gerador();
    const base = [...inicio, e(ANA, 'msg.criar', { canal: 'geral', texto: 'a' }), e(DONO, 'msg.criar', { canal: 'geral', texto: 'b' })];
    const foto = structuredClone(construirEstado(G, base)); // como volta do IndexedDB
    const depois = [e(ANA, 'msg.criar', { canal: 'geral', texto: 'c' })];

    expect(restoDaFotografia(foto, base)).toEqual([]);
    const resto = restoDaFotografia(foto, [...base, ...depois]);
    expect(resto).toEqual(depois);
    expect(resumo(avancarEstado(foto, resto))).toEqual(resumo(construirEstado(G, [...base, ...depois])));
  });

  it('não vale se chegou entrada antiga, de membros, ou se as regras mudaram', () => {
    const { e, inicio } = gerador();
    const base = [...inicio, e(ANA, 'msg.criar', { canal: 'geral', texto: 'a' })];
    const foto = construirEstado(G, base);
    expect(restoDaFotografia(foto, [...base, e(ANA, 'msg.criar', { canal: 'geral', texto: 'velha' }, 10)])).toBeNull();
    expect(restoDaFotografia(foto, [...base, e(DONO, 'membro.cargo', { chave: ANA, cargo: 'admin' })])).toBeNull();
    expect(restoDaFotografia({ ...foto, versaoEstado: -1 }, base)).toBeNull();
  });
});
