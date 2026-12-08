// Regras do log e funções puras das funcionalidades de conversa: foto de perfil, ordem de canais,
// mensagens fixadas, menções e formatação do texto.

import { describe, it, expect } from 'vitest';
import { construirEstado, canaisVisiveis, fixadas, MAX_FOTO } from '../src/core/estado.js';
import { formatar as hlc } from '../src/core/relogio.js';
import { mencionados, mencionaA, textoSimples, paraEdicao, deEdicao, marcarMencao } from '../src/core/mencoes.js';
import { formatar } from '../src/ui/formatacao.js';

const DONO = 'D'.repeat(43);
const ANA = 'A'.repeat(43);
const BIA = 'B'.repeat(43);
const HASH = 'h'.repeat(43);
const G = 'g'.repeat(43);

/** Log sem assinaturas (construirEstado não confere assinatura: isso é feito antes, ao receber). */
function log(...passos) {
  let t = 1;
  const seqs = new Map();
  const e = (autor, tipo, dados, extra = {}) => {
    const seq = (seqs.get(autor) ?? 0) + 1;
    seqs.set(autor, seq);
    return { id: `e${t}`, grupo: G, autor, seq, hlc: hlc(1_700_000_000_000 + t++ * 1000, 0), tipo, dados, ...extra };
  };
  const genesis = { ...e(DONO, 'grupo.criar', { nome: 'G', aprovacao: false }), id: G, grupo: null };
  return [genesis, e(DONO, 'canal.criar', { id: 'geral', nome: 'geral' }), ...passos.map((p) => e(...p))];
}

const estado = (...passos) => construirEstado(G, log(...passos));

describe('perfil.definir com foto', () => {
  const foto = { hash: HASH, mime: 'image/webp', tamanho: 5000 };

  it('guarda a foto; um perfil sem foto a remove', () => {
    expect(estado([ANA, 'perfil.definir', { nome: 'Ana', foto }]).membros.get(ANA).foto).toEqual(foto);
    const s = estado([ANA, 'perfil.definir', { nome: 'Ana', foto }], [ANA, 'perfil.definir', { nome: 'Ana' }]);
    expect(s.membros.get(ANA)).toMatchObject({ nome: 'Ana', foto: null });
  });

  it.each([
    ['tipo não permitido (SVG pode ter script)', { ...foto, mime: 'image/svg+xml' }],
    ['grande demais', { ...foto, tamanho: MAX_FOTO + 1 }],
    ['hash inválido', { ...foto, hash: 'x' }],
    ['não é objeto', 'foto.png'],
  ])('recusa foto inválida: %s (e o perfil inteiro)', (_, ruim) => {
    const s = estado([ANA, 'perfil.definir', { nome: 'Ana' }], [ANA, 'perfil.definir', { nome: 'Outro', foto: ruim }]);
    expect(s.membros.get(ANA)).toMatchObject({ nome: 'Ana', foto: null });
  });
});

describe('canal.ordenar', () => {
  const criar = (id, tipo = 'texto') => [DONO, 'canal.criar', { id, nome: id, tipo }];

  it('o dono reordena; canais fora da lista vêm depois, na ordem de criação', () => {
    const s = estado(criar('a'), criar('b'), criar('c'), [DONO, 'canal.ordenar', { ids: ['c', 'geral'] }]);
    expect(canaisVisiveis(s, 'texto').map((c) => c.id)).toEqual(['c', 'geral', 'a', 'b']);
  });

  it('ignora quem não é dono, ids repetidos ou inexistentes', () => {
    for (const passo of [
      [ANA, 'canal.ordenar', { ids: ['a', 'geral'] }],
      [DONO, 'canal.ordenar', { ids: ['a', 'a'] }],
      [DONO, 'canal.ordenar', { ids: ['a', 'nao-existe'] }],
      [DONO, 'canal.ordenar', { ids: 'a' }],
    ]) {
      expect(canaisVisiveis(estado(criar('a'), passo), 'texto').map((c) => c.id)).toEqual(['geral', 'a']);
    }
  });
});

describe('msg.fixar / msg.desfixar', () => {
  const msg = (autor = ANA, texto = 'oi') => [autor, 'msg.criar', { canal: 'geral', texto }];

  it('admin (dono) fixa e desfixa; lista as fixadas da mais recente para a mais antiga', () => {
    const s = estado(msg(), msg(BIA, 'segunda'), [DONO, 'msg.fixar', { alvo: 'e3' }], [DONO, 'msg.fixar', { alvo: 'e4' }]);
    expect(fixadas(s, 'geral').map((m) => m.texto)).toEqual(['segunda', 'oi']);
    const s2 = estado(msg(), [DONO, 'msg.fixar', { alvo: 'e3' }], [DONO, 'msg.desfixar', { alvo: 'e3' }]);
    expect(fixadas(s2, 'geral')).toEqual([]);
  });

  it('membro comum não fixa; apagar a mensagem a tira das fixadas', () => {
    expect(fixadas(estado(msg(), [ANA, 'msg.fixar', { alvo: 'e3' }]), 'geral')).toEqual([]);
    const s = estado(msg(), [DONO, 'msg.fixar', { alvo: 'e3' }], [ANA, 'msg.apagar', { alvo: 'e3' }]);
    expect(fixadas(s, 'geral')).toEqual([]);
  });

  it('admin nomeado pelo dono também fixa', () => {
    const s = estado(msg(BIA), [DONO, 'membro.cargo', { chave: ANA, cargo: 'admin' }], [ANA, 'msg.fixar', { alvo: 'e3' }]);
    expect(fixadas(s, 'geral').length).toBe(1);
  });
});

describe('menções', () => {
  const nomes = { [ANA]: 'Ana', [BIA]: 'Ana Maria' };
  const nomeDe = (pub) => nomes[pub];

  it('acha quem foi mencionado e se a mensagem chama minha atenção', () => {
    const texto = `oi ${marcarMencao(ANA)} e ${marcarMencao(BIA)}`;
    expect([...mencionados(texto)]).toEqual([ANA, BIA]);
    expect(mencionaA({ autor: DONO, texto }, ANA)).toBe(true);
    expect(mencionaA({ autor: ANA, texto }, ANA)).toBe(false); // mencionar a si mesmo não conta
    expect(mencionaA({ autor: DONO, texto: 'oi' }, ANA, { autor: ANA })).toBe(true); // resposta a mim
    expect(mencionaA({ autor: DONO, texto, apagado: true }, ANA)).toBe(false);
  });

  it('texto simples mostra @apelido', () => {
    expect(textoSimples(`fala ${marcarMencao(ANA)}!`, nomeDe)).toBe('fala @Ana!');
  });

  it('editar: @apelido no campo e de volta para <@chave>, sem confundir nomes parecidos', () => {
    const original = `${marcarMencao(BIA)} e ${marcarMencao(ANA)}`;
    const { texto, mapa } = paraEdicao(original, nomeDe);
    expect(texto).toBe('@Ana Maria e @Ana');
    expect(deEdicao(texto, mapa)).toBe(original);
    expect(deEdicao('só @Ana agora', mapa)).toBe(`só ${marcarMencao(ANA)} agora`);
  });
});

describe('formatação do texto', () => {
  const tipos = (texto) => formatar(texto).map((n) => n.t);

  it('negrito, itálico, riscado, spoiler, código, link e menção', () => {
    expect(tipos('**a** *b* _c_ ~~d~~ ||e|| `f` https://x.com <@' + ANA + '>').filter((t) => t !== 'texto')).toEqual([
      'negrito', 'italico', 'italico', 'riscado', 'spoiler', 'codigo', 'link', 'mencao',
    ]);
  });

  it('nada vira HTML: o texto fica como texto', () => {
    expect(formatar('<b>oi</b><img src=x onerror=alert(1)>')).toEqual([{ t: 'texto', v: '<b>oi</b><img src=x onerror=alert(1)>' }]);
  });

  it('dentro de código e de bloco de código nada é formatado', () => {
    expect(formatar('`**x**`')).toEqual([{ t: 'codigo', v: '**x**' }]);
    expect(formatar('```js\n**x** _y_\n```')).toEqual([{ t: 'bloco', v: '**x** _y_' }]);
  });

  it('link sem a pontuação do fim; só http(s)', () => {
    expect(formatar('veja https://ex.com/a_b.')).toEqual([
      { t: 'texto', v: 'veja ' },
      { t: 'link', url: 'https://ex.com/a_b' },
      { t: 'texto', v: '.' },
    ]);
    expect(tipos('javascript:alert(1)')).toEqual(['texto']);
  });

  it('palavras com sublinhado e asteriscos soltos ficam como estão', () => {
    expect(tipos('nome_do_arquivo e a * b * c')).toEqual(['texto']);
  });
});
