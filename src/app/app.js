// Serviço central: junta identidade, banco local, log de entradas, estado e salas P2P.
// A interface só fala com esta classe.

import { aleatorio, sha256, b64url } from '../core/bytes.js';
import { gerarChaves, carregarChaves } from '../core/identidade.js';
import { Relogio } from '../core/relogio.js';
import { criarEntrada, validarEntrada } from '../core/entrada.js';
import { construirEstado, estadoVazio, emojiValido, MAX_ANEXOS, MAX_ARQUIVO } from '../core/estado.js';
import { abrirBanco, inserirEntradas, entradasDoGrupo, ultimoSeq } from '../db/banco.js';
import { Sala } from '../net/sala.js';
import { Voz } from './voz.js';

async function hashDe(blob) {
  return b64url(await sha256(new Uint8Array(await blob.arrayBuffer())));
}

/** Garante que só uma aba por vez aloque o próximo seq de um autor num grupo. */
async function comTrava(nome, fn) {
  if (globalThis.navigator?.locks) return navigator.locks.request(nome, fn);
  return fn();
}

export class App extends EventTarget {
  constructor({ perfil = 'principal', criarSala = (o) => new Sala(o) } = {}) {
    super();
    this.perfil = perfil;
    this.criarSala = criarSala;
    this.db = abrirBanco(perfil);
    this.relogio = new Relogio();
    this.chaves = null;
    this.nome = null;
    this.grupos = new Map(); // id -> { id, secret, sala, estado, entradas }
    this.baixando = new Map(); // hash -> Promise<Blob>
    this.voz = new Voz(this);
    this.voz.addEventListener('mudou', () => this.avisar());
  }

  get eu() {
    return this.chaves?.pub;
  }

  // ---------- identidade ----------

  async iniciar() {
    let reg = await this.db.identidade.get('eu');
    if (!reg) {
      reg = { id: 'eu', ...(await gerarChaves()), nome: null };
      await this.db.identidade.put(reg);
    }
    this.chaves = await carregarChaves(reg);
    this.nome = reg.nome;

    for (const g of await this.db.grupos.toArray()) await this.abrirGrupo(g);
    this.avisar();
  }

  async definirNome(nome) {
    nome = nome.trim().slice(0, 32);
    if (!nome) return;
    this.nome = nome;
    await this.db.identidade.update('eu', { nome });
    for (const g of this.grupos.values()) await this.publicar(g.id, 'perfil.definir', { nome });
    this.avisar();
  }

  // ---------- grupos ----------

  async criarGrupo(nome) {
    const secret = aleatorio(32);
    const genesis = await criarEntrada(this.chaves, {
      grupo: null, seq: 1, hlc: this.relogio.agora(), tipo: 'grupo.criar',
      dados: { nome: nome.trim().slice(0, 32), nonce: aleatorio(16) },
    });
    const id = genesis.id;
    await inserirEntradas(this.db, id, [genesis]);
    const g = { id, secret, entrouEm: Date.now() };
    await this.db.grupos.put(g);
    await this.abrirGrupo(g);

    // O apelido é publicado automaticamente por recalcular().
    await this.publicar(id, 'canal.criar', { id: 'geral', nome: 'geral' });
    return id;
  }

  /** Convite = "<grupoId>.<secret>". Quem tem o convite entra; não há outra checagem. */
  convite(grupoId) {
    const g = this.grupos.get(grupoId);
    return g ? `${g.id}.${g.secret}` : null;
  }

  async entrarPorConvite(texto) {
    const m = /([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})/.exec(texto);
    if (!m) throw new Error('Convite inválido');
    const [, id, secret] = m;
    if (!this.grupos.has(id)) {
      const g = { id, secret, entrouEm: Date.now() };
      await this.db.grupos.put(g);
      await this.abrirGrupo(g);
    }
    return id;
  }

  async sairDoGrupo(id) {
    const g = this.grupos.get(id);
    if (!g) return;
    if (this.voz.atual?.grupo === id) await this.voz.sair();
    g.sala.destruir();
    this.grupos.delete(id);
    await this.db.transaction('rw', this.db.grupos, this.db.entradas, async () => {
      await this.db.grupos.delete(id);
      await this.db.entradas.where('g').equals(id).delete();
    });
    this.avisar();
  }

  async abrirGrupo({ id, secret }) {
    const entradas = await entradasDoGrupo(this.db, id);
    for (const e of entradas) this.relogio.observar(e.hlc);
    const g = { id, secret, entradas, estado: estadoVazio(id), sala: null, perfilEnviado: false };
    this.grupos.set(id, g);
    this.recalcular(g);

    g.sala = this.criarSala({
      grupo: id,
      secret,
      eu: this.eu,
      obterEntradas: async () => g.entradas,
      receber: (lista) => this.receber(id, lista),
      obterArquivo: (hash) => this.arquivoLocal(hash),
    });
    g.sala.addEventListener('mudou', () => this.avisar());
    g.sala.iniciar().catch((err) => console.warn('[app] sala', err));
  }

  // ---------- log ----------

  /** Cria, guarda e difunde uma nova entrada deste usuário. */
  async publicar(grupoId, tipo, dados) {
    const g = this.grupos.get(grupoId);
    if (!g) throw new Error('Grupo desconhecido');
    const e = await comTrava(`faladai:${this.perfil}:${grupoId}`, async () => {
      const seq = (await ultimoSeq(this.db, grupoId, this.eu)) + 1;
      const nova = await criarEntrada(this.chaves, { grupo: grupoId, seq, hlc: this.relogio.agora(), tipo, dados });
      await inserirEntradas(this.db, grupoId, [nova]);
      return nova;
    });
    g.entradas.push(e);
    this.recalcular(g);
    g.sala?.difundir([e]);
    this.avisar();
    return e;
  }

  /** Entradas vindas de outro peer: valida, guarda as novas e reconstrói o estado. */
  async receber(grupoId, lista) {
    const g = this.grupos.get(grupoId);
    if (!g) return;
    const validas = [];
    for (const e of lista) if (await validarEntrada(e, grupoId)) validas.push(e);
    const novas = await inserirEntradas(this.db, grupoId, validas);
    if (!novas.length) return;
    for (const e of novas) {
      this.relogio.observar(e.hlc);
      g.entradas.push(e);
    }
    this.recalcular(g);
    this.avisar();
  }

  recalcular(g) {
    // MVP: reconstrói tudo a cada mudança. Otimizar (aplicação incremental + snapshots) quando o log crescer.
    g.estado = construirEstado(g.id, g.entradas);
    // Ao terminar de sincronizar um grupo em que entramos por convite, publica nosso apelido.
    if (g.estado.pronto && !g.perfilEnviado && this.nome && !g.estado.membros.get(this.eu)?.nome) {
      g.perfilEnviado = true;
      queueMicrotask(() => this.publicar(g.id, 'perfil.definir', { nome: this.nome }).catch(() => {}));
    }
  }

  // ---------- arquivos ----------

  /**
   * Envia uma mensagem com anexos. O log guarda só os metadados (hash, nome, tamanho, tipo);
   * o conteúdo fica no banco local e é servido sob pedido para quem não tem.
   */
  async enviarComAnexos(grupoId, canal, texto, arquivos, { respondeA } = {}) {
    if (arquivos.length > MAX_ANEXOS) throw new Error(`No máximo ${MAX_ANEXOS} arquivos por mensagem`);
    const grande = arquivos.find((f) => f.size > MAX_ARQUIVO);
    if (grande) throw new Error(`"${grande.name}" passa do limite de ${MAX_ARQUIVO / 1024 / 1024} MB`);

    const anexos = [];
    for (const f of arquivos) {
      const hash = await hashDe(f);
      const mime = (f.type || 'application/octet-stream').slice(0, 100);
      const nome = (f.name || 'arquivo').slice(0, 255);
      if (!(await this.db.arquivos.get(hash))) {
        await this.db.arquivos.put({ hash, blob: new Blob([f], { type: mime }), mime, nome });
      }
      anexos.push({ hash, nome, tamanho: f.size, mime });
    }
    return this.publicar(grupoId, 'msg.criar', { canal, texto: texto.trim(), anexos, respondeA });
  }

  // ---------- mensagens e reações ----------

  /** Envia texto (e anexos, se houver), opcionalmente como resposta a outra mensagem. */
  async enviarMensagem(grupoId, canal, texto, { arquivos = [], respondeA } = {}) {
    if (arquivos.length) return this.enviarComAnexos(grupoId, canal, texto, arquivos, { respondeA });
    return this.publicar(grupoId, 'msg.criar', { canal, texto: texto.trim(), respondeA });
  }

  /** Adiciona a reação, ou remove se este usuário já reagiu com o mesmo emoji. */
  async alternarReacao(grupoId, msgId, emoji) {
    if (!emojiValido(emoji)) throw new Error('Isso não parece um emoji');
    const m = this.grupos.get(grupoId)?.estado.msgPorId.get(msgId);
    if (!m || m.apagado) return;
    const jaReagi = m.reacoes.get(emoji)?.has(this.eu);
    return this.publicar(grupoId, jaReagi ? 'reacao.remover' : 'reacao.add', { alvo: msgId, emoji });
  }

  async arquivoLocal(hash) {
    return (await this.db.arquivos.get(hash)) ?? null;
  }

  /**
   * Devolve o Blob de um anexo: do banco local ou baixado de um peer online.
   * O conteúdo baixado só é aceito se o SHA-256 bater com o hash da mensagem.
   */
  async obterArquivo(grupoId, anexo, aoProgresso) {
    const local = await this.arquivoLocal(anexo.hash);
    if (local) return local.blob;
    if (this.baixando.has(anexo.hash)) return this.baixando.get(anexo.hash);

    const sala = this.salaDe(grupoId);
    if (!sala) throw new Error('Grupo não encontrado');
    const p = (async () => {
      const blob = await sala.baixarArquivo(anexo.hash, { tamanho: anexo.tamanho, aoProgresso });
      if (blob.size !== anexo.tamanho || (await hashDe(blob)) !== anexo.hash) {
        throw new Error('Arquivo recebido não confere com o original');
      }
      const final = new Blob([blob], { type: anexo.mime });
      await this.db.arquivos.put({ hash: anexo.hash, blob: final, mime: anexo.mime, nome: anexo.nome });
      return final;
    })();
    this.baixando.set(anexo.hash, p);
    try {
      return await p;
    } finally {
      this.baixando.delete(anexo.hash);
    }
  }

  // ---------- voz ----------

  salaDe(grupoId) {
    return this.grupos.get(grupoId)?.sala ?? null;
  }

  /** [{ chave, autor, camera, tela, semMic }] de quem está no canal de voz (chave 'eu' = este aparelho). */
  participantesVoz(grupoId, canal) {
    const sala = this.salaDe(grupoId);
    const lista = sala
      ? sala.participantesVoz(canal).map((p) => ({ chave: p.peerId, autor: p.autor, camera: p.camera, tela: p.tela, semMic: p.semMic }))
      : [];
    if (this.voz.atual?.grupo === grupoId && this.voz.atual?.canal === canal) {
      lista.unshift({ chave: 'eu', autor: this.eu, camera: this.voz.camera, tela: this.voz.tela, semMic: this.voz.semMicrofone });
    }
    return lista;
  }

  // ---------- consultas para a interface ----------

  listaGrupos() {
    return [...this.grupos.values()].map((g) => ({
      id: g.id,
      estado: g.estado,
      conectados: g.sala?.conectados ?? 0,
      online: g.sala?.online ?? new Set(),
    }));
  }

  grupo(id) {
    return this.listaGrupos().find((g) => g.id === id) ?? null;
  }

  avisar() {
    this.dispatchEvent(new Event('mudou'));
  }
}
