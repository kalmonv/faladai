import { describe, it, expect, vi } from 'vitest';
import { ajustarSdpOpus, instalarOpus, ajustarEnvioAudio, OPUS_FMTP } from '../src/net/opus.js';

const SDP = [
  'v=0',
  'o=- 1 2 IN IP4 127.0.0.1',
  's=-',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'a=mid:0',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111 63 0',
  'a=mid:1',
  'a=rtpmap:111 opus/48000/2',
  'a=rtcp-fb:111 transport-cc',
  'a=fmtp:111 minptime=10;useinbandfec=1',
  'a=rtpmap:63 red/48000/2',
  'a=fmtp:63 111/111',
  'a=rtpmap:0 PCMU/8000',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',
  'a=mid:2',
  'a=rtpmap:111 opus/48000/2',
  'm=video 9 UDP/TLS/RTP/SAVPF 96',
  'a=mid:3',
  'a=rtpmap:96 VP8/90000',
  '',
].join('\r\n');

const fmtps = (sdp) => sdp.split('\r\n').filter((l) => l.startsWith('a=fmtp:'));

describe('ajustarSdpOpus', () => {
  it('mescla os parâmetros no fmtp existente, mantendo os outros', () => {
    const l = fmtps(ajustarSdpOpus(SDP))[0];
    expect(l).toBe('a=fmtp:111 minptime=10;useinbandfec=1;usedtx=1;maxaveragebitrate=32000;stereo=0;sprop-stereo=0');
  });

  it('cria o fmtp do Opus em seções que não têm', () => {
    const linhas = ajustarSdpOpus(SDP).split('\r\n');
    const i = linhas.indexOf('a=mid:2');
    expect(linhas[i + 1]).toBe('a=rtpmap:111 opus/48000/2');
    expect(linhas[i + 2]).toMatch(/^a=fmtp:111 .*usedtx=1/);
    expect(fmtps(ajustarSdpOpus(SDP))).toHaveLength(3); // 2 do Opus + o do RED
  });

  it('não mexe em outros codecs, no vídeo nem nas quebras de linha', () => {
    const novo = ajustarSdpOpus(SDP);
    expect(novo).toContain('a=fmtp:63 111/111');
    expect(novo).toContain('a=rtpmap:96 VP8/90000');
    expect(novo.endsWith('\r\n')).toBe(true);
    expect(novo.split('\r\n').length).toBe(SDP.split('\r\n').length + 1);
  });

  it('é idempotente e ignora SDP sem áudio', () => {
    const uma = ajustarSdpOpus(SDP);
    expect(ajustarSdpOpus(uma)).toBe(uma);
    const soDados = 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n';
    expect(ajustarSdpOpus(soDados)).toBe(soDados);
    expect(ajustarSdpOpus(undefined)).toBe(undefined);
  });

  it('sobrescreve valores conflitantes', () => {
    const sdp = SDP.replace('a=fmtp:111 minptime=10;useinbandfec=1', 'a=fmtp:111 stereo=1;usedtx=0');
    const l = fmtps(ajustarSdpOpus(sdp))[0];
    expect(l).toContain('stereo=0');
    expect(l).toContain('usedtx=1');
    expect(l).not.toContain('stereo=1');
    expect(Object.keys(OPUS_FMTP).every((k) => l.includes(`${k}=`))).toBe(true);
  });
});

describe('instalarOpus', () => {
  it('encadeia com o sdpTransform existente, uma vez só', () => {
    const sp = { sdpTransform: (s) => s.replace('s=-', 's=x') };
    expect(instalarOpus({ peer: sp })).toBe(true);
    expect(instalarOpus({ peer: sp })).toBe(false);
    const novo = sp.sdpTransform(SDP);
    expect(novo).toContain('s=x');
    expect(novo).toContain('usedtx=1');
  });

  it('não faz nada se o peerlink não expuser o simple-peer', () => {
    expect(instalarOpus({})).toBe(false);
    expect(instalarOpus(null)).toBe(false);
  });
});

describe('ajustarEnvioAudio', () => {
  const montar = () => {
    const track = { kind: 'audio', contentHint: '' };
    const params = { encodings: [{ active: true }] };
    const sender = {
      track,
      getParameters: () => structuredClone(params),
      setParameters: vi.fn(async (p) => Object.assign(params, p)),
    };
    const ouvintes = new Set();
    const pc = {
      signalingState: 'stable',
      getSenders: () => [sender],
      addEventListener: (_, f) => ouvintes.add(f),
      removeEventListener: (_, f) => ouvintes.delete(f),
      negociar() {
        for (const f of [...ouvintes]) f();
      },
    };
    return { track, sender, params, pc, stream: { getAudioTracks: () => [track] } };
  };

  it('microfone: speech, prioridade alta e 32 kbps; reaplica depois da negociação', async () => {
    const { track, sender, params, pc, stream } = montar();
    ajustarEnvioAudio(pc, stream, 'audio');
    await Promise.resolve();
    expect(track.contentHint).toBe('speech');
    expect(params.encodings[0]).toMatchObject({ maxBitrate: 32000, priority: 'high', networkPriority: 'high' });
    expect(sender.setParameters).toHaveBeenCalledTimes(1);
    pc.negociar();
    await new Promise((r) => setTimeout(r, 0));
    expect(sender.setParameters).toHaveBeenCalledTimes(2);
  });

  it('som da tela: só a dica de conteúdo', () => {
    const { track, sender, pc, stream } = montar();
    ajustarEnvioAudio(pc, stream, 'tela');
    expect(track.contentHint).toBe('music');
    expect(sender.setParameters).not.toHaveBeenCalled();
  });

  it('câmera e conexão ausente não fazem nada', () => {
    const { sender, pc, stream } = montar();
    ajustarEnvioAudio(pc, stream, 'camera');
    ajustarEnvioAudio(undefined, stream, 'audio');
    expect(sender.setParameters).not.toHaveBeenCalled();
  });

  it('sem encodings ainda: não chama setParameters', async () => {
    const { sender, params, pc, stream } = montar();
    params.encodings = [];
    ajustarEnvioAudio(pc, stream, 'audio');
    await Promise.resolve();
    expect(sender.setParameters).not.toHaveBeenCalled();
  });
});
