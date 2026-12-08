// Protocolo de presença de voz da Sala, sem WebRTC: chama o tratamento de mensagens direto.

import { describe, it, expect } from 'vitest';
import { Sala } from '../src/net/sala.js';

const peer = (id) => ({ id });
const msg = (data) => ({ data });

describe('Sala: presença de voz', () => {
  it('registra canal, câmera e tela de cada peer', async () => {
    const sala = new Sala({ grupo: 'g', secret: 's', eu: 'EU' });
    await sala.tratar(peer('p1'), msg({ t: 'ola', autor: 'ANA', voz: 'sala', camera: true, tela: false }));
    await sala.tratar(peer('p2'), msg({ t: 'ola', autor: 'BIA', voz: null }));
    expect(sala.participantesVoz('sala')).toEqual([{ peerId: 'p1', autor: 'ANA', camera: true, tela: false, semMic: false }]);

    await sala.tratar(peer('p2'), msg({ t: 'voz', canal: 'sala', tela: true }));
    await sala.tratar(peer('p1'), msg({ t: 'voz', canal: 'sala', camera: false }));
    expect(sala.participantesVoz('sala')).toEqual([
      { peerId: 'p1', autor: 'ANA', camera: false, tela: false, semMic: false },
      { peerId: 'p2', autor: 'BIA', camera: false, tela: true, semMic: false },
    ]);
  });

  it('ignora câmera/tela de quem não está em canal e valores que não são true', async () => {
    const sala = new Sala({ grupo: 'g', secret: 's', eu: 'EU' });
    await sala.tratar(peer('p1'), msg({ t: 'ola', autor: 'ANA', voz: null, camera: true }));
    await sala.tratar(peer('p2'), msg({ t: 'ola', autor: 'BIA', voz: 'sala', camera: 'sim' }));
    expect(sala.presenca.get('p1')).toEqual({ autor: 'ANA', voz: null, camera: false, tela: false, semMic: false });
    expect(sala.presenca.get('p2').camera).toBe(false);
  });

  it('mensagem de voz de peer desconhecido (sem "ola") é ignorada', async () => {
    const sala = new Sala({ grupo: 'g', secret: 's', eu: 'EU' });
    await sala.tratar(peer('p9'), msg({ t: 'voz', canal: 'sala', camera: true }));
    expect(sala.participantesVoz('sala')).toEqual([]);
  });

  it('anunciarVoz guarda o próprio estado (zerado ao sair do canal)', () => {
    const sala = new Sala({ grupo: 'g', secret: 's', eu: 'EU' });
    sala.anunciarVoz('sala', { camera: true, tela: true });
    expect(sala.minhaVoz).toEqual({ canal: 'sala', camera: true, tela: true, semMic: false });
    sala.anunciarVoz(null, { camera: true });
    expect(sala.minhaVoz).toEqual({ canal: null, camera: false, tela: false, semMic: false });
  });
});
