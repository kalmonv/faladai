// Texto lido em voz alta quando alguém entra no canal de voz.

import { describe, it, expect } from 'vitest';
import { nomeFalado, fraseEntrada, fraseSaida, MAX_NOME_FALADO } from '../src/app/fala.js';

describe('nomeFalado', () => {
  it('mantém nomes curtos, com acento', () => {
    expect(nomeFalado('Ana')).toBe('Ana');
    expect(nomeFalado('  João  Valadão ')).toBe('João Valadão');
  });

  it('corta no fim de uma palavra, sem reticências', () => {
    const n = nomeFalado('Kalmon Valadão da Silva Santos');
    expect(n).toBe('Kalmon Valadão da');
    expect(n.length).toBeLessThanOrEqual(MAX_NOME_FALADO);
  });

  it('palavra única comprida: corta seco', () => {
    expect(nomeFalado('A'.repeat(50))).toBe('A'.repeat(MAX_NOME_FALADO));
  });

  it('tira links, emojis e símbolos', () => {
    expect(nomeFalado('Ana 🎮🔥')).toBe('Ana');
    expect(nomeFalado('Bia https://exemplo.com/x')).toBe('Bia');
    expect(nomeFalado('★ Neguim ★')).toBe('Neguim');
    expect(nomeFalado('...---')).toBe('');
    expect(nomeFalado(null)).toBe('');
  });
});

describe('fraseEntrada', () => {
  it('uma pessoa', () => {
    expect(fraseEntrada(['Ana'])).toBe('Ana acabou de entrar na chamada.');
  });

  it('duas e três pessoas: plural', () => {
    expect(fraseEntrada(['Ana', 'Bia'])).toBe('Ana e Bia acabaram de entrar na chamada.');
    expect(fraseEntrada(['Ana', 'Bia', 'Caio'])).toBe('Ana, Bia e Caio acabaram de entrar na chamada.');
  });

  it('quatro ou mais: resume', () => {
    expect(fraseEntrada(['Ana', 'Bia', 'Caio', 'Davi'])).toBe('Ana, Bia e mais 2 pessoas acabaram de entrar na chamada.');
  });

  it('sem nome legível: "Alguém"', () => {
    expect(fraseEntrada([null])).toBe('Alguém acabou de entrar na chamada.');
    expect(fraseEntrada(['🎮'])).toBe('Alguém acabou de entrar na chamada.');
    expect(fraseEntrada([])).toBe('');
  });
});

describe('fraseSaida', () => {
  it('singular, plural e resumo', () => {
    expect(fraseSaida(['Ana'])).toBe('Ana saiu da chamada.');
    expect(fraseSaida(['Ana', 'Bia'])).toBe('Ana e Bia saíram da chamada.');
    expect(fraseSaida(['Ana', 'Bia', 'Caio', 'Davi', 'Eva'])).toBe('Ana, Bia e mais 3 pessoas saíram da chamada.');
    expect(fraseSaida([null])).toBe('Alguém saiu da chamada.');
    expect(fraseSaida([])).toBe('');
  });
});
