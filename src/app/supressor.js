// Supressão de ruído por IA (RNNoise em WebAssembly, rodando num AudioWorklet).
//
//   microfone -> MediaStreamSource -> RnnoiseWorkletNode -> MediaStreamDestination -> stream filtrado
//
// A biblioteca e o .wasm só são baixados na primeira vez que alguém entra em voz com a opção ligada.
// O RNNoise assume 48 kHz: o AudioContext que recebe o filtro deve ser criado com sampleRate 48000.

import rnnoiseWorkletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import rnnoiseWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import rnnoiseSimdWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';

export const TAXA_RNNOISE = 48000;

/** O navegador tem o necessário para rodar o filtro? */
export function suportaRnnoise() {
  return typeof AudioWorkletNode !== 'undefined' && typeof WebAssembly === 'object';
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
