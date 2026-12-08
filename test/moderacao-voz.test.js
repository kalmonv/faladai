// Moderação de voz: a regra do log (voz.silenciar) e o "tirar da voz" pela sala.

import { describe, it, expect } from 'vitest';
import { construirEstado } from '../src/core/estado.js';
import { formatar as hlc } from '../src/core/relogio.js';

const DONO = 'D'.repeat(43);
const ANA = 'A'.repeat(43);
const BIA = 'B'.repeat(43);
const G = 'g'.repeat(43);

function estado(...passos) {
  let t = 1;
  const seqs = new Map();
  const e = (autor, tipo, dados) => {
    const seq = (seqs.get(autor) ?? 0) + 1;
    seqs.set(autor, seq);
    return { id: `e${t}`, grupo: G, autor, seq, hlc: hlc(1_700_000_000_000 + t++ * 1000, 0), tipo, dados };
  };
  const genesis = { ...e(DONO, 'grupo.criar', { nome: 'G', aprovacao: false }), id: G, grupo: null };
  return construirEstado(G, [genesis, ...passos.map((p) => e(...p))]);
}
const silenciado = (s, pub) => !!s.membros.get(pub)?.silenciadoVoz;

describe('voz.silenciar', () => {
  it('o dono silencia e libera', () => {
    expect(silenciado(estado([DONO, 'voz.silenciar', { chave: ANA, silenciado: true }]), ANA)).toBe(true);
    const s = estado([DONO, 'voz.silenciar', { chave: ANA, silenciado: true }], [DONO, 'voz.silenciar', { chave: ANA, silenciado: false }]);
    expect(silenciado(s, ANA)).toBe(false);
  });

  it('membro comum não silencia ninguém; ninguém silencia o dono nem a si mesmo', () => {
    expect(silenciado(estado([BIA, 'voz.silenciar', { chave: ANA, silenciado: true }]), ANA)).toBe(false);
    const comAdmin = [DONO, 'membro.cargo', { chave: ANA, cargo: 'admin' }];
    expect(silenciado(estado(comAdmin, [ANA, 'voz.silenciar', { chave: DONO, silenciado: true }]), DONO)).toBe(false);
    expect(silenciado(estado([DONO, 'voz.silenciar', { chave: DONO, silenciado: true }]), DONO)).toBe(false);
  });

  it('admin silencia membro, mas não outro admin; valor precisa ser booleano', () => {
    const admin = (pub) => [DONO, 'membro.cargo', { chave: pub, cargo: 'admin' }];
    expect(silenciado(estado(admin(ANA), [ANA, 'voz.silenciar', { chave: BIA, silenciado: true }]), BIA)).toBe(true);
    expect(silenciado(estado(admin(ANA), admin(BIA), [ANA, 'voz.silenciar', { chave: BIA, silenciado: true }]), BIA)).toBe(false);
    expect(silenciado(estado([DONO, 'voz.silenciar', { chave: ANA, silenciado: 'sim' }]), ANA)).toBe(false);
  });
});

describe('grupo.convite (revogar convite)', () => {
  const S = 's'.repeat(43);
  it('admin troca o segredo; membro comum e segredo mal formado não', () => {
    expect(estado([DONO, 'grupo.convite', { segredo: S }]).segredo).toBe(S);
    expect(estado([ANA, 'grupo.convite', { segredo: S }]).segredo).toBeNull();
    expect(estado([DONO, 'grupo.convite', { segredo: 'curto' }]).segredo).toBeNull();
    const admin = [DONO, 'membro.cargo', { chave: ANA, cargo: 'admin' }];
    expect(estado(admin, [ANA, 'grupo.convite', { segredo: S }]).segredo).toBe(S);
  });
});
