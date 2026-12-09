// Efeitos sonoros: regras do log (som.add, som.remover, grupo.sons) e funções puras de app/sons.js.

import { describe, it, expect } from 'vitest';
import { construirEstado, MAX_SONS, MAX_SOM_BYTES } from '../src/core/estado.js';
import { formatar as hlc } from '../src/core/relogio.js';
import { ganhoNormalizado, codificarWav, GANHO_MAX } from '../src/app/sons.js';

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
