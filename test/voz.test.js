// Módulo de voz com microfone, áudio e sala simulados (sem navegador/WebRTC).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Voz } from '../src/app/voz.js';
import { Config } from '../src/app/config.js';

/** Config real com banco falso em memória. */
function configFalsa(valores = {}) {
  const c = new Config({ config: { get: async () => undefined, put: async () => {} } });
  Object.assign(c.valores, valores);
  return c;
}
let config;
const app = (cfg = config) => ({ salaDe: () => sala, config: cfg });

function streamFalso() {
  const track = {
    enabled: true, readyState: 'live', stop: vi.fn(), addEventListener() {},
    applyConstraints: vi.fn(() => Promise.resolve()),
  };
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
  createMediaStreamSource(stream) {
    return { stream, connect: vi.fn(), disconnect: vi.fn() };
  }
  createGain() {
    return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  }
  async decodeAudioData() {
    return { numberOfChannels: 1, duration: 1, getChannelData: () => new Float32Array([0.05, -0.05]) };
  }
  createBufferSource() {
    return { buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null };
  }
  createMediaStreamDestination() {
    return { stream: { destino: true } };
  }
  close() {
    return Promise.resolve();
  }
}

class AudioFalso {
  muted = false;
  volume = 1;
  srcObject = null;
  play() {
    return Promise.resolve();
  }
  pause() {}
}

/** Sala falsa: um outro participante ('p1') já está no canal. */
class SalaFalsa extends EventTarget {
  anuncios = [];
  enviados = [];
  anunciarVoz(canal, extras = {}) {
    this.anuncios.push({ canal, ...extras });
    this.dispatchEvent(new Event('mudou'));
  }
  participantes = [{ peerId: 'p1', autor: 'ANA', camera: false, tela: false, semMic: false, ver: [] }];
  participantesVoz() {
    return this.participantes;
  }
  /** Muda a presença de p1 e avisa (como a sala real ao receber 'voz'/'voz-ver'). */
  mudarP1(campos) {
    Object.assign(this.participantes[0], campos);
    this.dispatchEvent(new Event('mudou'));
  }
  pedidos = [];
  pedirMidia(peerId, canal, tipos) {
    this.pedidos.push({ peerId, canal, tipos });
  }
  esquecidos = [];
  esquecerPedidos(tipo) {
    this.esquecidos.push(tipo);
    for (const p of this.participantes) p.ver = p.ver.filter((t) => t !== tipo);
  }
  autorDe(peerId) {
    return peerId === 'p1' ? 'ANA' : null;
  }
  streams = [];
  sessoes = [];
  modosTela = [];
  enviarMidia(peerId, stream, meta, o = {}) {
    this.enviados.push({ peerId, tipo: meta.tipo });
    if (meta.tipo === 'tela') this.modosTela.push(o.modoTela);
    this.streams.push(stream);
    const sessao = { stop: vi.fn() };
    this.sessoes.push(sessao);
    return sessao;
  }
}

const erro = (name) => Object.assign(new Error(name), { name });

let getUserMedia;
let sala;
let voz;

function armazenamentoFalso() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), mapa: m };
}

beforeEach(() => {
  getUserMedia = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia }, userAgent: 'desktop' });
  vi.stubGlobal('AudioContext', AudioContextFalso);
  vi.stubGlobal('Audio', AudioFalso);
  vi.stubGlobal('localStorage', armazenamentoFalso());
  sala = new SalaFalsa();
  config = configFalsa();
  voz = new Voz(app());
});

/** Filtro RNNoise falso: devolve um stream "filtrado" novo e registra se foi destruído. */
function filtroFalso() {
  const criados = [];
  const criar = vi.fn(async (ctx, entrada) => {
    const f = { entrada, stream: streamFalso(), destruir: vi.fn() };
    criados.push(f);
    return f;
  });
  return { criar, criados };
}

const opcoesAudio = () => getUserMedia.mock.calls.at(-1)[0].audio;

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
    expect(sala.anuncios.at(-1)).toEqual({ canal: 'sala', camera: false, tela: false, semMic: true, mudo: false, surdo: false });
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
    expect(sala.anuncios.at(-1)).toEqual({ canal: 'sala', camera: false, tela: false, semMic: false, mudo: false, surdo: false });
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

describe('Voz: mudo e ensurdecido aparecem para os outros', () => {
  it('mutar e ensurdecer no canal atualizam a presença anunciada', async () => {
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');

    voz.alternarMudo();
    expect(sala.anuncios.at(-1)).toMatchObject({ canal: 'sala', mudo: true, surdo: false });
    voz.alternarSurdo();
    expect(sala.anuncios.at(-1)).toMatchObject({ mudo: true, surdo: true });
    voz.alternarMudo();
    voz.alternarSurdo();
    expect(sala.anuncios.at(-1)).toMatchObject({ mudo: false, surdo: false });
  });

  it('quem entra já mudo é anunciado como mudo; fora de canal nada é anunciado', async () => {
    voz.alternarMudo();
    expect(sala.anuncios).toEqual([]);
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    expect(sala.anuncios.at(-1)).toMatchObject({ canal: 'sala', mudo: true });
  });
});

describe('Voz: indicador de quem está falando', () => {
  /** Analisador falso com volume ajustável (RMS = nivel). */
  const medidor = (nivel = 0) => ({ nivel, getFloatTimeDomainData(buf) { buf.fill(this.nivel); } });

  it('acende para quem passa do limiar e avisa só quando muda', () => {
    const eu = medidor(0.2);
    const ana = medidor(0);
    voz.medidores.set('eu', eu).set('p1', ana);
    const avisos = vi.fn();
    voz.addEventListener('falando', avisos);

    voz.atualizarFala(1000);
    expect([...voz.falando]).toEqual(['eu']);
    voz.atualizarFala(1100); // nada mudou: sem aviso
    expect(avisos).toHaveBeenCalledTimes(1);

    ana.nivel = 0.2;
    voz.atualizarFala(1200);
    expect(voz.falando).toEqual(new Set(['eu', 'p1']));
    expect(avisos).toHaveBeenCalledTimes(2);
  });

  it('segura o anel por um instante entre as sílabas e depois apaga', () => {
    const ana = medidor(0.2);
    voz.medidores.set('p1', ana);
    voz.atualizarFala(1000);
    ana.nivel = 0;
    voz.atualizarFala(1120);
    voz.atualizarFala(1240);
    expect(voz.falando.has('p1')).toBe(true); // pausa curta: continua aceso
    voz.atualizarFala(1450);
    expect(voz.falando.has('p1')).toBe(true); // ainda dentro do meio segundo
    voz.atualizarFala(1500);
    expect(voz.falando.has('p1')).toBe(false);
  });

  it('no automático, meu anel acende com voz baixa (acima de -50 dB); o de quem eu ouço continua em -36 dB', () => {
    voz.medidores.set('eu', medidor(0.005)).set('p1', medidor(0.005)); // ≈ -46 dB
    voz.atualizarFala(1000);
    expect(voz.falando).toEqual(new Set(['eu']));
  });

  it('mede a janela inteira: uma sílaba curta no meio do silêncio também acende', () => {
    // Só um bloco de ~10 ms com som, no fim da janela: a média da janela ficaria abaixo do limiar.
    const silaba = { getFloatTimeDomainData: (b) => { b.fill(0); b.fill(0.03, b.length - 512); } };
    voz.medidores.set('p1', silaba);
    voz.atualizarFala(1000);
    expect(voz.falando.has('p1')).toBe(true);
  });

  it('mudo ou ensurdecido: o próprio microfone não acende, nem pelo som de antes de mutar', () => {
    voz.medidores.set('eu', medidor(0.2));
    voz.atualizarFala(1000);
    expect(voz.falando.has('eu')).toBe(true);
    voz.mudo = true;
    voz.atualizarFala(1050);
    expect(voz.falando.has('eu')).toBe(false);
    voz.mudo = false;
    voz.surdo = true;
    voz.atualizarFala(1100);
    expect(voz.falando.has('eu')).toBe(false);
  });
});

describe('Voz: supressão de ruído (RNNoise)', () => {
  it('ligada e suportada: filtra o microfone e desliga a supressão nativa', async () => {
    const { criar, criados } = filtroFalso();
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => true });
    const bruto = streamFalso();
    getUserMedia.mockResolvedValue(bruto);

    await voz.entrar('g', 'sala');

    expect(voz.supressaoAvancada).toBe(true); // padrão no desktop
    expect(opcoesAudio()).toMatchObject({ noiseSuppression: false, echoCancellation: true });
    expect(criar).toHaveBeenCalledTimes(1);
    expect(criados[0].entrada).toBe(bruto);
    expect(voz.filtroAtivo).toBe(true);
    expect(voz.local.audio).toBe(criados[0].stream); // o que é enviado é o áudio filtrado
    expect(sala.streams).toEqual([criados[0].stream]);
  });

  it('desligada: usa a supressão nativa e não carrega o filtro', async () => {
    config.valores.supressaoAvancada = false;
    const { criar } = filtroFalso();
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => true });
    getUserMedia.mockResolvedValue(streamFalso());

    await voz.entrar('g', 'sala');

    expect(voz.supressaoAvancada).toBe(false);
    expect(opcoesAudio()).toMatchObject({ noiseSuppression: true });
    expect(criar).not.toHaveBeenCalled();
    expect(voz.filtroAtivo).toBe(false);
  });

  it('desligada por padrão no celular', () => {
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia }, userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile' });
    expect(new Voz(app(configFalsa())).supressaoAvancada).toBe(false);
  });

  it('se o filtro falhar, cai para a supressão nativa sem interromper a chamada', async () => {
    const criar = vi.fn(async () => {
      throw new Error('wasm não carregou');
    });
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => true });
    const bruto = streamFalso();
    getUserMedia.mockResolvedValue(bruto);

    await voz.entrar('g', 'sala');

    expect(voz.atual).not.toBeNull();
    expect(voz.filtroAtivo).toBe(false);
    expect(voz.erroFiltro).toBe('wasm não carregou');
    expect(voz.local.audio).toBe(bruto);
    expect(bruto.track.applyConstraints).toHaveBeenCalledWith(expect.objectContaining({ noiseSuppression: true, autoGainControl: true }));
    expect(sala.enviados).toEqual([{ peerId: 'p1', tipo: 'audio' }]);
  });

  it('usa o RNNoise por padrão', async () => {
    const { criar } = filtroFalso();
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => true });
    getUserMedia.mockResolvedValue(streamFalso());

    await voz.entrar('g', 'sala');

    expect(voz.motorRuido).toBe('rnnoise');
    expect(criar.mock.calls[0][2]).toBe('rnnoise');
    expect(voz.motorAtivo).toBe('rnnoise');
    expect(opcoesAudio()).toMatchObject({ autoGainControl: true });
  });

  it('DeepFilterNet escolhido: filtra com ele e desliga também o ganho automático do navegador', async () => {
    config.valores.motorRuido = 'deepfilter';
    const { criar, criados } = filtroFalso();
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => true });
    getUserMedia.mockResolvedValue(streamFalso());

    await voz.entrar('g', 'sala');

    expect(criar).toHaveBeenCalledTimes(1);
    expect(criar.mock.calls[0][2]).toBe('deepfilter');
    expect(voz.motorAtivo).toBe('deepfilter');
    expect(voz.erroFiltro).toBeNull();
    expect(opcoesAudio()).toMatchObject({ noiseSuppression: false, autoGainControl: false, echoCancellation: true });
    expect(voz.local.audio).toBe(criados[0].stream);
  });

  it('se o DeepFilterNet falhar, cai para o RNNoise e religa o ganho do navegador', async () => {
    config.valores.motorRuido = 'deepfilter';
    const { criar: criarOk, criados } = filtroFalso();
    const criar = vi.fn(async (ctx, entrada, motor) => {
      if (motor === 'deepfilter') throw new Error('modelo não baixou');
      return criarOk(ctx, entrada, motor);
    });
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => true });
    const bruto = streamFalso();
    getUserMedia.mockResolvedValue(bruto);

    await voz.entrar('g', 'sala');

    expect(criar.mock.calls.map((c) => c[2])).toEqual(['deepfilter', 'rnnoise']);
    expect(voz.filtroAtivo).toBe(true);
    expect(voz.motorAtivo).toBe('rnnoise');
    expect(voz.erroFiltro).toBe('modelo não baixou');
    expect(voz.local.audio).toBe(criados[0].stream);
    expect(bruto.track.applyConstraints).toHaveBeenCalledWith(expect.objectContaining({ noiseSuppression: false, autoGainControl: true }));
  });

  it('navegador sem suporte ao DeepFilterNet: usa o RNNoise direto e explica o motivo', async () => {
    config.valores.motorRuido = 'deepfilter';
    const { criar } = filtroFalso();
    voz = new Voz(app(), { criarFiltro: criar, suporta: (m) => m === 'rnnoise' });
    getUserMedia.mockResolvedValue(streamFalso());

    await voz.entrar('g', 'sala');

    expect(criar.mock.calls.map((c) => c[2])).toEqual(['rnnoise']);
    expect(opcoesAudio()).toMatchObject({ autoGainControl: true });
    expect(voz.motorAtivo).toBe('rnnoise');
    expect(voz.erroFiltro).toMatch(/DeepFilterNet3 não é suportado/);
  });

  it('trocar o motor durante a chamada refaz o filtro e salva a preferência', async () => {
    const { criar, criados } = filtroFalso();
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => true });
    getUserMedia.mockResolvedValueOnce(streamFalso()).mockResolvedValueOnce(streamFalso());
    await voz.entrar('g', 'sala');

    await voz.definirMotorRuido('deepfilter');

    expect(config.get('motorRuido')).toBe('deepfilter');
    expect(criados[0].destruir).toHaveBeenCalled();
    expect(criar.mock.calls.at(-1)[2]).toBe('deepfilter');
    expect(voz.local.audio).toBe(criados[1].stream);
    expect(sala.streams.at(-1)).toBe(criados[1].stream);
  });

  it('motor desconhecido salvo nas preferências vira RNNoise', () => {
    config.valores.motorRuido = 'krisp';
    expect(new Voz(app()).motorRuido).toBe('rnnoise');
  });

  it('navegador sem AudioWorklet: usa a nativa e explica o motivo', async () => {
    const { criar } = filtroFalso();
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => false });
    getUserMedia.mockResolvedValue(streamFalso());

    await voz.entrar('g', 'sala');

    expect(opcoesAudio()).toMatchObject({ noiseSuppression: true });
    expect(criar).not.toHaveBeenCalled();
    expect(voz.erroFiltro).toMatch(/AudioWorklet/);
  });

  it('trocar durante a chamada refaz o microfone e reenvia o áudio, e salva a preferência', async () => {
    const { criar, criados } = filtroFalso();
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => true });
    const bruto1 = streamFalso();
    const bruto2 = streamFalso();
    getUserMedia.mockResolvedValueOnce(bruto1).mockResolvedValueOnce(bruto2);
    await voz.entrar('g', 'sala');

    await voz.alternarSupressao(); // desliga

    expect(voz.supressaoAvancada).toBe(false);
    expect(config.get('supressaoAvancada')).toBe(false);
    expect(opcoesAudio()).toMatchObject({ noiseSuppression: true });
    expect(criados[0].destruir).toHaveBeenCalled(); // filtro antigo desmontado
    expect(bruto1.track.stop).toHaveBeenCalled(); // microfone antigo liberado
    expect(sala.sessoes[0].stop).toHaveBeenCalled(); // envio antigo encerrado
    expect(voz.local.audio).toBe(bruto2);
    expect(sala.streams.at(-1)).toBe(bruto2); // áudio novo enviado
    expect(sala.enviados).toEqual([{ peerId: 'p1', tipo: 'audio' }, { peerId: 'p1', tipo: 'audio' }]);
  });

  it('se trocar falhar, mantém o microfone que funcionava e a preferência anterior', async () => {
    const { criar, criados } = filtroFalso();
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => true });
    getUserMedia.mockResolvedValueOnce(streamFalso()).mockRejectedValueOnce(erro('NotReadableError'));
    await voz.entrar('g', 'sala');

    await expect(voz.alternarSupressao()).rejects.toMatchObject({ name: 'NotReadableError' });

    expect(voz.supressaoAvancada).toBe(true);
    expect(voz.local.audio).toBe(criados[0].stream);
    expect(sala.streams.at(-1)).toBe(criados[0].stream); // áudio antigo reenviado
  });

  it('fora de chamada, trocar só salva a preferência', async () => {
    await voz.alternarSupressao();
    expect(config.get('supressaoAvancada')).toBe(false);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('sair desmonta o filtro e libera o microfone', async () => {
    const { criar, criados } = filtroFalso();
    voz = new Voz(app(), { criarFiltro: criar, suporta: () => true });
    const bruto = streamFalso();
    getUserMedia.mockResolvedValue(bruto);
    await voz.entrar('g', 'sala');

    await voz.sair();

    expect(criados[0].destruir).toHaveBeenCalled();
    expect(bruto.track.stop).toHaveBeenCalled();
    expect(voz.microfone).toBeNull();
  });
});

describe('Voz: dispositivos', () => {
  it('usa o microfone escolhido e troca durante a chamada, reenviando o áudio', async () => {
    config.valores.supressaoAvancada = false;
    config.valores.microfoneId = 'mic-A';
    getUserMedia.mockResolvedValueOnce(streamFalso()).mockResolvedValueOnce(streamFalso());
    await voz.entrar('g', 'sala');
    expect(opcoesAudio().deviceId).toEqual({ ideal: 'mic-A' });

    await voz.definirMicrofone('mic-B');

    expect(config.get('microfoneId')).toBe('mic-B');
    expect(opcoesAudio().deviceId).toEqual({ ideal: 'mic-B' });
    expect(sala.sessoes[0].stop).toHaveBeenCalled();
    expect(sala.enviados).toHaveLength(2);
  });

  it('"padrão do sistema" não restringe o dispositivo', async () => {
    config.valores.supressaoAvancada = false;
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    expect(opcoesAudio().deviceId).toBeUndefined();
  });
});

describe('Voz: volume por pessoa e silenciar para mim', () => {
  async function comAna() {
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    voz.receberMidia({ peerId: 'p1', stream: streamFalso(), meta: { canal: 'sala', tipo: 'audio' } });
    return voz.recebidos.get('p1|audio');
  }

  it('até 100% usa o volume do elemento; acima disso passa por um ganho, e volta ao normal', async () => {
    const r = await comAna();
    expect(r.autor).toBe('ANA');
    await voz.definirVolume('ANA', 0.5);
    expect(r.audio.volume).toBe(0.5);
    expect(config.get('volumes')).toEqual({ ANA: 0.5 });

    await voz.definirVolume('ANA', 1.8);
    expect(r.reforco.ganho.gain.value).toBe(1.8);
    expect(r.audio.srcObject).toEqual({ destino: true });
    expect(r.audio.volume).toBe(1);

    await voz.definirVolume('ANA', 1);
    expect(r.reforco).toBeNull();
    expect(r.audio.srcObject).toBe(r.stream);
    expect(config.get('volumes')).toEqual({}); // 100% não fica salvo
  });

  it('volume salvo vale para quem chega depois; limites 0 e 200%', async () => {
    await voz.definirVolume('ANA', 9);
    expect(voz.volumeDe('ANA')).toBe(2);
    await voz.definirVolume('ANA', 0.3);
    const r = await comAna();
    expect(r.audio.volume).toBe(0.3);
  });

  it('silenciar para mim cala o microfone dela (não a tela) e apaga o anel', async () => {
    const r = await comAna();
    sala.mudarP1({ tela: true });
    voz.assistir('p1', 'tela');
    voz.receberMidia({ peerId: 'p1', stream: streamFalso(), meta: { canal: 'sala', tipo: 'tela' } });
    await voz.alternarMutadoPorMim('ANA');
    expect(r.audio.muted).toBe(true);
    expect(voz.recebidos.get('p1|tela').audio.muted).toBe(false);

    voz.medidores.set('p1', { getFloatTimeDomainData: (b) => b.fill(0.2) });
    voz.atualizarFala(1000);
    expect(voz.falando.has('p1')).toBe(false);

    await voz.alternarMutadoPorMim('ANA');
    expect(r.audio.muted).toBe(false);
  });

  it('ensurdecer cala todos; voltar a ouvir mantém quem eu silenciei', async () => {
    const r = await comAna();
    await voz.alternarMutadoPorMim('ANA');
    voz.alternarSurdo();
    voz.alternarSurdo();
    expect(r.audio.muted).toBe(true);
  });
});

describe('Voz: apertar para falar e sensibilidade', () => {
  const medidor = (nivel = 0) => ({ nivel, getFloatTimeDomainData(buf) { buf.fill(this.nivel); } });
  const enviando = () => sala.streams.at(-1).track.enabled;

  it('apertar para falar: só transmite com a tecla apertada, e um instante depois de soltar', async () => {
    vi.useFakeTimers();
    try {
      config.valores.modoMic = 'ptt';
      getUserMedia.mockResolvedValue(streamFalso());
      await voz.entrar('g', 'sala');
      expect(enviando()).toBe(false);
      voz.apertarPtt(true);
      expect(enviando()).toBe(true);
      voz.apertarPtt(false);
      expect(enviando()).toBe(true); // ainda não: não corta a última sílaba
      vi.advanceTimersByTime(250);
      expect(enviando()).toBe(false);
      voz.apertarPtt(true);
      voz.alternarMudo(); // mudo vence a tecla
      expect(enviando()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('no apertar para falar, meu anel só acende com a tecla apertada', async () => {
    config.valores.modoMic = 'ptt';
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    voz.medidores.set('eu', medidor(0.2));
    voz.atualizarFala(1000);
    expect(voz.falando.has('eu')).toBe(false);
    voz.apertarPtt(true);
    voz.atualizarFala(1060);
    expect(voz.falando.has('eu')).toBe(true);
  });

  it('sensibilidade manual: transmite só acima do limiar (e segura um instante); automática transmite sempre', async () => {
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    expect(enviando()).toBe(true); // automática
    await voz.definirLimiar(-30); // ≈ 0.0316 RMS
    expect(config.get('limiarMic')).toBe(-30);
    expect(enviando()).toBe(false);

    const eu = medidor(0.02); // abaixo de -30 dB
    voz.medidores.set('eu', eu);
    voz.atualizarFala(1000);
    expect(enviando()).toBe(false);
    eu.nivel = 0.1;
    voz.atualizarFala(1060);
    expect(enviando()).toBe(true);
    eu.nivel = 0;
    voz.atualizarFala(1200);
    expect(enviando()).toBe(true);
    voz.atualizarFala(1600);
    expect(enviando()).toBe(false);

    await voz.definirLimiar(null);
    expect(enviando()).toBe(true);
  });
});

describe('Voz: silenciado por um admin', () => {
  it('não transmite nem consegue se desmutar; quando liberam, volta como estava', async () => {
    let silenciado = true;
    voz = new Voz({ ...app(), eu: 'EU', silenciadoNaVoz: (g, pub) => pub === 'EU' && silenciado });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    expect(voz.silenciado).toBe(true);
    expect(sala.streams.at(-1).track.enabled).toBe(false);
    voz.alternarMudo(); // mutar pode
    expect(voz.mudo).toBe(true);
    voz.alternarMudo(); // desmutar não
    expect(voz.mudo).toBe(true);

    silenciado = false;
    voz.atualizar();
    voz.alternarMudo();
    expect(voz.mudo).toBe(false);
    expect(sala.streams.at(-1).track.enabled).toBe(true);
  });

  it('o áudio de quem foi silenciado não toca aqui', async () => {
    voz = new Voz({ ...app(), eu: 'EU', silenciadoNaVoz: (g, pub) => pub === 'ANA' });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    voz.receberMidia({ peerId: 'p1', stream: streamFalso(), meta: { canal: 'sala', tipo: 'audio' } });
    expect(voz.recebidos.get('p1|audio').audio.muted).toBe(true);
  });
});

describe('Voz: tela sob demanda', () => {
  const tiposEnviados = () => sala.enviados.map((e) => e.tipo);
  const envioDe = (tipo) => sala.sessoes[sala.enviados.findIndex((e) => e.tipo === tipo)];

  async function compartilhando() {
    getUserMedia.mockResolvedValue(streamFalso());
    navigator.mediaDevices.getDisplayMedia = vi.fn(async () => streamFalso());
    await voz.entrar('g', 'sala');
    await voz.alternarCamera();
    await voz.alternarTela();
  }

  it('microfone e câmera vão para todos; a tela só para quem pediu, e para quando deixa de pedir', async () => {
    await compartilhando();
    expect(tiposEnviados()).toEqual(['audio', 'camera']);

    sala.mudarP1({ ver: ['tela'] });
    expect(tiposEnviados()).toEqual(['audio', 'camera', 'tela']);
    sala.mudarP1({ ver: ['tela'] }); // pedido repetido: não envia de novo
    expect(tiposEnviados()).toHaveLength(3);

    sala.mudarP1({ ver: [] });
    expect(envioDe('tela').stop).toHaveBeenCalled();
    expect(envioDe('camera').stop).not.toHaveBeenCalled();
  });

  it('parar de compartilhar esquece os pedidos: compartilhar de novo não envia a ninguém', async () => {
    await compartilhando();
    sala.mudarP1({ ver: ['tela'] });
    await voz.alternarTela(); // para
    expect(sala.esquecidos).toEqual(['tela']);
    await voz.alternarTela(); // compartilha de novo
    expect(tiposEnviados().filter((t) => t === 'tela')).toHaveLength(1);
  });

  it('sair do canal também esquece os pedidos', async () => {
    await compartilhando();
    await voz.sair();
    expect(sala.esquecidos).toEqual(['tela']);
  });

  it('assistir pede a tela; só a recebo depois de pedir; parar some na hora e avisa', async () => {
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    sala.mudarP1({ tela: true });

    voz.receberMidia({ peerId: 'p1', stream: streamFalso(), meta: { canal: 'sala', tipo: 'tela' } });
    expect(voz.recebidos.has('p1|tela')).toBe(false); // não pedi: ignorada

    voz.assistir('p1');
    expect(voz.assistindoA('p1')).toBe(true);
    expect(sala.pedidos).toEqual([{ peerId: 'p1', canal: 'sala', tipos: ['tela'] }]);
    voz.receberMidia({ peerId: 'p1', stream: streamFalso(), meta: { canal: 'sala', tipo: 'tela' } });
    expect(voz.recebidos.has('p1|tela')).toBe(true);

    voz.pararDeAssistir('p1');
    expect(voz.recebidos.has('p1|tela')).toBe(false);
    expect(sala.pedidos.at(-1)).toEqual({ peerId: 'p1', canal: 'sala', tipos: [] });
  });

  it('câmera continua chegando sem pedir', async () => {
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    voz.receberMidia({ peerId: 'p1', stream: streamFalso(), meta: { canal: 'sala', tipo: 'camera' } });
    expect(voz.recebidos.has('p1|camera')).toBe(true);
    voz.assistir('p1', 'camera'); // não é sob demanda: nada a pedir
    expect(sala.pedidos).toEqual([]);
  });

  it('quem parou de compartilhar sai do "assistindo" (compartilhar de novo pede um novo clique)', async () => {
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    sala.mudarP1({ tela: true });
    voz.assistir('p1');
    voz.receberMidia({ peerId: 'p1', stream: streamFalso(), meta: { canal: 'sala', tipo: 'tela' } });

    sala.mudarP1({ tela: false });
    expect(voz.assistindoA('p1')).toBe(false);
    expect(voz.recebidos.has('p1|tela')).toBe(false);
    expect(sala.pedidos.at(-1)).toEqual({ peerId: 'p1', canal: 'sala', tipos: [] });
  });

  it('sair do canal limpa o que eu assistia', async () => {
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    sala.mudarP1({ tela: true });
    voz.assistir('p1');
    await voz.sair();
    expect(voz.assistindo.size).toBe(0);
  });
});

/** Cadeia de efeito falsa: registra o efeito, as trocas e se foi destruída. */
function efeitoFalso({ falhar } = {}) {
  const criadas = [];
  const criar = vi.fn(async (ctx, entrada, efeito) => {
    if (falhar) throw new Error(falhar);
    const c = { entrada, efeito, stream: streamFalso(), destruir: vi.fn() };
    c.trocar = vi.fn(async (id) => {
      c.efeito = id;
    });
    criadas.push(c);
    return c;
  });
  return { criar, criadas };
}

describe('Voz: efeito de voz', () => {
  it('sem efeito (padrão): a cadeia nem é montada', async () => {
    const { criar } = efeitoFalso();
    voz = new Voz(app(), { criarFiltro: filtroFalso().criar, suporta: () => true, criarEfeito: criar });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');

    expect(voz.efeitoVoz).toBe('nenhum');
    expect(criar).not.toHaveBeenCalled();
    expect(voz.efeitoAtivo).toBe('nenhum');
  });

  it('efeito salvo: aplicado depois da supressão, e o medidor lê o áudio antes do efeito', async () => {
    config.valores.efeitoVoz = 'robo';
    const filtro = filtroFalso();
    const { criar, criadas } = efeitoFalso();
    voz = new Voz(app(), { criarFiltro: filtro.criar, suporta: () => true, criarEfeito: criar });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');

    expect(criar).toHaveBeenCalledWith(voz.ctx, filtro.criados[0].stream, 'robo', { ganho: 1 });
    expect(voz.local.audio).toBe(criadas[0].stream); // enviado: com efeito
    expect(sala.streams).toEqual([criadas[0].stream]);
    expect(voz.microfone.medido).toBe(filtro.criados[0].stream); // medido: só filtrado
    expect(voz.efeitoAtivo).toBe('robo');

    await voz.sair();
    expect(criadas[0].destruir).toHaveBeenCalled();
  });

  it('se o efeito falhar ao entrar, a chamada segue com a voz normal', async () => {
    config.valores.efeitoVoz = 'esquilo';
    const { criar } = efeitoFalso({ falhar: 'sem AudioWorklet' });
    voz = new Voz(app(), { criarFiltro: filtroFalso().criar, suporta: () => true, criarEfeito: criar });
    const bruto = streamFalso();
    getUserMedia.mockResolvedValue(bruto);
    config.valores.supressaoAvancada = false;
    await voz.entrar('g', 'sala');

    expect(voz.atual).not.toBeNull();
    expect(voz.erroEfeito).toBe('sem AudioWorklet');
    expect(voz.efeitoAtivo).toBe('nenhum');
    expect(voz.local.audio).toBe(bruto);
    expect(sala.enviados).toEqual([{ peerId: 'p1', tipo: 'audio' }]);
  });

  it('ligar na chamada monta a cadeia e reenvia o áudio; as trocas seguintes não reenviam', async () => {
    const { criar, criadas } = efeitoFalso();
    voz = new Voz(app(), { criarFiltro: filtroFalso().criar, suporta: () => true, criarEfeito: criar });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    expect(sala.enviados).toHaveLength(1);

    await voz.definirEfeito('eco');
    expect(config.get('efeitoVoz')).toBe('eco');
    expect(sala.sessoes[0].stop).toHaveBeenCalled();
    expect(sala.enviados).toHaveLength(2);
    expect(sala.streams.at(-1)).toBe(criadas[0].stream);
    expect(getUserMedia).toHaveBeenCalledTimes(1); // não pede o microfone de novo

    await voz.definirEfeito('caverna');
    await voz.definirEfeito('nenhum');
    expect(criadas[0].trocar.mock.calls.map((c) => c[0])).toEqual(['caverna', 'nenhum']);
    expect(criar).toHaveBeenCalledTimes(1);
    expect(sala.enviados).toHaveLength(2);
    expect(voz.efeitoAtivo).toBe('nenhum');
  });

  it('fora da chamada só salva a escolha (fica para as próximas chamadas)', async () => {
    const { criar } = efeitoFalso();
    voz = new Voz(app(), { criarEfeito: criar });
    await voz.definirEfeito('radio');
    expect(config.get('efeitoVoz')).toBe('radio');
    expect(criar).not.toHaveBeenCalled();
  });

  it('se o efeito não puder rodar, volta ao anterior e avisa', async () => {
    const { criar } = efeitoFalso({ falhar: 'sem AudioWorklet' });
    voz = new Voz(app(), { criarFiltro: filtroFalso().criar, suporta: () => true, criarEfeito: criar });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');

    await expect(voz.definirEfeito('grave')).rejects.toThrow('sem AudioWorklet');
    expect(config.get('efeitoVoz')).toBe('nenhum');
    expect(sala.enviados).toHaveLength(1); // o envio antigo continua
  });

  it('efeito desconhecido vale como nenhum', () => {
    config.valores.efeitoVoz = 'autotune';
    expect(new Voz(app()).efeitoVoz).toBe('nenhum');
  });

  it('mudo também cala o áudio de antes do efeito (o medidor)', async () => {
    config.valores.efeitoVoz = 'robo';
    const filtro = filtroFalso();
    voz = new Voz(app(), { criarFiltro: filtro.criar, suporta: () => true, criarEfeito: efeitoFalso().criar });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');

    voz.alternarMudo();
    expect(voz.local.audio.track.enabled).toBe(false);
    expect(filtro.criados[0].stream.track.enabled).toBe(false);
    voz.alternarMudo();
    expect(filtro.criados[0].stream.track.enabled).toBe(true);
  });

  it('"ouvir minha voz" fora da chamada abre um microfone só para a prévia, e entrar na chamada a encerra', async () => {
    config.valores.efeitoVoz = 'robo';
    const { criar, criadas } = efeitoFalso();
    voz = new Voz(app(), { criarFiltro: filtroFalso().criar, suporta: () => true, criarEfeito: criar });
    const previa = streamFalso();
    getUserMedia.mockResolvedValueOnce(previa).mockResolvedValue(streamFalso());

    await voz.alternarOuvirMinhaVoz();
    expect(voz.ouvindoMinhaVoz).toBe(true);
    expect(criar).toHaveBeenLastCalledWith(expect.anything(), previa, 'robo', { ganho: 1 });

    await voz.definirEfeito('eco'); // a prévia acompanha a troca
    expect(criadas[0].trocar).toHaveBeenCalledWith('eco');

    await voz.entrar('g', 'sala');
    expect(voz.ouvindoMinhaVoz).toBe(false);
    expect(criadas[0].destruir).toHaveBeenCalled();
    expect(previa.track.stop).toHaveBeenCalled();
  });

  it('"ouvir minha voz" na chamada usa o microfone dela e acaba ao sair', async () => {
    voz = new Voz(app(), { criarFiltro: filtroFalso().criar, suporta: () => true, criarEfeito: efeitoFalso().criar });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');

    await voz.alternarOuvirMinhaVoz();
    expect(voz.ouvindoMinhaVoz).toBe(true);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await voz.sair();
    expect(voz.ouvindoMinhaVoz).toBe(false);
  });
});

describe('Voz: volume do microfone', () => {
  it('volume salvo diferente de 100%: monta a cadeia mesmo sem efeito', async () => {
    config.valores.ganhoMic = 2;
    const { criar, criadas } = efeitoFalso();
    voz = new Voz(app(), { criarFiltro: filtroFalso().criar, suporta: () => true, criarEfeito: criar });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    expect(criar).toHaveBeenCalledWith(voz.ctx, expect.anything(), 'nenhum', { ganho: 2 });
    expect(voz.local.audio).toBe(criadas[0].stream);
  });

  it('mudar o volume na chamada: monta a cadeia na primeira vez, depois só ajusta o ganho', async () => {
    const { criar, criadas } = efeitoFalso();
    voz = new Voz(app(), { criarFiltro: filtroFalso().criar, suporta: () => true, criarEfeito: criar });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    expect(criar).not.toHaveBeenCalled();

    await voz.definirGanhoMic(1.5);
    expect(config.get('ganhoMic')).toBe(1.5);
    expect(criar).toHaveBeenCalledWith(voz.ctx, expect.anything(), 'nenhum', { ganho: 1.5 });
    expect(voz.local.audio).toBe(criadas[0].stream);

    criadas[0].definirGanho = vi.fn();
    await voz.definirGanhoMic(9); // limitado ao máximo
    expect(criar).toHaveBeenCalledTimes(1);
    expect(criadas[0].definirGanho).toHaveBeenCalledWith(4);
    expect(getUserMedia).toHaveBeenCalledTimes(1); // sem pedir o microfone de novo
  });
});

describe('Voz: efeitos sonoros', () => {
  const SOM = { hash: 'h'.repeat(43), nome: 'Buzina', mime: 'audio/ogg', tamanho: 10, duracao: 1500 };
  const outro = (n) => ({ ...SOM, hash: String(n).repeat(43).slice(0, 43) });
  let obterArquivo;
  let agora;

  async function naChamada(extraConfig = {}) {
    Object.assign(config.valores, extraConfig);
    obterArquivo = vi.fn(async () => new Blob(['x']));
    voz = new Voz({ ...app(), eu: 'EU', obterArquivo });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
    agora = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => agora);
  }
  afterEach(() => vi.restoreAllMocks());

  it('toca o som de outra pessoa, normalizado e cortado em 5 s', async () => {
    await naChamada();
    expect(await voz.tocarSom(SOM, { autor: 'ANA' })).toBe(true);
    const [fonte] = voz.sonsTocando;
    expect(fonte.start).toHaveBeenCalledWith(0, 0, 5);
    expect(obterArquivo).toHaveBeenCalledWith('g', expect.objectContaining({ hash: SOM.hash }));
    const normalizar = fonte.connect.mock.calls[0][0];
    expect(normalizar.gain.value).toBeCloseTo(0.1 / 0.05); // RMS 0,05 -> alvo 0,1
  });

  it('de cada pessoa, no máximo um som a cada 1,5 s', async () => {
    await naChamada();
    expect(await voz.tocarSom(SOM, { autor: 'ANA' })).toBe(true);
    agora += 500;
    expect(await voz.tocarSom(SOM, { autor: 'ANA' })).toBe(false);
    expect(await voz.tocarSom(SOM, { autor: 'BIA' })).toBe(true); // outra pessoa
    agora += 1500;
    expect(await voz.tocarSom(SOM, { autor: 'ANA' })).toBe(true);
    expect(obterArquivo).toHaveBeenCalledTimes(1); // decodificado uma vez só
  });

  it('não toca: silenciada por mim, efeitos silenciados por mim, sons dos outros desligados, ensurdecido', async () => {
    await naChamada({ mutadosPorMim: ['ANA'], sonsMutadosPorMim: ['BIA'] });
    expect(await voz.tocarSom(SOM, { autor: 'ANA' })).toBe(false);
    expect(await voz.tocarSom(SOM, { autor: 'BIA' })).toBe(false);
    expect(await voz.tocarSom(SOM, { autor: 'CAIO' })).toBe(true);

    await voz.definirSonsDosOutros(false);
    agora += 5000;
    expect(await voz.tocarSom(SOM, { autor: 'CAIO' })).toBe(false);
    await voz.definirSonsDosOutros(true);
    voz.alternarSurdo();
    expect(await voz.tocarSom(SOM, { autor: 'CAIO' })).toBe(false);
  });

  it('silenciar efeitos de uma pessoa fica nas configurações e volta atrás', async () => {
    await naChamada();
    await voz.alternarSonsMutadosPorMim('ANA');
    expect(voz.sonsMutadosPorMim('ANA')).toBe(true);
    expect(config.get('sonsMutadosPorMim')).toEqual(['ANA']);
    await voz.alternarSonsMutadosPorMim('ANA');
    expect(voz.sonsMutadosPorMim('ANA')).toBe(false);
  });

  it(`no máximo ${3} sons ao mesmo tempo`, async () => {
    await naChamada();
    for (const [i, autor] of ['A', 'B', 'C', 'D'].entries()) await voz.tocarSom(outro(i), { autor });
    expect(voz.sonsTocando.size).toBe(3);
  });

  it('o meu: espera 2 s entre um e outro; ensurdecido não ouço, mas os outros sim', async () => {
    await naChamada();
    expect(await voz.tocarSom(SOM, { autor: 'EU', local: true })).toBe(true);
    agora += 1000;
    expect(voz.podeTocarSom()).toBe(false);
    expect(await voz.tocarSom(SOM, { autor: 'EU', local: true })).toBe(false);
    agora += 1000;
    voz.alternarSurdo();
    expect(await voz.tocarSom(SOM, { autor: 'EU', local: true })).toBe(true);
    expect(voz.sonsTocando.size).toBe(1);
  });

  it('som de outra pessoa que demora para ficar pronto não toca fora de hora', async () => {
    await naChamada();
    obterArquivo.mockImplementation(async () => {
      agora += 3000; // baixando...
      return new Blob(['x']);
    });
    expect(await voz.tocarSom(SOM, { autor: 'ANA' })).toBe(false);
  });

  it('volume dos sons vai para a saída comum; sair da chamada para tudo', async () => {
    await naChamada();
    await voz.tocarSom(SOM, { autor: 'ANA' });
    await voz.definirVolumeSons(0.4);
    expect(voz.saidaSons.ganho.gain.value).toBe(0.4);
    expect(config.get('volumeSons')).toBe(0.4);
    const [fonte] = voz.sonsTocando;
    await voz.sair();
    expect(fonte.stop).toHaveBeenCalled();
    expect(voz.saidaSons).toBeNull();
  });
});

describe('Voz: quem está tocando um efeito sonoro (anel laranja)', () => {
  const SOM = { hash: 'h'.repeat(43), nome: 'Buzina', emoji: '📯', mime: 'audio/ogg', tamanho: 10, duracao: 1500 };

  async function naChamada() {
    voz = new Voz({ ...app(), eu: 'EU', obterArquivo: vi.fn(async () => new Blob(['x'])) });
    getUserMedia.mockResolvedValue(streamFalso());
    await voz.entrar('g', 'sala');
  }

  it('marca quem tocou (peerId, ou "eu" para o meu) enquanto o som toca', async () => {
    await naChamada();
    await voz.tocarSom(SOM, { autor: 'ANA', peerId: 'p1' });
    await voz.tocarSom({ ...SOM, emoji: null }, { autor: 'EU', local: true });
    expect(voz.somDe('p1')).toEqual({ emoji: '📯', id: expect.any(Number) });
    expect(voz.somDe('eu')).toEqual({ emoji: null, id: expect.any(Number) });
    expect(voz.somDe('p2')).toBeNull();

    const [fonteAna] = voz.sonsTocando;
    fonteAna.onended();
    expect(voz.somDe('p1')).toBeNull();
    expect(voz.somDe('eu')).not.toBeNull();
    await voz.sair();
    expect(voz.somDe('eu')).toBeNull();
  });

  it('som que não toca aqui não acende o anel', async () => {
    await naChamada();
    await voz.alternarSonsMutadosPorMim('ANA');
    await voz.tocarSom(SOM, { autor: 'ANA', peerId: 'p1' });
    expect(voz.somDe('p1')).toBeNull();
  });

  it('um som novo da mesma pessoa troca o balão (id novo) e o fim do antigo não apaga o novo', async () => {
    await naChamada();
    const agora = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await voz.tocarSom(SOM, { autor: 'ANA', peerId: 'p1' });
    const primeiro = voz.somDe('p1').id;
    agora.mockReturnValue(1_002_000);
    await voz.tocarSom(SOM, { autor: 'ANA', peerId: 'p1' });
    expect(voz.somDe('p1').id).not.toBe(primeiro);
    const [antiga] = voz.sonsTocando;
    antiga.onended();
    expect(voz.somDe('p1')).not.toBeNull();
    agora.mockRestore();
  });
});

describe('Voz: avisos de entrada e saída', () => {
  let aviso;
  /** Avisos que de fato tocaram ('entrou' | 'saiu'), em ordem. */
  const tocados = () => aviso.mock.calls.filter((_, i) => aviso.mock.results[i].value).map((c) => c[0]);
  const mudarSala = (participantes) => {
    sala.participantes = participantes;
    sala.dispatchEvent(new Event('mudou'));
  };
  const ana = (peerId = 'p1') => ({ peerId, autor: 'ANA', camera: false, tela: false, semMic: false, ver: [] });
  const bia = { peerId: 'p2', autor: 'BIA', camera: false, tela: false, semMic: false, ver: [] };

  beforeEach(() => {
    vi.useFakeTimers();
    aviso = vi.spyOn(voz, 'tocarAviso');
    getUserMedia.mockResolvedValue(streamFalso());
  });
  afterEach(() => vi.useRealTimers());

  it('ao entrar, toca o aviso de entrada; quem já estava não gera aviso', async () => {
    await voz.entrar('g', 'sala');
    expect(tocados()).toEqual(['entrou']);
  });

  it('alguém entra: toca na hora; alguém sai: toca depois da tolerância', async () => {
    await voz.entrar('g', 'sala');
    vi.advanceTimersByTime(1000);
    mudarSala([ana(), bia]);
    expect(tocados()).toEqual(['entrou', 'entrou']);
    mudarSala([ana()]);
    vi.advanceTimersByTime(2900);
    expect(tocados()).toEqual(['entrou', 'entrou']);
    vi.advanceTimersByTime(200);
    expect(tocados()).toEqual(['entrou', 'entrou', 'saiu']);
  });

  it('reconexão rápida (mesmo com outro peerId) não gera aviso', async () => {
    await voz.entrar('g', 'sala');
    vi.advanceTimersByTime(1000);
    mudarSala([]);
    vi.advanceTimersByTime(1500);
    mudarSala([ana('p1-novo')]);
    vi.advanceTimersByTime(5000);
    expect(tocados()).toEqual(['entrou']);
  });

  it('a mesma pessoa em dois aparelhos conta uma vez só', async () => {
    await voz.entrar('g', 'sala');
    vi.advanceTimersByTime(1000);
    mudarSala([ana(), ana('p1-celular')]);
    mudarSala([ana()]);
    vi.advanceTimersByTime(5000);
    expect(tocados()).toEqual(['entrou']);
  });

  it('desligado nas configurações ou ensurdecido, não toca', async () => {
    config.valores.avisosVoz = false;
    await voz.entrar('g', 'sala');
    vi.advanceTimersByTime(1000);
    mudarSala([ana(), bia]);
    expect(tocados()).toEqual([]);

    config.valores.avisosVoz = true;
    voz.alternarSurdo();
    vi.advanceTimersByTime(1000);
    mudarSala([ana()]);
    vi.advanceTimersByTime(5000);
    expect(tocados()).toEqual([]);
  });

  it('trocar de canal não toca o aviso de saída; sair toca', async () => {
    const saida = vi.spyOn(voz, 'avisarMinhaSaida');
    await voz.entrar('g', 'sala');
    await voz.entrar('g', 'outra');
    expect(saida).not.toHaveBeenCalled();
    await voz.sair();
    expect(saida).toHaveBeenCalledTimes(1);
  });
});

describe('Voz: leitura do nome de quem entra e sai', () => {
  let leitor;
  const membros = new Map([['ANA', { nome: 'Ana' }], ['BIA', { nome: 'Bia' }], ['CAIO', { nome: 'Caio 🎮' }], ['DAVI', { nome: 'Davi' }]]);
  const pessoa = (autor, peerId = autor) => ({ peerId, autor, camera: false, tela: false, semMic: false, ver: [] });
  const mudarSala = (autores) => {
    sala.participantes = autores.map((a) => pessoa(a));
    sala.dispatchEvent(new Event('mudou'));
  };
  const falas = () => leitor.falar.mock.calls.map((c) => c[0]);
  const entradas = () => falas().filter((f) => f.includes('entrar'));

  beforeEach(async () => {
    vi.useFakeTimers();
    getUserMedia.mockResolvedValue(streamFalso());
    leitor = { preparar: vi.fn(), falar: vi.fn(() => true), calar: vi.fn() };
    sala.participantes = []; // começa vazia: todos dos testes entram depois de mim
    voz = new Voz({ ...app(), eu: 'EU', grupos: new Map([['g', { estado: { membros } }]]) }, { leitor });
    await voz.entrar('g', 'sala');
  });
  afterEach(() => vi.useRealTimers());

  it('quem já estava não é lido; quem entra é lido 2 s depois, com o apelido do grupo', () => {
    expect(leitor.preparar).toHaveBeenCalled();
    mudarSala(['ANA']);
    vi.advanceTimersByTime(1900);
    expect(falas()).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(falas()).toEqual(['Ana acabou de entrar na chamada.']);
  });

  it('quem entra na janela vai na mesma frase; a janela não recomeça', () => {
    mudarSala(['ANA']);
    vi.advanceTimersByTime(1500);
    mudarSala(['ANA', 'BIA']);
    vi.advanceTimersByTime(500);
    expect(falas()).toEqual(['Ana e Bia acabaram de entrar na chamada.']);
    mudarSala(['ANA', 'BIA', 'CAIO']);
    vi.advanceTimersByTime(2000);
    expect(falas()).toEqual(['Ana e Bia acabaram de entrar na chamada.', 'Caio acabou de entrar na chamada.']);
  });

  it('quem sai dentro da janela não é lido; nome desconhecido vira "Alguém"', () => {
    mudarSala(['ANA', 'XYZ']);
    mudarSala(['XYZ']);
    vi.advanceTimersByTime(2000);
    expect(falas()).toEqual(['Alguém acabou de entrar na chamada.']);
  });

  it('a mesma pessoa entrando e saindo só é lida de novo depois de 30 s', () => {
    mudarSala(['ANA']);
    vi.advanceTimersByTime(2000);
    mudarSala([]);
    vi.advanceTimersByTime(5000); // passou da tolerância: saiu de verdade
    mudarSala(['ANA']);
    vi.advanceTimersByTime(2000);
    expect(entradas()).toHaveLength(1);
    mudarSala([]);
    vi.advanceTimersByTime(30000);
    mudarSala(['ANA']);
    vi.advanceTimersByTime(2000);
    expect(entradas()).toHaveLength(2);
  });

  it('quem sai é lido depois da tolerância de saída mais a janela', () => {
    mudarSala(['ANA', 'BIA']);
    vi.advanceTimersByTime(2000);
    mudarSala(['ANA']);
    vi.advanceTimersByTime(3000 + 1900);
    expect(falas()).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(falas().at(-1)).toBe('Bia saiu da chamada.');
  });

  it('saídas juntas vão na mesma frase; entrada e saída na mesma janela, numa fala só', () => {
    mudarSala(['ANA', 'BIA']);
    vi.advanceTimersByTime(2000);
    mudarSala([]);
    vi.advanceTimersByTime(3000 + 2000);
    expect(falas().at(-1)).toBe('Ana e Bia saíram da chamada.');

    mudarSala(['CAIO']);
    vi.advanceTimersByTime(2000);
    expect(falas().at(-1)).toBe('Caio acabou de entrar na chamada.');
    mudarSala([]);
    vi.advanceTimersByTime(3000); // Caio saiu de verdade: a janela abre com a saída dele
    mudarSala(['DAVI']); // e o Davi entra dentro dela
    vi.advanceTimersByTime(2000);
    expect(falas().at(-1)).toBe('Davi acabou de entrar na chamada. Caio saiu da chamada.');
  });

  it('reconexão rápida não é lida como saída', () => {
    mudarSala(['ANA']);
    vi.advanceTimersByTime(2000);
    mudarSala([]);
    vi.advanceTimersByTime(1500);
    mudarSala(['ANA']);
    vi.advanceTimersByTime(10000);
    expect(falas()).toEqual(['Ana acabou de entrar na chamada.']);
  });

  it('desligado nas configurações, não lê; os sons de aviso continuam', async () => {
    const aviso = vi.spyOn(voz, 'tocarAviso');
    await voz.definirLerNomesVoz(false);
    mudarSala(['ANA']);
    vi.advanceTimersByTime(2000);
    expect(falas()).toEqual([]);
    expect(aviso).toHaveBeenCalledWith('entrou');
  });

  it('ensurdecer ou sair da chamada cancela a leitura pendente e cala a voz', async () => {
    mudarSala(['ANA']);
    voz.alternarSurdo();
    vi.advanceTimersByTime(2000);
    expect(falas()).toEqual([]);
    expect(leitor.calar).toHaveBeenCalledTimes(1);
    voz.alternarSurdo();

    mudarSala(['ANA', 'BIA']);
    await voz.sair();
    vi.advanceTimersByTime(2000);
    expect(falas()).toEqual([]);
    expect(leitor.calar).toHaveBeenCalledTimes(2);
  });
});

describe('Voz: modos do compartilhamento de tela', () => {
  let telaFalsa;
  beforeEach(async () => {
    getUserMedia.mockResolvedValue(streamFalso());
    telaFalsa = streamFalso();
    telaFalsa.track.contentHint = '';
    telaFalsa.getVideoTracks = () => [telaFalsa.track];
    navigator.mediaDevices.getDisplayMedia = vi.fn(async () => telaFalsa);
    await voz.entrar('g', 'sala');
  });

  it('compartilha no modo escolhido: captura até 1080p no FPS do modo, com som, e salva a escolha', async () => {
    await voz.compartilharTela('nitidez');
    expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalledWith({
      video: { width: { ideal: 1920, max: 1920 }, height: { ideal: 1080, max: 1080 }, frameRate: { ideal: 15, max: 15 } },
      // o som da tela não leva as vozes da chamada nem passa pelo processamento de microfone
      audio: { restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      selfBrowserSurface: 'exclude', // a aba do faladai não aparece no seletor
      systemAudio: 'include',
    });
    expect(telaFalsa.track.contentHint).toBe('detail');
    expect(voz.modoTelaAtivo).toBe('nitidez');
    expect(config.get('modoTela')).toBe('nitidez');

    sala.mudarP1({ ver: ['tela'] });
    expect(sala.modosTela).toEqual(['nitidez']);
  });

  it('sem modo, usa o último escolhido (fluidez por padrão)', async () => {
    await voz.alternarTela();
    expect(voz.modoTelaAtivo).toBe('fluidez');
    expect(telaFalsa.track.contentHint).toBe('motion');
    await voz.alternarTela(); // para
    expect(voz.modoTelaAtivo).toBeNull();

    config.valores.modoTela = 'fluidez60';
    await voz.alternarTela();
    expect(navigator.mediaDevices.getDisplayMedia.mock.calls.at(-1)[0].video.frameRate).toEqual({ ideal: 60, max: 60 });
  });

  it('trocar o modo compartilhando ajusta a captura e reenvia a tela a quem assiste', async () => {
    await voz.compartilharTela('fluidez');
    sala.mudarP1({ ver: ['tela'] });
    const primeiro = sala.sessoes.at(-1);

    await voz.compartilharTela('nitidez'); // já compartilhando: só troca o modo
    expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalledTimes(1);
    expect(telaFalsa.track.applyConstraints).toHaveBeenCalledWith(expect.objectContaining({ frameRate: { ideal: 15, max: 15 } }));
    expect(telaFalsa.track.contentHint).toBe('detail');
    expect(primeiro.stop).toHaveBeenCalled();
    expect(sala.modosTela).toEqual(['fluidez', 'nitidez']);
  });

  it('saiu da chamada enquanto escolhia a tela: descarta a captura', async () => {
    let liberar;
    navigator.mediaDevices.getDisplayMedia = vi.fn(() => new Promise((r) => (liberar = r)));
    const p = voz.compartilharTela('fluidez');
    await voz.sair();
    liberar(telaFalsa);
    await p;
    expect(telaFalsa.track.stop).toHaveBeenCalled();
    expect(voz.local.tela).toBeNull();
  });
});
