// Canal de voz em malha, com câmera e compartilhamento de tela.
//
// Cada participante envia cada mídia local ativa ('audio' do microfone, 'camera', 'tela')
// para cada outro participante, numa sessão sendMedia separada com meta { canal, tipo }.
// A tela é sob demanda: só vai para quem pediu (assistir(); o pedido chega pela mensagem 'voz-ver' da sala).
// Quem compartilha a tela aparece para os outros com um botão "Assistir"; microfone e câmera vão para todos.
// Quem está em qual canal, e com câmera/tela ligadas, vem da presença da sala ({ t: 'voz' }),
// não do log: é efêmero. Só se pode estar em um canal de voz por vez (como no Discord).
//
// Todo áudio recebido (microfone e áudio da tela) toca em elementos <audio> criados aqui;
// a interface só mostra vídeo (sempre mudo).
//
// Transmissão do microfone (as cópias enviadas aos outros; o microfone local continua medindo):
//   - mudo, ensurdecido ou silenciado por um admin: nunca;
//   - "apertar para falar": só com a tecla/botão apertado (e um instante depois de soltar);
//   - detecção de voz com sensibilidade manual: só quando o volume passa do limiar escolhido;
//   - detecção automática (padrão): sempre (o filtro de ruído cuida do barulho de fundo).
//
// Volume por pessoa (0 a 200%) e "silenciar para mim" valem para o microfone de cada um (não para o som
// da tela) e ficam nas configurações, pela chave pública. Até 100% usa o volume do <audio>; acima disso
// o áudio passa por um GainNode (só nesse caso, para não mexer no caminho normal do áudio).
//
// Supressão de ruído: com a opção "avançada" ligada, o microfone passa por um filtro de IA
// (supressor.js) antes de ser enviado: o motor escolhido (RNNoise ou DeepFilterNet3). Se o
// DeepFilterNet não puder rodar, tenta o RNNoise; se nenhum puder, usa a supressão nativa do navegador.
//
// Efeito de voz (efeitos.js): depois da supressão, o microfone pode passar por um efeito (robô, eco...).
// O medidor de volume (indicador de fala e sensibilidade) mede o áudio antes do efeito, para eco e
// reverberação não manterem a detecção de voz aberta. Sem efeito, a cadeia nem é montada; depois de
// montada, trocar de efeito não muda o stream enviado. "Ouvir minha voz" toca o resultado nos alto-falantes.

// O supressor (e as URLs do .wasm, que só o Vite resolve) é carregado sob demanda: assim este módulo
// também carrega fora do navegador (o nó sempre ligado, em Node, importa o App inteiro).
import { criarCadeiaEfeito, efeitoValido, ganhoMicValido, suportaEfeito } from './efeitos.js';
import { ganhoNormalizado } from './sons.js';
import { fraseEntrada, fraseSaida, leitorPadrao } from './fala.js';
import { MAX_SOM_MS } from '../core/estado.js';
import { restricoesTela, opcoesCapturaTela, modoTelaValido, PERFIS_TELA } from '../net/video.js';

// Efeitos sonoros (soundboard): cada um toca a própria cópia do arquivo, então quem ouve decide.
// Os limites abaixo são conferidos aqui, por quem ouve: um app modificado não consegue impô-los aos outros.
export const INTERVALO_SOM_MS = 1500; // de cada pessoa, no máximo um som a cada tanto (os demais são ignorados)
const INTERVALO_SOM_LOCAL_MS = 2000; // eu espero um pouco mais, para não ser cortado pela variação da rede
export const MAX_SONS_JUNTOS = 3;
const ATRASO_MAX_SOM_MS = 1000; // som que demorou mais que isso para ficar pronto não toca (chegaria fora de hora)
const CACHE_SONS = 12; // sons decodificados guardados na memória (~1 MB cada); os outros decodificam na hora

// Avisos de entrada e saída no canal de voz: duas notas curtas geradas na hora (sem arquivo de áudio).
// Saem pela mesma saída dos efeitos sonoros (volume dos sons e alto-falante escolhido).
const AVISOS = {
  entrou: [[660, 0], [880, 0.09]], // sobe
  saiu: [[880, 0], [587, 0.09]], // desce
};
const VOLUME_AVISO = 0.15;
// Quem some do canal e volta antes disso (reconexão rápida) não gera aviso de saída nem de entrada.
export const TOLERANCIA_SAIDA_MS = 3000;
const INTERVALO_AVISO_MS = 300; // várias pessoas entrando/saindo juntas: um aviso só
// Leitura do nome de quem entra e sai: quem entrar (ou sair) até JANELA_LEITURA_MS depois do primeiro vai na
// mesma frase (a janela não recomeça a cada um). A saída já esperou TOLERANCIA_SAIDA_MS antes de entrar na janela.
// A mesma pessoa é lida no máximo uma vez a cada REPETICAO_LEITURA_MS (separado para entrada e saída).
export const JANELA_LEITURA_MS = 2000;
export const REPETICAO_LEITURA_MS = 30000;

function tocarNotas(ctx, destino, notas) {
  const t = ctx.currentTime;
  for (const [freq, atraso] of notas) {
    const osc = ctx.createOscillator();
    const vol = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    vol.gain.setValueAtTime(0.0001, t + atraso);
    vol.gain.exponentialRampToValueAtTime(VOLUME_AVISO, t + atraso + 0.01);
    vol.gain.exponentialRampToValueAtTime(0.0001, t + atraso + 0.22);
    osc.connect(vol).connect(destino);
    osc.start(t + atraso);
    osc.stop(t + atraso + 0.25);
  }
}

const TAXA_RNNOISE = 48000;
export const MOTORES_RUIDO = ['rnnoise', 'deepfilter'];
export const NOME_MOTOR = { rnnoise: 'RNNoise', deepfilter: 'DeepFilterNet3' };
const criarFiltroPadrao = async (ctx, stream, motor) => (await import('./supressor.js')).criarFiltro(ctx, stream, motor);
// A URL do worklet de tom (?url, só o Vite resolve) também é carregada sob demanda.
const criarEfeitoPadrao = async (ctx, stream, efeito, { ganho } = {}) =>
  criarCadeiaEfeito(ctx, stream, efeito, { ganho, urlTom: (await import('./tom.worklet.js?url')).default });
// Igual a suportaMotor() do supressor.js (repetido aqui para não importá-lo fora do navegador).
function suportaPadrao(motor) {
  const base = typeof AudioWorkletNode !== 'undefined' && typeof WebAssembly === 'object';
  return motor === 'deepfilter' ? base && typeof WebAssembly.compileStreaming === 'function' : base;
}

const TIPOS = ['audio', 'camera', 'tela'];
export const SOB_DEMANDA = ['tela']; // só enviados a quem pediu
const LIMIAR_FALA = 0.015; // RMS acima disso = falando (≈ -36 dB), para quem eu ouço
// Meu anel, fora da sensibilidade manual: só serve para o anel (a transmissão não depende dele), então é bem
// mais baixo. O microfone já filtrado de um notebook ou headset fala em torno de -40 a -50 dB.
export const LIMIAR_FALA_EU_DB = -50;
const LIMIAR_FALA_EU = 10 ** (LIMIAR_FALA_EU_DB / 20);
const INTERVALO_MEDICAO_MS = 60; // também é o atraso máximo para abrir a transmissão com sensibilidade manual
// Continua "falando" por este tempo depois do último som: sem isso o anel verde pisca entre as sílabas.
const SEGURAR_FALA_MS = 500;
// Amostras lidas a cada medição: 4096 (~85 ms a 48 kHz) cobre o intervalo inteiro entre medições,
// e não só um pedaço dele. O volume é o pico do RMS em blocos curtos dentro dessa janela.
export const AMOSTRAS_MEDICAO = 4096;
const BLOCO_RMS = 512; // ~10 ms: curto o bastante para não diluir uma sílaba no silêncio em volta
// "Apertar para falar": continua transmitindo um instante depois de soltar, para não cortar a última sílaba.
export const SOLTAR_PTT_MS = 200;
export const VOLUME_MAX = 2;
export const LIMIAR_MIN_DB = -80;
export const LIMIAR_MAX_DB = 0;

/** RMS (0..1) em decibéis. */
export const emDb = (rms) => (rms > 0 ? Math.max(LIMIAR_MIN_DB, 20 * Math.log10(rms)) : LIMIAR_MIN_DB);

/** Maior RMS (0..1) entre os blocos de BLOCO_RMS amostras da janela atual do analisador. */
export function picoRms(analisador, buf = new Float32Array(AMOSTRAS_MEDICAO)) {
  analisador.getFloatTimeDomainData(buf);
  let pico = 0;
  for (let i = 0; i < buf.length; i += BLOCO_RMS) {
    const fim = Math.min(buf.length, i + BLOCO_RMS);
    let soma = 0;
    for (let j = i; j < fim; j++) soma += buf[j] * buf[j];
    pico = Math.max(pico, Math.sqrt(soma / (fim - i)));
  }
  return pico;
}

const CAMERA = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } };

/** Erros de microfone que permitem entrar só ouvindo (os demais impedem a entrada). */
const ERROS_SEM_MIC = ['NotFoundError', 'NotAllowedError', 'NotReadableError', 'OverconstrainedError', 'SecurityError'];

const chaveDe = (peerId, tipo) => `${peerId}|${tipo}`;
const tocar = (audio) => audio.play()?.catch?.((err) => console.warn('[voz] autoplay bloqueado', err));

/**
 * Com filtro de IA, a supressão nativa fica desligada para não filtrar duas vezes. O eco continua com o navegador.
 * O DeepFilterNet já tem controle de ganho próprio: com ele, o do navegador também fica desligado.
 */
async function pedirMicrofone({ ruidoNativo, ganhoNativo = true, deviceId }) {
  if (!navigator.mediaDevices?.getUserMedia) {
    // Contexto inseguro (http fora de localhost) ou navegador sem suporte.
    throw Object.assign(new Error('Este navegador não oferece acesso ao microfone aqui'), { name: 'SecurityError' });
  }
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      autoGainControl: ganhoNativo,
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
   * @param {(ctx: AudioContext, stream: MediaStream, motor: string) => Promise<{stream: MediaStream, destruir(): void}>} [o.criarFiltro]
   * @param {(motor: string) => boolean} [o.suporta]
   * @param {(ctx: AudioContext, stream: MediaStream, efeito: string, o?: { ganho?: number }) => Promise<{stream: MediaStream, efeito: string, trocar(id: string): Promise<void>, definirGanho?(v: number): void, destruir(): void}>} [o.criarEfeito]
   * @param {(efeito: string) => boolean} [o.suportaEfeito]
   * @param {{ preparar(): void, falar(texto: string, o?: { volume?: number }): boolean, calar(): void }} [o.leitor] leitura dos nomes em voz alta
   */
  constructor(
    app,
    { criarFiltro = criarFiltroPadrao, suporta = suportaPadrao, criarEfeito = criarEfeitoPadrao, suportaEfeito: suportaEf = suportaEfeito, leitor = leitorPadrao } = {},
  ) {
    super();
    this.app = app;
    this.leitor = leitor;
    this.criarFiltro = criarFiltro;
    this.suporta = suporta;
    this.criarEfeito = criarEfeito;
    this.suportaEfeito = suportaEf;
    this.erroEfeito = null; // por que o efeito escolhido não pôde ser aplicado (mensagem)
    this.escuta = null; // "ouvir minha voz": { fonte, proprio: { ctx, bruto, cadeia } | null }
    this.sonsDecodificados = new Map(); // hash -> { buffer, ganho } (ordem de uso: o mais antigo sai primeiro)
    this.ultimoSom = new Map(); // autor -> quando tocou um som pela última vez (ms)
    this.sonsTocando = new Set(); // AudioBufferSourceNode
    this.tocandoPor = new Map(); // chave de voz ('eu' | peerId) -> { fonte, emoji, id }: quem está tocando um som agora
    this.idSom = 0;
    this.saidaSons = null; // { ganho, audio } — todos os sons passam por aqui até o alto-falante
    this.sonsBaixados = new Set(); // hashes já conferidos/baixados nesta chamada
    this.atual = null; // { grupo, canal }
    this.mudo = false;
    this.surdo = false;
    this.semMicrofone = false; // entrou só para ouvir (sem microfone, sem permissão ou microfone ocupado)
    this.motivoSemMic = null; // nome do erro (NotFoundError, NotAllowedError...)
    this.filtroAtivo = false; // algum filtro de IA está de fato filtrando o microfone agora?
    this.motorAtivo = null; // qual: 'rnnoise' | 'deepfilter' | null
    this.erroFiltro = null; // por que o motor escolhido não pôde ser usado (mensagem), se ligado e falhou
    this.microfone = null; // { bruto, filtro: {stream, destruir} | null, medido: MediaStream, efeito: cadeia | null }
    this.local = { audio: null, camera: null, tela: null }; // MediaStreams enviados (audio = já filtrado)
    this.modoTelaAtivo = null; // modo da tela compartilhada agora (null = não compartilho)
    this.envios = new Map(); // `${peerId}|${tipo}` -> { sessao, stream }
    this.recebidos = new Map(); // `${peerId}|${tipo}` -> { peerId, tipo, stream, audio }
    this.flags = new Map(); // peerId -> { camera, tela } visto por último (para detectar desligamentos)
    this.assistindo = new Set(); // `${peerId}|${tipo}` das mídias sob demanda que pedi para receber
    this.ctx = null;
    this.medidores = new Map(); // 'eu' | peerId -> AnalyserNode
    this.falando = new Set();
    this.ultimaFala = new Map(); // chave -> quando passou do limiar de volume pela última vez (ms)
    this.timer = null;
    this.ptt = false; // tecla/botão de "apertar para falar" apertado (ou acabou de soltar)
    this.timerPtt = null;
    this.vozAberta = false; // sensibilidade manual: o microfone passou do limiar há pouco
    this.sala = null;
    this.presentesVoz = null; // chaves públicas dos outros no canal, na última reconciliação (null = ainda não vi)
    this.saidasPendentes = new Map(); // autor -> timer do aviso de saída (cancelado se voltar a tempo)
    this.ultimoAviso = 0;
    this.leituraPendente = { entrou: new Set(), saiu: new Set() }; // autores que ainda vão ser lidos
    this.timerLeitura = null;
    this.ultimaLeitura = new Map(); // `${tipo}|${autor}` -> quando o nome foi lido pela última vez (ms)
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

  /** Motor de supressão escolhido: 'rnnoise' (padrão) ou 'deepfilter'. */
  get motorRuido() {
    const m = this.pref('motorRuido');
    return MOTORES_RUIDO.includes(m) ? m : 'rnnoise';
  }

  /** Efeito de voz escolhido ('nenhum', 'robo', ...). */
  get efeitoVoz() {
    return efeitoValido(this.pref('efeitoVoz'));
  }

  /** Volume do microfone (ganho de software antes do envio; 1 = normal). */
  get ganhoMic() {
    return ganhoMicValido(this.pref('ganhoMic'));
  }

  /** O microfone precisa passar pela cadeia de efeito (efeito escolhido ou volume fora do normal)? */
  get precisaCadeia() {
    return this.efeitoVoz !== 'nenhum' || this.ganhoMic !== 1;
  }

  /** O efeito que está de fato saindo agora (null fora de chamada ou sem microfone). */
  get efeitoAtivo() {
    if (!this.microfone) return null;
    return this.microfone.efeito?.efeito ?? 'nenhum';
  }

  get ouvindoMinhaVoz() {
    return !!this.escuta;
  }

  get camera() {
    return !!this.local.camera;
  }

  get tela() {
    return !!this.local.tela;
  }

  get modoPtt() {
    return this.pref('modoMic') === 'ptt';
  }

  /** Limiar manual de detecção de voz (RMS), ou null no automático. */
  get limiarManual() {
    const db = this.pref('limiarMic');
    return Number.isFinite(db) ? 10 ** (Math.min(LIMIAR_MAX_DB, Math.max(LIMIAR_MIN_DB, db)) / 20) : null;
  }

  /** Um admin me silenciou na voz deste grupo? */
  get silenciado() {
    return this.silenciadoNoGrupo(this.app.eu);
  }

  silenciadoNoGrupo(autor) {
    return !!this.atual && !!autor && !!this.app.silenciadoNaVoz?.(this.atual.grupo, autor);
  }

  /** O microfone está saindo para os outros agora? */
  get transmitindo() {
    if (!this.local.audio || this.mudo || this.surdo || this.silenciado) return false;
    if (this.modoPtt) return this.ptt;
    if (this.limiarManual != null) return this.vozAberta;
    return true;
  }

  async entrar(grupo, canal) {
    if (this.atual?.grupo === grupo && this.atual?.canal === canal) return;
    await this.sair({ aviso: false }); // trocando de canal: só o aviso de entrada no novo
    const sala = this.app.salaDe(grupo);
    if (!sala) throw new Error('Grupo não encontrado');
    this.pararDeOuvir(); // a prévia fora da chamada usa outro microfone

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
    this.tocarAviso('entrou');
    if (this.lerNomesVoz) this.leitor.preparar();
    this.baixarSons();
    this.mudou();
  }

  /** @param {{ aviso?: boolean }} [o] aviso = toca o som de saída (falso ao trocar de canal) */
  async sair({ aviso = true } = {}) {
    if (!this.atual) return;
    if (aviso) this.avisarMinhaSaida();
    for (const timer of this.saidasPendentes.values()) clearTimeout(timer);
    this.saidasPendentes.clear();
    this.cancelarLeitura();
    this.leitor.calar();
    this.ultimaLeitura.clear();
    this.presentesVoz = null;
    const sala = this.sala;
    sala.removeEventListener('mudou', this.aoMudarSala);
    sala.removeEventListener('midia', this.aoReceberMidia);
    for (const chave of [...this.envios.keys()]) this.pararEnvio(chave);
    for (const chave of [...this.recebidos.keys()]) this.pararRecebido(chave);
    this.pararDeOuvir();
    this.pararSons();
    this.liberarMicrofone();
    for (const tipo of TIPOS) this.desligarLocal(tipo);
    for (const tipo of SOB_DEMANDA) sala.esquecerPedidos?.(tipo);
    clearInterval(this.timer);
    clearTimeout(this.timerPtt);
    this.ptt = this.vozAberta = false;
    this.medidores.clear();
    this.falando.clear();
    this.ultimaFala.clear();
    this.flags.clear();
    this.assistindo.clear(); // quem transmite esquece os pedidos ao me ver sair do canal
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
   * Pede o microfone e, se a supressão avançada estiver ligada, passa-o pelo motor escolhido.
   * Se o DeepFilterNet falhar, tenta o RNNoise; se nada funcionar, volta para a supressão nativa
   * sem interromper nada. Define this.microfone e this.local.audio (o stream que será enviado).
   */
  async prepararMicrofone() {
    const escolhido = this.motorRuido;
    // Ordem de tentativa: o escolhido e, se não for ele, o RNNoise (mais leve e mais compatível).
    const tentar = this.supressaoAvancada ? [...new Set([escolhido, 'rnnoise'])] : [];
    const motores = tentar.filter((m) => this.suporta(m));
    const bruto = await pedirMicrofone({
      ruidoNativo: !motores.length,
      ganhoNativo: motores[0] !== 'deepfilter',
      deviceId: this.pref('microfoneId'),
    });
    let filtro = null;
    let motorAtivo = null;
    this.erroFiltro = null;
    if (this.supressaoAvancada && !motores.length) {
      this.erroFiltro = 'Este navegador não suporta AudioWorklet/WebAssembly';
    } else if (this.supressaoAvancada && !motores.includes(escolhido)) {
      this.erroFiltro = `${NOME_MOTOR[escolhido]} não é suportado neste navegador`;
    }
    for (const motor of motores) {
      try {
        filtro = await this.criarFiltro(this.ctx, bruto, motor);
        motorAtivo = motor;
        break;
      } catch (err) {
        console.warn(`[voz] ${NOME_MOTOR[motor]} indisponível`, err);
        this.erroFiltro ??= err.message;
      }
    }
    // O microfone foi pedido sem a supressão (e talvez sem o ganho) do navegador para um filtro que
    // não está rodando: liga de volta o que faltar.
    const precisaRuido = motores.length && !filtro;
    const precisaGanho = motores[0] === 'deepfilter' && motorAtivo !== 'deepfilter';
    if (precisaRuido || precisaGanho) {
      const restricoes = { echoCancellation: true, noiseSuppression: !filtro, autoGainControl: motorAtivo !== 'deepfilter' };
      for (const t of bruto.getAudioTracks()) t.applyConstraints?.(restricoes).catch(() => {});
    }
    const medido = filtro ? filtro.stream : bruto;
    let efeito = null;
    this.erroEfeito = null;
    if (this.precisaCadeia) {
      try {
        efeito = await this.criarEfeito(this.ctx, medido, this.efeitoVoz, { ganho: this.ganhoMic });
      } catch (err) {
        // Sem o efeito, a chamada segue com a voz normal.
        console.warn('[voz] efeito indisponível', err);
        this.erroEfeito = err.message;
      }
    }
    this.liberarMicrofone();
    this.microfone = { bruto, filtro, medido, efeito };
    this.filtroAtivo = !!filtro;
    this.motorAtivo = motorAtivo;
    this.local.audio = efeito ? efeito.stream : medido;
    // O indicador de fala mede o áudio já filtrado (ruído de fundo não acende o anel verde) e antes do efeito.
    this.medir('eu', medido);
    this.religarEscuta();
  }

  liberarMicrofone() {
    if (!this.microfone) return;
    this.microfone.efeito?.destruir();
    this.microfone.filtro?.destruir();
    for (const t of this.microfone.bruto.getTracks()) t.stop();
    this.microfone = null;
    this.local.audio = null;
    this.filtroAtivo = false;
    this.motorAtivo = null;
    this.medidores.delete('eu');
  }

  async alternarSupressao() {
    return this.definirSupressao(!this.supressaoAvancada);
  }

  /** Liga/desliga a supressão avançada (filtro de IA). Na chamada, troca o microfone na hora. */
  definirSupressao(ligada) {
    return this.mudarPrefMicrofone({ supressaoAvancada: !!ligada });
  }

  /** Escolhe o motor da supressão avançada ('rnnoise' | 'deepfilter'). Na chamada, troca na hora. */
  definirMotorRuido(motor) {
    return this.mudarPrefMicrofone({ motorRuido: MOTORES_RUIDO.includes(motor) ? motor : 'rnnoise' });
  }

  // ---------- efeito de voz ----------

  /**
   * Escolhe o efeito de voz (fica salvo entre chamadas). Na chamada, aplica na hora.
   * Se o efeito não puder rodar, volta ao anterior e lança o erro.
   */
  async definirEfeito(id) {
    const efeito = efeitoValido(id);
    const antes = this.efeitoVoz;
    const mudaram = await this.app.config.definir({ efeitoVoz: efeito });
    if (!mudaram.length) return this.mudou();
    try {
      await this.aplicarEfeito();
    } catch (err) {
      await this.app.config.definir({ efeitoVoz: antes });
      this.mudou();
      throw err;
    }
    this.mudou();
  }

  /** Escolhe o volume do microfone (fica salvo). Na chamada e na prévia, aplica na hora. */
  async definirGanhoMic(v) {
    const mudaram = await this.app.config.definir({ ganhoMic: Math.round(ganhoMicValido(v) * 100) / 100 });
    if (mudaram.length) await this.aplicarEfeito();
    this.mudou();
  }

  /** Leva o efeito e o volume escolhidos ao microfone da chamada e à prévia, sem pedir o microfone de novo. */
  async aplicarEfeito() {
    const efeito = this.efeitoVoz;
    const ganho = this.ganhoMic;
    if (this.escuta?.proprio) {
      await this.escuta.proprio.cadeia.trocar(efeito);
      this.escuta.proprio.cadeia.definirGanho?.(ganho);
    }
    const mic = this.microfone;
    if (!this.atual || !mic) return;
    if (mic.efeito) {
      await mic.efeito.trocar(efeito);
      mic.efeito.definirGanho?.(ganho);
      this.erroEfeito = null;
      return;
    }
    if (!this.precisaCadeia) {
      this.erroEfeito = null;
      return;
    }
    const cadeia = await this.criarEfeito(this.ctx, mic.medido, efeito, { ganho });
    if (this.microfone !== mic) {
      // O microfone foi refeito enquanto a cadeia era montada (e já pegou o efeito novo).
      cadeia.destruir();
      return;
    }
    this.erroEfeito = null;
    mic.efeito = cadeia;
    this.local.audio = cadeia.stream;
    // O stream enviado mudou: refaz os envios de áudio (as próximas trocas não precisam disso).
    for (const [chave, e] of [...this.envios]) if (e.tipo === 'audio') this.pararEnvio(chave);
    this.reconciliar();
    this.religarEscuta();
  }

  /**
   * Liga/desliga "ouvir minha voz": toca nos alto-falantes o que os outros ouvem (com o efeito).
   * Na chamada, usa o microfone dela; fora, abre o microfone só para a prévia (sem a supressão por IA).
   */
  async alternarOuvirMinhaVoz() {
    if (this.escuta) {
      this.pararDeOuvir();
      return this.mudou();
    }
    if (this.atual) {
      if (!this.local.audio) throw new Error('Você está sem microfone nesta chamada');
      this.escuta = { fonte: null, proprio: null };
    } else {
      const ctx = criarContexto();
      let bruto = null;
      try {
        bruto = await pedirMicrofone({ ruidoNativo: true, deviceId: this.pref('microfoneId') });
        const cadeia = await this.criarEfeito(ctx, bruto, this.efeitoVoz, { ganho: this.ganhoMic });
        if (this.atual || this.escuta) throw Object.assign(new Error('cancelada'), { name: 'AbortError' });
        this.escuta = { fonte: null, proprio: { ctx, bruto, cadeia } };
        const saida = this.pref('altoFalanteId');
        if (saida && typeof ctx.setSinkId === 'function') ctx.setSinkId(saida).catch(() => {});
      } catch (err) {
        for (const t of bruto?.getTracks() ?? []) t.stop();
        ctx.close().catch(() => {});
        if (err.name === 'AbortError') return this.mudou(); // entrou numa chamada enquanto o microfone abria
        throw err;
      }
    }
    this.religarEscuta();
    this.mudou();
  }

  /** Liga a escuta ao stream atual (o microfone da chamada pode ter sido refeito). */
  religarEscuta() {
    const e = this.escuta;
    if (!e) return;
    e.fonte?.disconnect();
    e.fonte = null;
    const ctx = e.proprio?.ctx ?? this.ctx;
    const stream = e.proprio?.cadeia.stream ?? this.local.audio;
    if (!ctx || !stream) return;
    e.fonte = ctx.createMediaStreamSource(stream);
    e.fonte.connect(ctx.destination);
  }

  pararDeOuvir() {
    const e = this.escuta;
    if (!e) return;
    this.escuta = null;
    e.fonte?.disconnect();
    if (e.proprio) {
      e.proprio.cadeia.destruir();
      for (const t of e.proprio.bruto.getTracks()) t.stop();
      e.proprio.ctx.close().catch(() => {});
    }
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
    if (this.saidaSons) this.aplicarSaida(this.saidaSons.audio);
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

  /** Modo do compartilhamento de tela escolhido por último ('nitidez' | 'fluidez' | 'fluidez60', ver net/video.js). */
  get modoTela() {
    return modoTelaValido(this.pref('modoTela'));
  }

  async alternarTela(modo) {
    if (!this.atual) return;
    if (this.local.tela) return this.pararLocal('tela');
    return this.compartilharTela(modo);
  }

  /** Começa a compartilhar a tela no modo dado; se já compartilha, só troca o modo. */
  async compartilharTela(modo = this.modoTela) {
    if (!this.atual) return;
    modo = modoTelaValido(modo);
    if (this.local.tela) return this.definirModoTela(modo);
    // getDisplayMedia antes de qualquer await: o navegador exige que venha logo do clique.
    // Pede também o som da aba/tela (quando o navegador oferece), sem as vozes da própria chamada.
    const stream = await navigator.mediaDevices.getDisplayMedia(opcoesCapturaTela(modo));
    if (!this.atual || this.local.tela) {
      for (const t of stream.getTracks()) t.stop(); // saiu da chamada (ou já compartilhou) enquanto escolhia
      return;
    }
    this.local.tela = stream;
    this.modoTelaAtivo = modo;
    this.aplicarDicaTela();
    // O usuário pode parar pelo botão "Parar compartilhamento" do próprio navegador.
    this.aoTerminar(stream, () => this.pararLocal('tela'));
    this.anunciar();
    this.mudou();
    await this.app.config.definir({ modoTela: modo });
  }

  /**
   * Troca o modo (e o salva). Compartilhando, ajusta a captura e reenvia a tela a quem assiste:
   * as cópias novas saem com o codec e os parâmetros do modo novo.
   */
  async definirModoTela(modo) {
    modo = modoTelaValido(modo);
    await this.app.config.definir({ modoTela: modo });
    if (!this.local.tela || modo === this.modoTelaAtivo) return this.mudou();
    this.modoTelaAtivo = modo;
    const track = this.local.tela.getVideoTracks()[0];
    await track?.applyConstraints?.(restricoesTela(modo)).catch((err) => console.warn('[voz] modo da tela', err));
    this.aplicarDicaTela();
    for (const [chave, e] of [...this.envios]) if (e.tipo === 'tela') this.pararEnvio(chave);
    this.reconciliar();
  }

  /** contentHint na faixa original: as cópias enviadas a cada um herdam (e net/video.js reforça). */
  aplicarDicaTela() {
    const dica = PERFIS_TELA[this.modoTelaAtivo]?.contentHint;
    for (const t of this.local.tela?.getVideoTracks() ?? []) if (dica && 'contentHint' in t) t.contentHint = dica;
  }

  pararLocal(tipo) {
    if (!this.local[tipo]) return;
    this.desligarLocal(tipo);
    for (const [chave, e] of [...this.envios]) if (e.tipo === tipo) this.pararEnvio(chave);
    // Compartilhar de novo começa sem espectadores: cada um decide se quer assistir outra vez.
    if (SOB_DEMANDA.includes(tipo)) this.sala?.esquecerPedidos?.(tipo);
    if (this.atual) this.anunciar();
    this.mudou();
  }

  desligarLocal(tipo) {
    for (const t of this.local[tipo]?.getTracks() ?? []) t.stop();
    this.local[tipo] = null;
    if (tipo === 'tela') this.modoTelaAtivo = null;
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

    // Envia cada mídia local ativa para cada participante que ainda não a recebe (as sob demanda, só se pediu).
    const quer = (p, tipo) => !SOB_DEMANDA.includes(tipo) || !!p.ver?.includes(tipo);
    for (const [peerId, p] of presentes) {
      for (const tipo of TIPOS) {
        const chave = chaveDe(peerId, tipo);
        if (!this.local[tipo] || this.envios.has(chave) || !quer(p, tipo)) continue;
        // Um clone por peer: sessao.stop() encerra as tracks do stream que recebeu.
        const stream = this.local[tipo].clone();
        const sessao = this.sala.enviarMidia(peerId, stream, { canal: this.atual.canal, tipo }, { modoTela: this.modoTelaAtivo });
        if (sessao) this.envios.set(chave, { sessao, stream, tipo, peerId });
      }
    }
    for (const [chave, e] of [...this.envios]) {
      const p = presentes.get(e.peerId);
      if (!p || !this.local[e.tipo] || !quer(p, e.tipo)) this.pararEnvio(chave);
    }

    // Remove o que recebemos de quem saiu, ou que desligou a câmera/tela.
    for (const [chave, r] of [...this.recebidos]) {
      const p = presentes.get(r.peerId);
      const desligou = r.tipo !== 'audio' && p && this.flags.get(r.peerId)?.[r.tipo] && !p[r.tipo];
      if (!p || desligou) this.pararRecebido(chave);
    }
    // Quem saiu ou parou de compartilhar: deixo de assistir (se voltar a compartilhar, aparece o "Assistir").
    for (const chave of [...this.assistindo]) {
      const i = chave.lastIndexOf('|');
      const peerId = chave.slice(0, i);
      const tipo = chave.slice(i + 1);
      const p = presentes.get(peerId);
      if (p && p[tipo]) continue;
      this.assistindo.delete(chave);
      this.pararRecebido(chave);
      if (p) this.pedirVer(peerId);
    }
    this.flags = new Map([...presentes].map(([id, p]) => [id, { camera: p.camera, tela: p.tela }]));
    this.avisarEntradasESaidas(presentes);

    this.aplicarMudo();
    this.mudou();
  }

  // ---------- avisos de entrada e saída ----------

  /** Toco os sons de entrada e saída no canal de voz? */
  get avisosVoz() {
    return this.pref('avisosVoz') !== false;
  }

  async definirAvisosVoz(ligado) {
    await this.app.config.definir({ avisosVoz: !!ligado });
    this.mudou();
  }

  /** Leio em voz alta o nome de quem entra no canal de voz? */
  get lerNomesVoz() {
    return this.pref('lerNomesVoz') !== false;
  }

  async definirLerNomesVoz(ligado) {
    await this.app.config.definir({ lerNomesVoz: !!ligado });
    if (ligado) this.leitor.preparar();
    else {
      this.cancelarLeitura();
      this.leitor.calar();
    }
    this.mudou();
  }

  /**
   * Compara quem está no canal com a última vez, pela chave pública (uma reconexão pode trocar o peerId,
   * e a mesma pessoa em dois aparelhos conta uma vez só). A primeira vez só registra quem já estava.
   * A saída espera TOLERANCIA_SAIDA_MS: quem volta antes disso (reconexão rápida) não gera aviso.
   */
  avisarEntradasESaidas(presentes) {
    const eu = this.app.eu;
    const agora = new Set();
    for (const p of presentes.values()) if (p.autor && p.autor !== eu) agora.add(p.autor);
    const antes = this.presentesVoz;
    this.presentesVoz = agora;
    if (!antes) return;

    const entraram = [];
    for (const autor of agora) {
      if (antes.has(autor)) continue;
      const pendente = this.saidasPendentes.get(autor);
      if (pendente) {
        clearTimeout(pendente); // voltou a tempo: nem saída nem entrada
        this.saidasPendentes.delete(autor);
      } else entraram.push(autor);
    }
    for (const autor of antes) {
      if (agora.has(autor) || this.saidasPendentes.has(autor)) continue;
      const timer = setTimeout(() => {
        this.saidasPendentes.delete(autor);
        if (this.presentesVoz && !this.presentesVoz.has(autor)) {
          this.tocarAviso('saiu');
          this.agendarLeitura('saiu', [autor]);
        }
      }, TOLERANCIA_SAIDA_MS);
      this.saidasPendentes.set(autor, timer);
    }
    if (entraram.length) {
      this.tocarAviso('entrou');
      this.agendarLeitura('entrou', entraram);
    }
  }

  /** Junta quem entrou ou saiu ('entrou' | 'saiu') na janela de leitura; ao fim dela, lê tudo de uma vez. */
  agendarLeitura(tipo, autores, agora = Date.now()) {
    if (!this.lerNomesVoz || this.surdo) return;
    for (const autor of autores) {
      if (agora - (this.ultimaLeitura.get(`${tipo}|${autor}`) ?? -Infinity) < REPETICAO_LEITURA_MS) continue;
      this.leituraPendente[tipo].add(autor);
    }
    if ((this.leituraPendente.entrou.size || this.leituraPendente.saiu.size) && !this.timerLeitura) {
      this.timerLeitura = setTimeout(() => this.lerEntradasESaidas(), JANELA_LEITURA_MS);
    }
  }

  /**
   * Lê quem entrou e continua no canal, e quem saiu e não voltou: "Ana acabou de entrar na chamada. Bia saiu da chamada."
   * Quem entrou e saiu (ou saiu e voltou) dentro da janela não é lido.
   */
  lerEntradasESaidas(agora = Date.now()) {
    this.timerLeitura = null;
    const presentes = this.presentesVoz;
    const entraram = [...this.leituraPendente.entrou].filter((a) => presentes?.has(a));
    const sairam = [...this.leituraPendente.saiu].filter((a) => presentes && !presentes.has(a));
    this.leituraPendente.entrou.clear();
    this.leituraPendente.saiu.clear();
    if ((!entraram.length && !sairam.length) || !this.atual || this.surdo || !this.lerNomesVoz) return false;
    for (const a of entraram) this.ultimaLeitura.set(`entrou|${a}`, agora);
    for (const a of sairam) this.ultimaLeitura.set(`saiu|${a}`, agora);
    const nomes = (autores) => autores.map((a) => this.nomeNaVoz(a));
    const texto = [entraram.length && fraseEntrada(nomes(entraram)), sairam.length && fraseSaida(nomes(sairam))].filter(Boolean).join(' ');
    return this.leitor.falar(texto, { volume: this.volumeSons });
  }

  cancelarLeitura() {
    clearTimeout(this.timerLeitura);
    this.timerLeitura = null;
    this.leituraPendente.entrou.clear();
    this.leituraPendente.saiu.clear();
  }

  /** Apelido de alguém no grupo da chamada (ou do contato); null se não souber (lê "Alguém", nunca a chave). */
  nomeNaVoz(autor) {
    const membro = this.app.grupos?.get(this.atual?.grupo)?.estado?.membros?.get(autor);
    return membro?.nome ?? this.app.contatos?.registro?.(autor)?.nome ?? null;
  }

  /** Toca o aviso de entrada ou saída ('entrou' | 'saiu') na chamada. Ensurdecido, não toca. */
  tocarAviso(tipo, agora = Date.now()) {
    if (!this.atual || !this.ctx || !this.avisosVoz || this.surdo) return false;
    if (agora - this.ultimoAviso < INTERVALO_AVISO_MS) return false;
    this.ultimoAviso = agora;
    try {
      tocarNotas(this.ctx, this.prepararSaidaSons().ganho, AVISOS[tipo]);
    } catch {} // sem Web Audio (testes, nó sempre ligado): fica sem som
    return true;
  }

  /**
   * Aviso da minha própria saída. O contexto da chamada fecha ao sair (e cortaria o som),
   * então toca num contexto à parte, no mesmo alto-falante e volume, que fecha logo depois.
   */
  avisarMinhaSaida() {
    if (!this.avisosVoz || this.surdo || typeof AudioContext === 'undefined') return;
    try {
      const ctx = new AudioContext();
      const saida = this.pref('altoFalanteId');
      if (saida && typeof ctx.setSinkId === 'function') ctx.setSinkId(saida).catch(() => {});
      const ganho = ctx.createGain();
      ganho.gain.value = this.volumeSons;
      ganho.connect(ctx.destination);
      tocarNotas(ctx, ganho, AVISOS.saiu);
      setTimeout(() => ctx.close().catch(() => {}), 600);
    } catch {}
  }

  receberMidia({ peerId, stream, meta }) {
    if (!this.atual || meta?.canal !== this.atual.canal) return;
    const tipo = TIPOS.includes(meta?.tipo) ? meta.tipo : 'audio';
    const chave = chaveDe(peerId, tipo);
    // Sob demanda e não pedido (ex.: parei de assistir enquanto a renegociação já vinha): ignora.
    // Quem transmite encerra o envio ao receber o pedido atualizado.
    if (SOB_DEMANDA.includes(tipo) && !this.assistindo.has(chave)) return;
    this.pararRecebido(chave);

    let audio = null;
    if (stream.getAudioTracks().length) {
      audio = new Audio();
      audio.srcObject = stream;
      this.aplicarSaida(audio);
      tocar(audio);
    }
    const r = { peerId, autor: this.sala.autorDe?.(peerId) ?? null, tipo, stream, audio, reforco: null };
    this.recebidos.set(chave, r);
    this.ajustarAudio(r);
    if (tipo === 'audio') this.medir(peerId, stream);
    this.aoTerminar(stream, () => {
      if (this.recebidos.get(chave)?.stream === stream) {
        this.pararRecebido(chave);
        this.mudou();
      }
    });
    this.mudou();
  }

  // ---------- mídias sob demanda (tela) ----------

  /** Estou assistindo (pedi para receber) esta mídia sob demanda deste peer? */
  assistindoA(peerId, tipo = 'tela') {
    return this.assistindo.has(chaveDe(peerId, tipo));
  }

  /** Pede para receber a tela (ou outra mídia sob demanda) de um participante. */
  assistir(peerId, tipo = 'tela') {
    const chave = chaveDe(peerId, tipo);
    if (!this.atual || !SOB_DEMANDA.includes(tipo) || this.assistindo.has(chave)) return;
    this.assistindo.add(chave);
    this.pedirVer(peerId);
    this.mudou();
  }

  /** Deixa de receber: some daqui na hora, e quem transmite para de enviar ao receber o pedido. */
  pararDeAssistir(peerId, tipo = 'tela') {
    const chave = chaveDe(peerId, tipo);
    if (!this.assistindo.delete(chave)) return;
    this.pararRecebido(chave);
    this.pedirVer(peerId);
    this.mudou();
  }

  /** Manda a este peer a lista completa do que quero dele. */
  pedirVer(peerId) {
    if (!this.atual) return;
    const tipos = SOB_DEMANDA.filter((t) => this.assistindo.has(chaveDe(peerId, t)));
    this.sala.pedirMidia?.(peerId, this.atual.canal, tipos);
  }

  pararEnvio(chave) {
    this.envios.get(chave)?.sessao.stop();
    this.envios.delete(chave);
  }

  pararRecebido(chave) {
    const r = this.recebidos.get(chave);
    if (!r) return;
    this.desfazerReforco(r, false);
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
    // Silenciado por um admin: não dá para se desmutar (mutar continua valendo, para quando liberarem).
    if (this.silenciado && this.mudo) return;
    this.mudo = !this.mudo;
    this.aplicarMudo();
    if (this.atual) this.anunciar(); // os outros veem o ícone de mudo
    this.mudou();
  }

  /** Ensurdecer também silencia o microfone (como no Discord). */
  alternarSurdo() {
    this.surdo = !this.surdo;
    if (this.surdo) {
      this.cancelarLeitura();
      this.leitor.calar();
    }
    this.aplicarAudio();
    this.aplicarMudo();
    if (this.atual) this.anunciar(); // os outros veem o ícone de ensurdecido
    this.mudou();
  }

  /**
   * Liga/desliga o microfone local (mudo) e as cópias enviadas (transmitindo). O local fica ligado
   * mesmo fora do "apertar para falar" e abaixo do limiar: é ele que mede o volume.
   */
  aplicarMudo() {
    const ligado = !(this.mudo || this.surdo || this.silenciado);
    for (const t of this.local.audio?.getAudioTracks() ?? []) t.enabled = ligado;
    // Com efeito, o medidor lê o áudio de antes dele: muta esse também.
    const medido = this.microfone?.medido;
    if (medido && medido !== this.local.audio) for (const t of medido.getAudioTracks()) t.enabled = ligado;
    const envia = this.transmitindo;
    for (const e of this.envios.values()) {
      if (e.tipo === 'audio') for (const t of e.stream.getAudioTracks()) t.enabled = envia;
    }
  }

  /** Mudou algo que o app sabe e a voz não (ex.: um admin me silenciou): reaplica. */
  atualizar() {
    if (!this.atual) return;
    this.aplicarMudo();
    this.aplicarAudio();
    this.baixarSons(); // pode ter chegado um som novo
    this.mudou();
  }

  // ---------- efeitos sonoros ----------

  /** Volume dos efeitos sonoros (0..1), para todos os sons. */
  get volumeSons() {
    const v = this.pref('volumeSons');
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
  }

  /** Ouço os sons tocados pelos outros? */
  get sonsDosOutros() {
    return this.pref('sonsDosOutros') !== false;
  }

  sonsMutadosPorMim(autor) {
    return (this.pref('sonsMutadosPorMim') ?? []).includes(autor);
  }

  /** Silencia (ou volta a ouvir) os efeitos sonoros de uma pessoa, só para mim. */
  async alternarSonsMutadosPorMim(autor) {
    const lista = this.pref('sonsMutadosPorMim') ?? [];
    await this.app.config.definir({ sonsMutadosPorMim: lista.includes(autor) ? lista.filter((x) => x !== autor) : [...lista, autor] });
    this.mudou();
  }

  async definirVolumeSons(volume) {
    const v = Math.min(1, Math.max(0, Number(volume) || 0));
    await this.app.config.definir({ volumeSons: Math.round(v * 100) / 100 });
    if (this.saidaSons) this.saidaSons.ganho.gain.value = v;
    this.mudou();
  }

  async definirSonsDosOutros(ligado) {
    await this.app.config.definir({ sonsDosOutros: !!ligado });
    this.mudou();
  }

  /** Já posso tocar outro som (sem ser ignorado pelos outros)? */
  podeTocarSom(agora = Date.now()) {
    return agora - (this.ultimoSom.get(this.app.eu) ?? 0) >= INTERVALO_SOM_LOCAL_MS;
  }

  /**
   * Toca um som do grupo (meu, local = true, ou de quem está no canal). Devolve se tocou/vai tocar:
   * do meu, true também quando estou ensurdecido (os outros ouvem), para o app avisar a sala.
   */
  async tocarSom(som, { autor, peerId = null, local = false } = {}) {
    if (!this.atual || !this.ctx) return false;
    const agora = Date.now();
    if (local) {
      if (!this.podeTocarSom(agora)) return false;
    } else {
      if (this.surdo || !this.sonsDosOutros || this.calado(autor) || this.sonsMutadosPorMim(autor)) return false;
      if (agora - (this.ultimoSom.get(autor) ?? 0) < INTERVALO_SOM_MS) return false;
    }
    this.ultimoSom.set(autor, agora);
    let pronto;
    try {
      pronto = await this.carregarSom(som);
    } catch (err) {
      if (local) throw err;
      return false;
    }
    if (!this.atual) return false;
    // O de outra pessoa que demorou para ficar pronto (ex.: ainda baixando) não toca: chegaria fora de hora.
    if (!local && Date.now() - agora > ATRASO_MAX_SOM_MS) return false;
    if (this.surdo) return local;
    if (this.sonsTocando.size >= MAX_SONS_JUNTOS) return local;
    this.reproduzir(pronto, { chave: local ? 'eu' : peerId, emoji: som.emoji });
    return true;
  }

  /** Decodifica um som (baixando o arquivo, se preciso). Guarda os últimos CACHE_SONS na memória. */
  async carregarSom(som) {
    const cache = this.sonsDecodificados.get(som.hash);
    if (cache) {
      this.sonsDecodificados.delete(som.hash);
      this.sonsDecodificados.set(som.hash, cache); // vai para o fim: usado agora
      return cache;
    }
    const ctx = this.ctx;
    const blob = await this.app.obterArquivo(this.atual.grupo, { hash: som.hash, nome: som.nome, tamanho: som.tamanho, mime: som.mime });
    const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
    const canais = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    const pronto = { buffer, ganho: ganhoNormalizado(canais) };
    if (this.ctx !== ctx) return pronto;
    this.sonsDecodificados.set(som.hash, pronto);
    while (this.sonsDecodificados.size > CACHE_SONS) this.sonsDecodificados.delete(this.sonsDecodificados.keys().next().value);
    return pronto;
  }

  /** Saída comum dos sons: GainNode (volume dos sons) -> <audio>, que respeita o alto-falante escolhido. */
  prepararSaidaSons() {
    if (this.saidaSons) return this.saidaSons;
    const ganho = this.ctx.createGain();
    ganho.gain.value = this.volumeSons;
    const destino = this.ctx.createMediaStreamDestination();
    ganho.connect(destino);
    const audio = new Audio();
    audio.srcObject = destino.stream;
    this.aplicarSaida(audio);
    tocar(audio);
    this.saidaSons = { ganho, audio };
    return this.saidaSons;
  }

  /**
   * Toca o som e marca quem tocou (`chave` de voz: 'eu' ou peerId) em somDe() enquanto ele toca:
   * a interface mostra um anel laranja e um balão com o emoji. Só marca o que de fato toca aqui.
   */
  reproduzir({ buffer, ganho }, { chave = null, emoji = null } = {}) {
    const saida = this.prepararSaidaSons();
    const fonte = this.ctx.createBufferSource();
    fonte.buffer = buffer;
    const normalizar = this.ctx.createGain();
    normalizar.gain.value = ganho;
    fonte.connect(normalizar);
    normalizar.connect(saida.ganho);
    this.sonsTocando.add(fonte);
    if (chave) this.tocandoPor.set(chave, { fonte, emoji, id: ++this.idSom });
    fonte.onended = () => {
      this.sonsTocando.delete(fonte);
      normalizar.disconnect();
      if (chave && this.tocandoPor.get(chave)?.fonte === fonte) {
        this.tocandoPor.delete(chave);
        this.mudou();
      }
    };
    fonte.start(0, 0, MAX_SOM_MS / 1000); // corta em 5 s, mesmo que o arquivo seja maior
    if (chave) this.mudou();
  }

  /** Som que esta pessoa (chave de voz) está tocando agora: { emoji, id } (id muda a cada som), ou null. */
  somDe(chave) {
    const t = this.tocandoPor.get(chave);
    return t ? { emoji: t.emoji, id: t.id } : null;
  }

  /** Para os sons e solta a saída (ao sair da chamada). */
  pararSons() {
    for (const f of this.sonsTocando) {
      try {
        f.stop();
      } catch {}
    }
    this.sonsTocando.clear();
    this.tocandoPor.clear();
    if (this.saidaSons) {
      this.saidaSons.audio.pause();
      this.saidaSons.audio.srcObject = null;
      this.saidaSons = null;
    }
    this.sonsDecodificados.clear();
    this.ultimoSom.clear();
    this.sonsBaixados.clear();
  }

  /** Baixa (sem decodificar) os sons do grupo que ainda não estão no aparelho, para tocarem na hora. */
  baixarSons() {
    if (!this.atual) return;
    const grupo = this.atual.grupo;
    const s = this.app.grupos?.get(grupo)?.estado;
    if (!s?.sonsAtivos) return;
    for (const som of s.sons?.values() ?? []) {
      if (this.sonsBaixados.has(som.hash)) continue;
      this.sonsBaixados.add(som.hash);
      this.app
        .obterArquivo?.(grupo, { hash: som.hash, nome: som.nome, tamanho: som.tamanho, mime: som.mime })
        ?.catch?.(() => this.sonsBaixados.delete(som.hash)); // ninguém online com o arquivo: tenta de novo depois
    }
  }

  // ---------- apertar para falar ----------

  /** Tecla/botão de "apertar para falar" apertado (true) ou solto (false). */
  apertarPtt(apertado) {
    clearTimeout(this.timerPtt);
    this.timerPtt = null;
    const definir = (v) => {
      if (this.ptt === v) return;
      this.ptt = v;
      this.aplicarMudo();
      this.mudou();
    };
    if (apertado) definir(true);
    else if (this.ptt) this.timerPtt = setTimeout(() => definir(false), SOLTAR_PTT_MS);
  }

  /** Modo do microfone: 'voz' (detecção de voz) ou 'ptt' (apertar para falar). */
  async definirModoMic(modo) {
    await this.app.config.definir({ modoMic: modo === 'ptt' ? 'ptt' : 'voz' });
    this.ptt = false;
    this.aplicarMudo();
    this.mudou();
  }

  /** Sensibilidade: null = automática; número = limiar em dB (LIMIAR_MIN_DB..LIMIAR_MAX_DB). */
  async definirLimiar(db) {
    const valor = Number.isFinite(db) ? Math.min(LIMIAR_MAX_DB, Math.max(LIMIAR_MIN_DB, Math.round(db))) : null;
    await this.app.config.definir({ limiarMic: valor });
    this.aplicarMudo();
    this.mudou();
  }

  /** Volume atual do meu microfone em dB (para o medidor das configurações), ou null fora de chamada. */
  nivelLocal() {
    const analisador = this.medidores.get('eu');
    return analisador ? emDb(picoRms(analisador)) : null;
  }

  // ---------- volume por pessoa ----------

  volumeDe(autor) {
    const v = this.pref('volumes')?.[autor];
    return Number.isFinite(v) ? Math.min(VOLUME_MAX, Math.max(0, v)) : 1;
  }

  mutadoPorMim(autor) {
    return (this.pref('mutadosPorMim') ?? []).includes(autor);
  }

  /** Volume de uma pessoa (0..VOLUME_MAX; 1 = normal), só para mim. */
  async definirVolume(autor, volume) {
    const v = Math.min(VOLUME_MAX, Math.max(0, Number(volume) || 0));
    const volumes = { ...this.pref('volumes') };
    if (Math.abs(v - 1) < 0.005) delete volumes[autor];
    else volumes[autor] = Math.round(v * 100) / 100;
    await this.app.config.definir({ volumes });
    this.aplicarAudio();
    this.mudou();
  }

  /** Silencia (ou volta a ouvir) uma pessoa só para mim. */
  async alternarMutadoPorMim(autor) {
    const lista = this.pref('mutadosPorMim') ?? [];
    await this.app.config.definir({ mutadosPorMim: lista.includes(autor) ? lista.filter((x) => x !== autor) : [...lista, autor] });
    this.aplicarAudio();
    this.mudou();
  }

  aplicarAudio() {
    for (const r of this.recebidos.values()) this.ajustarAudio(r);
  }

  /** O microfone dessa pessoa não deve tocar aqui (silenciada por mim ou por um admin)? */
  calado(autor) {
    return this.mutadoPorMim(autor) || this.silenciadoNoGrupo(autor);
  }

  ajustarAudio(r) {
    if (!r.audio) return;
    const doMic = r.tipo === 'audio';
    r.audio.muted = this.surdo || (doMic && this.calado(r.autor));
    const volume = doMic ? this.volumeDe(r.autor) : 1;
    if (volume > 1 && this.ctx?.createGain && this.ctx.createMediaStreamDestination) {
      if (!r.reforco) {
        // O Chrome só entrega áudio WebRTC remoto ao WebAudio se o stream também estiver num elemento de mídia.
        const fonte = new Audio();
        fonte.muted = true;
        fonte.srcObject = r.stream;
        tocar(fonte);
        const origem = this.ctx.createMediaStreamSource(r.stream);
        const ganho = this.ctx.createGain();
        const destino = this.ctx.createMediaStreamDestination();
        origem.connect(ganho);
        ganho.connect(destino);
        r.reforco = { fonte, origem, ganho };
        r.audio.srcObject = destino.stream;
        tocar(r.audio);
      }
      r.reforco.ganho.gain.value = volume;
      r.audio.volume = 1;
    } else {
      this.desfazerReforco(r, true);
      r.audio.volume = Math.min(1, volume);
    }
  }

  desfazerReforco(r, voltarAoNormal) {
    if (!r.reforco) return;
    const { fonte, origem } = r.reforco;
    r.reforco = null;
    try {
      origem.disconnect();
    } catch {}
    fonte.pause();
    fonte.srcObject = null;
    if (voltarAoNormal && r.audio) {
      r.audio.srcObject = r.stream;
      tocar(r.audio);
    }
  }

  // ---------- indicador de fala ----------

  medir(chave, stream) {
    if (!this.ctx || !stream.getAudioTracks().length) return;
    const analisador = this.ctx.createAnalyser();
    analisador.fftSize = AMOSTRAS_MEDICAO;
    this.ctx.createMediaStreamSource(stream).connect(analisador);
    this.medidores.set(chave, analisador);
  }

  /** Chamada a cada INTERVALO_MEDICAO_MS: quem passou do limiar de volume (ou passou há pouco) está falando. */
  atualizarFala(agoraMs = Date.now()) {
    const buf = new Float32Array(AMOSTRAS_MEDICAO);
    const agora = new Set();
    const autorDe = new Map([...this.recebidos.values()].filter((r) => r.tipo === 'audio').map((r) => [r.peerId, r.autor]));
    let aberta = false;
    for (const [chave, analisador] of this.medidores) {
      const eu = chave === 'eu';
      // Mudo, ensurdecido ou silenciado: o próprio microfone não acende (nem o resto de som de antes de mutar).
      // De quem eu não ouço (silenciado por mim ou por um admin), também não.
      if (eu ? this.mudo || this.surdo || this.silenciado : this.calado(autorDe.get(chave))) {
        this.ultimaFala.delete(chave);
        continue;
      }
      const limiar = eu ? this.limiarManual ?? LIMIAR_FALA_EU : LIMIAR_FALA;
      if (picoRms(analisador, buf) > limiar) this.ultimaFala.set(chave, agoraMs);
      if (agoraMs - (this.ultimaFala.get(chave) ?? -Infinity) >= SEGURAR_FALA_MS) continue;
      if (eu) aberta = true;
      // No "apertar para falar", eu só acendo quando estou transmitindo.
      if (!eu || !this.modoPtt || this.ptt) agora.add(chave);
    }
    if (aberta !== this.vozAberta) {
      this.vozAberta = aberta;
      if (this.limiarManual != null && !this.modoPtt) this.aplicarMudo();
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
