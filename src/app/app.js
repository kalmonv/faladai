// Serviço central: junta identidade, banco local, log de entradas, estado, salas P2P e configurações.
// A interface só fala com esta classe.

import { aleatorio, sha256, b64url } from '../core/bytes.js';
import { gerarChaves, carregarChaves, assinar, verificar } from '../core/identidade.js';
import { Relogio } from '../core/relogio.js';
import { criarEntrada, validarEntrada } from '../core/entrada.js';
import { construirEstado, estadoVazio, emojiValido, statusDe, ehAdmin, podeModerar, MAX_ANEXOS, MAX_ARQUIVO } from '../core/estado.js';
import { politica, entradasVisiveis } from '../core/acesso.js';
import { exportarBackup, importarBackup } from '../core/backup.js';
import { gerarArquivoBackup, lerArquivoBackup } from '../core/backupCompleto.js';
import { abrirBanco, inserirEntradas, entradasDoGrupo, ultimoSeq } from '../db/banco.js';
import { Sala } from '../net/sala.js';
import { opcoesRede } from '../net/rede.js';
import { Config } from './config.js';
import { Voz } from './voz.js';

async function hashDe(blob) {
  return b64url(await sha256(new Uint8Array(await blob.arrayBuffer())));
}

/** Lança se a chave privada for inválida ou não corresponder à pública. */
async function conferirParDeChaves(pub, priv) {
  let chaves;
  try {
    chaves = await carregarChaves({ pub, priv });
  } catch {
    throw new Error('Chave privada inválida no backup');
  }
  const teste = crypto.getRandomValues(new Uint8Array(32));
  const ok = await verificar(pub, b64url(await assinar(chaves.privateKey, teste)), teste).catch(() => false);
  if (!ok) throw new Error('A chave privada não corresponde à pública no backup');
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
    this.config = new Config(this.db);
    this.relogio = new Relogio();
    this.chaves = null;
    this.nome = null;
    // id -> { id, secret, sala, estado, entradas, precisaSync, seqRemoto }
    this.grupos = new Map();
    this.baixando = new Map(); // hash -> Promise<Blob>
    this.tarefas = new Set(); // publicações automáticas em andamento
    this.voz = new Voz(this);
    this.voz.addEventListener('mudou', () => this.avisar());
    this.config.addEventListener('mudou', () => this.avisar());
  }

  get eu() {
    return this.chaves?.pub;
  }

  // ---------- identidade ----------

  /**
   * Carrega a identidade e os grupos deste perfil. No primeiro acesso não há identidade:
   * ela é criada por criarIdentidade() (tela de início) ou vem de um backup.
   */
  async iniciar() {
    await this.config.carregar();
    const reg = await this.db.identidade.get('eu');
    if (!reg) return this.avisar();
    this.chaves = await carregarChaves(reg);
    this.nome = reg.nome;

    for (const g of await this.db.grupos.toArray()) await this.abrirGrupo(g);
    this.avisar();
  }

  get temIdentidade() {
    return !!this.chaves;
  }

  /** Primeiro acesso: gera o par de chaves neste aparelho e guarda o apelido. */
  async criarIdentidade(nome) {
    if (this.chaves) throw new Error('Este perfil já tem uma identidade');
    nome = nome.trim().slice(0, 32);
    if (!nome) throw new Error('Escolha um apelido');
    const reg = { id: 'eu', ...(await gerarChaves()), nome };
    await this.db.identidade.add(reg); // add: falha se outra aba criou ao mesmo tempo
    this.chaves = await carregarChaves(reg);
    this.nome = nome;
    this.avisar();
  }

  async definirNome(nome) {
    if (!this.chaves) return this.criarIdentidade(nome);
    nome = nome.trim().slice(0, 32);
    if (!nome) return;
    this.nome = nome;
    await this.db.identidade.update('eu', { nome });
    for (const g of this.grupos.values()) {
      if (!g.precisaSync && g.meuStatus === 'aceito') await this.publicar(g.id, 'perfil.definir', { nome });
    }
    this.avisar();
  }

  /**
   * Código de backup com a chave privada e os grupos. Sem senha, quem tiver o código vira você.
   */
  async exportarIdentidade(senha = '') {
    const reg = await this.db.identidade.get('eu');
    if (!reg) throw new Error('Este perfil ainda não tem identidade');
    const grupos = await this.db.grupos.toArray();
    return exportarBackup({ pub: reg.pub, priv: reg.priv, nome: reg.nome, grupos }, senha);
  }

  /**
   * Substitui a identidade deste perfil pela do backup e adiciona os grupos dele.
   * Depois disso o app deve ser recarregado. Todos os grupos ficam "aguardando sincronização":
   * só se publica depois de saber, por algum peer, até que seq esta identidade já chegou
   * (senão novas entradas repetiriam seqs já usados e seriam descartadas pelos outros).
   */
  async restaurarIdentidade(codigo, senha = '') {
    const { pub, priv, nome, grupos } = await importarBackup(codigo, senha);
    await conferirParDeChaves(pub, priv);
    await this.trocarIdentidade({ pub, priv, nome }, grupos);
    return { grupos: grupos.length };
  }

  /** Grava outra identidade neste perfil (o app precisa ser recarregado depois). */
  async trocarIdentidade({ pub, priv, nome }, grupos = []) {
    await this.voz.sair();
    for (const g of this.grupos.values()) g.sala?.destruir();
    this.grupos.clear();

    await this.db.transaction('rw', this.db.identidade, this.db.grupos, async () => {
      await this.db.identidade.put({ id: 'eu', pub, priv, nome: nome ?? this.nome });
      for (const g of await this.db.grupos.toArray()) await this.db.grupos.update(g.id, { precisaSync: true });
      for (const { id, secret } of grupos) {
        if (!(await this.db.grupos.get(id))) await this.db.grupos.put({ id, secret, entrouEm: Date.now(), precisaSync: true });
      }
    });
  }

  // ---------- backup completo (arquivo .faladai) ----------

  /** Hashes dos anexos das mensagens (não apagadas) dos grupos indicados. */
  hashesDeAnexos(gruposIds) {
    const hashes = new Set();
    for (const id of gruposIds) {
      for (const m of this.grupos.get(id)?.estado.msgPorId.values() ?? []) {
        if (!m.apagado) for (const a of m.anexos ?? []) hashes.add(a.hash);
      }
    }
    return hashes;
  }

  /** Anexos guardados neste aparelho que entrariam no backup ('enviados' ou 'todos'). */
  async anexosParaBackup(gruposIds, modo) {
    if (modo !== 'enviados' && modo !== 'todos') return [];
    const hashes = this.hashesDeAnexos(gruposIds);
    const lista = await this.db.arquivos.bulkGet([...hashes]);
    return lista.filter((a) => a?.blob && (modo === 'todos' || a.origem === 'enviado'));
  }

  /** Dados para a tela de backup: grupos (com tamanho do log) e quanto pesam os anexos. */
  async resumoParaBackup() {
    const grupos = [...this.grupos.values()].map((g) => ({
      id: g.id,
      nome: g.estado.nome,
      entradas: g.entradas.length,
      bytes: JSON.stringify(g.entradas).length,
    }));
    return { grupos };
  }

  /** Quantos anexos e bytes entram no backup com essa escolha. */
  async tamanhoAnexosBackup(gruposIds, modo) {
    const lista = await this.anexosParaBackup(gruposIds, modo);
    return { n: lista.length, bytes: lista.reduce((t, a) => t + a.blob.size, 0) };
  }

  /**
   * Gera o arquivo de backup. anexos: 'nenhum' | 'enviados' | 'todos'.
   * Sem senha, quem tiver o arquivo lê suas conversas (e, com a identidade, vira você).
   */
  async exportarBackupCompleto({ identidade = true, grupos, anexos = 'enviados', senha = '' } = {}, opcoes) {
    const ids = (grupos ?? [...this.grupos.keys()]).filter((id) => this.grupos.has(id));
    const reg = identidade ? await this.db.identidade.get('eu') : null;
    const lista = await Promise.all(
      ids.map(async (id) => ({ id, secret: this.grupos.get(id).secret, entradas: await entradasDoGrupo(this.db, id) })),
    );
    const arquivos = await this.anexosParaBackup(ids, anexos);
    return gerarArquivoBackup({ identidade: reg, grupos: lista, arquivos }, senha, opcoes);
  }

  /** Abre um arquivo de backup. Devolve o conteúdo (para escolher o que importar) e um resumo. */
  async lerBackupCompleto(arquivo, senha = '') {
    const lido = await lerArquivoBackup(arquivo, senha);
    const { manifesto } = lido;
    return {
      lido,
      identidade: manifesto.identidade ? { pub: manifesto.identidade.pub, nome: manifesto.identidade.nome, ehAtual: manifesto.identidade.pub === this.eu } : null,
      grupos: manifesto.grupos.map((g) => ({
        id: g.id,
        nome: g.entradas.find((e) => e?.tipo === 'grupo.criar' && e.id === g.id)?.dados?.nome ?? null,
        entradas: g.entradas.length,
        jaTenho: this.grupos.has(g.id),
      })),
      anexos: { n: manifesto.arquivos.length, bytes: manifesto.arquivos.reduce((t, a) => t + a.tamanho, 0) },
      criadoEm: manifesto.criadoEm,
    };
  }

  /**
   * Junta o conteúdo do backup ao deste aparelho (nunca apaga nada).
   * Entradas passam pela mesma validação da sincronização; anexos são conferidos pelo hash.
   * Se `identidade` for true e a do backup for outra, troca a identidade: devolve recarregar=true.
   */
  async importarBackupCompleto(lido, { identidade = false, grupos, anexos = true } = {}) {
    const { manifesto, arquivo } = lido;
    const res = { grupos: 0, entradas: 0, anexos: 0, rejeitadas: 0, recarregar: false };

    const id = manifesto.identidade;
    // Sem identidade neste perfil (tela de início), só dá para importar junto com a do backup.
    if (!this.chaves && !(identidade && id)) throw new Error('Para começar por este backup, ele precisa conter a identidade.');
    if (identidade && id && id.pub !== this.eu) {
      await conferirParDeChaves(id.pub, id.priv);
      await this.trocarIdentidade(id);
      res.recarregar = true;
    }

    const escolhidos = manifesto.grupos.filter((g) => !grupos || grupos.includes(g.id));
    for (const mg of escolhidos) {
      const validas = [];
      for (const e of mg.entradas) {
        if (await validarEntrada(e, mg.id)) validas.push(e);
        else res.rejeitadas++;
      }
      if (!(await this.db.grupos.get(mg.id))) {
        // Grupo novo neste aparelho: não sabemos até que seq já publicamos nele.
        await this.db.grupos.put({ id: mg.id, secret: mg.secret, entrouEm: Date.now(), precisaSync: true });
        res.grupos++;
      }
      const novas = await inserirEntradas(this.db, mg.id, validas);
      res.entradas += novas.length;

      if (res.recarregar) continue; // o app vai recarregar e abrir tudo do banco
      const g = this.grupos.get(mg.id);
      if (g) {
        for (const e of novas) {
          this.relogio.observar(e.hlc);
          g.entradas.push(e);
        }
        if (novas.length) this.recalcular(g);
      } else {
        await this.abrirGrupo(await this.db.grupos.get(mg.id));
      }
    }

    if (anexos) {
      for (let i = 0; i < manifesto.arquivos.length; i++) {
        const a = manifesto.arquivos[i];
        const existente = await this.db.arquivos.get(a.hash);
        if (existente && (existente.origem === 'enviado' || a.origem !== 'enviado')) continue;
        if (existente) {
          await this.db.arquivos.update(a.hash, { origem: 'enviado' });
          continue;
        }
        const blob = await arquivo(i);
        if (blob.size !== a.tamanho || (await hashDe(blob)) !== a.hash) {
          res.rejeitadas++;
          continue;
        }
        await this.db.arquivos.put({ hash: a.hash, blob, mime: a.mime, nome: a.nome, origem: a.origem });
        res.anexos++;
      }
    }

    this.avisar();
    return res;
  }

  // ---------- grupos ----------

  /** aprovacao: quem entra pelo convite precisa ser aceito por um admin (padrão). */
  async criarGrupo(nome, { aprovacao = true } = {}) {
    const secret = aleatorio(32);
    const genesis = await criarEntrada(this.chaves, {
      grupo: null, seq: 1, hlc: this.relogio.agora(), tipo: 'grupo.criar',
      dados: { nome: nome.trim().slice(0, 32), nonce: aleatorio(16), aprovacao: !!aprovacao },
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

  /**
   * Convite = "<grupoId>.<secret>". Quem tem o convite conecta na sala; em grupos com aprovação,
   * só recebe o histórico depois que um admin aceitar o pedido.
   */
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

  async abrirGrupo({ id, secret, precisaSync = false }) {
    const entradas = await entradasDoGrupo(this.db, id);
    for (const e of entradas) this.relogio.observar(e.hlc);
    const g = {
      id, secret, entradas, estado: estadoVazio(id), sala: null, perfilEnviado: false, pedidoEnviado: false,
      meuStatus: null, precisaSync, seqRemoto: 0, resumosDe: new Set(),
    };
    this.grupos.set(id, g);
    this.recalcular(g);
    this.conectar(g);
  }

  /** Cria e inicia a sala P2P do grupo com as opções de rede atuais. */
  conectar(g) {
    const { trackers, rtcConfig } = opcoesRede((k) => this.config.get(k));
    g.sala = this.criarSala({
      grupo: g.id,
      secret: g.secret,
      eu: this.eu,
      trackers,
      rtcConfig,
      assinar: async (bytes) => b64url(await assinar(this.chaves.privateKey, bytes)),
      politica: (autor) => politica(g.estado, this.eu, autor),
      // Sem autor = tudo (uso interno). Para um peer, só o que a política permite ele ver.
      obterEntradas: async (autor) =>
        autor == null || politica(g.estado, this.eu, autor).completo ? g.entradas : entradasVisiveis(g.entradas, autor),
      receber: (lista) => this.receber(g.id, lista),
      obterArquivo: (hash) => this.arquivoLocal(hash),
    });
    g.sala.addEventListener('mudou', () => this.avisar());
    g.sala.addEventListener('resumo', (ev) => this.aoReceberResumo(g, ev.detail.r, ev.detail.autor));
    g.sala.iniciar().catch((err) => console.warn('[app] sala', err));
  }

  /** Recria todas as salas (após mudar trackers/ICE). Sai da voz, se estiver. */
  async reconectar() {
    await this.voz.sair();
    for (const g of this.grupos.values()) {
      g.sala?.destruir();
      this.conectar(g);
    }
    this.avisar();
  }

  /** Salva opções de rede e reconecta. */
  async definirRede(patch) {
    await this.config.definir(patch);
    await this.reconectar();
  }

  /** Um peer disse até que seq tem de cada autor: guarda o nosso e libera grupos restaurados. */
  async aoReceberResumo(g, r, autor) {
    const visto = Number.isInteger(r?.[this.eu]) ? r[this.eu] : 0;
    g.seqRemoto = Math.max(g.seqRemoto, visto);
    if (autor) g.resumosDe.add(autor);
    await this.liberarSeSincronizado(g);
  }

  /**
   * Grupo restaurado de backup: libera o envio quando algum MEMBRO ACEITO já nos mandou o resumo
   * (um pendente só vê parte do log, então o resumo dele não diz até que seq chegamos).
   */
  async liberarSeSincronizado(g) {
    if (!g.precisaSync || !g.estado.pronto) return;
    if (![...g.resumosDe].some((a) => statusDe(g.estado, a) === 'aceito')) return;
    await this.liberarEnvio(g.id);
  }

  /**
   * Libera o envio num grupo "aguardando sincronizar" (automático, ou à mão quando não há ninguém
   * online — por exemplo o dono recuperando sozinho um grupo de um backup completo).
   */
  async liberarEnvio(grupoId) {
    const g = this.grupos.get(grupoId);
    if (!g?.precisaSync) return;
    g.precisaSync = false;
    await this.db.grupos.update(g.id, { precisaSync: false });
    this.recalcular(g);
    this.avisar();
  }

  // ---------- log ----------

  /** Cria, guarda e difunde uma nova entrada deste usuário. */
  async publicar(grupoId, tipo, dados) {
    const g = this.grupos.get(grupoId);
    if (!g) throw new Error('Grupo desconhecido');
    if (g.precisaSync) {
      throw new Error('Aguardando sincronizar com alguém do grupo (identidade restaurada de um backup).');
    }
    const e = await comTrava(`faladai:${this.perfil}:${grupoId}`, async () => {
      // seqRemoto cobre entradas nossas que outros peers têm e ainda não chegaram aqui.
      const seq = Math.max(await ultimoSeq(this.db, grupoId, this.eu), g.seqRemoto) + 1;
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
    const s = g.estado;
    const antes = g.meuStatus;
    g.meuStatus = s.pronto ? statusDe(s, this.eu) : null;

    if (s.pronto && !g.precisaSync) {
      // Grupo com aprovação em que nunca pedi para entrar: pede automaticamente.
      // (Se o pedido foi recusado, pedir de novo é uma escolha: pedirEntrada.)
      if (g.meuStatus === null && s.aprovacao && !g.pedidoEnviado && !s.membros.get(this.eu)?.pedidoEm) {
        g.pedidoEnviado = true;
        this.emSegundoPlano(() => this.pedirEntrada(g.id));
      }
      // Ao terminar de sincronizar um grupo em que entramos, publica nosso apelido.
      if (g.meuStatus === 'aceito' && !g.perfilEnviado && this.nome && !s.membros.get(this.eu)?.nome) {
        g.perfilEnviado = true;
        this.emSegundoPlano(() => this.publicar(g.id, 'perfil.definir', { nome: this.nome }));
      }
    }

    if (g.precisaSync) this.emSegundoPlano(() => this.liberarSeSincronizado(g));
    g.sala?.reavaliar?.();
    // Acabei de ser aceito: peço o histórico a todos (antes eu só via o meu pedido).
    if (antes && antes !== 'aceito' && g.meuStatus === 'aceito') g.sala?.ressincronizar?.();
  }

  // ---------- membros ----------

  /** Pede para entrar num grupo com aprovação (o pedido leva o apelido). */
  pedirEntrada(grupoId) {
    return this.publicar(grupoId, 'membro.pedir', { nome: this.nome ?? '' });
  }

  /** Maior seq que conheço deste autor no grupo (o banimento descarta o que vier depois). */
  ultimoSeqConhecido(g, autor) {
    return g.entradas.reduce((max, e) => (e.autor === autor && e.seq > max ? e.seq : max), 0);
  }

  async moderar(grupoId, tipo, chave, extra = {}) {
    const g = this.grupos.get(grupoId);
    if (!g) throw new Error('Grupo desconhecido');
    if (!podeModerar(g.estado, this.eu, chave)) throw new Error('Você não tem permissão para isso');
    return this.publicar(grupoId, tipo, { chave, ...extra });
  }

  aceitarMembro(grupoId, chave) {
    return this.moderar(grupoId, 'membro.aceitar', chave);
  }

  recusarMembro(grupoId, chave) {
    return this.moderar(grupoId, 'membro.recusar', chave);
  }

  banirMembro(grupoId, chave) {
    const g = this.grupos.get(grupoId);
    return this.moderar(grupoId, 'membro.banir', chave, { ateSeq: g ? this.ultimoSeqConhecido(g, chave) : 0 });
  }

  desbanirMembro(grupoId, chave) {
    return this.moderar(grupoId, 'membro.desbanir', chave);
  }

  /** Só o dono: 'admin' | 'membro'. */
  async definirCargo(grupoId, chave, cargo) {
    const g = this.grupos.get(grupoId);
    if (!g || g.estado.dono !== this.eu) throw new Error('Só o dono do grupo define admins');
    return this.publicar(grupoId, 'membro.cargo', { chave, cargo });
  }

  /** Só o dono: liga/desliga a aprovação de novos membros. */
  async definirAprovacao(grupoId, ativa) {
    const g = this.grupos.get(grupoId);
    if (!g || g.estado.dono !== this.eu) throw new Error('Só o dono do grupo muda isso');
    if (g.estado.aprovacao === !!ativa) return null;
    return this.publicar(grupoId, 'grupo.aprovacao', { ativa: !!ativa });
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
      const existente = await this.db.arquivos.get(hash);
      // "enviado" nunca é apagado pela limpeza: pode ser a única cópia que existe.
      if (!existente) await this.db.arquivos.put({ hash, blob: new Blob([f], { type: mime }), mime, nome, origem: 'enviado' });
      else if (existente.origem !== 'enviado') await this.db.arquivos.update(hash, { origem: 'enviado' });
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
      await this.db.arquivos.put({ hash: anexo.hash, blob: final, mime: anexo.mime, nome: anexo.nome, origem: 'baixado' });
      return final;
    })();
    this.baixando.set(anexo.hash, p);
    try {
      return await p;
    } finally {
      this.baixando.delete(anexo.hash);
    }
  }

  // ---------- armazenamento ----------

  async infoArmazenamento() {
    const est = (await globalThis.navigator?.storage?.estimate?.().catch(() => null)) ?? {};
    const persistente = (await globalThis.navigator?.storage?.persisted?.().catch(() => null)) ?? null;
    const arquivos = { total: 0, bytes: 0, baixados: 0, bytesBaixados: 0 };
    await this.db.arquivos.each((a) => {
      arquivos.total++;
      arquivos.bytes += a.blob?.size ?? 0;
      if (a.origem === 'baixado') {
        arquivos.baixados++;
        arquivos.bytesBaixados += a.blob?.size ?? 0;
      }
    });
    return { uso: est.usage ?? null, cota: est.quota ?? null, persistente, arquivos };
  }

  /** Pede ao navegador para não apagar os dados do app quando faltar espaço. */
  async pedirPersistencia() {
    if (!globalThis.navigator?.storage?.persist) return null;
    return navigator.storage.persist();
  }

  /**
   * Apaga só os anexos baixados de outros (podem ser baixados de novo de quem estiver online).
   * Os enviados por este aparelho ficam: podem ser a única cópia.
   */
  async limparArquivosBaixados() {
    const n = await this.db.arquivos.filter((a) => a.origem === 'baixado').delete();
    this.avisar();
    return n;
  }

  // ---------- voz ----------

  salaDe(grupoId) {
    return this.grupos.get(grupoId)?.sala ?? null;
  }

  /** [{ chave, autor, camera, tela, semMic, mudo, surdo }] de quem está no canal de voz (chave 'eu' = este aparelho). */
  participantesVoz(grupoId, canal) {
    const sala = this.salaDe(grupoId);
    const lista = sala
      ? sala.participantesVoz(canal).map((p) => ({
          chave: p.peerId,
          autor: p.autor,
          camera: p.camera,
          tela: p.tela,
          semMic: p.semMic,
          mudo: !!p.mudo,
          surdo: !!p.surdo,
        }))
      : [];
    if (this.voz.atual?.grupo === grupoId && this.voz.atual?.canal === canal) {
      const v = this.voz;
      lista.unshift({ chave: 'eu', autor: this.eu, camera: v.camera, tela: v.tela, semMic: v.semMicrofone, mudo: v.mudo, surdo: v.surdo });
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
      precisaSync: g.precisaSync,
      meuStatus: g.meuStatus, // 'aceito' | 'pendente' | 'banido' | null
      souAdmin: g.estado.pronto && ehAdmin(g.estado, this.eu),
    }));
  }

  grupo(id) {
    return this.listaGrupos().find((g) => g.id === id) ?? null;
  }

  /** Diagnóstico de conexão de todos os grupos (para a tela de configurações). */
  async diagnostico() {
    return Promise.all(
      [...this.grupos.values()].map(async (g) => ({
        id: g.id,
        nome: g.estado.nome,
        trackersOk: g.sala?.trackersOk?.size ?? 0,
        trackersTotal: g.sala?.trackers?.length ?? 0,
        peers: (await g.sala?.diagnostico?.()) ?? [],
      })),
    );
  }

  avisar() {
    this.dispatchEvent(new Event('mudou'));
  }

  /** Roda fn depois do passo atual, sem bloquear quem chamou (publicações automáticas). */
  emSegundoPlano(fn) {
    const p = Promise.resolve()
      .then(fn)
      .catch((err) => console.debug('[app] tarefa em segundo plano', err?.message));
    this.tarefas.add(p);
    p.finally(() => this.tarefas.delete(p));
  }

  /** Espera as tarefas em segundo plano terminarem (usado nos testes). */
  async ocioso() {
    while (this.tarefas.size) await Promise.all([...this.tarefas]);
  }
}
