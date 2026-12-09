// Efeitos sonoros (soundboard): preparar o arquivo ao cadastrar, gravar do microfone e normalizar o volume.
//
// Como funciona o soundboard (ver também app.js e voz.js):
//   - cada som é um anexo do grupo (pelo hash) + uma entrada `som.add` no log com os metadados;
//   - tocar = avisar a sala ({ t: 'som', canal, hash }); cada participante toca a própria cópia do arquivo,
//     com qualidade total, no volume que escolheu, e pode silenciar os sons de alguém só para si.
//
// O arquivo original é guardado como está quando cabe nos limites (até 5 s e 300 KB, num formato de áudio
// comum). Se passar de 5 s, for grande demais ou de outro formato, vira um WAV mono de 22 kHz com os
// primeiros 5 s (~220 KB). O volume é normalizado por quem OUVE, ao decodificar (ganhoNormalizado):
// assim ninguém consegue impor um som estourado mudando um número no log.

import { MAX_SOM_BYTES, MAX_SOM_MS, MIMES_SOM } from '../core/estado.js';

const TAXA_WAV = 22050;
const ALVO_RMS = 0.1; // ≈ -20 dBFS: volume parecido com o de uma voz normal
const PICO_MAX = 0.98;
export const GANHO_MIN = 0.1;
export const GANHO_MAX = 4;

/**
 * Ganho para deixar o som com volume parecido com os outros: leva o RMS a ALVO_RMS sem passar o pico
 * de PICO_MAX. `canais` = Float32Array de cada canal.
 */
export function ganhoNormalizado(canais) {
  let soma = 0;
  let n = 0;
  let pico = 0;
  for (const c of canais) {
    for (let i = 0; i < c.length; i++) {
      const v = c[i];
      soma += v * v;
      const a = v < 0 ? -v : v;
      if (a > pico) pico = a;
    }
    n += c.length;
  }
  const rms = n ? Math.sqrt(soma / n) : 0;
  if (!rms || !pico) return 1;
  const g = Math.min(ALVO_RMS / rms, PICO_MAX / pico);
  return Math.min(GANHO_MAX, Math.max(GANHO_MIN, g));
}

/** WAV PCM 16 bits mono. */
export function codificarWav(amostras, taxa) {
  const bytes = new Uint8Array(44 + amostras.length * 2);
  const v = new DataView(bytes.buffer);
  const texto = (pos, s) => [...s].forEach((c, i) => v.setUint8(pos + i, c.charCodeAt(0)));
  texto(0, 'RIFF');
  v.setUint32(4, 36 + amostras.length * 2, true);
  texto(8, 'WAVE');
  texto(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, taxa, true);
  v.setUint32(28, taxa * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  texto(36, 'data');
  v.setUint32(40, amostras.length * 2, true);
  for (let i = 0; i < amostras.length; i++) {
    const s = Math.max(-1, Math.min(1, amostras[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

/** Decodifica um arquivo de áudio (Blob) num AudioBuffer. */
export async function decodificar(blob) {
  const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  if (!Offline) throw new Error('Este navegador não consegue ler arquivos de áudio');
  const ctx = new Offline(1, 1, 48000);
  try {
    return await ctx.decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error('Não foi possível ler este arquivo de áudio');
  }
}

/** Os primeiros `ms` do áudio, em mono a `taxa` Hz. */
async function recortarMono(buffer, ms, taxa) {
  const n = Math.max(1, Math.ceil((Math.min(buffer.duration * 1000, ms) / 1000) * taxa));
  const ctx = new OfflineAudioContext(1, n, taxa);
  const fonte = ctx.createBufferSource();
  fonte.buffer = buffer;
  fonte.connect(ctx.destination);
  fonte.start();
  return (await ctx.startRendering()).getChannelData(0);
}

/**
 * Prepara um arquivo para virar som do grupo.
 * @returns {Promise<{ blob: Blob, mime: string, duracao: number, cortado: boolean }>} duracao em ms
 */
export async function prepararSom(arquivo) {
  const buffer = await decodificar(arquivo);
  const ms = Math.round(buffer.duration * 1000);
  if (!ms) throw new Error('O áudio está vazio');
  const mime = (arquivo.type || '').split(';')[0];
  if (ms <= MAX_SOM_MS && arquivo.size <= MAX_SOM_BYTES && MIMES_SOM.includes(mime)) {
    return { blob: arquivo, mime, duracao: ms, cortado: false };
  }
  const amostras = await recortarMono(buffer, MAX_SOM_MS, TAXA_WAV);
  const blob = new Blob([codificarWav(amostras, TAXA_WAV)], { type: 'audio/wav' });
  return { blob, mime: 'audio/wav', duracao: Math.min(ms, MAX_SOM_MS), cortado: ms > MAX_SOM_MS };
}

/**
 * Grava do microfone por até MAX_SOM_MS (para sozinho no limite).
 * Devolve { terminou: Promise<Blob|null>, parar(), cancelar() }: `terminou` resolve com a gravação ao parar
 * (pelo botão ou no limite) e com null se cancelada.
 */
export async function gravarSom({ deviceId } = {}) {
  if (typeof MediaRecorder === 'undefined') throw new Error('Este navegador não grava áudio');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, ...(deviceId ? { deviceId: { ideal: deviceId } } : {}) },
    video: false,
  });
  const tipo = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported?.(t));
  const gravador = new MediaRecorder(stream, tipo ? { mimeType: tipo, audioBitsPerSecond: 64000 } : {});
  const pedacos = [];
  let cancelado = false;
  gravador.ondataavailable = (ev) => ev.data.size && pedacos.push(ev.data);
  // Resolve com o Blob gravado, ou null se cancelado.
  const terminou = new Promise((resolve) => {
    gravador.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
      resolve(cancelado ? null : new Blob(pedacos, { type: (gravador.mimeType || tipo || 'audio/webm').split(';')[0] }));
    };
  });
  gravador.start();
  const limite = setTimeout(() => gravador.state !== 'inactive' && gravador.stop(), MAX_SOM_MS);
  return {
    terminou,
    parar() {
      clearTimeout(limite);
      if (gravador.state !== 'inactive') gravador.stop();
      return terminou;
    },
    cancelar() {
      clearTimeout(limite);
      cancelado = true;
      if (gravador.state !== 'inactive') gravador.stop();
      else for (const t of stream.getTracks()) t.stop();
    },
  };
}
