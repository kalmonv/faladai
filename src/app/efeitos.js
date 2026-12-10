// Efeitos de voz: o microfone (já com a supressão de ruído) passa por um pequeno grafo de Web Audio
// antes de ser enviado. Quem ouve recebe só o áudio modificado; nada disso vai para o log ou a presença.
//
//   microfone -> supressor (supressor.js) -> volume -> [efeito] -> limitador -> MediaStreamDestination -> envio aos peers
//
// O volume é o "volume do microfone" das configurações (ganho de software: 1 = normal). O limitador
// segura os picos para o reforço não estourar (distorcer) quando a pessoa fala alto.
//
// A cadeia é montada uma vez por microfone e o efeito é trocado dentro dela (trocar()), sem mudar o
// stream de saída: os envios continuam os mesmos e a troca é instantânea.
//
// Quase todos os efeitos usam só nós nativos (filtros, atrasos, convolução, oscilador). Os que mudam o
// tom (marcados com `tom`) precisam do AudioWorklet de tom.worklet.js, cuja URL vem de fora
// (voz.js resolve com ?url), para este módulo também carregar em Node (testes).

export const EFEITOS = [
  { id: 'nenhum', nome: 'Normal', icone: 'icon-[lucide--mic]', descricao: 'Sua voz, sem efeito.' },
  { id: 'robo', nome: 'Robô', icone: 'icon-[lucide--bot]', descricao: 'Metálica e vibrante.' },
  { id: 'grave', nome: 'Grave', icone: 'icon-[lucide--chevrons-down]', descricao: 'Voz de monstro: bem mais grossa.', tom: true },
  { id: 'esquilo', nome: 'Esquilo', icone: 'icon-[lucide--squirrel]', descricao: 'Fina e acelerada.', tom: true },
  { id: 'radio', nome: 'Rádio', icone: 'icon-[lucide--radio]', descricao: 'Walkie-talkie: abafada e chiada.' },
  { id: 'eco', nome: 'Eco', icone: 'icon-[lucide--repeat]', descricao: 'Cada palavra se repete ao longe.' },
  { id: 'caverna', nome: 'Caverna', icone: 'icon-[lucide--mountain]', descricao: 'Reverberação de lugar grande e vazio.' },
  { id: 'demonio', nome: 'Demônio', icone: 'icon-[lucide--flame]', descricao: 'Grave, distorcida e com reverberação.', tom: true },
];

export const IDS_EFEITOS = EFEITOS.map((e) => e.id);
export const NOME_EFEITO = Object.fromEntries(EFEITOS.map((e) => [e.id, e.nome]));
export const efeitoValido = (id) => (IDS_EFEITOS.includes(id) ? id : 'nenhum');
/** O efeito muda o tom (precisa de AudioWorklet)? */
export const usaTom = (id) => !!EFEITOS.find((e) => e.id === id)?.tom;

export const NOME_PROCESSADOR_TOM = 'faladai-tom';

export const GANHO_MIC_MIN = 0.5;
export const GANHO_MIC_MAX = 4;
/** Volume do microfone válido (número entre os limites; 1 = normal). */
export const ganhoMicValido = (v) => (Number.isFinite(v) ? Math.min(GANHO_MIC_MAX, Math.max(GANHO_MIC_MIN, v)) : 1);
export const semitons = (s) => 2 ** (s / 12);

// ---------- peças ----------

function ganho(ctx, valor) {
  const g = ctx.createGain();
  g.gain.value = valor;
  return g;
}

function filtro(ctx, type, frequency, Q = Math.SQRT1_2) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = frequency;
  f.Q.value = Q;
  return f;
}

/** Saturação suave: quanto maior `k`, mais distorce. */
export function curvaDistorcao(k, n = 1024) {
  const curva = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curva[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curva;
}

function distorcao(ctx, k) {
  const d = ctx.createWaveShaper();
  d.curve = curvaDistorcao(k);
  d.oversample = '2x';
  return d;
}

/** Resposta ao impulso sintética (ruído com decaimento): reverberação sem baixar arquivo. */
export function respostaImpulso(ctx, segundos, decaimento) {
  const n = Math.max(1, Math.round(ctx.sampleRate * segundos));
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const dados = buf.getChannelData(0);
  for (let i = 0; i < n; i++) dados[i] = (Math.random() * 2 - 1) * (1 - i / n) ** decaimento;
  return buf;
}

function reverberacao(ctx, segundos, decaimento) {
  const c = ctx.createConvolver();
  c.buffer = respostaImpulso(ctx, segundos, decaimento);
  return c;
}

function tom(ctx, s) {
  return new AudioWorkletNode(ctx, NOME_PROCESSADOR_TOM, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    processorOptions: { razao: semitons(s) },
  });
}

/**
 * Cada efeito vira { entrada, saida, nos, osciladores }: a cadeia liga a fonte em `entrada` e `saida` no destino.
 * `nos` são desligados ao trocar; `osciladores` também são parados.
 */
const MONTAR = {
  nenhum(ctx) {
    const g = ganho(ctx, 1);
    return { entrada: g, saida: g, nos: [g] };
  },

  // Modulação em anel (a voz multiplicada por uma senoide de 40 Hz) + um pente curto que dá o som metálico.
  robo(ctx) {
    const entrada = ganho(ctx, 1);
    const anel = ganho(ctx, 0);
    const osc = ctx.createOscillator();
    osc.frequency.value = 40;
    osc.connect(anel.gain);
    osc.start();
    const pente = ctx.createDelay(0.05);
    pente.delayTime.value = 0.008;
    const realim = ganho(ctx, 0.45);
    const saida = ganho(ctx, 1.3);
    entrada.connect(anel);
    anel.connect(saida);
    anel.connect(pente).connect(realim).connect(pente);
    pente.connect(saida);
    return { entrada, saida, nos: [entrada, anel, osc, pente, realim, saida], osciladores: [osc] };
  },

  grave(ctx) {
    const t = tom(ctx, -6);
    const corpo = filtro(ctx, 'lowshelf', 200);
    corpo.gain.value = 3;
    t.connect(corpo);
    return { entrada: t, saida: corpo, nos: [t, corpo], tom: t };
  },

  esquilo(ctx) {
    const t = tom(ctx, 7);
    return { entrada: t, saida: t, nos: [t], tom: t };
  },

  // Só a faixa do meio, com saturação.
  radio(ctx) {
    const passaAlta = filtro(ctx, 'highpass', 600);
    const passaBaixa = filtro(ctx, 'lowpass', 2800);
    const saturar = distorcao(ctx, 25);
    const saida = ganho(ctx, 0.6);
    passaAlta.connect(passaBaixa).connect(saturar).connect(saida);
    return { entrada: passaAlta, saida, nos: [passaAlta, passaBaixa, saturar, saida] };
  },

  // Voz seca + repetições a cada 300 ms, cada vez mais baixas e abafadas.
  eco(ctx) {
    const entrada = ganho(ctx, 1);
    const saida = ganho(ctx, 1);
    const atraso = ctx.createDelay(1);
    atraso.delayTime.value = 0.3;
    const abafar = filtro(ctx, 'lowpass', 2500);
    const realim = ganho(ctx, 0.4);
    const molhado = ganho(ctx, 0.5);
    entrada.connect(saida);
    entrada.connect(atraso).connect(abafar).connect(realim).connect(atraso);
    abafar.connect(molhado).connect(saida);
    return { entrada, saida, nos: [entrada, saida, atraso, abafar, realim, molhado] };
  },

  caverna(ctx) {
    const entrada = ganho(ctx, 1);
    const saida = ganho(ctx, 1);
    const seco = ganho(ctx, 0.8);
    const rev = reverberacao(ctx, 2.5, 3);
    const molhado = ganho(ctx, 0.55);
    entrada.connect(seco).connect(saida);
    entrada.connect(rev).connect(molhado).connect(saida);
    return { entrada, saida, nos: [entrada, saida, seco, rev, molhado] };
  },

  demonio(ctx) {
    const t = tom(ctx, -9);
    const saturar = distorcao(ctx, 6);
    const saida = ganho(ctx, 0.9);
    const seco = ganho(ctx, 0.85);
    const rev = reverberacao(ctx, 1.4, 2.5);
    const molhado = ganho(ctx, 0.4);
    t.connect(saturar);
    saturar.connect(seco).connect(saida);
    saturar.connect(rev).connect(molhado).connect(saida);
    return { entrada: t, saida, nos: [t, saturar, saida, seco, rev, molhado], tom: t };
  },
};

function desmontar(montado) {
  for (const o of montado.osciladores ?? []) {
    try {
      o.stop();
    } catch {}
  }
  montado.tom?.port?.postMessage('parar');
  for (const n of montado.nos) n.disconnect();
}

const contextosComTom = new WeakMap(); // ctx -> Promise do addModule

function prepararTom(ctx, url) {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) {
    return Promise.reject(new Error('Este navegador não suporta mudar o tom (AudioWorklet)'));
  }
  if (!url) return Promise.reject(new Error('Processador de tom indisponível'));
  let p = contextosComTom.get(ctx);
  if (!p) {
    p = ctx.audioWorklet.addModule(url);
    contextosComTom.set(ctx, p);
    p.catch(() => contextosComTom.delete(ctx)); // permite tentar de novo
  }
  return p;
}

/** O navegador consegue rodar este efeito? */
export function suportaEfeito(id) {
  return !usaTom(id) || (typeof AudioWorkletNode !== 'undefined' && typeof AudioContext !== 'undefined');
}

/** Compressor rápido e forte logo abaixo de 0 dBFS: na prática, um limitador de picos. */
function limitador(ctx) {
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = -3;
  c.knee.value = 0;
  c.ratio.value = 20;
  c.attack.value = 0.002;
  c.release.value = 0.1;
  return c;
}

/**
 * Monta a cadeia de efeito sobre `entrada` (o microfone já filtrado).
 * @param {AudioContext} ctx
 * @param {MediaStream} entrada
 * @param {string} efeito
 * @param {{ urlTom?: string, ganho?: number }} [o] URL de tom.worklet.js (para os efeitos que mudam o tom)
 *   e volume do microfone (1 = normal)
 * @returns {Promise<{ stream: MediaStream, efeito: string, trocar(id: string): Promise<void>, definirGanho(v: number): void, destruir(): void }>}
 */
export async function criarCadeiaEfeito(ctx, entrada, efeito, { urlTom, ganho: g = 1 } = {}) {
  const origem = ctx.createMediaStreamSource(entrada);
  const fonte = ganho(ctx, ganhoMicValido(g));
  const limite = limitador(ctx);
  const destino = ctx.createMediaStreamDestination();
  origem.connect(fonte);
  limite.connect(destino);
  let atual = null;

  const fechar = () => {
    origem.disconnect();
    fonte.disconnect();
    limite.disconnect();
    for (const t of destino.stream.getTracks()) t.stop();
  };

  const cadeia = {
    stream: destino.stream,
    efeito: null,
    /** Muda o volume do microfone na hora. */
    definirGanho(v) {
      fonte.gain.setTargetAtTime(ganhoMicValido(v), ctx.currentTime, 0.02);
    },
    /** Troca o efeito sem mudar o stream de saída. Se falhar, o anterior continua. */
    async trocar(id) {
      const novo = efeitoValido(id);
      if (novo === cadeia.efeito) return;
      if (usaTom(novo)) await prepararTom(ctx, urlTom);
      const montado = MONTAR[novo](ctx);
      montado.saida.connect(limite);
      fonte.connect(montado.entrada);
      if (atual) {
        fonte.disconnect(atual.entrada);
        desmontar(atual);
      }
      atual = montado;
      cadeia.efeito = novo;
    },
    destruir() {
      if (atual) desmontar(atual);
      atual = null;
      fechar();
    },
  };

  try {
    await cadeia.trocar(efeito);
  } catch (err) {
    fechar();
    throw err;
  }
  return cadeia;
}
