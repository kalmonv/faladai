// Perfis da tela e ajuste do envio do vídeo (RTCPeerConnection simulado).

import { describe, it, expect, vi, afterEach } from 'vitest';
import { restricoesTela, h264Primeiro, ajustarEnvioTela, modoTelaValido } from '../src/net/video.js';

afterEach(() => vi.unstubAllGlobals());

describe('restricoesTela', () => {
  it('limita a 1080p e usa o FPS do modo; modo inválido vira fluidez', () => {
    expect(restricoesTela('fluidez60').frameRate).toEqual({ ideal: 60, max: 60 });
    expect(restricoesTela('nitidez').width).toEqual({ ideal: 1920, max: 1920 });
    expect(modoTelaValido('turbo')).toBe('fluidez');
    expect(restricoesTela('turbo').frameRate).toEqual({ ideal: 30, max: 30 });
  });
});

describe('h264Primeiro', () => {
  it('põe o H.264 na frente e mantém a ordem dos demais', () => {
    const c = (mimeType, id) => ({ mimeType, id });
    const lista = [c('video/VP8', 1), c('video/rtx', 2), c('video/H264', 3), c('video/VP9', 4), c('video/H264', 5)];
    expect(h264Primeiro(lista).map((x) => x.id)).toEqual([3, 5, 1, 2, 4]);
  });
});

describe('ajustarEnvioTela', () => {
  function pcFalso(track, { recusaDegradacao = false } = {}) {
    const params = { encodings: [{}] };
    const sender = {
      track,
      getParameters: () => structuredClone(params),
      setParameters: vi.fn(async (p) => {
        if (recusaDegradacao && 'degradationPreference' in p) throw new Error('não suportado');
        Object.assign(params, p);
      }),
    };
    const transceiver = { sender, setCodecPreferences: vi.fn() };
    return {
      params, sender, transceiver,
      getSenders: () => [sender],
      getTransceivers: () => [transceiver],
      signalingState: 'have-local-offer',
      addEventListener() {},
      removeEventListener() {},
    };
  }
  const streamCom = (track) => ({ getVideoTracks: () => [track] });

  it('dica de conteúdo, H.264 primeiro e bitrate/FPS/degradação do modo', async () => {
    vi.stubGlobal('RTCRtpReceiver', { getCapabilities: () => ({ codecs: [{ mimeType: 'video/VP8' }, { mimeType: 'video/H264' }] }) });
    const track = { contentHint: '' };
    const pc = pcFalso(track);
    ajustarEnvioTela(pc, streamCom(track), 'fluidez60');
    await vi.waitFor(() => expect(pc.sender.setParameters).toHaveBeenCalled());

    expect(track.contentHint).toBe('motion');
    expect(pc.transceiver.setCodecPreferences).toHaveBeenCalledWith([{ mimeType: 'video/H264' }, { mimeType: 'video/VP8' }]);
    expect(pc.params.encodings[0]).toEqual({ maxBitrate: 6_000_000, maxFramerate: 60 });
    expect(pc.params.degradationPreference).toBe('maintain-framerate');
  });

  it('sem H.264 no navegador, não mexe nos codecs', () => {
    vi.stubGlobal('RTCRtpReceiver', { getCapabilities: () => ({ codecs: [{ mimeType: 'video/VP8' }] }) });
    const track = { contentHint: '' };
    const pc = pcFalso(track);
    ajustarEnvioTela(pc, streamCom(track), 'nitidez');
    expect(pc.transceiver.setCodecPreferences).not.toHaveBeenCalled();
    expect(track.contentHint).toBe('detail');
  });

  it('navegador que recusa degradationPreference: aplica ao menos bitrate e FPS', async () => {
    const track = { contentHint: '' };
    const pc = pcFalso(track, { recusaDegradacao: true });
    ajustarEnvioTela(pc, streamCom(track), 'nitidez');
    await vi.waitFor(() => expect(pc.params.encodings[0].maxBitrate).toBe(2_500_000));
    expect(pc.params.encodings[0].maxFramerate).toBe(15);
    expect(pc.params.degradationPreference).toBeUndefined();
  });
});
