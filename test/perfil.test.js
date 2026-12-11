// Perfil assinado (core/perfil.js) e perfis guardados com validade (app/perfis.js).

import { describe, it, expect } from 'vitest';
import { gerarChaves, carregarChaves } from '../src/core/identidade.js';
import { criarPerfil, validarPerfil, maisNovo } from '../src/core/perfil.js';
import { validarEntrada } from '../src/core/entrada.js';
import { abrirBanco } from '../src/db/banco.js';
import { Perfis, VALIDADE_MS } from '../src/app/perfis.js';

const H = (c) => c.repeat(43);
const chaves = async () => carregarChaves(await gerarChaves());
const AGORA = 1_700_000_000_000;
const MINI = 'data:image/webp;base64,UklGRhYAAABXRUJQVlA4';

describe('perfil assinado', () => {
  it('assina e confere; qualquer alteração invalida', async () => {
    const k = await chaves();
    const p = await criarPerfil(k, AGORA, { nome: ' Ana ', descricao: 'oi', foto: { hash: H('f'), mime: 'image/webp', tamanho: 10 }, fundo: { hash: H('g'), mime: 'image/gif', tamanho: 20, mini: MINI } });
    expect(p).toMatchObject({ autor: k.pub, versao: AGORA, nome: 'Ana', fundo: { mini: MINI } });
    expect(await validarPerfil(p, AGORA)).toEqual(p);
    expect(await validarPerfil({ ...p, nome: 'Outra' }, AGORA)).toBeNull();
    expect(await validarPerfil({ ...p, versao: AGORA + 1 }, AGORA)).toBeNull();
    expect(await validarPerfil({ ...p, fundo: { ...p.fundo, mini: 'javascript:alert(1)' } }, AGORA)).toBeNull();
    // Assinado por outra chave, dizendo ser da Ana.
    const outra = await criarPerfil(await chaves(), AGORA, { nome: 'Ana' });
    expect(await validarPerfil({ ...outra, autor: k.pub }, AGORA)).toBeNull();
  });

  it('não aceita perfil do futuro; não serve como entrada de log', async () => {
    const k = await chaves();
    const p = await criarPerfil(k, AGORA + 10 * 60_000, { nome: 'Ana' });
    expect(await validarPerfil(p, AGORA)).toBeNull();
    expect(await validarEntrada({ ...p, grupo: H('g'), seq: 1, hlc: '1700000000000-000000', tipo: 'perfil.definir', dados: {} }, H('g'))).toBe(false);
  });

  it('campos inválidos viram "sem" ao criar; sem apelido não cria', async () => {
    const k = await chaves();
    const p = await criarPerfil(k, AGORA, { nome: 'Ana', foto: { hash: 'x' }, fundo: { hash: H('g'), mime: 'image/gif', tamanho: 5, mini: 'ruim' } });
    expect(p.foto).toBeNull();
    expect(p.fundo).toEqual({ hash: H('g'), mime: 'image/gif', tamanho: 5 });
    await expect(criarPerfil(k, AGORA, { nome: '  ' })).rejects.toThrow('apelido');
  });

  it('vale o maior (versao, id)', () => {
    expect(maisNovo({ versao: 2, id: 'a' }, { versao: 1, id: 'z' })).toBe(true);
    expect(maisNovo({ versao: 1, id: 'b' }, { versao: 1, id: 'a' })).toBe(true);
    expect(maisNovo({ versao: 1, id: 'a' }, { versao: 1, id: 'b' })).toBe(false);
    expect(maisNovo({ versao: 1, id: 'a' }, null)).toBe(true);
  });
});

let n = 0;
/** Perfis com um App de mentira: banco real (fake-indexeddb), relógio e contatos controlados. */
function montar({ contatosAceitos = [], emUso = [] } = {}) {
  const app = {
    eu: 'EU',
    db: abrirBanco(`perfis-teste-${n++}`),
    contatos: { registro: (pub) => (contatosAceitos.includes(pub) ? { status: 'aceito' } : null) },
    imagensDePerfilEmUso: () => emUso,
    quemEstaOnline: () => [],
  };
  let agora = AGORA;
  let rede = true;
  const perfis = new Perfis(app, { agora: () => agora, comRede: () => rede });
  return {
    app, perfis,
    avancar: (ms) => (agora += ms),
    semRede: (v) => (rede = !v),
  };
}

describe('perfis guardados', () => {
  it('guarda o mais novo, ignora o mais velho e o de quem não tem contexto; o legado perde para o assinado', async () => {
    const { perfis } = montar();
    const k = await chaves();
    const v1 = await criarPerfil(k, AGORA - 2000, { nome: 'Ana 1' });
    const v2 = await criarPerfil(k, AGORA - 1000, { nome: 'Ana 2' });

    await perfis.receberLegado(k.pub, { nome: 'Ana velha' });
    expect(perfis.de(k.pub)).toMatchObject({ nome: 'Ana velha', versao: 0 });
    expect(perfis.doc(k.pub)).toBeNull();

    expect(await perfis.receber([v2], () => false)).toEqual([]); // sem contexto em comum
    expect(await perfis.receber([v2])).toHaveLength(1);
    expect(await perfis.receber([v1])).toEqual([]);
    expect(perfis.de(k.pub)).toMatchObject({ nome: 'Ana 2', versao: v2.versao });
    await perfis.receberLegado(k.pub, { nome: 'Ana velha' });
    expect(perfis.de(k.pub).nome).toBe('Ana 2');

    expect(perfis.resumo([k.pub, 'outro'])).toEqual({ [k.pub]: v2.versao });
    expect(perfis.maisNovosQue([k.pub], { [k.pub]: v1.versao })).toEqual([v2]);
    expect(perfis.maisNovosQue([k.pub], { [k.pub]: v2.versao })).toEqual([]);
  });

  it('relógio online: só corre com rede, e um intervalo longo (aparelho suspenso) conta pouco', async () => {
    const { perfis, avancar, semRede } = montar();
    perfis.ultimoPasso = AGORA;
    avancar(60_000);
    await perfis.passo();
    expect(perfis.online).toBe(60_000);
    semRede(true);
    avancar(60_000);
    await perfis.passo();
    expect(perfis.online).toBe(60_000);
    semRede(false);
    avancar(10 * 60 * 60_000); // 10 h suspenso
    await perfis.passo();
    expect(perfis.online).toBe(180_000);
  });

  it('validade: 15 dias online sem notícia; contato aceito fica só com o apelido; imagens sem uso saem', async () => {
    const ana = await chaves();
    const bia = await chaves();
    const { app, perfis } = montar({ contatosAceitos: [ana.pub], emUso: [H('u')] });
    const foto = (c) => ({ hash: H(c), mime: 'image/webp', tamanho: 1 });
    await perfis.receber([await criarPerfil(ana, AGORA, { nome: 'Ana', foto: foto('a') })]);
    await perfis.receber([await criarPerfil(bia, AGORA, { nome: 'Bia', foto: foto('b') })]);
    for (const c of ['a', 'b', 'u', 'x']) await app.db.arquivos.put({ hash: H(c), blob: new Blob(['.']), origem: 'perfil' });
    await app.db.arquivos.put({ hash: H('e'), blob: new Blob(['.']), origem: 'enviado' });
    await app.db.arquivos.put({ hash: H('d'), blob: new Blob(['.']), origem: 'baixado' });

    // Ainda dentro da validade: só a imagem que ninguém usa (x) sai.
    perfis.online = VALIDADE_MS - 1;
    expect(await perfis.limpar()).toEqual({ perfis: 0, imagens: 1 });

    perfis.online = VALIDADE_MS + 1;
    expect(await perfis.limpar()).toEqual({ perfis: 2, imagens: 2 });
    expect(perfis.de(ana.pub)).toEqual({ nome: 'Ana', foto: null, fundo: null, descricao: null, versao: 0 });
    expect(perfis.de(bia.pub)).toBeNull();
    expect((await app.db.arquivos.toArray()).map((a) => a.hash).sort()).toEqual([H('d'), H('e'), H('u')].sort());

    // Recarregando: o que saiu não volta.
    const outro = new Perfis(app);
    await outro.carregar();
    expect(outro.de(bia.pub)).toBeNull();
    expect(outro.de(ana.pub).nome).toBe('Ana');
  });

  it('receber o mesmo perfil de novo (ou a pessoa online) renova a validade', async () => {
    const ana = await chaves();
    const { app, perfis } = montar();
    const doc = await criarPerfil(ana, AGORA, { nome: 'Ana' });
    await perfis.receber([doc]);
    perfis.online = VALIDADE_MS - 10;
    await perfis.receber([doc]); // igual: só renova
    perfis.online = VALIDADE_MS + 100;
    expect((await perfis.limpar()).perfis).toBe(0);

    app.quemEstaOnline = () => [ana.pub];
    perfis.online = 3 * VALIDADE_MS;
    expect((await perfis.limpar()).perfis).toBe(0);
  });
});
