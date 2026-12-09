// Efeitos sonoros (soundboard): preparar o arquivo ao cadastrar, gravar do microfone e normalizar o volume.
//
// Como funciona o soundboard (ver também app.js e voz.js):
//   - cada som é um anexo do grupo (pelo hash) + uma entrada `som.add` no log com os metadados;
//   - tocar = avisar a sala ({ t: 'som', canal, hash }); cada participante toca a própria cópia do arquivo,
//     com qualidade total, no volume que escolheu, e pode silenciar os sons de alguém só para si.
//
// Ao cadastrar, a pessoa escolhe o trecho (até 5 s) numa forma de onda (lerSom, ajustarTrecho, recortarSom).
// O arquivo original é guardado como está quando o trecho é o áudio inteiro e ele cabe nos limites (até 5 s e
// 300 KB, num formato comum); senão, vira um WAV mono de 22 kHz só com o trecho (~220 KB para 5 s).
// O volume é normalizado por quem OUVE, ao decodificar (ganhoNormalizado):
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

// ---------- recorte ----------

export const MAX_ARQUIVO_ORIGEM = 30 * 1024 * 1024; // arquivo escolhido para recortar (decodificado inteiro na memória)
export const MIN_TRECHO_S = 0.1;
const MAX_TRECHO_S = MAX_SOM_MS / 1000;
const RAMPA_S = 0.005; // entrada/saída suave nas pontas do recorte: evita estalo

/**
 * Altura (0..1) de `n` barras da forma de onda: o pico de cada pedaço do áudio.
 * `canais` = Float32Array de cada canal.
 */
export function picos(canais, n) {
  const total = canais[0]?.length ?? 0;
  const out = new Array(n).fill(0);
  if (!total) return out;
  for (let b = 0; b < n; b++) {
    const de = Math.floor((b * total) / n);
    const ate = Math.max(de + 1, Math.floor(((b + 1) * total) / n));
    let m = 0;
    for (const c of canais) {
      for (let i = de; i < ate && i < total; i++) {
        const a = c[i] < 0 ? -c[i] : c[i];
        if (a > m) m = a;
      }
    }
    out[b] = Math.min(1, m);
  }
  return out;
}

/**
 * Ajusta o trecho escolhido (em segundos) depois de mover uma alça ou o trecho inteiro:
 * fica dentro do áudio, com no mínimo MIN_TRECHO_S e no máximo 5 s.
 * `parte` = 'inicio' | 'fim' (só aquela alça se move) | 'mover' (o trecho inteiro, mantendo o tamanho).
 */
export function ajustarTrecho({ inicio, fim }, duracao, parte) {
  const max = Math.min(MAX_TRECHO_S, duracao);
  const min = Math.min(MIN_TRECHO_S, duracao);
  const limitar = (v, a, b) => Math.min(b, Math.max(a, v));
  if (parte === 'mover') {
    const tamanho = limitar(fim - inicio, min, max);
    const de = limitar(inicio, 0, duracao - tamanho);
    return { inicio: de, fim: de + tamanho };
  }
  if (parte === 'inicio') {
    const de = limitar(inicio, Math.max(0, fim - max), fim - min);
    return { inicio: de, fim };
  }
  const ate = limitar(fim, inicio + min, Math.min(duracao, inicio + max));
  return { inicio, fim: ate };
}

/** Trecho inicial sugerido: os primeiros 5 s (ou o áudio todo, se for menor). */
export const trechoInicial = (duracao) => ({ inicio: 0, fim: Math.min(duracao, MAX_TRECHO_S) });

/**
 * Lê um arquivo (ou gravação) para escolher o trecho.
 * @returns {Promise<{ blob: Blob, buffer: AudioBuffer, duracao: number, picos: number[] }>} duracao em s
 */
export async function lerSom(blob, barras = 120) {
  if (blob.size > MAX_ARQUIVO_ORIGEM) throw new Error(`Arquivo grande demais (máximo ${MAX_ARQUIVO_ORIGEM / 1024 / 1024} MB)`);
  const buffer = await decodificar(blob);
  if (!buffer.duration || buffer.duration < 0.01) throw new Error('O áudio está vazio');
  const canais = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  return { blob, buffer, duracao: buffer.duration, picos: picos(canais, barras) };
}

/** O trecho [inicio, fim] (s) do áudio, em mono a `taxa` Hz, com rampas curtas nas pontas. */
async function recortarMono(buffer, inicio, fim, taxa) {
  const n = Math.max(1, Math.ceil((fim - inicio) * taxa));
  const ctx = new OfflineAudioContext(1, n, taxa);
  const fonte = ctx.createBufferSource();
  fonte.buffer = buffer;
  fonte.connect(ctx.destination);
  fonte.start(0, inicio, fim - inicio);
  const amostras = (await ctx.startRendering()).getChannelData(0);
  const rampa = Math.min(Math.floor(RAMPA_S * taxa), Math.floor(n / 2));
  for (let i = 0; i < rampa; i++) {
    amostras[i] *= i / rampa;
    amostras[n - 1 - i] *= i / rampa;
  }
  return amostras;
}

/**
 * Gera o som final a partir do trecho escolhido. O arquivo original é mantido quando o trecho é o áudio
 * inteiro e ele já cabe nos limites; senão, vira um WAV mono de 22 kHz só com o trecho.
 * @returns {Promise<{ blob: Blob, mime: string, duracao: number }>} duracao em ms
 */
export async function recortarSom({ blob, buffer, duracao }, { inicio, fim }) {
  ({ inicio, fim } = ajustarTrecho({ inicio, fim }, duracao, 'fim'));
  const mime = (blob.type || '').split(';')[0];
  const inteiro = inicio <= 0.001 && fim >= duracao - 0.001;
  const ms = Math.round((fim - inicio) * 1000);
  if (inteiro && ms <= MAX_SOM_MS && blob.size <= MAX_SOM_BYTES && MIMES_SOM.includes(mime)) {
    return { blob, mime, duracao: Math.max(1, ms) };
  }
  const amostras = await recortarMono(buffer, inicio, fim, TAXA_WAV);
  return { blob: new Blob([codificarWav(amostras, TAXA_WAV)], { type: 'audio/wav' }), mime: 'audio/wav', duracao: Math.min(MAX_SOM_MS, Math.max(1, ms)) };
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
