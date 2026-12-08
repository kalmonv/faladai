// Canal de voz em malha, com câmera e compartilhamento de tela.
//
// Cada participante envia cada mídia local ativa ('audio' do microfone, 'camera', 'tela')
// para cada outro participante, numa sessão sendMedia separada com meta { canal, tipo }.
// Quem está em qual canal, e com câmera/tela ligadas, vem da presença da sala ({ t: 'voz' }),
// não do log: é efêmero. Só se pode estar em um canal de voz por vez (como no Discord).
//
// Todo áudio recebido (microfone e áudio da tela) toca em elementos <audio> criados aqui;
// a interface só mostra vídeo (sempre mudo).
//
// Supressão de ruído: com a opção "avançada" ligada, o microfone passa pelo RNNoise
// (supressor.js) antes de ser enviado; desligada, ou se o RNNoise não puder rodar,
// usa a supressão nativa do navegador.

import { criarFiltroRnnoise, suportaRnnoise, TAXA_RNNOISE } from './supressor.js';

const TIPOS = ['audio', 'camera', 'tela'];
const LIMIAR_FALA = 0.015; // RMS acima disso = falando
const INTERVALO_MEDICAO_MS = 120;
// Continua "falando" por este tempo depois do último som: sem isso o anel verde pisca entre as sílabas.
const SEGURAR_FALA_MS = 400;

const CAMERA = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } };
const TELA = { frameRate: { ideal: 15, max: 30 } };

/** Erros de microfone que permitem entrar só ouvindo (os demais impedem a entrada). */
const ERROS_SEM_MIC = ['NotFoundError', 'NotAllowedError', 'NotReadableError', 'OverconstrainedError', 'SecurityError'];

const chaveDe = (peerId, tipo) => `${peerId}|${tipo}`;

/** Com RNNoise, a supressão nativa fica desligada para não filtrar duas vezes. O eco continua com o navegador. */
async function pedirMicrofone({ ruidoNativo, deviceId }) {
  if (!navigator.mediaDevices?.getUserMedia) {
    // Contexto inseguro (http fora de localhost) ou navegador sem suporte.
    throw Object.assign(new Error('Este navegador não oferece acesso ao microfone aqui'), { name: 'SecurityError' });
  }
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      autoGainControl: true,
      noiseSuppression: ruidoNativo,
      channelCount: 1,
      sampleRate: { ideal: TAXA_RNNOISE }, // evita reamostragem (o Firefox exige a mesma taxa do contexto)
      // "ideal": se o dispositivo escolhido sumir (desplugado), usa o padrão em vez de falhar.
      ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
    },
    video: false,
  });
}

/** AudioContext a 48 kHz (taxa do RNNoise); se o navegador recusar, usa a taxa padrão (o filtro cai para o nativo). */
function criarContexto() {
  try {
    return new AudioContext({ sampleRate: TAXA_RNNOISE });
  } catch {
    return new AudioContext();
  }
}

export class Voz extends EventTarget {
  /**
   * @param {object} app
   * @param {object} [o]
   * @param {(ctx: AudioContext, stream: MediaStream) => Promise<{stream: MediaStream, destruir(): void}>} [o.criarFiltro]
   * @param {() => boolean} [o.suporta]
   */
  constructor(app, { criarFiltro = criarFiltroRnnoise, suporta = suportaRnnoise } = {}) {
    super();
    this.app = app;
    this.criarFiltro = criarFiltro;
    this.suporta = suporta;
    this.atual = null; // { grupo, canal }
    this.mudo = false;
    this.surdo = false;
    this.semMicrofone = false; // entrou só para ouvir (sem microfone, sem permissão ou microfone ocupado)
    this.motivoSemMic = null; // nome do erro (NotFoundError, NotAllowedError...)
    this.filtroAtivo = false; // o RNNoise está de fato filtrando o microfone agora?
    this.erroFiltro = null; // por que o RNNoise não pôde ser usado (mensagem), se ligado e falhou
    this.microfone = null; // { bruto: MediaStream, filtro: {stream, destruir} | null }
    this.local = { audio: null, camera: null, tela: null }; // MediaStreams enviados (audio = já filtrado)
    this.envios = new Map(); // `${peerId}|${tipo}` -> { sessao, stream }
    this.recebidos = new Map(); // `${peerId}|${tipo}` -> { peerId, tipo, stream, audio }
    this.flags = new Map(); // peerId -> { camera, tela } visto por último (para detectar desligamentos)
    this.ctx = null;
    this.medidores = new Map(); // 'eu' | peerId -> AnalyserNode
    this.falando = new Set();
    this.ultimaFala = new Map(); // chave -> quando passou do limiar de volume pela última vez (ms)
    this.timer = null;
    this.sala = null;
    this.aoMudarSala = () => this.reconciliar();
    this.aoReceberMidia = (ev) => this.receberMidia(ev.detail);
  }

  /** Preferências vêm das configurações do app. */
  pref(chave) {
    return this.app.config.get(chave);
  }

  get supressaoAvancada() {
    return !!this.pref('supressaoAvancada');
  }

  get camera() {
    return !!this.local.camera;
  }

  get tela() {
    return !!this.local.tela;
  }

  async entrar(grupo, canal) {
    if (this.atual?.grupo === grupo && this.atual?.canal === canal) return;
    await this.sair();
    const sala = this.app.salaDe(grupo);
    if (!sala) throw new Error('Grupo não encontrado');

    // Criado antes do microfone (ainda dentro do clique do usuário) e a 48 kHz, a taxa do RNNoise.
    this.ctx = criarContexto();

    // Sem microfone, entra mesmo assim para ouvir: os outros enviam o áudio para todos do canal.
    try {
      await this.prepararMicrofone();
      this.semMicrofone = false;
      this.motivoSemMic = null;
    } catch (err) {
      if (!ERROS_SEM_MIC.includes(err.name)) {
        await this.ctx.close().catch(() => {});
        this.ctx = null;
        throw err;
      }
      this.semMicrofone = true;
      this.motivoSemMic = err.name;
    }
    this.atual = { grupo, canal };
    this.sala = sala;
    sala.addEventListener('mudou', this.aoMudarSala);
    sala.addEventListener('midia', this.aoReceberMidia);

    this.timer = setInterval(() => this.atualizarFala(), INTERVALO_MEDICAO_MS);

    this.aplicarMudo();
    this.anunciar(); // dispara 'mudou' na sala -> reconciliar()
    this.mudou();
  }

  async sair() {
    if (!this.atual) return;
    const sala = this.sala;
    sala.removeEventListener('mudou', this.aoMudarSala);
    sala.removeEventListener('midia', this.aoReceberMidia);
    for (const chave of [...this.envios.keys()]) this.pararEnvio(chave);
    for (const chave of [...this.recebidos.keys()]) this.pararRecebido(chave);
    this.liberarMicrofone();
    for (const tipo of TIPOS) this.desligarLocal(tipo);
    clearInterval(this.timer);
    this.medidores.clear();
    this.falando.clear();
    this.ultimaFala.clear();
    this.flags.clear();
    await this.ctx?.close().catch(() => {});
    this.ctx = this.sala = this.atual = null;
    this.semMicrofone = false;
    this.motivoSemMic = null;
    sala.anunciarVoz(null);
    this.mudou();
  }

  /**
   * Quem entrou só ouvindo tenta ativar o microfone sem sair da chamada.
   * Em caso de falha, lança o erro (para a interface explicar) e continua só ouvindo.
   */
  async tentarMicrofone() {
    if (!this.atual || this.local.audio) return;
    const ctx = this.ctx;
    try {
      await this.prepararMicrofone();
    } catch (err) {
      this.motivoSemMic = err.name;
      this.mudou();
      throw err;
    }
    if (!this.atual || this.ctx !== ctx) {
      // Saiu da chamada enquanto o navegador pedia permissão.
      this.liberarMicrofone();
      return;
    }
    this.semMicrofone = false;
    this.motivoSemMic = null;
    this.anunciar(); // atualiza a presença e dispara reconciliar(), que envia o áudio a todos
  }

  // ---------- microfone e supressão de ruído ----------

  /**
   * Pede o microfone e, se a supressão avançada estiver ligada, passa-o pelo RNNoise.
   * Se o RNNoise falhar, volta para a supressão nativa sem interromper nada.
   * Define this.microfone e this.local.audio (o stream que será enviado).
   */
  async prepararMicrofone() {
    const querFiltro = this.supressaoAvancada && this.suporta();
    const bruto = await pedirMicrofone({ ruidoNativo: !querFiltro, deviceId: this.pref('microfoneId') });
    let filtro = null;
    this.erroFiltro = null;
    if (querFiltro) {
      try {
        filtro = await this.criarFiltro(this.ctx, bruto);
      } catch (err) {
        console.warn('[voz] RNNoise indisponível; usando a supressão nativa', err);
        this.erroFiltro = err.message;
        // Pedimos o microfone sem a supressão nativa: liga de volta.
        for (const t of bruto.getAudioTracks()) t.applyConstraints?.({ noiseSuppression: true }).catch(() => {});
      }
    } else if (this.supressaoAvancada) {
      this.erroFiltro = 'Este navegador não suporta AudioWorklet/WebAssembly';
    }
    this.liberarMicrofone();
    this.microfone = { bruto, filtro };
    this.filtroAtivo = !!filtro;
    this.local.audio = filtro ? filtro.stream : bruto;
    // O indicador de fala mede o áudio já filtrado: ruído de fundo não acende o anel verde.
    this.medir('eu', this.local.audio);
  }

  liberarMicrofone() {
    if (!this.microfone) return;
    this.microfone.filtro?.destruir();
    for (const t of this.microfone.bruto.getTracks()) t.stop();
    this.microfone = null;
    this.local.audio = null;
    this.filtroAtivo = false;
    this.medidores.delete('eu');
  }

  async alternarSupressao() {
    return this.definirSupressao(!this.supressaoAvancada);
  }

  /** Liga/desliga a supressão avançada (RNNoise). Na chamada, troca o microfone na hora. */
  definirSupressao(ligada) {
    return this.mudarPrefMicrofone({ supressaoAvancada: !!ligada });
  }

  /** Escolhe o microfone (deviceId; null = padrão). Na chamada, troca na hora. */
  definirMicrofone(deviceId) {
    return this.mudarPrefMicrofone({ microfoneId: deviceId || null });
  }

  /**
   * Salva uma preferência que afeta o microfone e, se estiver numa chamada com microfone,
   * refaz o microfone e os envios de áudio. Se falhar, volta a preferência e o microfone anteriores.
   */
  async mudarPrefMicrofone(patch) {
    const antes = Object.fromEntries(Object.keys(patch).map((k) => [k, this.pref(k)]));
    const mudaram = await this.app.config.definir(patch);
    if (!mudaram.length || !this.atual || !this.microfone) return this.mudou();

    for (const [chave, e] of [...this.envios]) if (e.tipo === 'audio') this.pararEnvio(chave);
    try {
      await this.prepararMicrofone();
    } catch (err) {
      await this.app.config.definir(antes);
      this.mudou();
      throw err;
    } finally {
      // Reenvia o áudio para todos: o novo, ou o antigo se pedir o microfone de novo falhou.
      this.reconciliar();
    }
    this.mudou();
  }

  /** Escolhe a câmera; se estiver ligada, reabre com a nova. */
  async definirCamera(deviceId) {
    await this.app.config.definir({ cameraId: deviceId || null });
    if (this.local.camera) {
      this.pararLocal('camera');
      await this.alternarCamera();
    }
  }

  /** Escolhe o alto-falante (setSinkId; não existe em todos os navegadores). */
  async definirAltoFalante(deviceId) {
    await this.app.config.definir({ altoFalanteId: deviceId || null });
    for (const { audio } of this.recebidos.values()) if (audio) this.aplicarSaida(audio);
  }

  aplicarSaida(audio) {
    const id = this.pref('altoFalanteId');
    if (typeof audio.setSinkId === 'function') audio.setSinkId(id ?? '').catch((err) => console.warn('[voz] alto-falante', err));
  }

  // ---------- câmera e tela ----------

  async alternarCamera() {
    if (!this.atual) return;
    if (this.local.camera) return this.pararLocal('camera');
    const cameraId = this.pref('cameraId');
    this.local.camera = await navigator.mediaDevices.getUserMedia({
      video: { ...CAMERA, ...(cameraId ? { deviceId: { ideal: cameraId } } : {}) },
      audio: false,
    });
    this.aoTerminar(this.local.camera, () => this.pararLocal('camera'));
    this.anunciar();
    this.mudou();
  }

  async alternarTela() {
    if (!this.atual) return;
    if (this.local.tela) return this.pararLocal('tela');
    // audio: true permite compartilhar o som da aba/tela (quando o navegador oferece).
    this.local.tela = await navigator.mediaDevices.getDisplayMedia({ video: TELA, audio: true });
    // O usuário pode parar pelo botão "Parar compartilhamento" do próprio navegador.
    this.aoTerminar(this.local.tela, () => this.pararLocal('tela'));
    this.anunciar();
    this.mudou();
  }

  pararLocal(tipo) {
    if (!this.local[tipo]) return;
    this.desligarLocal(tipo);
    for (const [chave, e] of [...this.envios]) if (e.tipo === tipo) this.pararEnvio(chave);
    if (this.atual) this.anunciar();
    this.mudou();
  }

  desligarLocal(tipo) {
    for (const t of this.local[tipo]?.getTracks() ?? []) t.stop();
    this.local[tipo] = null;
  }

  anunciar() {
    this.sala.anunciarVoz(this.atual.canal, {
      camera: this.camera,
      tela: this.tela,
      semMic: this.semMicrofone,
      mudo: this.mudo,
      surdo: this.surdo,
    });
  }

  // ---------- sincronização com os participantes ----------

  /** Abre/fecha envios e recebidos conforme quem está no canal e o que está ligado. */
  reconciliar() {
    if (!this.atual) return;
    const presentes = new Map(this.sala.participantesVoz(this.atual.canal).map((p) => [p.peerId, p]));

    // Envia cada mídia local ativa para cada participante que ainda não a recebe.
    for (const peerId of presentes.keys()) {
      for (const tipo of TIPOS) {
        const chave = chaveDe(peerId, tipo);
        if (!this.local[tipo] || this.envios.has(chave)) continue;
        // Um clone por peer: sessao.stop() encerra as tracks do stream que recebeu.
        const stream = this.local[tipo].clone();
        const sessao = this.sala.enviarMidia(peerId, stream, { canal: this.atual.canal, tipo });
        if (sessao) this.envios.set(chave, { sessao, stream, tipo, peerId });
      }
    }
    for (const [chave, e] of [...this.envios]) {
      if (!presentes.has(e.peerId) || !this.local[e.tipo]) this.pararEnvio(chave);
    }

    // Remove o que recebemos de quem saiu, ou que desligou a câmera/tela.
    for (const [chave, r] of [...this.recebidos]) {
      const p = presentes.get(r.peerId);
      const desligou = r.tipo !== 'audio' && p && this.flags.get(r.peerId)?.[r.tipo] && !p[r.tipo];
      if (!p || desligou) this.pararRecebido(chave);
    }
    this.flags = new Map([...presentes].map(([id, p]) => [id, { camera: p.camera, tela: p.tela }]));

    this.aplicarMudo();
    this.mudou();
  }

  receberMidia({ peerId, stream, meta }) {
    if (!this.atual || meta?.canal !== this.atual.canal) return;
    const tipo = TIPOS.includes(meta?.tipo) ? meta.tipo : 'audio';
    const chave = chaveDe(peerId, tipo);
    this.pararRecebido(chave);

    let audio = null;
    if (stream.getAudioTracks().length) {
      audio = new Audio();
      audio.srcObject = stream;
      audio.muted = this.surdo;
      this.aplicarSaida(audio);
      audio.play().catch((err) => console.warn('[voz] autoplay bloqueado', err));
    }
    this.recebidos.set(chave, { peerId, tipo, stream, audio });
    if (tipo === 'audio') this.medir(peerId, stream);
    this.aoTerminar(stream, () => {
      if (this.recebidos.get(chave)?.stream === stream) {
        this.pararRecebido(chave);
        this.mudou();
      }
    });
    this.mudou();
  }

  pararEnvio(chave) {
    this.envios.get(chave)?.sessao.stop();
    this.envios.delete(chave);
  }

  pararRecebido(chave) {
    const r = this.recebidos.get(chave);
    if (!r) return;
    if (r.audio) {
      r.audio.pause();
      r.audio.srcObject = null;
    }
    this.recebidos.delete(chave);
    if (r.tipo === 'audio') this.medidores.delete(r.peerId);
  }

  /** Chama fn quando todas as tracks do stream terminarem. */
  aoTerminar(stream, fn) {
    const verificar = () => {
      if (stream.getTracks().every((t) => t.readyState === 'ended')) fn();
    };
    for (const t of stream.getTracks()) t.addEventListener('ended', verificar);
    stream.addEventListener?.('removetrack', () => {
      if (!stream.getTracks().length) fn();
    });
  }

  /**
   * Vídeos para a interface: [{ chave, peerId, tipo, stream }], peerId 'eu' = este aparelho.
   */
  videos() {
    const lista = [];
    for (const tipo of ['camera', 'tela']) {
      if (this.local[tipo]) lista.push({ chave: chaveDe('eu', tipo), peerId: 'eu', tipo, stream: this.local[tipo] });
    }
    for (const [chave, r] of this.recebidos) {
      if (r.tipo !== 'audio' && r.stream.getVideoTracks().length) lista.push({ chave, peerId: r.peerId, tipo: r.tipo, stream: r.stream });
    }
    return lista;
  }

  // ---------- mudo / surdo ----------

  alternarMudo() {
    if (this.semMicrofone) return;
    this.mudo = !this.mudo;
    this.aplicarMudo();
    if (this.atual) this.anunciar(); // os outros veem o ícone de mudo
    this.mudou();
  }

  /** Ensurdecer também silencia o microfone (como no Discord). */
  alternarSurdo() {
    this.surdo = !this.surdo;
    for (const { audio } of this.recebidos.values()) if (audio) audio.muted = this.surdo;
    this.aplicarMudo();
    if (this.atual) this.anunciar(); // os outros veem o ícone de ensurdecido
    this.mudou();
  }

  aplicarMudo() {
    const ativo = !(this.mudo || this.surdo);
    const microfones = [this.local.audio, ...[...this.envios.values()].filter((e) => e.tipo === 'audio').map((e) => e.stream)];
    for (const s of microfones) for (const t of s?.getAudioTracks() ?? []) t.enabled = ativo;
  }

  // ---------- indicador de fala ----------

  medir(chave, stream) {
    if (!this.ctx || !stream.getAudioTracks().length) return;
    const analisador = this.ctx.createAnalyser();
    analisador.fftSize = 512;
    this.ctx.createMediaStreamSource(stream).connect(analisador);
    this.medidores.set(chave, analisador);
  }

  /** Chamada a cada INTERVALO_MEDICAO_MS: quem passou do limiar de volume (ou passou há pouco) está falando. */
  atualizarFala(agoraMs = Date.now()) {
    const buf = new Float32Array(512);
    const agora = new Set();
    for (const [chave, analisador] of this.medidores) {
      // Mudo ou ensurdecido: o próprio microfone não acende (nem o resto de som de antes de mutar).
      if (chave === 'eu' && (this.mudo || this.surdo)) {
        this.ultimaFala.delete(chave);
        continue;
      }
      analisador.getFloatTimeDomainData(buf);
      let soma = 0;
      for (const v of buf) soma += v * v;
      if (Math.sqrt(soma / buf.length) > LIMIAR_FALA) this.ultimaFala.set(chave, agoraMs);
      if (agoraMs - (this.ultimaFala.get(chave) ?? -Infinity) < SEGURAR_FALA_MS) agora.add(chave);
    }
    const mudouFala = agora.size !== this.falando.size || [...agora].some((k) => !this.falando.has(k));
    if (mudouFala) {
      this.falando = agora;
      this.dispatchEvent(new Event('falando'));
    }
  }

  mudou() {
    this.dispatchEvent(new Event('mudou'));
  }
}
