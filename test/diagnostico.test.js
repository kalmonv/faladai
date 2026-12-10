import { describe, it, expect } from 'vitest';
import { rotaDoPeer } from '../src/net/sala.js';
import { textoRota } from '../src/ui/config/textoRota.js';

describe('rotaDoPeer', () => {
  it('traduz o getConnectionInfo do peerlink', async () => {
    const peer = {
      getConnectionInfo: async () => ({ type: 'relay', local: 'relay', remote: 'srflx', protocol: 'udp', relayProtocol: 'tls', rtt: 41.2 }),
    };
    expect(await rotaDoPeer(peer)).toEqual({
      conexao: 'relay', local: 'relay', remoto: 'srflx', protocolo: 'udp', protocoloRelay: 'tls', rtt: 41.2,
    });
  });

  it('null sem par selecionado ou sem a API', async () => {
    expect(await rotaDoPeer({ getConnectionInfo: async () => null })).toBeNull();
    expect(await rotaDoPeer({})).toBeNull();
  });
});

describe('textoRota', () => {
  it('direta na rede local, com RTT do ICE', () => {
    const rota = { conexao: 'direta', local: 'host', remoto: 'host', protocolo: 'udp', protocoloRelay: null, rtt: 2 };
    expect(textoRota({ latencia: 4.4, conexao: 'direta', rota })).toBe('direta (rede local, UDP) · 4 ms (ICE 2 ms)');
  });

  it('direta pela internet, sem RTT do ICE', () => {
    const rota = { conexao: 'direta', local: 'srflx', remoto: 'prflx', protocolo: 'tcp', protocoloRelay: null, rtt: null };
    expect(textoRota({ latencia: 30, conexao: 'direta', rota })).toBe('direta (internet, TCP) · 30 ms');
  });

  it('via TURN mostra o transporte até o servidor', () => {
    const rota = { conexao: 'relay', local: 'relay', remoto: 'srflx', protocolo: 'udp', protocoloRelay: 'tls', rtt: 80 };
    expect(textoRota({ latencia: null, conexao: 'relay', rota })).toBe('via TURN (TLS) · — ms (ICE 80 ms)');
  });

  it('rota desconhecida', () => {
    expect(textoRota({ latencia: null, conexao: null, rota: null })).toBe('? conexão · — ms');
  });
});
