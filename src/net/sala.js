// Uma "sala" P2P por grupo: conecta via peerlink e roda os protocolos do app.
//
// Prova de identidade (antes de qualquer outra coisa):
//   { t: 'desafio', n }           — nonce aleatório
//   { t: 'prova', autor, sig }    — assinatura Ed25519 de "faladai-prova-v1|grupo|fp de quem assina|fp do outro|n|autor",
//                                   onde fp = fingerprint DTLS de cada ponta desta conexão. Um membro mal-intencionado
//                                   não consegue repassar a prova de outro: noutra conexão as fingerprints mudam.
//   (O peerlink já garante, com o `secret`, que só quem tem o convite conecta e que não há intermediário.)
//
// Depois da prova (o que cada um recebe depende de core/acesso.js):
//   { t: 'ola', voz, camera, tela, semMic, mudo, surdo } — meu estado de voz (presença)
//   { t: 'voz', canal, camera, tela, semMic, mudo, surdo } — entrei/saí de um canal de voz (canal null = saí), liguei/desliguei
//                                                    câmera ou tela, mutei/ensurdeci; semMic = estou só ouvindo
//   { t: 'resumo', r }            — o que tenho do log (ver core/sync.js)
//   { t: 'entradas', e: [...] }   — entradas do log
//   { t: 'pedir-arquivo', hash }  — pede um anexo; resposta { ok } e, se ok, o arquivo chega via sendFile
//
// Arquivos chegam pelo evento 'file' do peerlink com name = hash do conteúdo.
// Áudio chega pelo evento 'media' e é repassado como evento 'midia' desta sala.

import Peerlink from 'peerlink';
import { faltantes, resumo, emLotes } from '../core/sync.js';
import { aleatorio, utf8 } from '../core/bytes.js';
import { verificar } from '../core/identidade.js';
import { entradasVisiveis, filtrarRecebidas } from '../core/acesso.js';
import { TRACKERS_PADRAO } from './rede.js';
import { RTC_CONFIG } from './ice.js';

const INTERVALO_RESSINC_MS = 30_000;
const HASH_RE = /^[A-Za-z0-9_-]{43}$/; // também o formato de uma chave pública Ed25519
const ABERTO = { completo: true, banido: false, restringir: false };

/** Fingerprints DTLS das duas pontas (do SDP do RTCPeerConnection interno do peerlink; '' se indisponível). */
function fingerprints(peer) {
  const pc = peer.peer?._pc;
  const ler = (d) => {
    const m = typeof d?.sdp === 'string' ? d.sdp.match(/^a=fingerprint:[ \t]*(\S+)[ \t]+(\S+)/im) : null;
    return m ? `${m[1]} ${m[2]}`.toLowerCase() : '';
  };
  try {
    return { local: ler(pc?.localDescription), remoto: ler(pc?.remoteDescription) };
  } catch {
    return { local: '', remoto: '' };
  }
}

export const textoProva = (grupo, fpAssinante, fpOutro, nonce, autor) =>
  ['faladai-prova-v1', grupo, fpAssinante, fpOutro, nonce, autor].join('|');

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
  const sim = (v) => !!voz && v === true;
  return { voz, camera: sim(d.camera), tela: sim(d.tela), semMic: sim(d.semMic), mudo: sim(d.mudo), surdo: sim(d.surdo) };
}

export class Sala extends EventTarget {
  /**
   * @param {object} o
   * @param {string} o.grupo
   * @param {string} o.secret
   * @param {string} o.eu                                   chave pública local
   * @param {(bytes: Uint8Array) => Promise<string>} o.assinar  assina com a chave local (base64url)
   * @param {(autor: string) => {completo, banido, restringir}} [o.politica]  ver core/acesso.js
   * @param {(autor: string) => Promise<object[]>} o.obterEntradas  entradas que este autor pode ver
   * @param {(lista: object[]) => Promise<void>} o.receber
   * @param {(hash: string) => Promise<{blob: Blob, mime: string}|null>} o.obterArquivo
   */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.politica ??= () => ABERTO;
    this.auth = new Map(); // peerId -> { nonce, autor (null até provar), completo }
    this.presenca = new Map(); // peerId -> { autor, voz, camera, tela, semMic, mudo, surdo }
    this.minhaVoz = { canal: null, camera: false, tela: false, semMic: false, mudo: false, surdo: false };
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

    pl.on('peerconnect', (peer) => this.aoConectar(peer));
    pl.on('peerclose', (peer) => {
      this.auth.delete(peer.id);
      this.presenca.delete(peer.id);
      this.mudou();
    });
    pl.on('msg', (peer, msg) => this.tratar(peer, msg).catch((err) => console.warn('[sala]', err)));
    pl.on('file', (peer, oferta) => this.tratarArquivo(oferta).catch((err) => console.warn('[sala] arquivo', err)));
    pl.on('media', (peer, stream, meta) => {
      if (!this.auth.get(peer.id)?.completo) return; // só membros aceitos falam/aparecem na voz
      this.dispatchEvent(new CustomEvent('midia', { detail: { peerId: peer.id, stream, meta } }));
    });
    pl.on('trackerconnect', (url) => {
      this.trackersOk.add(url);
      this.mudou();
    });
    pl.on('trackerwarning', (err) => console.debug('[sala] tracker', err.message));
    pl.on('error', (err) => console.warn('[sala]', err.code, err.message));

    await pl.start();
    // Ressincroniza de tempos em tempos: cobre entradas perdidas por quedas de conexão.
    this.timer = setInterval(() => this.ressincronizar(), INTERVALO_RESSINC_MS);
  }

  /** Manda o resumo a todos os peers identificados (eles respondem com o que falta). */
  ressincronizar() {
    if (!this.pl) return;
    for (const peer of this.pl.peers.values()) if (this.auth.get(peer.id)?.autor) this.enviarResumo(peer);
  }

  // ---------- identidade ----------

  aoConectar(peer) {
    const nonce = aleatorio(16);
    this.auth.set(peer.id, { nonce, autor: null, completo: false });
    this.enviar(peer, { t: 'desafio', n: nonce });
  }

  async responderDesafio(peer, n) {
    if (typeof n !== 'string' || n.length > 64) return;
    const fp = fingerprints(peer);
    const sig = await this.assinar(utf8(textoProva(this.grupo, fp.local, fp.remoto, n, this.eu)));
    return this.enviar(peer, { t: 'prova', autor: this.eu, sig });
  }

  async conferirProva(peer, d) {
    const a = this.auth.get(peer.id);
    if (!a || a.autor || !HASH_RE.test(d.autor ?? '') || typeof d.sig !== 'string' || d.sig.length > 200) return;
    const fp = fingerprints(peer);
    const ok = await verificar(d.autor, d.sig, utf8(textoProva(this.grupo, fp.remoto, fp.local, a.nonce, d.autor))).catch(() => false);
    if (!ok) {
      console.warn('[sala] prova de identidade inválida; desconectando', peer.id);
      return this.fechar(peer);
    }
    a.autor = d.autor;
    const p = this.politica(a.autor);
    if (p.banido) return this.expulsar(peer, a.autor);
    a.completo = p.completo;
    if (a.completo) this.enviarOla(peer);
    this.enviarResumo(peer);
    this.mudou();
  }

  /** Minha presença de voz (só para membros aceitos). */
  enviarOla(peer) {
    const { canal, camera, tela, semMic, mudo, surdo } = this.minhaVoz;
    this.enviar(peer, { t: 'ola', voz: canal, camera, tela, semMic, mudo, surdo });
  }

  /**
   * Banido: manda só as entradas sobre ele (inclusive o banimento, para o app dele saber o motivo)
   * e encerra a conexão logo depois.
   */
  async expulsar(peer, autor) {
    this.auth.delete(peer.id);
    this.presenca.delete(peer.id);
    this.mudou();
    try {
      const lista = await this.obterEntradas(autor);
      if (lista.length) await this.enviar(peer, { t: 'entradas', e: lista });
    } finally {
      setTimeout(() => this.fechar(peer), 1000);
    }
  }

  fechar(peer) {
    this.auth.delete(peer.id);
    this.presenca.delete(peer.id);
    try {
      peer.close?.();
    } catch {}
    this.mudou();
  }

  /**
   * Reaplica a política a quem está conectado (chamado quando o estado do grupo muda):
   * derruba banidos e, para quem acabou de ser aceito, manda o resumo (ele recebe o histórico).
   */
  reavaliar() {
    if (!this.pl) return;
    let mudou = false;
    for (const peer of [...this.pl.peers.values()]) {
      const a = this.auth.get(peer.id);
      if (!a?.autor) continue;
      const p = this.politica(a.autor);
      if (p.banido) {
        this.expulsar(peer, a.autor);
        continue;
      }
      if (p.completo !== a.completo) {
        a.completo = p.completo;
        mudou = true;
        if (p.completo) {
          this.enviarOla(peer);
          this.enviarResumo(peer);
        } else {
          this.presenca.delete(peer.id);
        }
      }
    }
    if (mudou) this.mudou();
  }

  async tratar(peer, msg) {
    const d = msg.data;
    if (!d || typeof d !== 'object') return;
    if (d.t === 'desafio') return this.responderDesafio(peer, d.n);
    if (d.t === 'prova') return this.conferirProva(peer, d);

    const a = this.auth.get(peer.id);
    if (!a?.autor) return; // nada antes da prova de identidade
    switch (d.t) {
      case 'ola':
        this.presenca.set(peer.id, { autor: a.autor, ...estadoVoz(d.voz, d) });
        return this.mudou();
      case 'voz': {
        const p = this.presenca.get(peer.id);
        if (!p) return;
        Object.assign(p, estadoVoz(d.canal, d));
        return this.mudou();
      }
      case 'resumo': {
        if (d.r && typeof d.r === 'object') this.dispatchEvent(new CustomEvent('resumo', { detail: { r: d.r, autor: a.autor } }));
        const lista = faltantes(await this.obterEntradas(a.autor), d.r);
        for (const lote of emLotes(lista)) await this.enviar(peer, { t: 'entradas', e: lote });
        return;
      }
      case 'entradas':
        if (!Array.isArray(d.e)) return;
        await this.receber(this.politica(a.autor).restringir ? filtrarRecebidas(d.e, a.autor) : d.e);
        return;
      case 'pedir-arquivo':
        if (!a.completo) return msg.reply({ ok: false }).catch(() => {});
        return this.servirArquivo(peer, msg, d.hash);
    }
  }

  async enviarResumo(peer) {
    const autor = this.auth.get(peer.id)?.autor;
    if (!autor) return;
    this.enviar(peer, { t: 'resumo', r: resumo(await this.obterEntradas(autor)) });
  }

  enviar(peer, dados) {
    return this.pl.send(peer, dados).catch((err) => console.debug('[sala] envio falhou', err.code));
  }

  /** Manda entradas novas (criadas aqui) para todos os peers conectados. */
  difundir(lista) {
    if (!this.pl) return;
    for (const peer of this.pl.peers.values()) {
      const a = this.auth.get(peer.id);
      if (!a?.autor) continue;
      const parte = a.completo ? lista : entradasVisiveis(lista, a.autor);
      if (parte.length) this.enviar(peer, { t: 'entradas', e: parte });
    }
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
      for (const peer of [...this.pl.peers.values()].filter((p) => this.auth.get(p.id)?.completo)) {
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

  anunciarVoz(canal, { camera = false, tela = false, semMic = false, mudo = false, surdo = false } = {}) {
    const so = (v) => !!canal && !!v;
    this.minhaVoz = { canal, camera: so(camera), tela: so(tela), semMic: so(semMic), mudo: so(mudo), surdo: so(surdo) };
    const msg = { t: 'voz', ...this.minhaVoz };
    if (this.pl) for (const peer of this.pl.peers.values()) if (this.auth.get(peer.id)?.completo) this.enviar(peer, msg);
    this.mudou();
  }

  /** [{ peerId, autor, camera, tela, semMic, mudo, surdo }] dos membros aceitos que estão no canal de voz. */
  participantesVoz(canal) {
    return [...this.presenca]
      .filter(([peerId, p]) => p.voz === canal && this.auth.get(peerId)?.completo)
      .map(([peerId, p]) => ({ peerId, autor: p.autor, camera: p.camera, tela: p.tela, semMic: p.semMic, mudo: p.mudo, surdo: p.surdo }));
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
        autor: this.auth.get(peer.id)?.autor ?? null,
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
    this.auth.clear();
    this.presenca.clear();
    this.pl?.destroy();
    this.pl = null;
  }
}
