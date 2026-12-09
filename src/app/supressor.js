// Supressão de ruído por IA, em WebAssembly rodando num AudioWorklet. Dois motores:
//
//   - RNNoise (@sapphi-red/web-noise-suppressor): leve (~115 KB gzip), CPU baixa. Padrão.
//   - DeepFilterNet3 (denoise-voice-clarity): bem melhor com ruído variável, mas o .wasm
//     (modelo embutido) tem ~10 MB gzip e usa bem mais CPU. Também aplica um ajuste de
//     clareza (EQ + controle de ganho), então o controle de ganho do navegador fica desligado.
//
//   microfone -> MediaStreamSource -> nó do worklet -> MediaStreamDestination -> stream filtrado
//
// Cada biblioteca e seu .wasm só são baixados na primeira vez que o motor é usado.
// Os dois assumem 48 kHz: o AudioContext que recebe o filtro deve ser criado com sampleRate 48000.

export const MOTORES = ['rnnoise', 'deepfilter'];
export const MOTOR_PADRAO = 'rnnoise';

/** O navegador tem o necessário para rodar o motor? */
export function suportaMotor(motor) {
  const base = typeof AudioWorkletNode !== 'undefined' && typeof WebAssembly === 'object';
  // O DeepFilterNet compila o .wasm com compileStreaming.
  return motor === 'deepfilter' ? base && typeof WebAssembly.compileStreaming === 'function' : base;
}

/** Monta o filtro do motor escolhido sobre o stream do microfone. */
export function criarFiltro(ctx, entrada, motor = MOTOR_PADRAO) {
  return motor === 'deepfilter' ? criarFiltroDeepFilter(ctx, entrada) : criarFiltroRnnoise(ctx, entrada);
}

import rnnoiseWorkletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import rnnoiseWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import rnnoiseSimdWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';

export const TAXA_RNNOISE = 48000;

/** O navegador tem o necessário para rodar o filtro? */
export function suportaRnnoise() {
  return suportaMotor('rnnoise');
}

let carregamento = null; // Promise<{ RnnoiseWorkletNode, wasm }> compartilhada
const contextosPreparados = new WeakSet();

function carregar() {
  carregamento ??= (async () => {
    const lib = await import('@sapphi-red/web-noise-suppressor');
    const wasm = await lib.loadRnnoise({ url: rnnoiseWasmUrl, simdUrl: rnnoiseSimdWasmUrl });
    return { RnnoiseWorkletNode: lib.RnnoiseWorkletNode, wasm };
  })();
  // Se falhar (ex.: rede), permite tentar de novo depois.
  carregamento.catch(() => (carregamento = null));
  return carregamento;
}

/**
 * Monta o filtro sobre o stream do microfone.
 * @returns {Promise<{ stream: MediaStream, destruir: () => void }>}
 */
export async function criarFiltroRnnoise(ctx, entrada) {
  if (!suportaRnnoise()) throw new Error('AudioWorklet/WebAssembly indisponível');
  if (ctx.sampleRate !== TAXA_RNNOISE) throw new Error(`RNNoise precisa de ${TAXA_RNNOISE} Hz (contexto em ${ctx.sampleRate} Hz)`);

  const { RnnoiseWorkletNode, wasm } = await carregar();
  if (!contextosPreparados.has(ctx)) {
    await ctx.audioWorklet.addModule(rnnoiseWorkletUrl);
    contextosPreparados.add(ctx);
  }

  const fonte = ctx.createMediaStreamSource(entrada);
  // maxChannels 1: o microfone é mono. Passa uma cópia do binário para o cache nunca ser afetado
  // pelo envio ao worklet (o mesmo .wasm é reaproveitado a cada vez que o filtro é montado).
  const rnnoise = new RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary: wasm.slice(0) });
  const destino = ctx.createMediaStreamDestination();
  fonte.connect(rnnoise).connect(destino);

  return {
    stream: destino.stream,
    destruir() {
      fonte.disconnect();
      rnnoise.disconnect();
      rnnoise.destroy();
      for (const t of destino.stream.getTracks()) t.stop();
    },
  };
}

// ---------- DeepFilterNet3 ----------

let carregamentoDf = null; // Promise<módulo denoise-voice-clarity> compartilhada

function carregarDeepFilter() {
  carregamentoDf ??= import('denoise-voice-clarity');
  carregamentoDf.catch(() => (carregamentoDf = null));
  return carregamentoDf;
}

/**
 * Monta o DeepFilterNet3 sobre o stream do microfone. A biblioteca registra o worklet e compila o
 * .wasm no contexto recebido (precisa ser 48 kHz, senão ela criaria um contexto próprio).
 * @returns {Promise<{ stream: MediaStream, destruir: () => void }>}
 */
export async function criarFiltroDeepFilter(ctx, entrada) {
  if (!suportaMotor('deepfilter')) throw new Error('AudioWorklet/WebAssembly.compileStreaming indisponível');
  if (ctx.sampleRate !== TAXA_RNNOISE) throw new Error(`DeepFilterNet precisa de ${TAXA_RNNOISE} Hz (contexto em ${ctx.sampleRate} Hz)`);

  const { createDenoisedStream } = await carregarDeepFilter();
  const filtro = await createDenoisedStream(entrada, { attenuationLimitDb: 30, presenceGainDb: 4 }, ctx);
  return {
    stream: filtro.stream,
    destruir() {
      filtro.destroy().catch(() => {});
      for (const t of filtro.stream.getTracks()) t.stop();
    },
  };
}
