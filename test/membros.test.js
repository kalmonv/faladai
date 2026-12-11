// Regras de aprovação, banimento e cargos, direto sobre o log (sem rede).

import { describe, it, expect } from 'vitest';
import { gerarChaves, carregarChaves } from '../src/core/identidade.js';
import { criarEntrada } from '../src/core/entrada.js';
import { construirEstado, statusDe, ehAdmin, membrosPorStatus } from '../src/core/estado.js';
import { politica, entradasVisiveis, filtrarRecebidas } from '../src/core/acesso.js';

const hlc = (t) => `${1_700_000_000_000 + t}-000000`;

/** Log de teste: cada pessoa assina com a própria chave e seq crescente; o tempo é explícito. */
async function novoLog({ aprovacao = true } = {}) {
  const pessoas = {};
  const seqs = new Map();
  const entradas = [];
  const pessoa = async (nome) => (pessoas[nome] ??= await carregarChaves(await gerarChaves()));
  const dono = await pessoa('dono');
  for (const nome of ['bia', 'caio', 'davi']) await pessoa(nome);
  const genesis = await criarEntrada(dono, { grupo: null, seq: 1, hlc: hlc(0), tipo: 'grupo.criar', dados: { nome: 'G', nonce: 'n', aprovacao } });
  seqs.set(dono.pub, 1);
  entradas.push(genesis);
  const g = genesis.id;

  const log = {
    g, pessoas, entradas, pessoa,
    pub: (nome) => pessoas[nome].pub,
    /** Publica como `nome` no instante t. Opções: seq (forçar). */
    async por(nome, t, tipo, dados, { seq } = {}) {
      const k = await pessoa(nome);
      const s = seq ?? (seqs.get(k.pub) ?? 0) + 1;
      seqs.set(k.pub, Math.max(seqs.get(k.pub) ?? 0, s));
      const e = await criarEntrada(k, { grupo: g, seq: s, hlc: hlc(t), tipo, dados });
      entradas.push(e);
      return e;
    },
    msg: (nome, t, texto, op) => log.por(nome, t, 'msg.criar', { canal: 'geral', texto }, op),
    estado: () => construirEstado(g, entradas),
    textos: () => (construirEstado(g, entradas).mensagens.get('geral') ?? []).map((m) => m.texto),
  };
  await log.por('dono', 1, 'canal.criar', { id: 'geral', nome: 'geral' });
  return log;
}

describe('membros: aprovação', () => {
  it('pendente não publica; depois de aceito, só vale o que escreveu após o aceite', async () => {
    const L = await novoLog();
    await L.por('bia', 10, 'membro.pedir', { nome: 'Bia' });
    await L.msg('bia', 11, 'antes do aceite');
    expect(statusDe(L.estado(), L.pub('bia'))).toBe('pendente');
    expect(L.estado().membros.get(L.pub('bia')).nome).toBe('Bia');
    expect(L.textos()).toEqual([]);

    await L.por('dono', 20, 'membro.aceitar', { chave: L.pub('bia') });
    await L.msg('bia', 21, 'depois do aceite');
    expect(statusDe(L.estado(), L.pub('bia'))).toBe('aceito');
    expect(L.textos()).toEqual(['depois do aceite']);
  });

  it('desconhecido não publica nada; recusado pode pedir de novo', async () => {
    const L = await novoLog();
    await L.msg('caio', 5, 'oi?');
    expect(L.textos()).toEqual([]);
    expect(statusDe(L.estado(), L.pub('caio'))).toBeNull();

    await L.por('caio', 6, 'membro.pedir', { nome: 'Caio' });
    await L.por('dono', 7, 'membro.recusar', { chave: L.pub('caio') });
    expect(statusDe(L.estado(), L.pub('caio'))).toBeNull();
    await L.por('caio', 8, 'membro.pedir', { nome: 'Caio' });
    expect(statusDe(L.estado(), L.pub('caio'))).toBe('pendente');
  });

  it('membro comum não aceita ninguém', async () => {
    const L = await novoLog();
    await L.por('bia', 2, 'membro.pedir', {});
    await L.por('dono', 3, 'membro.aceitar', { chave: L.pub('bia') });
    await L.por('caio', 4, 'membro.pedir', {});
    await L.por('bia', 5, 'membro.aceitar', { chave: L.pub('caio') });
    expect(statusDe(L.estado(), L.pub('caio'))).toBe('pendente');
  });

  it('grupo aberto: todos publicam; ligar a aprovação mantém quem já participava', async () => {
    const L = await novoLog({ aprovacao: false });
    await L.msg('bia', 2, 'grupo aberto');
    expect(L.textos()).toEqual(['grupo aberto']);

    await L.por('dono', 10, 'grupo.aprovacao', { ativa: true });
    await L.msg('bia', 11, 'bia continua');
    await L.msg('caio', 12, 'caio chegou depois');
    expect(L.textos()).toEqual(['grupo aberto', 'bia continua']);
    expect(statusDe(L.estado(), L.pub('bia'))).toBe('aceito');
    expect(statusDe(L.estado(), L.pub('caio'))).toBeNull();
  });
});

describe('membros: banimento', () => {
  it('descarta tudo depois do seq do banimento, inclusive mensagens com data falsa', async () => {
    const L = await novoLog({ aprovacao: false });
    await L.msg('bia', 2, 'legítima'); // seq 1
    const ultimo = 1;
    await L.por('dono', 10, 'membro.banir', { chave: L.pub('bia'), ateSeq: ultimo });
    await L.msg('bia', 11, 'depois do ban');
    await L.msg('bia', 3, 'data falsa (antes do ban)');
    expect(L.textos()).toEqual(['legítima']);
    expect(statusDe(L.estado(), L.pub('bia'))).toBe('banido');
  });

  it('desbanir num grupo aberto devolve o acesso só dali em diante', async () => {
    const L = await novoLog({ aprovacao: false });
    await L.por('dono', 10, 'membro.banir', { chave: L.pub('bia'), ateSeq: 0 });
    await L.msg('bia', 11, 'durante o ban');
    await L.por('dono', 20, 'membro.desbanir', { chave: L.pub('bia') });
    await L.msg('bia', 21, 'depois do desban');
    expect(L.textos()).toEqual(['depois do desban']);
  });

  it('desbanir num grupo com aprovação exige pedir e ser aceito de novo', async () => {
    const L = await novoLog();
    await L.por('bia', 2, 'membro.pedir', {});
    await L.por('dono', 3, 'membro.aceitar', { chave: L.pub('bia') });
    await L.por('dono', 4, 'membro.banir', { chave: L.pub('bia'), ateSeq: 1 });
    await L.por('dono', 5, 'membro.desbanir', { chave: L.pub('bia') });
    await L.msg('bia', 6, 'ainda não');
    expect(statusDe(L.estado(), L.pub('bia'))).toBeNull();
    expect(L.textos()).toEqual([]);
  });

  it('admin modera membros, mas não o dono nem outro admin; só o dono define cargos', async () => {
    const L = await novoLog();
    for (const [i, nome] of ['bia', 'caio', 'davi'].entries()) {
      await L.por(nome, 2 + i, 'membro.pedir', {});
      await L.por('dono', 5 + i, 'membro.aceitar', { chave: L.pub(nome) });
    }
    await L.por('dono', 10, 'membro.cargo', { chave: L.pub('bia'), cargo: 'admin' });
    await L.por('dono', 11, 'membro.cargo', { chave: L.pub('caio'), cargo: 'admin' });
    await L.por('bia', 12, 'membro.cargo', { chave: L.pub('davi'), cargo: 'admin' }); // bia não pode
    await L.por('bia', 13, 'membro.banir', { chave: L.pub('dono'), ateSeq: 0 });
    await L.por('bia', 14, 'membro.banir', { chave: L.pub('caio'), ateSeq: 0 });
    await L.por('bia', 15, 'membro.banir', { chave: L.pub('davi'), ateSeq: 0 });

    const s = L.estado();
    expect(ehAdmin(s, L.pub('bia'))).toBe(true);
    expect(ehAdmin(s, L.pub('davi'))).toBe(false);
    expect(statusDe(s, L.pub('caio'))).toBe('aceito');
    expect(statusDe(s, L.pub('davi'))).toBe('banido');
    expect(membrosPorStatus(s).banido.map((m) => m.pub)).toEqual([L.pub('davi')]);
  });

  it('admin banido não consegue aceitar alguém com data falsa de antes do banimento', async () => {
    const L = await novoLog();
    await L.por('bia', 2, 'membro.pedir', {});
    await L.por('dono', 3, 'membro.cargo', { chave: L.pub('bia'), cargo: 'admin' });
    await L.por('dono', 10, 'membro.banir', { chave: L.pub('bia'), ateSeq: 1 });
    await L.por('caio', 4, 'membro.pedir', {});
    await L.por('bia', 5, 'membro.aceitar', { chave: L.pub('caio') }); // seq 2 > ateSeq 1, data falsa
    expect(statusDe(L.estado(), L.pub('caio'))).toBe('pendente');
  });

  it('admin rebaixado não modera com data falsa de antes do rebaixamento (mas continua membro)', async () => {
    const L = await novoLog();
    await L.por('bia', 2, 'membro.pedir', {});
    await L.por('dono', 3, 'membro.cargo', { chave: L.pub('bia'), cargo: 'admin' });
    await L.por('dono', 10, 'membro.cargo', { chave: L.pub('bia'), cargo: 'membro', ateSeq: 1 });
    await L.por('caio', 4, 'membro.pedir', {});
    await L.por('davi', 4, 'membro.pedir', {});
    await L.por('bia', 5, 'membro.aceitar', { chave: L.pub('caio') }); // seq 2 > ateSeq 1, data falsa
    await L.por('bia', 6, 'membro.banir', { chave: L.pub('davi'), ateSeq: 1 }); // seq 3, idem
    await L.msg('bia', 11, 'ainda falo');
    const s = L.estado();
    expect(statusDe(s, L.pub('caio'))).toBe('pendente');
    expect(statusDe(s, L.pub('davi'))).toBe('pendente');
    expect(statusDe(s, L.pub('bia'))).toBe('aceito');
    expect(ehAdmin(s, L.pub('bia'))).toBe(false);
    expect(L.textos()).toEqual(['ainda falo']);
  });

  it('o que o admin fez antes de ser rebaixado continua valendo', async () => {
    const L = await novoLog();
    await L.por('bia', 2, 'membro.pedir', {});
    await L.por('dono', 3, 'membro.cargo', { chave: L.pub('bia'), cargo: 'admin' });
    await L.por('caio', 4, 'membro.pedir', {});
    await L.por('bia', 5, 'membro.aceitar', { chave: L.pub('caio') }); // seq 2
    await L.por('dono', 10, 'membro.cargo', { chave: L.pub('bia'), cargo: 'membro', ateSeq: 2 });
    expect(statusDe(L.estado(), L.pub('caio'))).toBe('aceito');
  });

  it('promovido de novo, volta a moderar (só depois da nova promoção)', async () => {
    const L = await novoLog();
    await L.por('bia', 2, 'membro.pedir', {});
    await L.por('dono', 3, 'membro.cargo', { chave: L.pub('bia'), cargo: 'admin' });
    await L.por('dono', 10, 'membro.cargo', { chave: L.pub('bia'), cargo: 'membro', ateSeq: 1 });
    await L.por('dono', 20, 'membro.cargo', { chave: L.pub('bia'), cargo: 'admin' });
    await L.por('caio', 4, 'membro.pedir', {});
    await L.por('davi', 4, 'membro.pedir', {});
    await L.por('bia', 5, 'membro.aceitar', { chave: L.pub('davi') }); // data falsa, antes da nova promoção
    await L.por('bia', 21, 'membro.aceitar', { chave: L.pub('caio') });
    const s = L.estado();
    expect(statusDe(s, L.pub('caio'))).toBe('aceito');
    expect(statusDe(s, L.pub('davi'))).toBe('pendente');
  });

  it('rebaixamento sem ateSeq (versões antigas) é aceito, sem cortar; ateSeq inválido é recusado', async () => {
    const L = await novoLog();
    await L.por('bia', 2, 'membro.pedir', {});
    await L.por('dono', 3, 'membro.cargo', { chave: L.pub('bia'), cargo: 'admin' });
    await L.por('dono', 10, 'membro.cargo', { chave: L.pub('bia'), cargo: 'membro' });
    await L.por('dono', 11, 'membro.cargo', { chave: L.pub('caio'), cargo: 'admin', ateSeq: -1 });
    const s = L.estado();
    expect(ehAdmin(s, L.pub('bia'))).toBe(false);
    expect(ehAdmin(s, L.pub('caio'))).toBe(false);
  });
});

describe('acesso: o que cada peer recebe', () => {
  it('pendente vê só a criação, os cargos e o que é sobre ele', async () => {
    const L = await novoLog();
    await L.por('bia', 2, 'membro.pedir', {});
    await L.por('caio', 3, 'membro.pedir', {});
    await L.por('dono', 4, 'membro.cargo', { chave: L.pub('davi'), cargo: 'admin' });
    await L.msg('dono', 5, 'segredo');
    await L.por('dono', 6, 'membro.aceitar', { chave: L.pub('bia') });

    const tipos = entradasVisiveis(L.entradas, L.pub('caio')).map((e) => e.tipo);
    expect(tipos).toEqual(['grupo.criar', 'membro.pedir', 'membro.cargo']);
  });

  it('política: tudo para aceitos, restrito para pendentes, derruba banidos', async () => {
    const L = await novoLog();
    await L.por('bia', 2, 'membro.pedir', {});
    await L.por('caio', 3, 'membro.pedir', {});
    await L.por('dono', 4, 'membro.aceitar', { chave: L.pub('bia') });
    await L.por('dono', 5, 'membro.banir', { chave: L.pub('caio'), ateSeq: 1 });
    const s = L.estado();
    const eu = L.pub('dono');
    expect(politica(s, eu, L.pub('bia'))).toEqual({ completo: true, banido: false, restringir: false });
    expect(politica(s, eu, L.pub('caio'))).toEqual({ completo: false, banido: true, restringir: true });
    expect(politica(s, eu, 'desconhecido')).toEqual({ completo: false, banido: false, restringir: false });
    // Quem ainda não é membro não tem o que proteger.
    expect(politica(s, L.pub('caio'), eu).completo).toBe(true);
  });

  it('de um pendente, só entra o pedido dele (e o que ele repassa de outros)', () => {
    const lista = [{ autor: 'p', tipo: 'membro.pedir' }, { autor: 'p', tipo: 'msg.criar' }, { autor: 'x', tipo: 'msg.criar' }];
    expect(filtrarRecebidas(lista, 'p')).toEqual([lista[0], lista[2]]);
  });
});
