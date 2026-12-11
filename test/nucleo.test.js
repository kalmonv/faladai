import { describe, it, expect } from 'vitest';
import { gerarChaves, carregarChaves } from '../src/core/identidade.js';
import { criarEntrada, validarEntrada } from '../src/core/entrada.js';
import { construirEstado } from '../src/core/estado.js';
import { resumo, faltantes, indice, nadaFalta } from '../src/core/sync.js';
import { Relogio, formatar } from '../src/core/relogio.js';
import { canonical } from '../src/core/bytes.js';

const novaPessoa = async () => carregarChaves(await gerarChaves());

async function grupoBase() {
  const dono = await novaPessoa();
  const rel = new Relogio();
  const genesis = await criarEntrada(dono, {
    grupo: null, seq: 1, hlc: rel.agora(), tipo: 'grupo.criar', dados: { nome: 'Amigos', nonce: 'x' },
  });
  const g = genesis.id;
  const seqs = new Map([[dono.pub, 1]]);
  const add = async (quem, tipo, dados) => {
    const seq = (seqs.get(quem.pub) ?? 0) + 1;
    seqs.set(quem.pub, seq);
    return criarEntrada(quem, { grupo: g, seq, hlc: rel.agora(), tipo, dados });
  };
  return { dono, g, genesis, add };
}

describe('canonical', () => {
  it('ordena chaves e ignora undefined', () => {
    expect(canonical({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe('{"a":[2,{"d":1}],"b":1}');
  });
});

describe('relógio', () => {
  it('é monotônico mesmo com o relógio parado', () => {
    const r = new Relogio(() => 1000);
    const a = r.agora(), b = r.agora();
    expect(b > a).toBe(true);
  });
  it('avança ao observar carimbo remoto, mas ignora futuro absurdo', () => {
    const r = new Relogio(() => 1000);
    r.observar(formatar(5000, 3));
    expect(r.agora()).toBe(formatar(5000, 4));
    r.observar(formatar(10 ** 12, 0));
    expect(r.agora()).toBe(formatar(5000, 5));
  });
});

describe('entrada', () => {
  it('valida assinatura e detecta adulteração', async () => {
    const { g, genesis, add, dono } = await grupoBase();
    expect(await validarEntrada(genesis, g)).toBe(true);
    const e = await add(dono, 'msg.criar', { canal: 'geral', texto: 'oi' });
    expect(await validarEntrada(e, g)).toBe(true);
    expect(await validarEntrada({ ...e, dados: { canal: 'geral', texto: 'tchau' } }, g)).toBe(false);
    expect(await validarEntrada(e, 'outro-grupo')).toBe(false);
  });

  it('recusa autor falso (assinatura de outra pessoa)', async () => {
    const { g, add } = await grupoBase();
    const intruso = await novaPessoa();
    const vitima = await novaPessoa();
    const e = await add(intruso, 'msg.criar', { canal: 'geral', texto: 'sou a vítima' });
    expect(await validarEntrada({ ...e, autor: vitima.pub }, g)).toBe(false);
  });

  it('recusa genesis cujo id não é o id do grupo', async () => {
    const { genesis } = await grupoBase();
    expect(await validarEntrada(genesis, 'AAAA')).toBe(false);
  });
});

describe('estado', () => {
  it('reconstrói grupo, canais, mensagens e aplica permissões', async () => {
    const { dono, g, genesis, add } = await grupoBase();
    const bia = await novaPessoa();
    const log = [
      genesis,
      await add(dono, 'canal.criar', { id: 'geral', nome: 'geral' }),
      await add(dono, 'perfil.definir', { nome: 'Ana' }),
      await add(bia, 'canal.criar', { id: 'hack', nome: 'hack' }), // sem permissão
      await add(bia, 'msg.criar', { canal: 'geral', texto: 'oi' }),
      await add(bia, 'msg.criar', { canal: 'inexistente', texto: 'x' }), // canal não existe
    ];
    const m = log[4];
    log.push(await add(dono, 'msg.editar', { alvo: m.id, texto: 'editado pela dona' })); // não é autora
    log.push(await add(bia, 'msg.editar', { alvo: m.id, texto: 'oi!' }));

    // A ordem de chegada não importa: o resultado é o mesmo.
    const s = construirEstado(g, [...log].reverse());
    expect(s.pronto).toBe(true);
    expect(s.nome).toBe('Amigos');
    expect(s.dono).toBe(dono.pub);
    expect([...s.canais.keys()]).toEqual(['geral']);
    expect(s.membros.get(dono.pub).nome).toBe('Ana');
    const msgs = s.mensagens.get('geral');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ texto: 'oi!', editado: true, autor: bia.pub });
  });

  it('dono pode apagar mensagem de outro; terceiros não', async () => {
    const { dono, g, genesis, add } = await grupoBase();
    const bia = await novaPessoa();
    const caio = await novaPessoa();
    const canal = await add(dono, 'canal.criar', { id: 'geral', nome: 'geral' });
    const m1 = await add(bia, 'msg.criar', { canal: 'geral', texto: 'um' });
    const m2 = await add(bia, 'msg.criar', { canal: 'geral', texto: 'dois' });
    const log = [genesis, canal, m1, m2,
      await add(caio, 'msg.apagar', { alvo: m1.id }),
      await add(dono, 'msg.apagar', { alvo: m2.id })];
    const s = construirEstado(g, log);
    const [a, b] = s.mensagens.get('geral');
    expect(a.apagado).toBe(false);
    expect(b).toMatchObject({ apagado: true, texto: null });
  });

  it('canais de voz: aceitam tipo voz, mas não mensagens; tipo inválido é ignorado', async () => {
    const { dono, g, genesis, add } = await grupoBase();
    const log = [
      genesis,
      await add(dono, 'canal.criar', { id: 'geral', nome: 'geral' }),
      await add(dono, 'canal.criar', { id: 'sala', nome: 'Sala', tipo: 'voz' }),
      await add(dono, 'canal.criar', { id: 'x', nome: 'x', tipo: 'video-3d' }),
      await add(dono, 'msg.criar', { canal: 'sala', texto: 'oi' }),
    ];
    const s = construirEstado(g, log);
    expect(s.canais.get('geral').tipo).toBe('texto');
    expect(s.canais.get('sala').tipo).toBe('voz');
    expect(s.canais.has('x')).toBe(false);
    expect(s.msgPorId.size).toBe(0);
  });

  it('anexos: valida metadados; texto vazio só com anexo; apagar remove anexos', async () => {
    const { dono, g, genesis, add } = await grupoBase();
    const hash = 'A'.repeat(43);
    const anexo = { hash, nome: 'foto.png', tamanho: 10, mime: 'image/png' };
    const canal = await add(dono, 'canal.criar', { id: 'geral', nome: 'geral' });
    const ok = await add(dono, 'msg.criar', { canal: 'geral', texto: '', anexos: [anexo] });
    const log = [
      genesis,
      canal,
      ok,
      await add(dono, 'msg.criar', { canal: 'geral', texto: '' }), // vazia sem anexo
      await add(dono, 'msg.criar', { canal: 'geral', texto: 'x', anexos: [{ ...anexo, hash: 'curto' }] }),
      await add(dono, 'msg.criar', { canal: 'geral', texto: 'x', anexos: [{ ...anexo, tamanho: -1 }] }),
      await add(dono, 'msg.criar', { canal: 'geral', texto: 'x', anexos: Array(11).fill(anexo) }),
    ];
    let s = construirEstado(g, log);
    expect(s.mensagens.get('geral')).toHaveLength(1);
    expect(s.mensagens.get('geral')[0].anexos).toEqual([anexo]);

    log.push(await add(dono, 'msg.apagar', { alvo: ok.id }));
    s = construirEstado(g, log);
    expect(s.mensagens.get('geral')[0].anexos).toEqual([]);
  });

  it('reações: várias pessoas, alternar, emoji inválido, limite e mensagem apagada', async () => {
    const { dono, g, genesis, add } = await grupoBase();
    const bia = await novaPessoa();
    const canal = await add(dono, 'canal.criar', { id: 'geral', nome: 'geral' });
    const m = await add(bia, 'msg.criar', { canal: 'geral', texto: 'oi' });
    const log = [genesis, canal, m,
      await add(dono, 'reacao.add', { alvo: m.id, emoji: '👍' }),
      await add(bia, 'reacao.add', { alvo: m.id, emoji: '👍' }),
      await add(bia, 'reacao.add', { alvo: m.id, emoji: '👍🏽' }),
      await add(dono, 'reacao.add', { alvo: m.id, emoji: '👍' }), // repetida: idempotente
      await add(dono, 'reacao.add', { alvo: m.id, emoji: 'texto' }), // não é emoji
      await add(dono, 'reacao.add', { alvo: m.id, emoji: '👍 👍' }), // espaço
      await add(bia, 'reacao.remover', { alvo: m.id, emoji: '👍🏽' }),
      await add(dono, 'reacao.remover', { alvo: m.id, emoji: '🔥' }), // não existia
    ];
    let s = construirEstado(g, log);
    let r = s.msgPorId.get(m.id).reacoes;
    expect([...r.keys()]).toEqual(['👍']);
    expect(r.get('👍')).toEqual(new Set([dono.pub, bia.pub]));

    // Mais de 20 emojis distintos: os excedentes são ignorados.
    const varios = ['😀', '😁', '😂', '🤣', '😃', '😄', '😅', '😆', '😉', '😊', '😋', '😎', '😍', '😘', '🥰', '😗', '😙', '😚', '🙂', '🤗', '🤩'];
    for (const emoji of varios) log.push(await add(dono, 'reacao.add', { alvo: m.id, emoji }));
    s = construirEstado(g, log);
    expect(s.msgPorId.get(m.id).reacoes.size).toBe(20);

    log.push(await add(bia, 'msg.apagar', { alvo: m.id }));
    log.push(await add(dono, 'reacao.add', { alvo: m.id, emoji: '🔥' }));
    s = construirEstado(g, log);
    expect(s.msgPorId.get(m.id).reacoes.size).toBe(0);
  });

  it('respostas: só a mensagem existente do mesmo canal; senão vira mensagem comum', async () => {
    const { dono, g, genesis, add } = await grupoBase();
    const geral = await add(dono, 'canal.criar', { id: 'geral', nome: 'geral' });
    const outro = await add(dono, 'canal.criar', { id: 'outro', nome: 'outro' });
    const original = await add(dono, 'msg.criar', { canal: 'geral', texto: 'pergunta' });
    const resposta = await add(dono, 'msg.criar', { canal: 'geral', texto: 'resposta', respondeA: original.id });
    const deOutroCanal = await add(dono, 'msg.criar', { canal: 'outro', texto: 'x', respondeA: original.id });
    const inexistente = await add(dono, 'msg.criar', { canal: 'geral', texto: 'y', respondeA: 'nao-existe' });
    const s = construirEstado(g, [genesis, geral, outro, original, resposta, deOutroCanal, inexistente]);
    expect(s.msgPorId.get(resposta.id).respondeA).toBe(original.id);
    expect(s.msgPorId.get(deOutroCanal.id).respondeA).toBeNull();
    expect(s.msgPorId.get(inexistente.id).respondeA).toBeNull();
    expect(s.msgPorId.get(inexistente.id).texto).toBe('y');
  });

  it('sem a entrada de criação o grupo não fica pronto', async () => {
    const { dono, g, add } = await grupoBase();
    const s = construirEstado(g, [await add(dono, 'canal.criar', { id: 'geral', nome: 'geral' })]);
    expect(s.pronto).toBe(false);
  });
});

describe('sync', () => {
  const e = (autor, seq) => ({ autor, seq, id: `${autor}${seq}` });

  it('resumo usa o maior seq contíguo (buracos são pedidos de novo)', () => {
    expect(resumo([e('a', 1), e('a', 2), e('a', 4), e('b', 2)])).toEqual({ a: 2, b: 0 });
  });

  it('faltantes envia só o que o outro não tem, em ordem de seq', () => {
    const meu = [e('a', 3), e('a', 1), e('a', 2), e('b', 1)];
    expect(faltantes(meu, { a: 1 }).map((x) => x.id)).toEqual(['a2', 'a3', 'b1']);
    expect(faltantes(meu, 'lixo')).toHaveLength(4);
  });

  it('faltantes vem na ordem do log (hlc), mantendo cada autor em ordem de seq', () => {
    const h = (autor, seq, t) => ({ autor, seq, id: `${autor}${seq}`, hlc: `170000000000${t}-000000` });
    const meu = [h('a', 1, 1), h('a', 2, 5), h('b', 1, 2), h('b', 2, 3), h('c', 1, 3)];
    expect(faltantes(meu, {}).map((x) => x.id)).toEqual(['a1', 'b1', 'b2', 'c1', 'a2']);
  });

  it('indice: resumo contíguo e maior seq; nadaFalta decide sem percorrer o log', () => {
    const meu = [e('a', 1), e('a', 2), e('a', 4), e('b', 1)];
    const { resumo: r, maximos } = indice(meu);
    expect(r).toEqual({ a: 2, b: 1 });
    expect(maximos).toEqual({ a: 4, b: 1 });
    expect(nadaFalta(maximos, { a: 4, b: 1, z: 9 })).toBe(true);
    // O outro tem 1..3 de "a": falta o 4 (além do buraco no meu lado). faltantes concorda.
    expect(nadaFalta(maximos, { a: 3, b: 1 })).toBe(false);
    expect(faltantes(meu, { a: 3, b: 1 }).map((x) => x.id)).toEqual(['a4']);
    expect(nadaFalta(maximos, { b: 1 })).toBe(false);
    expect(nadaFalta(maximos, 'lixo')).toBe(false);
    expect(nadaFalta({}, {})).toBe(true);
  });
});
