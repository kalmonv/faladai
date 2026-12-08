import { describe, it, expect } from 'vitest';
import { opcoesRede, trackerValido, normalizarIce, TRACKERS_PADRAO } from '../src/net/rede.js';
import { ICE_SERVERS } from '../src/net/ice.js';
import { padroes } from '../src/app/config.js';

const com = (patch) => {
  const v = { ...padroes(), ...patch };
  return opcoesRede((k) => v[k]);
};

describe('rede', () => {
  it('valida trackers', () => {
    expect(trackerValido('wss://tracker.exemplo.com')).toBe(true);
    expect(trackerValido('ws://localhost:8000')).toBe(true);
    expect(trackerValido('https://exemplo.com')).toBe(false);
    expect(trackerValido('lixo')).toBe(false);
  });

  it('valida e normaliza servidores ICE (TURN exige usuário e senha)', () => {
    expect(normalizarIce({ urls: 'stun:stun.x.com:3478' })).toEqual({ urls: ['stun:stun.x.com:3478'] });
    expect(normalizarIce({ urls: [' turn:t.com:3478 ', 'turns:t.com:443?transport=tcp'], username: 'u', credential: 'p' }))
      .toEqual({ urls: ['turn:t.com:3478', 'turns:t.com:443?transport=tcp'], username: 'u', credential: 'p' });
    expect(normalizarIce({ urls: 'turn:t.com' })).toBeNull();
    expect(normalizarIce({ urls: 'http://x.com' })).toBeNull();
    expect(normalizarIce({ urls: [] })).toBeNull();
  });

  it('trackers extras são somados aos padrão (sem repetir, ignorando inválidos)', () => {
    const { trackers } = com({ trackersExtras: ['wss://meu.com', TRACKERS_PADRAO[0], 'lixo'] });
    expect(trackers).toEqual([...TRACKERS_PADRAO, 'wss://meu.com']);
  });

  it('ICE: padrão + extras; sem padrão, só os extras', () => {
    const extra = { urls: ['stun:meu.com:3478'] };
    expect(com({ iceExtras: [extra] }).rtcConfig.iceServers).toEqual([...ICE_SERVERS, extra]);
    expect(com({ usarIcePadrao: false, iceExtras: [extra] }).rtcConfig.iceServers).toEqual([extra]);
  });

  it('"esconder IP" usa só relay e avisa se não houver TURN', () => {
    expect(com({ apenasRelay: true }).rtcConfig.iceTransportPolicy).toBe('relay');
    expect(com({ apenasRelay: true }).relaySemTurn).toBe(false); // padrão tem TURN
    expect(com({ apenasRelay: true, usarIcePadrao: false }).relaySemTurn).toBe(true);
    expect(com({}).rtcConfig.iceTransportPolicy).toBe('all');
  });
});
