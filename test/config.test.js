import { describe, it, expect, vi, afterEach } from 'vitest';
import { Config, padroes } from '../src/app/config.js';
import { abrirBanco } from '../src/db/banco.js';

let n = 0;
const banco = () => abrirBanco(`teste-config-${n++}`);

afterEach(() => vi.unstubAllGlobals());

describe('Config', () => {
  it('começa com os padrões e persiste alterações no banco', async () => {
    const db = banco();
    const c = await new Config(db).carregar();
    expect(c.get('trackersExtras')).toEqual([]);
    expect(c.get('limiteAutoBaixarMB')).toBe(25);

    await c.definir({ limiteAutoBaixarMB: 10, trackersExtras: ['wss://x.com'] });
    const outra = await new Config(db).carregar();
    expect(outra.get('limiteAutoBaixarMB')).toBe(10);
    expect(outra.get('trackersExtras')).toEqual(['wss://x.com']);
  });

  it('avisa só as chaves que mudaram', async () => {
    const c = await new Config(banco()).carregar();
    const eventos = [];
    c.addEventListener('mudou', (ev) => eventos.push(ev.detail.chaves));
    expect(await c.definir({ limiteAutoBaixarMB: 25 })).toEqual([]); // igual ao padrão
    expect(await c.definir({ limiteAutoBaixarMB: 5, apenasRelay: false })).toEqual(['limiteAutoBaixarMB']);
    expect(eventos).toEqual([['limiteAutoBaixarMB']]);
  });

  it('RNNoise: ligado no desktop, desligado no celular', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0)' });
    expect(padroes().supressaoAvancada).toBe(true);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)' });
    expect(padroes().supressaoAvancada).toBe(false);
  });

  it('migra a preferência antiga do RNNoise do localStorage', async () => {
    vi.stubGlobal('localStorage', { getItem: (k) => (k === 'faladai:supressao-avancada' ? '0' : null) });
    vi.stubGlobal('navigator', { userAgent: 'desktop' });
    const c = await new Config(banco()).carregar();
    expect(c.get('supressaoAvancada')).toBe(false);
  });
});
