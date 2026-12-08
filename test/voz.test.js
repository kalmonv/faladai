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
  streams = [];
  sessoes = [];
  enviarMidia(peerId, stream, meta) {
    this.enviados.push({ peerId, tipo: meta.tipo });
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
    voz.atualizarFala(1500);
    expect(voz.falando.has('p1')).toBe(false);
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
    expect(bruto.track.applyConstraints).toHaveBeenCalledWith({ noiseSuppression: true });
    expect(sala.enviados).toEqual([{ peerId: 'p1', tipo: 'audio' }]);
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
