import { describe, it, expect } from 'vitest';
import { normalizarTema, lerTema, aplicarTema, TEMA_PADRAO, CHAVE_TEMA, ESPACOS } from '../src/ui/tema.js';

const armazenamento = (valor) => ({ getItem: (k) => (k === CHAVE_TEMA ? valor : null) });

describe('tema', () => {
  it('padrão é modo leve, escuro e azul (oceano)', () => {
    expect(TEMA_PADRAO).toEqual({ espaco: 'oceano', claro: false, leve: true });
    expect(ESPACOS.some((e) => e.id === TEMA_PADRAO.espaco)).toBe(true);
  });

  it('normaliza valores inválidos para o padrão, campo a campo', () => {
    expect(normalizarTema(null)).toEqual(TEMA_PADRAO);
    expect(normalizarTema('lixo')).toEqual(TEMA_PADRAO);
    expect(normalizarTema({ espaco: 'nao-existe', claro: 'sim', leve: 0 })).toEqual(TEMA_PADRAO);
    expect(normalizarTema({ espaco: 'neon', claro: true })).toEqual({ espaco: 'neon', claro: true, leve: true });
  });

  it('lê do armazenamento e sobrevive a JSON quebrado ou ausente', () => {
    expect(lerTema(armazenamento(JSON.stringify({ espaco: 'brasil', claro: false, leve: false })))).toEqual({
      espaco: 'brasil',
      claro: false,
      leve: false,
    });
    expect(lerTema(armazenamento('{quebrado'))).toEqual(TEMA_PADRAO);
    expect(lerTema(armazenamento(null))).toEqual(TEMA_PADRAO);
    expect(lerTema(undefined)).toEqual(TEMA_PADRAO);
  });

  it('aplica como atributos data-* na raiz', () => {
    const raiz = { dataset: {} };
    aplicarTema({ espaco: 'aurora', claro: true, leve: false }, raiz);
    expect(raiz.dataset).toEqual({ espaco: 'aurora', modo: 'claro', leve: 'nao' });
    aplicarTema(TEMA_PADRAO, raiz);
    expect(raiz.dataset).toEqual({ espaco: 'oceano', modo: 'escuro', leve: 'sim' });
  });
});
