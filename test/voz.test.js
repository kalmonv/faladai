// Módulo de voz com microfone, áudio e sala simulados (sem navegador/WebRTC).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Voz } from '../src/app/voz.js';

function streamFalso() {
  const track = { enabled: true, readyState: 'live', stop: vi.fn(), addEventListener() {} };
  const s = {
    track,
    getTracks: () => [track],
    getAudioTracks: () => [track],
    getVideoTracks: () => [],
    addEventListener() {},
    clone: () => s,
  };
  return s;
}

class AudioContextFalso {
  createAnalyser() {
    return { fftSize: 0, getFloatTimeDomainData() {} };
  }
  createMediaStreamSource() {
    return { connect() {} };
  }
  close() {
    return Promise.resolve();
  }
}

/** Sala falsa: um outro participante ('p1') já está no canal. */
class SalaFalsa extends EventTarget {
  anuncios = [];
  enviados = [];
  anunciarVoz(canal, extras = {}) {
    this.anuncios.push({ canal, ...extras });
    this.dispatchEvent(new Event('mudou'));
  }
  participantesVoz() {
    return [{ peerId: 'p1', autor: 'ANA', camera: false, tela: false, semMic: false }];
  }
  enviarMidia(peerId, stream, meta) {
    this.enviados.push({ peerId, tipo: meta.tipo });
    return { stop() {} };
  }
}

const erro = (name) => Object.assign(new Error(name), { name });

let getUserMedia;
let sala;
let voz;

beforeEach(() => {
  getUserMedia = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('AudioContext', AudioContextFalso);
  sala = new SalaFalsa();
  voz = new Voz({ salaDe: () => sala });
});

afterEach(async () => {
  await voz.sair();
  vi.unstubAllGlobals();
});

describe('Voz sem microfone', () => {
  it('entra só ouvindo quando não há microfone, e avisa os outros', async () => {
    getUserMedia.mockRejectedValue(erro('NotFoundError'));
    await voz.entrar('g', 'sala');

    expect(voz.atual).toEqual({ grupo: 'g', canal: 'sala' });
    expect(voz.semMicrofone).toBe(true);
    expect(voz.motivoSemMic).toBe('NotFoundError');
    expect(sala.anuncios.at(-1)).toEqual({ canal: 'sala', camera: false, tela: false, semMic: true });
    expect(sala.enviados).toEqual([]); // nada de áudio para enviar
  });

  it.each(['NotAllowedError', 'NotReadableError'])('também entra só ouvindo com %s', async (nome) => {
    getUserMedia.mockRejectedValue(erro(nome));
    await voz.entrar('g', 'sala');
    expect(voz.semMicrofone).toBe(true);
  });

  it('entra só ouvindo quando o navegador não oferece mediaDevices (http fora de localhost)', async () => {
    vi.stubGlobal('navigator', {});
    await voz.entrar('g', 'sala');
    expect(voz.semMicrofone).toBe(true);
    expect(voz.motivoSemMic).toBe('SecurityError');
  });

  it('erro inesperado continua impedindo a entrada', async () => {
    getUserMedia.mockRejectedValue(new TypeError('quebrou'));
    await expect(voz.entrar('g', 'sala')).rejects.toThrow('quebrou');
    expect(voz.atual).toBeNull();
  });

  it('mudo não tem efeito sem microfone', async () => {
    getUserMedia.mockRejectedValue(erro('NotFoundError'));
    await voz.entrar('g', 'sala');
    voz.alternarMudo();
    expect(voz.mudo).toBe(false);
  });

  it('"Tentar de novo" com sucesso: passa a falar sem sair da chamada', async () => {
    getUserMedia.mockRejectedValueOnce(erro('NotAllowedError'));
    await voz.entrar('g', 'sala');

    getUserMedia.mockResolvedValueOnce(streamFalso());
    await voz.tentarMicrofone();

    expect(voz.semMicrofone).toBe(false);
    expect(voz.motivoSemMic).toBeNull();
    expect(voz.atual).toEqual({ grupo: 'g', canal: 'sala' });
    expect(sala.anuncios.at(-1)).toEqual({ canal: 'sala', camera: false, tela: false, semMic: false });
    expect(sala.enviados).toEqual([{ peerId: 'p1', tipo: 'audio' }]);
  });

  it('"Tentar de novo" com falha: lança o erro e continua só ouvindo', async () => {
    getUserMedia.mockRejectedValue(erro('NotFoundError'));
    await voz.entrar('g', 'sala');
    getUserMedia.mockRejectedValue(erro('NotReadableError'));

    await expect(voz.tentarMicrofone()).rejects.toMatchObject({ name: 'NotReadableError' });
    expect(voz.semMicrofone).toBe(true);
    expect(voz.motivoSemMic).toBe('NotReadableError');
    expect(voz.atual).not.toBeNull();
  });

  it('com microfone, entra normalmente e envia o áudio', async () => {
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    expect(voz.semMicrofone).toBe(false);
    expect(sala.enviados).toEqual([{ peerId: 'p1', tipo: 'audio' }]);
  });
});
