// Uma "sala" P2P por grupo: conecta via peerlink e roda os protocolos do app.
//
// Prova de identidade (antes de qualquer outra coisa):
//   { t: 'desafio', n }           — nonce aleatório
//   { t: 'prova', autor, sig }    — assinatura Ed25519 de "faladai-prova-v1|grupo|fp de quem assina|fp do outro|n|autor",
//                                   onde fp = fingerprint DTLS de cada ponta desta conexão. Um membro mal-intencionado
//                                   não consegue repassar a prova de outro: noutra conexão as fingerprints mudam.
//   (O peerlink já garante, com o `secret`, que só quem tem o convite conecta e que não há intermediário.)
//
// Pedido de contato pelo grupo (só entre membros aceitos):
//   { t: 'contato', segredo, nome }  — o cartão de quem pede; a sala só repassa (evento 'contato')
//
// Depois da prova (o que cada um recebe depende de core/acesso.js):
//   { t: 'ola', voz, camera, tela, semMic, mudo, surdo, status, pedir? } — minha presença: voz e status
//                                                    (pedir = responda com o seu "ola"; usado ao aceitar alguém já conectado)
//   { t: 'status', s }            — mudei de status ('online' | 'ausente' | 'ocupado')
//   { t: 'digitando', canal }     — estou digitando neste canal (vale por alguns segundos)
//   { t: 'voz', canal, camera, tela, semMic, mudo, surdo } — entrei/saí de um canal de voz (canal null = saí), liguei/desliguei
//                                                    câmera ou tela, mutei/ensurdeci; semMic = estou só ouvindo
//   { t: 'voz-ver', canal, tipos } — só para um peer: "de você, neste canal, quero estas mídias sob demanda"
//                                                    (ex.: ['tela']; [] = nada). É o estado inteiro, não um evento.
//   { t: 'voz-expulsar', alvo, canal } — um admin tirou alguém do canal de voz (vale se o.podeModerar(autor, alvo))
//   { t: 'som', canal, hash }     — toquei um efeito sonoro neste canal de voz (cada um toca a sua cópia do arquivo;
//                                    só vai para quem está no canal e é repassado como evento 'som' desta sala)
//   { t: 'resumo', r }            — o que tenho do log (ver core/sync.js)
//   { t: 'entradas', e: [...] }   — entradas do log
//   { t: 'perfis-resumo', r }     — { pub: versao } dos perfis assinados que tenho, de membros do grupo (core/perfil.js)
//   { t: 'perfis', d: [...] }     — perfis assinados mais novos que os do resumo do outro (ou que acabei de receber/criar)
//                                    Só entre membros aceitos; versões antigas ignoram os dois tipos.
//   { t: 'pedir-arquivo', hash }  — pede um anexo; resposta { ok } e, se ok, o arquivo chega via sendFile
//
// Arquivos chegam pelo evento 'file' do peerlink com name = hash do conteúdo (versões antigas acham o
// download por ele) e sha256 = o mesmo hash em hex. Quem baixa passa o hash da mensagem como expectedHash:
// o peerlink calcula o SHA-256 em partes e recusa conteúdo diferente, mesmo que o remetente minta.
// Com um armazém de parciais (parciais.js), o arquivo é gravado em disco enquanto chega e, se a conexão
// cair, o próximo peer continua de onde parou.
// Áudio chega pelo evento 'media' e é repassado como evento 'midia' desta sala.

import Peerlink from 'peerlink';
import { ajustarSdpOpus, ajustarEnvioAudio } from './opus.js';
import { ajustarEnvioTela } from './video.js';
import { faltantes, indice, nadaFalta, emLotes } from '../core/sync.js';
import { aleatorio, utf8, hex, fromB64url } from '../core/bytes.js';
import { MAX_NA_MEMORIA } from './parciais.js';
import { verificar } from '../core/identidade.js';
import { entradasVisiveis, filtrarRecebidas } from '../core/acesso.js';
import { TRACKERS_PADRAO } from './rede.js';
import { RTC_CONFIG } from './ice.js';

const INTERVALO_RESSINC_MS = 30_000;
const LOTE_PERFIS = 20; // perfis por mensagem (até ~6 KB cada)
const ESPERA_GRAVACAO_MS = 15_000; // quanto esperar o parcial fechar depois de uma falha, antes de tentar outro peer
const HASH_RE = /^[A-Za-z0-9_-]{43}$/; // também o formato de uma chave pública Ed25519
const ABERTO = { completo: true, banido: false, restringir: false };
export const STATUS = ['online', 'ausente', 'ocupado'];
const CANAL_RE = /^[a-z0-9-]{1,32}$/;
export const DIGITANDO_MS = 6000; // quanto vale um aviso de "digitando" (quem digita reenvia a cada ~3 s)
const statusValido = (v) => (STATUS.includes(v) ? v : 'online');
const hexDoHash = (hash) => hex(fromB64url(hash));

/** Fingerprints DTLS das duas pontas ('algoritmo valor', minúsculas; '' se indisponível). */
function fingerprints(peer) {
  try {
    const fp = peer.getFingerprints();
    return { local: fp.local, remoto: fp.remote };
  } catch {
    return { local: '', remoto: '' };
  }
}

export const textoProva = (grupo, fpAssinante, fpOutro, nonce, autor) =>
  ['faladai-prova-v1', grupo, fpAssinante, fpOutro, nonce, autor].join('|');

/**
 * Rota em uso com o peer, ou null enquanto não há par de candidatos selecionado:
 * { conexao: 'direta' | 'relay', local, remoto (tipos de candidato: host, srflx, prflx, relay),
 *   protocolo (udp | tcp), protocoloRelay (udp | tcp | tls, até o TURN), rtt (ms, medido pelo ICE) }
 */
export async function rotaDoPeer(peer) {
  const info = await peer.getConnectionInfo?.();
  if (!info) return null;
  return {
    conexao: info.type === 'relay' ? 'relay' : 'direta',
    local: info.local ?? null,
    remoto: info.remote ?? null,
    protocolo: info.protocol ?? null,
    protocoloRelay: info.relayProtocol ?? null,
    rtt: typeof info.rtt === 'number' ? info.rtt : null,
  };
}

const TIPOS_MIDIA = ['audio', 'camera', 'tela'];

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
   * @param {(autor: string) => Promise<{resumo, maximos}>} [o.obterIndice]  core/sync.js indice() das entradas que
   *   este autor pode ver, de preferência em cache: sem ele, o resumo é recalculado do log a cada envio
   * @param {(lista: object[]) => Promise<void>} o.receber
   * @param {(hash: string) => Promise<{blob: Blob, mime: string}|null>} o.obterArquivo
   * @param {object|null} [o.parciais]  onde gravar downloads em andamento (net/parciais.js ou no/parciais.js);
   *   sem ele, o download vai para a memória, até MAX_NA_MEMORIA
   * @param {(ator: string, alvo: string) => boolean} [o.podeModerar]  quem pode tirar quem da voz
   * @param {object} [o.transporte]  no lugar do Peerlink próprio (conversa direta: CanalContato de net/contatos.js)
   * @param {(autor: string) => boolean} [o.soMembros]  se dado, só aceita quem passar (sala do segredo antigo,
   *   depois de revogar o convite: só quem já era membro)
   * @param {object} [o.perfis]  troca de perfis assinados com membros aceitos (app/app.js):
   *   resumo() → { pub: versao }; maisNovosQue(r) → [doc]; receber(docs, autor) → Promise
   */
  constructor(o) {
    super();
    Object.assign(this, o);
    this.politica ??= () => ABERTO;
    this.podeModerar ??= () => false;
    this.auth = new Map(); // peerId -> { nonce, autor (null até provar), completo }
    this.presenca = new Map(); // peerId -> { autor, voz, camera, tela, semMic, mudo, surdo }
    this.minhaVoz = { canal: null, camera: false, tela: false, semMic: false, mudo: false, surdo: false };
    this.status = statusValido(o.status);
    this.digitando = new Map(); // peerId -> { autor, canal, ate (ms), timer }
    this.downloads = new Map(); // hash -> { resolve, reject, tamanho, aoProgresso, sha256, gravacao }
    this.parciais ??= null;
    this.confereHash = true; // baixarArquivo só devolve conteúdo com o SHA-256 conferido
    this.pl = null;
    this.timer = null;
    this.trackersOk = new Set(); // trackers que já responderam
    this.trackers ??= TRACKERS_PADRAO;
    this.rtcConfig ??= RTC_CONFIG;
  }

  async iniciar() {
    // transporte: conversa direta (net/contatos.js, canal do contato). Sem ele, a sala do grupo no tracker.
    const pl = this.transporte ?? new Peerlink({
      identifier: `faladai:${this.grupo}`,
      secret: this.secret,
      trackers: this.trackers,
      rtcConfig: this.rtcConfig,
      // Opus em toda renegociação (a mídia só é negociada depois da prova de identidade). O peerlink chama
      // com (sdp, peer): não repassar o peer, que viraria o 2º parâmetro (params) de ajustarSdpOpus.
      sdpTransform: (sdp) => ajustarSdpOpus(sdp),
      ...(this.wrtc && { wrtc: this.wrtc }), // só no Node (nó sempre ligado); o padrão é o @roamhq/wrtc
    });
    this.pl = pl;

    pl.on('peerconnect', (peer) => this.aoConectar(peer));
    pl.on('peerclose', (peer) => {
      this.auth.delete(peer.id);
      this.presenca.delete(peer.id);
      this.pararDigitando(peer.id);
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
    for (const peer of this.pl.peers.values()) {
      const a = this.auth.get(peer.id);
      if (!a?.autor) continue;
      this.enviarResumo(peer);
      if (a.completo) this.enviarResumoPerfis(peer);
    }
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
    if (this.soMembros && !(p.completo && this.soMembros(a.autor))) return this.fechar(peer); // convite revogado
    a.completo = p.completo;
    if (a.completo) this.enviarOla(peer);
    this.enviarResumo(peer);
    if (a.completo) this.enviarResumoPerfis(peer);
    this.mudou();
  }

  /**
   * Minha presença de voz (só para membros aceitos). `pedir`: peço o "ola" do outro de volta. Serve para quem
   * acabou de ser aceito: o "ola" que ele mandou na conexão foi descartado aqui (ainda era pendente) e, do lado
   * dele, nada muda (pendente troca tudo com todos), então ele não o reenviaria sozinho.
   */
  enviarOla(peer, { pedir = false } = {}) {
    const { canal, camera, tela, semMic, mudo, surdo } = this.minhaVoz;
    this.enviar(peer, { t: 'ola', voz: canal, camera, tela, semMic, mudo, surdo, status: this.status, ...(pedir && { pedir: true }) });
  }

  /**
   * Banido: manda só as entradas sobre ele (inclusive o banimento, para o app dele saber o motivo)
   * e encerra a conexão logo depois.
   */
  async expulsar(peer, autor) {
    this.auth.delete(peer.id);
    this.presenca.delete(peer.id);
    this.pararDigitando(peer.id);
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
    this.pararDigitando(peer.id);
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
          this.enviarOla(peer, { pedir: true });
          this.enviarResumo(peer);
          this.enviarResumoPerfis(peer);
        } else {
          this.presenca.delete(peer.id);
          this.pararDigitando(peer.id);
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
        if (!a.completo) return;
        this.presenca.set(peer.id, { autor: a.autor, ...estadoVoz(d.voz, d), status: statusValido(d.status) });
        if (d.pedir === true) this.enviarOla(peer); // sem "pedir": a resposta não pede outra
        return this.mudou();
      case 'status': {
        const p = this.presenca.get(peer.id);
        if (!p) return;
        p.status = statusValido(d.s);
        return this.mudou();
      }
      case 'digitando':
        if (!a.completo || !CANAL_RE.test(d.canal ?? '')) return;
        return this.marcarDigitando(peer.id, a.autor, d.canal);
      case 'voz': {
        const p = this.presenca.get(peer.id);
        if (p) {
          const estado = estadoVoz(d.canal, d);
          if (estado.voz !== p.voz) delete p.ver; // trocou de canal (ou saiu): os pedidos de mídia perdem a validade
          Object.assign(p, estado);
        } else {
          // Membro aceito sem "ola" registrado (o dele se perdeu ou foi descartado quando era pendente):
          // a mensagem "voz" traz o estado completo, então cria a presença com ela e pede o "ola" (para o status).
          if (!a.completo) return;
          this.presenca.set(peer.id, { autor: a.autor, ...estadoVoz(d.canal, d), status: 'online' });
          this.enviarOla(peer, { pedir: true });
        }
        return this.mudou();
      }
      case 'voz-ver': {
        const p = this.presenca.get(peer.id);
        if (!p || !CANAL_RE.test(d.canal ?? '') || !Array.isArray(d.tipos) || d.tipos.length > TIPOS_MIDIA.length) return;
        p.ver = { canal: d.canal, tipos: TIPOS_MIDIA.filter((t) => d.tipos.includes(t)) };
        return this.mudou();
      }
      case 'voz-expulsar':
        if (!a.completo || !HASH_RE.test(d.alvo ?? '') || !CANAL_RE.test(d.canal ?? '')) return;
        if (!this.podeModerar(a.autor, d.alvo)) return;
        return this.aplicarExpulsaoVoz(d.alvo, d.canal, a.autor);
      case 'som': {
        // Só de quem está (para mim) naquele canal de voz; o resto das regras fica com quem toca (app/voz.js).
        if (!a.completo || !HASH_RE.test(d.hash ?? '') || !CANAL_RE.test(d.canal ?? '')) return;
        if (this.presenca.get(peer.id)?.voz !== d.canal) return;
        this.dispatchEvent(new CustomEvent('som', { detail: { peerId: peer.id, autor: a.autor, canal: d.canal, hash: d.hash } }));
        return;
      }
      case 'resumo': {
        if (d.r && typeof d.r === 'object') this.dispatchEvent(new CustomEvent('resumo', { detail: { r: d.r, autor: a.autor } }));
        // Caso comum (ressincronização a cada 30 s, nada de novo): decide pelos máximos, sem percorrer o log.
        if (nadaFalta((await this.indiceDe(a.autor)).maximos, d.r)) return;
        const lista = faltantes(await this.obterEntradas(a.autor), d.r);
        for (const lote of emLotes(lista)) await this.enviar(peer, { t: 'entradas', e: lote });
        return;
      }
      case 'perfis-resumo': {
        if (!a.completo || !this.perfis || !d.r || typeof d.r !== 'object') return;
        const docs = this.perfis.maisNovosQue(d.r);
        for (const lote of emLotes(docs, LOTE_PERFIS)) await this.enviar(peer, { t: 'perfis', d: lote });
        return;
      }
      case 'perfis':
        if (!a.completo || !this.perfis || !Array.isArray(d.d)) return;
        return this.perfis.receber(d.d, a.autor);
      case 'entradas':
        if (!Array.isArray(d.e)) return;
        // Chegou mensagem de quem estava digitando: o aviso some na hora.
        if (d.e.some((e) => e?.autor === a.autor && e?.tipo === 'msg.criar')) this.pararDigitando(peer.id);
        await this.receber(this.politica(a.autor).restringir ? filtrarRecebidas(d.e, a.autor) : d.e);
        return;
      case 'pedir-arquivo':
        if (!a.completo) return msg.reply({ ok: false }).catch(() => {});
        return this.servirArquivo(peer, msg, d.hash);
      case 'contato':
        // Pedido de contato de um membro (com o cartão dele): quem aceitar liga para ele (app/contatos.js).
        if (!a.completo || !HASH_RE.test(d.segredo ?? '')) return;
        this.dispatchEvent(new CustomEvent('contato', {
          detail: { autor: a.autor, segredo: d.segredo, nome: typeof d.nome === 'string' ? d.nome.slice(0, 32) : null },
        }));
        return;
    }
  }

  /** Manda direto para as conexões de `autor` (membro aceito) nesta sala. Devolve para quantas mandou. */
  paraAutor(autor, msg) {
    let n = 0;
    for (const peer of this.pl?.peers.values() ?? []) {
      const a = this.auth.get(peer.id);
      if (a?.autor !== autor || !a.completo) continue;
      this.enviar(peer, msg);
      n++;
    }
    return n;
  }

  async enviarResumo(peer) {
    const autor = this.auth.get(peer.id)?.autor;
    if (!autor) return;
    this.enviar(peer, { t: 'resumo', r: (await this.indiceDe(autor)).resumo });
  }

  /** Resumo e máximos do que `autor` pode ver: do cache da App, ou calculados do log. */
  async indiceDe(autor) {
    return this.obterIndice ? this.obterIndice(autor) : indice(await this.obterEntradas(autor));
  }

  enviar(peer, dados) {
    return this.pl.send(peer, dados).catch((err) => console.debug('[sala] envio falhou', err.code));
  }

  /** O que tenho de perfis (só para membros aceitos: perfis são de membros, que pendentes não veem). */
  enviarResumoPerfis(peer) {
    if (!this.perfis) return;
    this.enviar(peer, { t: 'perfis-resumo', r: this.perfis.resumo() });
  }

  /** Manda perfis assinados (meu novo, ou um que acabou de chegar) a todos os membros aceitos conectados. */
  difundirPerfis(docs) {
    if (!this.pl || !docs.length) return;
    for (const peer of this.pl.peers.values()) {
      if (!this.auth.get(peer.id)?.completo) continue;
      for (const lote of emLotes(docs, LOTE_PERFIS)) this.enviar(peer, { t: 'perfis', d: lote });
    }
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
    if (!arq) return;
    const tx = this.pl.sendFile(peer, arq.blob, { name: hash, mime: arq.mime, size: arq.blob.size, sha256: hexDoHash(hash) });
    tx?.promise?.catch((err) => console.debug('[sala] envio de arquivo falhou', err.code ?? err.message));
  }

  async tratarArquivo(oferta) {
    const pendente = this.downloads.get(oferta.name);
    if (!pendente || pendente.gravacao || (pendente.tamanho != null && oferta.size !== pendente.tamanho)) {
      return oferta.reject('nao-pedido');
    }
    if (oferta.sha256 && oferta.sha256 !== pendente.sha256) {
      oferta.reject('hash-diferente');
      return pendente.reject(new Error('O peer ofereceu um arquivo diferente'));
    }
    pendente.gravacao = this.receberArquivo(oferta, pendente);
    try {
      pendente.resolve(await pendente.gravacao);
    } catch (err) {
      pendente.reject(err);
    }
  }

  /** Aceita a oferta conferindo o hash; grava no armazém de parciais (retomando, se der) ou na memória. */
  async receberArquivo(oferta, pendente) {
    const { parciais, sha256 } = pendente;
    const acompanhar = (entrada) => entrada.on('progress', (p) => pendente.aoProgresso?.(p.received, p.total ?? pendente.tamanho));
    if (!parciais) {
      const entrada = await oferta.accept({ expectedHash: sha256 });
      acompanhar(entrada);
      return entrada.blob();
    }
    const parcial = await parciais.abrir(oferta.name);
    const retomar = oferta.resumable && oferta.size != null && parcial.offset > 0 && parcial.offset < oferta.size;
    const entrada = await oferta.accept({ expectedHash: sha256, ...(retomar && { offset: parcial.offset, prefix: parcial.prefixo }) });
    acompanhar(entrada);
    // keepPartial: numa queda o que chegou fica no disco para o próximo peer continuar; num hash errado
    // o peerlink descarta o que foi gravado nesta tentativa (o início, de antes, é apagado em baixarArquivo).
    await entrada.saveTo(parcial.destino, { keepPartial: true });
    return parciais.arquivo(oferta.name, oferta.mime);
  }

  /**
   * Baixa um anexo de algum peer online (um de cada vez, até alguém ter). O conteúdo devolvido já teve o
   * SHA-256 conferido contra `hash`. Com armazém de parciais, o Blob é apoiado no arquivo em disco, que
   * continua lá até quem chamou guardá-lo e chamar parciais.apagar(hash).
   */
  async baixarArquivo(hash, { tamanho = null, aoProgresso } = {}) {
    if (!this.pl) throw new Error('Sala desconectada');
    if (this.downloads.has(hash)) throw new Error('Download já em andamento');
    const parciais = this.parciais;
    if (!parciais && tamanho > MAX_NA_MEMORIA) {
      throw new Error(`Este navegador só baixa anexos de até ${MAX_NA_MEMORIA / 1024 / 1024} MB (atualize-o para baixar maiores)`);
    }
    const sha256 = hexDoHash(hash);
    let hashErrado = false;
    try {
      for (const peer of [...this.pl.peers.values()].filter((p) => this.auth.get(p.id)?.completo)) {
        const pendente = { tamanho, aoProgresso, sha256, parciais, gravacao: null };
        const chegada = new Promise((resolve, reject) => Object.assign(pendente, { resolve, reject }));
        this.downloads.set(hash, pendente);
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
          console.debug('[sala] download falhou com um peer', err.code ?? err.message);
          // Antes de pedir a outro peer, a gravação desta tentativa precisa ter terminado (fechado o parcial).
          this.downloads.delete(hash);
          if (pendente.gravacao) await Promise.race([pendente.gravacao.catch(() => {}), new Promise((r) => setTimeout(r, ESPERA_GRAVACAO_MS))]);
          if (err.code === 'HASH_MISMATCH') {
            // Numa retomada não dá para saber se o erro veio do início (de outro peer) ou do resto: recomeça do zero.
            hashErrado = true;
            await parciais?.apagar(hash).catch(() => {});
          }
        }
      }
      throw new Error(hashErrado ? 'Arquivo recebido não confere com o original' : 'Nenhum peer online tem este arquivo');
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

  /** Avisa quem está no canal de voz que toquei um efeito sonoro. */
  tocarSom(canal, hash) {
    if (!this.pl || !CANAL_RE.test(canal ?? '') || !HASH_RE.test(hash ?? '')) return;
    for (const [peerId, p] of this.presenca) {
      const peer = this.pl.peers.get(peerId);
      if (peer && p.voz === canal && this.auth.get(peerId)?.completo) this.enviar(peer, { t: 'som', canal, hash });
    }
  }

  /** Tira alguém de um canal de voz (quem chama já conferiu a permissão). */
  expulsarVoz(alvo, canal) {
    this.paraMembros({ t: 'voz-expulsar', alvo, canal });
    this.aplicarExpulsaoVoz(alvo, canal, this.eu);
  }

  /**
   * Some com a presença de voz do alvo naquele canal (se ele ignorar e voltar a se anunciar, aparece de novo,
   * como quem entra outra vez). O app do alvo ouve 'expulsoVoz' e sai do canal.
   */
  aplicarExpulsaoVoz(alvo, canal, por) {
    for (const p of this.presenca.values()) if (p.autor === alvo && p.voz === canal) Object.assign(p, estadoVoz(null, {}));
    this.dispatchEvent(new CustomEvent('expulsoVoz', { detail: { alvo, canal, por } }));
    this.mudou();
  }

  /** Chave pública de quem está do outro lado de uma conexão (null antes da prova de identidade). */
  autorDe(peerId) {
    return this.auth.get(peerId)?.autor ?? null;
  }

  // ---------- status e "digitando" (efêmeros, fora do log) ----------

  /** Envia a todos os membros aceitos conectados. */
  paraMembros(msg) {
    if (this.pl) for (const peer of this.pl.peers.values()) if (this.auth.get(peer.id)?.completo) this.enviar(peer, msg);
  }

  anunciarStatus(status) {
    this.status = statusValido(status);
    this.paraMembros({ t: 'status', s: this.status });
  }

  anunciarDigitando(canal) {
    if (CANAL_RE.test(canal ?? '')) this.paraMembros({ t: 'digitando', canal });
  }

  marcarDigitando(peerId, autor, canal) {
    const antes = this.digitando.get(peerId);
    clearTimeout(antes?.timer);
    const timer = setTimeout(() => this.pararDigitando(peerId), DIGITANDO_MS);
    this.digitando.set(peerId, { autor, canal, ate: Date.now() + DIGITANDO_MS, timer });
    if (antes?.canal !== canal) this.mudou();
  }

  pararDigitando(peerId) {
    const d = this.digitando.get(peerId);
    if (!d) return;
    clearTimeout(d.timer);
    this.digitando.delete(peerId);
    this.mudou();
  }

  /** Chaves de quem está digitando no canal agora. */
  quemDigita(canal) {
    const agora = Date.now();
    return [...new Set([...this.digitando.values()].filter((d) => d.canal === canal && d.ate > agora).map((d) => d.autor))];
  }

  /** Status de um membro conectado ('online' | 'ausente' | 'ocupado'), ou null se não está online aqui. */
  statusDe(autor) {
    let achou = null;
    for (const p of this.presenca.values()) {
      if (p.autor !== autor) continue;
      // Mesma pessoa em dois aparelhos: vale o mais "disponível".
      if (p.status === 'online') return 'online';
      if (!achou || p.status === 'ausente') achou = p.status;
    }
    return achou;
  }

  /**
   * [{ peerId, autor, camera, tela, semMic, mudo, surdo, ver }] dos membros aceitos que estão no canal de voz.
   * ver = mídias sob demanda que o peer pediu de mim neste canal (ver 'voz-ver').
   */
  participantesVoz(canal) {
    return [...this.presenca]
      .filter(([peerId, p]) => p.voz === canal && this.auth.get(peerId)?.completo)
      .map(([peerId, p]) => ({
        peerId, autor: p.autor, camera: p.camera, tela: p.tela, semMic: p.semMic, mudo: p.mudo, surdo: p.surdo,
        ver: p.ver?.canal === canal ? p.ver.tipos : [],
      }));
  }

  /** @param {{ modoTela?: string }} [o] modo do compartilhamento de tela (ver net/video.js) */
  enviarMidia(peerId, stream, meta, { modoTela } = {}) {
    const peer = this.pl?.peers.get(peerId);
    if (!peer) return null;
    const sessao = this.pl.sendMedia(peer, stream, meta);
    ajustarEnvioAudio(peer.connection, stream, meta?.tipo);
    if (meta?.tipo === 'tela') ajustarEnvioTela(peer.connection, stream, modoTela);
    return sessao;
  }

  /** Diz a um peer quais mídias sob demanda quero dele neste canal (o estado inteiro: [] = nenhuma). */
  pedirMidia(peerId, canal, tipos) {
    const peer = this.pl?.peers.get(peerId);
    if (peer && this.auth.get(peerId)?.completo) this.enviar(peer, { t: 'voz-ver', canal, tipos });
  }

  /** Parei de transmitir este tipo: os pedidos dele valem só para a transmissão que acabou. */
  esquecerPedidos(tipo) {
    for (const p of this.presenca.values()) if (p.ver) p.ver.tipos = p.ver.tipos.filter((t) => t !== tipo);
  }

  // ---------- estado ----------

  /**
   * Diagnóstico de cada peer: latência do heartbeat, tipo de conexão ('direta' | 'relay' | null se
   * desconhecido) e a rota completa (ver rotaDoPeer; null enquanto não há par de candidatos selecionado).
   */
  async diagnostico() {
    if (!this.pl) return [];
    return Promise.all(
      [...this.pl.peers.values()].map(async (peer) => {
        const rota = await rotaDoPeer(peer).catch(() => null);
        return {
          peerId: peer.id,
          autor: this.auth.get(peer.id)?.autor ?? null,
          latencia: peer.latency || null,
          conexao: rota?.conexao ?? null,
          rota,
        };
      }),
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
    for (const d of this.digitando.values()) clearTimeout(d.timer);
    this.digitando.clear();
    this.pl?.destroy();
    this.pl = null;
  }
}
