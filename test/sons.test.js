// Efeitos sonoros: regras do log (som.add, som.remover, grupo.sons) e funções puras de app/sons.js.

import { describe, it, expect } from 'vitest';
import { construirEstado, MAX_SONS, MAX_SOM_BYTES } from '../src/core/estado.js';
import { formatar as hlc } from '../src/core/relogio.js';
import { ganhoNormalizado, codificarWav, GANHO_MAX, picos, ajustarTrecho, trechoInicial } from '../src/app/sons.js';

const DONO = 'D'.repeat(43);
const ANA = 'A'.repeat(43);
const BIA = 'B'.repeat(43);
const G = 'g'.repeat(43);
const H = (c) => c.repeat(43);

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

const som = (hash = H('s'), extra = {}) => ({ hash, nome: 'Buzina', emoji: '📯', mime: 'audio/ogg', tamanho: 20_000, duracao: 1500, ...extra });

describe('som.add', () => {
  it('qualquer membro cadastra; fica com autor e metadados', () => {
    const s = estado([ANA, 'som.add', som()]);
    expect(s.sons.get(H('s'))).toMatchObject({ nome: 'Buzina', emoji: '📯', autor: ANA, duracao: 1500 });
  });

  it('recusa formato, tamanho, duração, nome ou emoji inválidos e hash repetido', () => {
    for (const ruim of [
      { mime: 'video/mp4' },
      { tamanho: MAX_SOM_BYTES + 1 },
      { tamanho: 0 },
      { duracao: 5001 },
      { duracao: 1.5 },
      { nome: '' },
      { nome: 'x'.repeat(33) },
      { emoji: 'texto' },
      { hash: 'curto' },
    ]) {
      expect(estado([ANA, 'som.add', som(H('s'), ruim)]).sons.size, JSON.stringify(ruim)).toBe(0);
    }
    expect(estado([ANA, 'som.add', som(H('s'), { emoji: null })]).sons.size).toBe(1);
    const repetido = estado([ANA, 'som.add', som()], [BIA, 'som.add', som(H('s'), { nome: 'Outro' })]);
    expect(repetido.sons.get(H('s')).autor).toBe(ANA);
  });

  it(`no máximo ${MAX_SONS} sons por grupo`, () => {
    const hashes = Array.from({ length: MAX_SONS + 1 }, (_, i) => `${String(i).padStart(3, '0')}${'x'.repeat(40)}`);
    const s = estado(...hashes.map((h) => [ANA, 'som.add', som(h)]));
    expect(s.sons.size).toBe(MAX_SONS);
  });
});

describe('som.remover e grupo.sons', () => {
  it('quem cadastrou ou um admin apaga; outro membro não', () => {
    expect(estado([ANA, 'som.add', som()], [BIA, 'som.remover', { hash: H('s') }]).sons.size).toBe(1);
    expect(estado([ANA, 'som.add', som()], [ANA, 'som.remover', { hash: H('s') }]).sons.size).toBe(0);
    expect(estado([ANA, 'som.add', som()], [DONO, 'som.remover', { hash: H('s') }]).sons.size).toBe(0);
    const admin = [DONO, 'membro.cargo', { chave: BIA, cargo: 'admin' }];
    expect(estado(admin, [ANA, 'som.add', som()], [BIA, 'som.remover', { hash: H('s') }]).sons.size).toBe(0);
  });

  it('só o dono liga/desliga os efeitos sonoros', () => {
    expect(estado().sonsAtivos).toBe(true);
    expect(estado([DONO, 'grupo.sons', { ativos: false }]).sonsAtivos).toBe(false);
    expect(estado([ANA, 'grupo.sons', { ativos: false }]).sonsAtivos).toBe(true);
    expect(estado([DONO, 'grupo.sons', { ativos: 'nao' }]).sonsAtivos).toBe(true);
    expect(estado([DONO, 'grupo.sons', { ativos: false }], [DONO, 'grupo.sons', { ativos: true }]).sonsAtivos).toBe(true);
  });
});

describe('ganhoNormalizado', () => {
  it('sobe som baixo, desce som alto e respeita o pico', () => {
    const baixo = new Float32Array(1000).map((_, i) => 0.01 * Math.sin(i / 5));
    const alto = new Float32Array(1000).map((_, i) => 0.9 * Math.sin(i / 5));
    expect(ganhoNormalizado([baixo])).toBeGreaterThan(1);
    expect(ganhoNormalizado([alto])).toBeLessThan(1);
    expect(ganhoNormalizado([alto]) * 0.9).toBeLessThanOrEqual(0.98 + 1e-6);
  });

  it('silêncio não muda nada; som muito baixo não passa do ganho máximo', () => {
    expect(ganhoNormalizado([new Float32Array(100)])).toBe(1);
    expect(ganhoNormalizado([new Float32Array(1000).fill(1e-5)])).toBe(GANHO_MAX);
  });
});

describe('codificarWav', () => {
  it('cabeçalho PCM 16 bits mono e amostras limitadas', () => {
    const wav = codificarWav(new Float32Array([0, 1, -1, 2]), 22050);
    const v = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(wav.slice(8, 12))).toBe('WAVE');
    expect(v.getUint16(22, true)).toBe(1); // mono
    expect(v.getUint32(24, true)).toBe(22050);
    expect(v.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 32767]);
  });
});

describe('recorte do som', () => {
  it('picos: o maior valor absoluto de cada pedaço, entre todos os canais', () => {
    const esq = new Float32Array([0.1, -0.5, 0.2, 0.0]);
    const dir = new Float32Array([0.0, 0.1, -0.9, 0.3]);
    expect(picos([esq, dir], 2).map((v) => Number(v.toFixed(2)))).toEqual([0.5, 0.9]);
    expect(picos([new Float32Array(0)], 3)).toEqual([0, 0, 0]);
  });

  it('trecho inicial: os primeiros 5 s, ou o áudio todo se for menor', () => {
    expect(trechoInicial(12)).toEqual({ inicio: 0, fim: 5 });
    expect(trechoInicial(2.5)).toEqual({ inicio: 0, fim: 2.5 });
  });

  it('alças: ficam dentro do áudio, com no máximo 5 s e no mínimo 0,1 s', () => {
    const t = { inicio: 2, fim: 6 };
    expect(ajustarTrecho({ ...t, fim: 20 }, 10, 'fim')).toEqual({ inicio: 2, fim: 7 }); // 5 s a partir do início
    expect(ajustarTrecho({ ...t, inicio: -3 }, 10, 'inicio')).toEqual({ inicio: 1, fim: 6 }); // 5 s antes do fim
    expect(ajustarTrecho({ ...t, inicio: 6 }, 10, 'inicio').inicio).toBeCloseTo(5.9);
    expect(ajustarTrecho({ ...t, fim: 1 }, 10, 'fim').fim).toBeCloseTo(2.1);
    expect(ajustarTrecho({ inicio: 0, fim: 9 }, 3, 'fim')).toEqual({ inicio: 0, fim: 3 }); // não passa do fim do áudio
  });

  it('mover: mantém o tamanho e não sai do áudio', () => {
    expect(ajustarTrecho({ inicio: 8, fim: 12 }, 10, 'mover')).toEqual({ inicio: 6, fim: 10 });
    expect(ajustarTrecho({ inicio: -2, fim: 1 }, 10, 'mover')).toEqual({ inicio: 0, fim: 3 });
  });
});
