// Uma "sala" P2P por grupo: conecta via peerlink e roda os protocolos do app.
//
// Mensagens trocadas (JSON via peerlink.send):
//   { t: 'ola', autor, voz, camera, tela, semMic } — quem sou e meu estado de voz (presença; não autenticada por chave)
//   { t: 'voz', canal, camera, tela, semMic }      — entrei/saí de um canal de voz (canal null = saí), liguei/desliguei
//                                                    câmera ou tela; semMic = estou só ouvindo
//   { t: 'resumo', r }            — o que tenho do log (ver core/sync.js)
//   { t: 'entradas', e: [...] }   — entradas do log
//   { t: 'pedir-arquivo', hash }  — pede um anexo; resposta { ok } e, se ok, o arquivo chega via sendFile
//
// Arquivos chegam pelo evento 'file' do peerlink com name = hash do conteúdo.
// Áudio chega pelo evento 'media' e é repassado como evento 'midia' desta sala.

import Peerlink from 'peerlink';
import { faltantes, resumo, emLotes } from '../core/sync.js';
import { TRACKERS_PADRAO } from './rede.js';
import { RTC_CONFIG } from './ice.js';

const INTERVALO_RESSINC_MS = 30_000;
const HASH_RE = /^[A-Za-z0-9_-]{43}$/;

async function tipoDeConexao(peer) {
  const pc = peer.peer?._pc;
  if (!pc?.getStats) return null;
  const stats = await pc.getStats();
  let par = null;
  stats.forEach((s) => {
    if (s.type === 'transport' && s.selectedCandidatePairId) par = stats.get(s.selectedCandidatePairId);
  });
  if (!par) stats.forEach((s) => s.type === 'candidate-pair' && (s.selected || s.nominated) && s.state === 'succeeded' && (par ??= s));
  if (!par) return null;
  const local = stats.get(par.localCandidateId);
  const remoto = stats.get(par.remoteCandidateId);
  return local?.candidateType === 'relay' || remoto?.candidateType === 'relay' ? 'relay' : 'direta';
}

function estadoVoz(canal, d) {
  const voz = typeof canal === 'string' ? canal : null;
  return { voz, camera: !!voz && d.camera === true, tela: !!voz && d.tela === true, semMic: !!voz && d.semMic === true };
}

export class Sala extends EventTarget {
  /**
   * @param {object} o
   * @param {string} o.grupo
   * @param {string} o.secret
   * @param {string} o.eu                                   chave pública local
   * @param {() => Promise<object[]>} o.obterEntradas
   * @param {(lista: object[]) => Promise<void>} o.receber
   * @param {(hash: string) => Promise<{blob: Blob, mime: string}|null>} o.obterArquivo
   */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.presenca = new Map(); // peerId -> { autor, voz, camera, tela, semMic }
    this.minhaVoz = { canal: null, camera: false, tela: false, semMic: false };
    this.downloads = new Map(); // hash -> { resolve, reject, aoProgresso }
    this.pl = null;
    this.timer = null;
    this.trackersOk = new Set(); // trackers que já responderam
    this.trackers ??= TRACKERS_PADRAO;
    this.rtcConfig ??= RTC_CONFIG;
  }

  async iniciar() {
    const pl = new Peerlink({
      identifier: `faladai:${this.grupo}`,
      secret: this.secret,
      trackers: this.trackers,
      rtcConfig: this.rtcConfig,
    });
    this.pl = pl;

    pl.on('peerconnect', (peer) => {
      const { canal, camera, tela, semMic } = this.minhaVoz;
      this.enviar(peer, { t: 'ola', autor: this.eu, voz: canal, camera, tela, semMic });
      this.enviarResumo(peer);
      this.mudou();
    });
    pl.on('peerclose', (peer) => {
      this.presenca.delete(peer.id);
      this.mudou();
    });
    pl.on('msg', (peer, msg) => this.tratar(peer, msg).catch((err) => console.warn('[sala]', err)));
    pl.on('file', (peer, oferta) => this.tratarArquivo(oferta).catch((err) => console.warn('[sala] arquivo', err)));
    pl.on('media', (peer, stream, meta) =>
      this.dispatchEvent(new CustomEvent('midia', { detail: { peerId: peer.id, stream, meta } })),
    );
    pl.on('trackerconnect', (url) => {
      this.trackersOk.add(url);
      this.mudou();
    });
    pl.on('trackerwarning', (err) => console.debug('[sala] tracker', err.message));
    pl.on('error', (err) => console.warn('[sala]', err.code, err.message));

    await pl.start();
    // Ressincroniza de tempos em tempos: cobre entradas perdidas por quedas de conexão.
    this.timer = setInterval(() => {
      for (const peer of pl.peers.values()) this.enviarResumo(peer);
    }, INTERVALO_RESSINC_MS);
  }

  async tratar(peer, msg) {
    const d = msg.data;
    if (!d || typeof d !== 'object') return;
    switch (d.t) {
      case 'ola':
        if (typeof d.autor !== 'string') return;
        this.presenca.set(peer.id, { autor: d.autor, ...estadoVoz(d.voz, d) });
        return this.mudou();
      case 'voz': {
        const p = this.presenca.get(peer.id);
        if (!p) return;
        Object.assign(p, estadoVoz(d.canal, d));
        return this.mudou();
      }
      case 'resumo': {
        if (d.r && typeof d.r === 'object') this.dispatchEvent(new CustomEvent('resumo', { detail: { r: d.r } }));
        const lista = faltantes(await this.obterEntradas(), d.r);
        for (const lote of emLotes(lista)) await this.enviar(peer, { t: 'entradas', e: lote });
        return;
      }
      case 'entradas':
        if (Array.isArray(d.e)) await this.receber(d.e);
        return;
      case 'pedir-arquivo':
        return this.servirArquivo(peer, msg, d.hash);
    }
  }

  async enviarResumo(peer) {
    this.enviar(peer, { t: 'resumo', r: resumo(await this.obterEntradas()) });
  }

  enviar(peer, dados) {
    return this.pl.send(peer, dados).catch((err) => console.debug('[sala] envio falhou', err.code));
  }

  /** Manda entradas novas (criadas aqui) para todos os peers conectados. */
  difundir(lista) {
    if (!this.pl) return;
    for (const peer of this.pl.peers.values()) this.enviar(peer, { t: 'entradas', e: lista });
  }

  // ---------- arquivos ----------

  async servirArquivo(peer, msg, hash) {
    const arq = HASH_RE.test(hash ?? '') ? await this.obterArquivo(hash) : null;
    msg.reply({ ok: !!arq }).catch(() => {});
    if (arq) this.pl.sendFile(peer, arq.blob, { name: hash, mime: arq.mime, size: arq.blob.size });
  }

  async tratarArquivo(oferta) {
    const pendente = this.downloads.get(oferta.name);
    if (!pendente || (pendente.tamanho != null && oferta.size !== pendente.tamanho)) {
      return oferta.reject('nao-pedido');
    }
    const entrada = await oferta.accept();
    entrada.on('progress', (p) => pendente.aoProgresso?.(p.received, p.total ?? pendente.tamanho));
    try {
      pendente.resolve(await entrada.blob());
    } catch (err) {
      pendente.reject(err);
    }
  }

  /**
   * Baixa um anexo de algum peer online (um de cada vez, até alguém ter).
   * Não confere o conteúdo: quem chama deve verificar o hash.
   */
  async baixarArquivo(hash, { tamanho = null, aoProgresso } = {}) {
    if (!this.pl) throw new Error('Sala desconectada');
    if (this.downloads.has(hash)) throw new Error('Download já em andamento');
    try {
      for (const peer of [...this.pl.peers.values()]) {
        const chegada = new Promise((resolve, reject) => this.downloads.set(hash, { resolve, reject, tamanho, aoProgresso }));
        let resp;
        try {
          [, resp] = await this.pl.send(peer, { t: 'pedir-arquivo', hash }, { awaitReply: true });
        } catch {
          continue;
        }
        if (!resp?.ok) continue;
        const queda = new Promise((_, reject) => peer.once('close', () => reject(new Error('Peer desconectou'))));
        try {
          return await Promise.race([chegada, queda]);
        } catch (err) {
          console.debug('[sala] download falhou com um peer', err.message);
        }
      }
      throw new Error('Nenhum peer online tem este arquivo');
    } finally {
      this.downloads.delete(hash);
    }
  }

  // ---------- voz ----------

  anunciarVoz(canal, { camera = false, tela = false, semMic = false } = {}) {
    this.minhaVoz = { canal, camera: !!canal && camera, tela: !!canal && tela, semMic: !!canal && semMic };
    const msg = { t: 'voz', ...this.minhaVoz };
    if (this.pl) for (const peer of this.pl.peers.values()) this.enviar(peer, msg);
    this.mudou();
  }

  /** [{ peerId, autor, camera, tela, semMic }] dos peers que estão no canal de voz. */
  participantesVoz(canal) {
    return [...this.presenca]
      .filter(([, p]) => p.voz === canal)
      .map(([peerId, p]) => ({ peerId, autor: p.autor, camera: p.camera, tela: p.tela, semMic: p.semMic }));
  }

  enviarMidia(peerId, stream, meta) {
    const peer = this.pl?.peers.get(peerId);
    return peer ? this.pl.sendMedia(peer, stream, meta) : null;
  }

  // ---------- estado ----------

  /**
   * Diagnóstico de cada peer: latência e tipo de conexão ('direta' | 'relay' | null se desconhecido).
   * O tipo vem do RTCPeerConnection interno do peerlink (campo privado: se mudar, vira null).
   */
  async diagnostico() {
    if (!this.pl) return [];
    return Promise.all(
      [...this.pl.peers.values()].map(async (peer) => ({
        peerId: peer.id,
        autor: this.presenca.get(peer.id)?.autor ?? null,
        latencia: peer.latency || null,
        conexao: await tipoDeConexao(peer).catch(() => null),
      })),
    );
  }

  get conectados() {
    return this.pl ? this.pl.peers.size : 0;
  }

  /** Chaves públicas que se anunciaram online nesta sala. */
  get online() {
    return new Set([...this.presenca.values()].map((p) => p.autor));
  }

  mudou() {
    this.dispatchEvent(new Event('mudou'));
  }

  destruir() {
    clearInterval(this.timer);
    for (const d of this.downloads.values()) d.reject(new Error('Sala fechada'));
    this.downloads.clear();
    this.pl?.destroy();
    this.pl = null;
  }
}
