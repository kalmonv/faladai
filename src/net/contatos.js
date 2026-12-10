// Rede de contatos: conexões diretas entre duas pessoas, sem grupo em comum (modo direto do peerlink).
//
// Um único Peerlink para todos os contatos:
//   - escuta (listen) no MEU segredo de contato: quem tem o meu cartão consegue me chamar;
//   - disca (dial) para o segredo de cada contato, quando quero falar com ele.
//
// Prova de identidade do contato, antes de qualquer outra coisa (como na Sala, mas com mensagens 'c-'):
//   { t: 'c-desafio', n }          nonce aleatório
//   { t: 'c-prova', autor, sig }   Ed25519 de textoProva('faladai-contato', fp de quem assina, fp do outro, n, autor)
// O peerlink garante que o outro lado conhece o segredo; a prova diz QUEM ele é. Discando, quem responder
// com outra chave é desconectado.
//
// Depois da prova:
//   - mensagens 'c-*' (pedido, olá...) vão para quem usa esta rede (app/contatos.js), pelo evento 'mensagem';
//   - o resto (protocolo da Sala, arquivos, mídia) vai para o canal da conversa daquele contato (canal(pub)),
//     um objeto com a cara do Peerlink que a Sala usa no lugar do seu. Até o contato ser liberado
//     (liberar(pub), quando vira contato aceito), as mensagens esperam numa fila curta: a Sala do outro lado
//     pode ter começado antes da minha, e o desafio dela não pode se perder.

import Peerlink from 'peerlink';
import { aleatorio, utf8 } from '../core/bytes.js';
import { verificar } from '../core/identidade.js';
import { textoProva } from './sala.js';
import { ajustarSdpOpus } from './opus.js';

const CONTEXTO_PROVA = 'faladai-contato';
const HASH_RE = /^[A-Za-z0-9_-]{43}$/;
const MAX_FILA = 200; // mensagens guardadas por peer enquanto o contato não é liberado
const TEMPO_PROVA_MS = 20_000; // sem prova nesse tempo, a conexão cai

function fingerprints(peer) {
  try {
    const fp = peer.getFingerprints();
    return { local: fp.local, remoto: fp.remote };
  } catch {
    return { local: '', remoto: '' };
  }
}

/**
 * Canal de uma conversa direta: imita a parte do Peerlink que a Sala usa (peers, send, sendFile,
 * sendMedia, eventos), mas só com as conexões do contato.
 */
export class CanalContato {
  constructor(rede, pub) {
    this.rede = rede;
    this.pub = pub;
    this.peers = new Map();
    this.ouvintes = new Map(); // evento -> Set<fn>
    this.fechado = false;
    this.iniciado = false;
    this.pendentes = []; // [peer, msg] recebidas antes de start()
  }

  on(evento, fn) {
    if (!this.ouvintes.has(evento)) this.ouvintes.set(evento, new Set());
    this.ouvintes.get(evento).add(fn);
    return this;
  }

  off(evento, fn) {
    this.ouvintes.get(evento)?.delete(fn);
    return this;
  }

  emitir(evento, ...args) {
    if (this.fechado) return;
    if (!this.iniciado) {
      // A Sala ainda não chamou start() (ela é criada logo depois do canal e só então escuta).
      // Mensagens esperam aqui: perder o desafio dela deixaria a prova de identidade pela metade,
      // e a conversa nunca sincronizaria. Conexões são reentregues por start(); arquivos são recusados.
      if (evento === 'msg') this.pendentes.push(args);
      else if (evento === 'file') args[1]?.reject?.('not-ready');
      return;
    }
    for (const fn of this.ouvintes.get(evento) ?? []) {
      try {
        fn(...args);
      } catch (err) {
        console.warn('[contatos] ouvinte', evento, err);
      }
    }
  }

  /** A Sala chama start(): entrega as conexões que já existem e os trackers que já responderam. */
  async start() {
    await null;
    if (this.fechado || this.iniciado) return;
    this.iniciado = true;
    for (const url of this.rede.trackersOk) this.emitir('trackerconnect', url);
    for (const peer of this.peers.values()) this.emitir('peerconnect', peer);
    // Depois do peerconnect: a Sala precisa conhecer a conexão antes de tratar o que veio por ela.
    const pendentes = this.pendentes;
    this.pendentes = [];
    for (const [peer, msg] of pendentes) if (this.peers.has(peer.id)) this.emitir('msg', peer, msg);
  }

  send(peer, data, opts) {
    return this.rede.pl.send(peer, data, opts);
  }

  sendFile(peer, origem, opts) {
    return this.rede.pl.sendFile(peer, origem, opts);
  }

  sendMedia(peer, stream, meta) {
    return this.rede.pl.sendMedia(peer, stream, meta);
  }

  /** A Sala foi destruída: solta os ouvintes. As conexões continuam (são da rede de contatos). */
  destroy() {
    this.fechado = true;
    this.ouvintes.clear();
    if (this.rede.canais.get(this.pub) === this) this.rede.canais.delete(this.pub);
  }
}

export class RedeContatos extends EventTarget {
  /**
   * @param {object} o
   * @param {string} o.eu                                       minha chave pública
   * @param {(bytes: Uint8Array) => Promise<string>} o.assinar  assina com a chave local (base64url)
   * @param {string} o.segredo                                  meu segredo de contato (onde escuto)
   * @param {string[]} [o.trackers]
   * @param {object} [o.rtcConfig]
   * @param {object} [o.wrtc]                                   só no Node
   * @param {(o: object) => object} [o.criarPeerlink]           para testes
   */
  constructor(o) {
    super();
    this.eu = o.eu;
    this.assinar = o.assinar;
    this.segredo = o.segredo;
    this.trackers = o.trackers;
    this.rtcConfig = o.rtcConfig;
    this.wrtc = o.wrtc;
    this.criarPeerlink = o.criarPeerlink ?? ((opcoes) => new Peerlink(opcoes));
    this.pl = null;
    this.auth = new Map(); // peerId -> { nonce, autor (null até provar), esperado (discando), timer }
    this.porContato = new Map(); // pub -> Set<peer> (já identificados)
    this.liberados = new Set(); // pubs cujas mensagens vão para o canal da conversa
    this.filas = new Map(); // peerId -> [msg] (contato ainda não liberado)
    this.canais = new Map(); // pub -> CanalContato
    this.discando = new Map(); // pub -> Promise
    this.trackersOk = new Set();
  }

  async iniciar() {
    const pl = this.criarPeerlink({
      ...(this.trackers && { trackers: this.trackers }),
      ...(this.rtcConfig && { rtcConfig: this.rtcConfig }),
      ...(this.wrtc && { wrtc: this.wrtc }),
      sdpTransform: (sdp) => ajustarSdpOpus(sdp),
    });
    this.pl = pl;
    pl.on('peerconnect', (peer) => this.aoConectar(peer));
    pl.on('peerclose', (peer) => this.aoFechar(peer));
    pl.on('msg', (peer, msg) => this.aoReceber(peer, msg).catch((err) => console.warn('[contatos]', err)));
    pl.on('file', (peer, oferta) => {
      const canal = this.canalLiberado(peer);
      if (canal) canal.emitir('file', peer, oferta);
      else oferta.reject?.('not-allowed');
    });
    pl.on('media', (peer, stream, meta) => this.canalLiberado(peer)?.emitir('media', peer, stream, meta));
    pl.on('trackerconnect', (url) => {
      this.trackersOk.add(url);
      for (const c of this.canais.values()) c.emitir('trackerconnect', url);
      this.mudou();
    });
    pl.on('trackerwarning', (err) => console.debug('[contatos] tracker', err.message));
    pl.on('error', (err) => console.warn('[contatos]', err.code, err.message));
    await pl.listen({ secret: this.segredo });
  }

  /** Troca o segredo onde escuto (cartão novo). Quem só tem o antigo deixa de me encontrar. */
  async definirSegredo(segredo) {
    this.segredo = segredo;
    if (this.pl) await this.pl.listen({ secret: segredo });
  }

  // ---------- conexões ----------

  aoConectar(peer) {
    const nonce = aleatorio(16);
    const timer = setTimeout(() => !this.auth.get(peer.id)?.autor && this.fecharPeer(peer), TEMPO_PROVA_MS);
    timer.unref?.();
    // esperado: discando, quem deve atender (marcado por discar() quando o dial resolve).
    this.auth.set(peer.id, { nonce, autor: null, esperado: null, timer });
    this.enviar(peer, { t: 'c-desafio', n: nonce });
  }

  aoFechar(peer) {
    const a = this.auth.get(peer.id);
    this.auth.delete(peer.id);
    this.filas.delete(peer.id);
    if (a) clearTimeout(a.timer);
    const pub = a?.autor;
    if (!pub) {
      this.dispatchEvent(new CustomEvent('fechado', { detail: { pub: null, conectado: false } }));
      return;
    }
    const set = this.porContato.get(pub);
    set?.delete(peer);
    if (set && !set.size) this.porContato.delete(pub);
    const canal = this.canais.get(pub);
    if (canal?.peers.delete(peer.id)) canal.emitir('peerclose', peer);
    this.dispatchEvent(new CustomEvent('fechado', { detail: { pub, conectado: this.conectado(pub) } }));
    this.mudou();
  }

  fecharPeer(peer) {
    try {
      peer.close?.();
    } catch {}
  }

  enviar(peer, dados) {
    return this.pl.send(peer, dados).catch((err) => console.debug('[contatos] envio', err?.code ?? err?.message));
  }

  async aoReceber(peer, msg) {
    const d = msg.data;
    if (!d || typeof d !== 'object') return;
    if (d.t === 'c-desafio') return this.responderDesafio(peer, d.n);
    if (d.t === 'c-prova') return this.conferirProva(peer, d);

    const a = this.auth.get(peer.id);
    if (typeof d.t === 'string' && d.t.startsWith('c-')) {
      if (!a?.autor) return;
      this.dispatchEvent(new CustomEvent('mensagem', { detail: { pub: a.autor, d } }));
      return;
    }
    // Protocolo da conversa (Sala): para o canal, ou para a fila até o contato ser liberado.
    const canal = a?.autor ? this.canalLiberado(peer) : null;
    if (canal) return canal.emitir('msg', peer, msg);
    const fila = this.filas.get(peer.id) ?? [];
    if (fila.length < MAX_FILA) fila.push(msg);
    this.filas.set(peer.id, fila);
  }

  async responderDesafio(peer, n) {
    if (typeof n !== 'string' || n.length > 64) return;
    const fp = fingerprints(peer);
    const sig = await this.assinar(utf8(textoProva(CONTEXTO_PROVA, fp.local, fp.remoto, n, this.eu)));
    return this.enviar(peer, { t: 'c-prova', autor: this.eu, sig });
  }

  async conferirProva(peer, d) {
    const a = this.auth.get(peer.id);
    if (!a || a.autor || !HASH_RE.test(d.autor ?? '') || typeof d.sig !== 'string' || d.sig.length > 200) return;
    const fp = fingerprints(peer);
    const ok = await verificar(d.autor, d.sig, utf8(textoProva(CONTEXTO_PROVA, fp.remoto, fp.local, a.nonce, d.autor))).catch(() => false);
    if (!ok || d.autor === this.eu || (a.esperado && a.esperado !== d.autor)) {
      console.warn('[contatos] prova de identidade inválida ou de outra pessoa; desconectando', peer.id);
      return this.fecharPeer(peer);
    }
    clearTimeout(a.timer);
    a.autor = d.autor;
    if (!this.porContato.has(d.autor)) this.porContato.set(d.autor, new Set());
    this.porContato.get(d.autor).add(peer);
    if (this.liberados.has(d.autor)) this.entregar(d.autor, peer);
    this.dispatchEvent(new CustomEvent('identificado', { detail: { pub: d.autor, origem: peer.source } }));
    this.mudou();
  }

  /** Passa uma conexão identificada para o canal da conversa (e o que estava na fila dela). */
  entregar(pub, peer) {
    const canal = this.canais.get(pub);
    if (!canal || canal.peers.has(peer.id)) return;
    canal.peers.set(peer.id, peer);
    canal.emitir('peerconnect', peer);
    const fila = this.filas.get(peer.id);
    this.filas.delete(peer.id);
    for (const msg of fila ?? []) canal.emitir('msg', peer, msg);
  }

  canalLiberado(peer) {
    const pub = this.auth.get(peer.id)?.autor;
    return pub && this.liberados.has(pub) ? (this.canais.get(pub) ?? null) : null;
  }

  // ---------- para app/contatos.js ----------

  /** Canal da conversa com `pub`, para a Sala usar no lugar do Peerlink. Um novo substitui o anterior. */
  canal(pub) {
    this.canais.get(pub)?.destroy();
    const canal = new CanalContato(this, pub);
    this.canais.set(pub, canal);
    if (this.liberados.has(pub)) for (const peer of this.porContato.get(pub) ?? []) this.entregar(pub, peer);
    return canal;
  }

  /** Contato aceito: o protocolo da conversa passa a fluir (inclusive o que esperava na fila). */
  liberar(pub) {
    this.liberados.add(pub);
    for (const peer of this.porContato.get(pub) ?? []) this.entregar(pub, peer);
  }

  /** Contato removido: fecha as conexões com ele. */
  esquecer(pub) {
    this.liberados.delete(pub);
    for (const peer of [...(this.porContato.get(pub) ?? [])]) this.fecharPeer(peer);
  }

  conectado(pub) {
    return !!this.porContato.get(pub)?.size;
  }

  /** Chaves de quem está conectado e identificado agora. */
  conectados() {
    return [...this.porContato.keys()].filter((pub) => this.porContato.get(pub).size);
  }

  /** Mensagem de controle ('c-*') para todas as conexões identificadas com `pub`. */
  mandar(pub, dados) {
    for (const peer of this.porContato.get(pub) ?? []) this.enviar(peer, dados);
  }

  /**
   * Disca para `pub` no segredo dele. Resolve true se ficou conectado (e identificado), false se não
   * achou ninguém a tempo. Uma discagem por contato de cada vez.
   */
  discar(pub, segredo, { timeout = 30_000 } = {}) {
    if (!this.pl || this.conectado(pub)) return Promise.resolve(this.conectado(pub));
    if (this.discando.has(pub)) return this.discando.get(pub);
    const p = (async () => {
      try {
        // A conexão discada chega por 'peerconnect' (aoConectar) antes de dial() resolver; quem
        // atender precisa provar que é `pub`. Discagens simultâneas a contatos diferentes usam
        // segredos diferentes, então o esperado é marcado no peer logo que ele resolve.
        const peer = await this.pl.dial({ secret: segredo, timeout });
        const a = this.auth.get(peer.id);
        if (a && !a.autor) a.esperado = pub;
        else if (a?.autor && a.autor !== pub) this.fecharPeer(peer);
        return await this.esperarIdentificar(peer, pub);
      } catch (err) {
        if (err?.code !== 'TIMEOUT') console.debug('[contatos] discagem', err?.code ?? err?.message);
        return false;
      } finally {
        this.discando.delete(pub);
      }
    })();
    this.discando.set(pub, p);
    return p;
  }

  /** Espera a prova da conexão discada (true se for mesmo `pub`). */
  esperarIdentificar(peer, pub, ms = TEMPO_PROVA_MS) {
    return new Promise((resolve) => {
      const ver = () => {
        const a = this.auth.get(peer.id);
        if (a?.autor) return fim(a.autor === pub);
        if (!a) return fim(false); // fechou
      };
      const fim = (ok) => {
        clearTimeout(t);
        this.removeEventListener('identificado', ver);
        this.removeEventListener('fechado', ver);
        resolve(ok);
      };
      const t = setTimeout(() => fim(false), ms);
      this.addEventListener('identificado', ver);
      this.addEventListener('fechado', ver);
      ver();
    });
  }

  mudou() {
    this.dispatchEvent(new Event('mudou'));
  }

  destruir() {
    for (const a of this.auth.values()) clearTimeout(a.timer);
    for (const c of [...this.canais.values()]) c.destroy();
    this.auth.clear();
    this.porContato.clear();
    this.filas.clear();
    this.pl?.destroy();
    this.pl = null;
  }
}
