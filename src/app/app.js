// Serviço central: junta identidade, banco local, log de entradas, estado, salas P2P e configurações.
// A interface só fala com esta classe.

import { aleatorio, b64url } from '../core/bytes.js';
import { gerarChaves, carregarChaves, assinar, verificar } from '../core/identidade.js';
import { Relogio, ler as lerHlc, formatar as formatarHlc } from '../core/relogio.js';
import { criarEntrada, validarEntrada } from '../core/entrada.js';
import {
  construirEstado, avancarEstado, restoDaFotografia, estadoVazio, emojiValido, statusDe, ehAdmin, podeModerar, canaisVisiveis, nomeDe,
  MAX_ANEXOS, MAX_ARQUIVO, MAX_FOTO, MAX_FUNDO, TEXTO_MAX_FUNDO, MAX_DESCRICAO, MAX_SONS, MAX_SOM_BYTES, MAX_SOM_MS, MIMES_SOM, mimeFundoValido,
} from '../core/estado.js';
import { mencionaA, textoSimples } from '../core/mencoes.js';
import { curta } from '../core/identidade.js';
import { politica, entradasVisiveis } from '../core/acesso.js';
import { indice } from '../core/sync.js';
import { criarPerfil, miniValida } from '../core/perfil.js';
import { Perfis } from './perfis.js';
import { exportarBackup, importarBackup } from '../core/backup.js';
import { cifrarChave, decifrarChave } from '../core/cofre.js';
import { gerarArquivoBackup, lerArquivoBackup, MAX_REGISTRO_CIFRADO } from '../core/backupCompleto.js';
import { hashDe } from '../core/hashArquivo.js';
import { abrirBanco, inserirEntradas, entradasDoGrupo, ultimoSeq } from '../db/banco.js';
import { Sala, STATUS } from '../net/sala.js';
import { criarParciaisOPFS } from '../net/parciais.js';
import { opcoesRede } from '../net/rede.js';
import { Config } from './config.js';
import { Voz } from './voz.js';
import { Contatos } from './contatos.js';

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

// Grupos com pelo menos tantas entradas guardam uma fotografia do estado (abrem sem reprocessar o log).
const FOTOGRAFIA_MIN = 500;
const FOTOGRAFIA_ESPERA_MS = 20_000;
// Reconstruções do estado mais próximas que a janela (sincronização em lotes) são juntadas numa só, adiada.
const JANELA_RECONSTRUCAO_MS = 1000;
const ESPERA_RECONSTRUCAO_MS = 150;
// Depois de revogar o convite, o segredo antigo continua aberto (só para membros) por este tempo.
const SEGREDO_ANTIGO_MS = 30 * 24 * 3600_000;
const HASH_RE_CARTAO = /^[A-Za-z0-9_-]{43}$/;

export class App extends EventTarget {
  /**
   * @param {object} [o]
   * @param {boolean} [o.ehNo]  nó sempre ligado (src/no/): se anuncia como nó no perfil e no pedido de entrada
   * @param {object} [o.opcoesSala]  repassadas a cada Sala (ex.: wrtc no Node)
   * @param {object|null} [o.parciais]  onde gravar downloads em andamento (padrão: OPFS, se o navegador grava
   *   nele; o nó troca pelo disco antes de iniciar()). null = na memória, até 100 MB.
   */
  constructor({
    perfil = 'principal', criarSala = (o) => new Sala(o), ehNo = false, opcoesSala = {}, parciais = criarParciaisOPFS(perfil), criarRedeContatos,
  } = {}) {
    super();
    this.criarRedeContatos = criarRedeContatos; // para testes (padrão: net/contatos.js)
    this.contatos = null; // conversas diretas (fora do nó sempre ligado)
    this.perfil = perfil;
    this.parciais = parciais;
    this.ehNo = ehNo;
    this.opcoesSala = opcoesSala;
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
    this.foto = null; // { hash, mime, tamanho } da minha foto de perfil
    this.fundo = null; // { hash, mime, tamanho } do fundo do meu cartão de perfil
    this.descricao = null; // "sobre mim" do cartão de perfil
    this.imagensDoPerfil = false; // foto/fundo podem faltar neste aparelho (identidade restaurada pelo código)
    this.recuperandoImagens = new Set(); // hashes da minha foto/fundo sendo buscados nos grupos
    this.bloqueado = null; // { pub, nome } enquanto a identidade protegida por senha não foi aberta
    this.privAberta = null; // chave privada (texto), só na memória, depois de aberta
    this.comSenha = false; // a chave privada está guardada cifrada com a senha do aparelho
    this.ultimoDigitando = new Map(); // `grupo|canal` -> quando avisei "digitando" pela última vez
    this.cacheNaoLidas = new WeakMap(); // estado -> { versao, r }
    this.versaoLidas = 0;
    this.voz = new Voz(this);
    this.voz.addEventListener('mudou', () => this.avisar());
    this.config.addEventListener('mudou', () => this.avisar());
    // Perfis assinados (o meu e os dos outros), com validade: app/perfis.js.
    this.perfis = new Perfis(this);
    this.perfis.addEventListener('mudou', (ev) => this.aoMudarPerfis(ev.detail.pubs));
    this.meuDocId = null; // id do último perfil que assinei (ou adotei), para reconhecer um mais novo meu
    this.cacheMembrosPerfil = new WeakMap(); // estado -> Set de membros aceitos (troca de perfis)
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
    await this.perfis.carregar();
    // Primeira vez com contagem de não lidas: o que já existia conta como lido.
    if (this.config.get('lidasDesde') == null) await this.config.definir({ lidasDesde: Date.now() });
    const reg = await this.db.identidade.get('eu');
    if (!reg) return this.avisar();
    this.nome = reg.nome;
    this.foto = reg.foto ?? null;
    this.fundo = reg.fundo ?? null;
    this.descricao = reg.descricao ?? null;
    this.imagensDoPerfil = !!(this.foto || this.fundo);
    this.comSenha = !!reg.cofre;
    // Protegida por senha: espera desbloquear() (a interface mostra a tela de senha).
    if (reg.cofre) {
      this.bloqueado = { pub: reg.pub, nome: reg.nome };
      return this.avisar();
    }
    await this.abrirIdentidade(reg.pub, reg.priv);
  }

  async abrirIdentidade(pub, priv) {
    this.chaves = await carregarChaves({ pub, priv });
    this.privAberta = priv; // para backups e para trocar a senha (só na memória)
    this.bloqueado = null;
    this.garantirPersistencia().catch(() => {});
    this.meuDocId = this.perfis.doc(pub)?.id ?? null;
    // Contatos antes dos grupos: a sala de uma conversa direta usa a conexão do contato.
    await this.carregarContatos();
    for (const g of await this.db.grupos.toArray()) await this.abrirGrupo(g);
    this.perfis.iniciar();
    this.emSegundoPlano(() => this.garantirDocPerfil());
    this.contatos?.iniciar().catch((err) => console.warn('[app] contatos', err));
    this.avisar();
  }

  /** Monta os contatos (conversas diretas), menos no nó sempre ligado. Conectar é com contatos.iniciar(). */
  async carregarContatos() {
    if (this.ehNo || this.contatos) return;
    const contatos = new Contatos(this, this.criarRedeContatos ? { criarRede: this.criarRedeContatos } : {});
    contatos.addEventListener('mudou', () => this.avisar());
    await contatos.carregar();
    this.contatos = contatos;
  }

  /** Assina com a chave local (base64url). */
  async assinarTexto(bytes) {
    return b64url(await assinar(this.chaves.privateKey, bytes));
  }

  get temIdentidade() {
    return !!this.chaves;
  }

  /** Abre a identidade protegida por senha e conecta aos grupos. Lança "Senha incorreta". */
  async desbloquear(senha) {
    if (!this.bloqueado) return;
    const reg = await this.db.identidade.get('eu');
    const priv = await decifrarChave(reg.cofre, senha);
    await conferirParDeChaves(reg.pub, priv);
    await this.abrirIdentidade(reg.pub, priv);
  }

  /**
   * Define, troca (senha nova) ou remove (senha vazia) a senha do aparelho. Só com a identidade aberta.
   * A chave privada passa a ficar só cifrada no banco.
   */
  async definirSenha(senha, { iteracoes } = {}) {
    if (!this.chaves || !this.privAberta) throw new Error('Abra a identidade primeiro');
    if (senha) {
      const cofre = await cifrarChave(this.privAberta, senha, iteracoes ? { iteracoes } : undefined);
      await this.db.identidade.update('eu', { cofre, priv: undefined });
    } else {
      await this.db.identidade.update('eu', { priv: this.privAberta, cofre: undefined });
    }
    this.comSenha = !!senha;
    this.avisar();
  }

  /** Apaga este perfil inteiro do aparelho (identidade, grupos, anexos). O app precisa ser recarregado. */
  async apagarPerfil() {
    await this.voz.sair();
    this.perfis.destruir();
    this.contatos?.destruir();
    this.contatos = null;
    for (const g of this.grupos.values()) this.desconectar(g);
    this.grupos.clear();
    await this.db.delete();
  }

  /** Identidade guardada com a chave privada em claro (para os backups, que têm a própria senha). */
  async identidadeParaBackup() {
    const reg = await this.db.identidade.get('eu');
    if (!reg) return null;
    const priv = reg.priv ?? this.privAberta;
    if (!priv) throw new Error('Desbloqueie a identidade primeiro');
    return { ...reg, priv, cofre: undefined };
  }

  /** Primeiro acesso: gera o par de chaves neste aparelho e guarda o apelido. */
  async criarIdentidade(nome) {
    if (this.chaves) throw new Error('Este perfil já tem uma identidade');
    nome = nome.trim().slice(0, 32);
    if (!nome) throw new Error('Escolha um apelido');
    const reg = { id: 'eu', ...(await gerarChaves()), nome };
    await this.db.identidade.add(reg); // add: falha se outra aba criou ao mesmo tempo
    this.chaves = await carregarChaves(reg);
    this.privAberta = reg.priv;
    this.nome = nome;
    await this.carregarContatos();
    this.perfis.iniciar();
    await this.garantirDocPerfil();
    this.contatos?.iniciar().catch((err) => console.warn('[app] contatos', err));
    this.avisar();
  }

  async definirNome(nome) {
    if (!this.chaves) return this.criarIdentidade(nome);
    nome = nome.trim().slice(0, 32);
    if (!nome) return;
    this.nome = nome;
    await this.db.identidade.update('eu', { nome });
    await this.publicarPerfil();
  }

  /** O que vai em perfil.definir (o perfil inteiro: sem foto = sem foto). */
  dadosPerfil() {
    return {
      nome: this.nome,
      ...(this.foto && { foto: this.foto }),
      // Sem a miniatura: ela só vai no perfil assinado (o log fica pequeno, e é para sempre).
      ...(this.fundo && { fundo: { hash: this.fundo.hash, mime: this.fundo.mime, tamanho: this.fundo.tamanho } }),
      ...(this.descricao && { descricao: this.descricao }),
      ...(this.ehNo && { no: true }),
    };
  }

  /**
   * Publica o perfil: assina um documento novo (que vale em todos os grupos e contatos de uma vez) e,
   * durante a transição, também o perfil.definir em cada grupo em que sou membro aceito (versões antigas
   * só conhecem esse).
   */
  async publicarPerfil() {
    await this.publicarDocPerfil();
    this.contatos?.anunciarPerfil();
    for (const g of this.grupos.values()) {
      if (!g.precisaSync && g.meuStatus === 'aceito') await this.publicar(g.id, 'perfil.definir', this.dadosPerfil());
    }
    this.avisar();
  }

  // ---------- perfil assinado (core/perfil.js, app/perfis.js) ----------

  /** Assina um perfil novo com o que tenho agora e manda aos membros conectados dos meus grupos. */
  async publicarDocPerfil() {
    if (!this.chaves || !this.nome) return null;
    const anterior = this.perfis.doc(this.eu);
    const versao = Math.max(Date.now(), (anterior?.versao ?? 0) + 1);
    const doc = await criarPerfil(this.chaves, versao, { nome: this.nome, descricao: this.descricao, foto: this.foto, fundo: this.fundo });
    this.meuDocId = doc.id;
    await this.perfis.guardarMeu(doc);
    for (const g of this.grupos.values()) {
      g.sala?.difundirPerfis?.([doc]);
      g.salaAntiga?.difundirPerfis?.([doc]);
    }
    this.aoMudarPerfis([this.eu]);
    return doc;
  }

  /**
   * Sem perfil assinado ainda (identidade de antes desta versão): assina um. Não enquanto algum grupo espera
   * sincronizar (identidade restaurada de backup): um perfil meu mais novo, de outro aparelho, pode estar a
   * caminho, e o daqui (do backup) passaria por cima dele. liberarEnvio chama de novo.
   */
  async garantirDocPerfil() {
    if (!this.chaves || !this.nome || this.perfis.doc(this.eu)) return;
    if ([...this.grupos.values()].some((g) => g.precisaSync)) return;
    await this.publicarDocPerfil();
    this.contatos?.anunciarPerfil();
  }

  /**
   * Perfis assinados recebidos (de uma sala ou de um contato). `permitido(autor)`: só de quem tem contexto
   * comigo por onde chegou. Os que forem novos aqui são repassados aos outros membros dos grupos em que a
   * pessoa está (cada peer repassa um perfil uma vez só: quando ele é novo para ele).
   */
  async receberPerfis(docs, permitido) {
    const novos = await this.perfis.receber(docs, permitido);
    for (const d of novos) {
      if (d.autor === this.eu && d.id !== this.meuDocId) await this.adotarMeuPerfil(d);
      for (const g of this.grupos.values()) {
        if (g.meuStatus !== 'aceito' || !this.membrosDoGrupo(g).has(d.autor)) continue;
        g.sala?.difundirPerfis?.([d]);
        g.salaAntiga?.difundirPerfis?.([d]);
      }
    }
    return novos;
  }

  /** Um perfil meu mais novo, assinado em outro aparelho com a mesma identidade: passa a valer aqui. */
  async adotarMeuPerfil(d) {
    this.meuDocId = d.id;
    Object.assign(this, { nome: d.nome, foto: d.foto, fundo: d.fundo, descricao: d.descricao });
    await this.db.identidade.update('eu', { nome: d.nome, foto: d.foto, fundo: d.fundo, descricao: d.descricao });
    this.imagensDoPerfil = !!(d.foto || d.fundo); // as imagens que faltarem aqui são buscadas nos grupos
    this.contatos?.anunciarPerfil();
  }

  /** Membros aceitos do grupo: com quem troco perfis por ele, e de quem aceito perfis vindos dele. */
  membrosDoGrupo(g) {
    const s = g.estado;
    let r = this.cacheMembrosPerfil.get(s);
    if (!r) {
      r = new Set();
      if (s.pronto) for (const pub of s.membros.keys()) if (statusDe(s, pub) === 'aceito') r.add(pub);
      this.cacheMembrosPerfil.set(s, r);
    }
    return r;
  }

  /**
   * Sobrepõe, no estado do grupo, nome, foto, fundo e descrição do perfil assinado quando ele é mais novo
   * que o último perfil.definir do log (m.perfilEm). Os valores do log ficam em m.log, para voltar a eles
   * se o perfil assinado sair (validade). Toda a interface lê o estado do grupo, então mostra o mesmo perfil
   * em todo lugar. Devolve true se mudou algo (g.estado vira um objeto novo, para a interface perceber).
   */
  aplicarPerfis(g, pubs = null) {
    const s = g.estado;
    if (!s.pronto) return false;
    let mudou = false;
    for (const pub of pubs ?? [...s.membros.keys()]) {
      const m = s.membros.get(pub);
      if (!m) continue;
      const log = m.log ?? { nome: m.nome, foto: m.foto ?? null, fundo: m.fundo ?? null, descricao: m.descricao ?? null };
      const p = this.perfis.de(pub);
      // versao 0 (perfil sem assinatura, de versão antiga) nunca passa por cima do log.
      const usar = p?.nome && p.versao > (m.perfilEm ? lerHlc(m.perfilEm).ms : 0) ? p : null;
      const alvo = usar
        ? { nome: usar.nome, foto: usar.foto, fundo: usar.fundo, descricao: usar.descricao, log }
        : { ...log, log: null };
      const antes = [m.nome, m.foto ?? null, m.fundo ?? null, m.descricao ?? null, m.log ?? null];
      if (JSON.stringify(antes) === JSON.stringify([alvo.nome, alvo.foto, alvo.fundo, alvo.descricao, alvo.log])) continue;
      s.membros.set(pub, { ...m, ...alvo });
      mudou = true;
    }
    if (mudou) g.estado = { ...s, versao: (s.versao ?? 0) + 1 };
    return mudou;
  }

  /** Perfis mudaram (chegou um novo, ou a validade tirou alguns: pubs vazio): reaplica nos grupos. */
  aoMudarPerfis(pubs) {
    const alvo = pubs?.length ? pubs : null;
    for (const g of this.grupos.values()) {
      const lista = alvo && alvo.filter((p) => g.estado.membros?.has(p));
      if (alvo && !lista.length) continue;
      this.aplicarPerfis(g, lista);
    }
    this.avisar();
  }

  /** Quem está conectado comigo agora (salas e contatos): renova a validade do perfil deles. */
  quemEstaOnline() {
    const pubs = new Set(this.contatos?.rede?.conectados?.() ?? []);
    for (const g of this.grupos.values()) for (const pub of g.sala?.online ?? []) pubs.add(pub);
    return pubs;
  }

  /** Hashes de imagens de perfil ainda em uso fora da tabela de perfis: as minhas e as dos membros dos grupos. */
  imagensDePerfilEmUso() {
    const hashes = [];
    const add = (f) => f?.hash && hashes.push(f.hash);
    add(this.foto);
    add(this.fundo);
    for (const g of this.grupos.values()) {
      for (const m of g.estado.membros?.values() ?? []) for (const f of [m.foto, m.fundo, m.log?.foto, m.log?.fundo]) add(f);
    }
    return hashes;
  }

  /**
   * Foto ou fundo de perfil: do banco, de quem estiver online no grupo, ou do próprio `pub` pela conexão de
   * contato (conferidos pelo hash). O que for baixado fica com origem 'perfil' (limpo pela validade).
   */
  async obterImagemPerfil(grupoId, meta, pub = null) {
    const local = await this.arquivoLocal(meta.hash);
    if (local?.blob) return local.blob;
    let blob = null;
    if (grupoId) blob = await this.obterArquivo(grupoId, { hash: meta.hash, mime: meta.mime, tamanho: meta.tamanho, nome: 'foto-perfil' }).catch(() => null);
    if (!blob && pub) blob = await this.contatos?.baixarFoto(pub, meta);
    if (blob && (await this.arquivoLocal(meta.hash))?.origem === 'baixado') await this.db.arquivos.update(meta.hash, { origem: 'perfil' });
    return blob ?? null;
  }

  /**
   * Foto de perfil: `imagem` é um Blob já reduzido (webp/png/jpeg, até MAX_FOTO), ou null para tirar.
   * Fica no banco como arquivo "enviado" (nunca é limpo) e os outros baixam pelo hash, como um anexo.
   */
  async definirFoto(imagem) {
    let foto = null;
    if (imagem) {
      if (!['image/webp', 'image/png', 'image/jpeg'].includes(imagem.type)) throw new Error('Formato de imagem não suportado');
      if (imagem.size > MAX_FOTO) throw new Error('Imagem grande demais');
      const hash = await hashDe(imagem);
      await this.db.arquivos.put({ hash, blob: imagem, mime: imagem.type, nome: 'foto-perfil', origem: 'enviado' });
      foto = { hash, mime: imagem.type, tamanho: imagem.size };
    }
    this.foto = foto;
    await this.db.identidade.update('eu', { foto });
    await this.publicarPerfil();
  }

  /**
   * Fundo do cartão de perfil: a imagem vai como está (GIF animado inclusive, sem SVG), até MAX_FUNDO, ou
   * null para tirar. Guardada e baixada pelos outros como a foto.
   */
  async definirFundo(imagem, { mini = null } = {}) {
    let fundo = null;
    if (imagem) {
      if (!mimeFundoValido(imagem.type)) throw new Error('Escolha um arquivo de imagem (PNG, JPEG, GIF, WebP…)');
      if (imagem.size > MAX_FUNDO) throw new Error(`Imagem grande demais: o fundo pode ter até ${TEXTO_MAX_FUNDO}.`);
      const hash = await hashDe(imagem);
      await this.db.arquivos.put({ hash, blob: imagem, mime: imagem.type, nome: 'fundo-perfil', origem: 'enviado' });
      // mini: miniatura (ui/fotos.js gerarMini), mostrada como rascunho enquanto o fundo chega aos outros.
      fundo = { hash, mime: imagem.type, tamanho: imagem.size, ...(miniValida(mini) && { mini }) };
    }
    this.fundo = fundo;
    await this.db.identidade.update('eu', { fundo });
    await this.publicarPerfil();
  }

  /** Descrição do cartão de perfil (até MAX_DESCRICAO caracteres); vazia tira. */
  async definirDescricao(texto) {
    const t = String(texto ?? '').trim();
    if (t.length > MAX_DESCRICAO) throw new Error(`A descrição pode ter até ${MAX_DESCRICAO} caracteres.`);
    const descricao = t || null;
    if (descricao === this.descricao) return;
    this.descricao = descricao;
    await this.db.identidade.update('eu', { descricao });
    await this.publicarPerfil();
  }

  /**
   * Código de backup com a chave privada e os grupos. Sem senha, quem tiver o código vira você.
   */
  async exportarIdentidade(senha = '') {
    const reg = await this.identidadeParaBackup();
    if (!reg) throw new Error('Este perfil ainda não tem identidade');
    // Grupos e conversas diretas (sem histórico) e os contatos, com o meu cartão: quem já tem o meu
    // cartão continua me achando depois de restaurar.
    const grupos = await this.db.grupos.toArray();
    const contatos = await this.db.contatos.toArray();
    // Perfil: descrição e os metadados da foto e do fundo (as imagens voltam dos grupos).
    return exportarBackup({ pub: reg.pub, priv: reg.priv, nome: reg.nome, grupos, contato: reg.contato, contatos, perfil: reg }, senha);
  }

  /**
   * Substitui a identidade deste perfil pela do backup e adiciona os grupos dele.
   * Depois disso o app deve ser recarregado. Todos os grupos ficam "aguardando sincronização":
   * só se publica depois de saber, por algum peer, até que seq esta identidade já chegou
   * (senão novas entradas repetiriam seqs já usados e seriam descartadas pelos outros).
   */
  async restaurarIdentidade(codigo, senha = '') {
    const { pub, priv, nome, grupos, contato, contatos, perfil } = await importarBackup(codigo, senha);
    await conferirParDeChaves(pub, priv);
    await this.trocarIdentidade({ pub, priv, nome, contato, perfil }, grupos, contatos);
    return { grupos: grupos.filter((g) => !g.dm).length, conversas: grupos.filter((g) => g.dm).length, contatos: contatos.length };
  }

  /**
   * Grava outra identidade neste perfil (o app precisa ser recarregado depois). `contatos` são os do backup,
   * da mesma identidade: juntam-se aos daqui sem substituir nenhum.
   */
  async trocarIdentidade({ pub, priv, nome, contato = null, perfil = {} }, grupos = [], contatos = []) {
    await this.voz.sair();
    for (const g of this.grupos.values()) this.desconectar(g);
    this.grupos.clear();
    this.contatos?.destruir();
    this.contatos = null;

    await this.db.transaction('rw', this.db.identidade, this.db.grupos, this.db.contatos, this.db.entradas, async () => {
      const atual = await this.db.identidade.get('eu');
      const mesma = atual?.pub === pub;
      // Meu cartão: o deste aparelho, se a identidade é a mesma (pode ser mais novo); senão, o do backup.
      const meuCartao = (mesma && atual.contato) || contato;
      // Foto, fundo e descrição: os deste aparelho, se a identidade é a mesma; o que faltar vem do backup.
      const meuPerfil = {};
      for (const k of ['foto', 'fundo', 'descricao']) {
        const v = (mesma && atual[k]) || perfil?.[k];
        if (v) meuPerfil[k] = v;
      }
      await this.db.identidade.put({ id: 'eu', pub, priv, nome: nome ?? this.nome, ...(meuCartao && { contato: meuCartao }), ...meuPerfil });
      if (!mesma) {
        // Contatos e conversas diretas são da identidade anterior.
        await this.db.contatos.clear();
        for (const g of await this.db.grupos.toArray()) {
          if (!g.dm) continue;
          await this.db.grupos.delete(g.id);
          await this.db.entradas.where('g').equals(g.id).delete();
        }
      }
      for (const g of await this.db.grupos.toArray()) await this.db.grupos.update(g.id, { precisaSync: true });
      for (const { id, secret, dm } of grupos) {
        if (!(await this.db.grupos.get(id))) await this.db.grupos.put({ id, secret, entrouEm: Date.now(), precisaSync: true, ...(dm && { dm }) });
      }
      for (const c of contatos) if (c.pub !== pub && !(await this.db.contatos.get(c.pub))) await this.db.contatos.put(c);
    });
  }

  // ---------- backup completo (arquivo .faladai) ----------

  /** Hashes dos anexos das mensagens (não apagadas) e dos efeitos sonoros dos grupos indicados. */
  hashesDeAnexos(gruposIds) {
    const hashes = new Set();
    for (const id of gruposIds) {
      const s = this.grupos.get(id)?.estado;
      for (const m of s?.msgPorId.values() ?? []) {
        if (!m.apagado) for (const a of m.anexos ?? []) hashes.add(a.hash);
      }
      for (const som of s?.sons?.values() ?? []) hashes.add(som.hash);
    }
    return hashes;
  }

  /**
   * Anexos guardados neste aparelho que entrariam no backup ('enviados' ou 'todos'). Com senha (cifrado),
   * os maiores que MAX_REGISTRO_CIFRADO ficam de fora: cada anexo é cifrado inteiro na memória.
   */
  async anexosParaBackup(gruposIds, modo, { cifrado = false } = {}) {
    if (modo !== 'enviados' && modo !== 'todos') return [];
    const hashes = this.hashesDeAnexos(gruposIds);
    const lista = await this.db.arquivos.bulkGet([...hashes]);
    return lista.filter((a) => a?.blob && (modo === 'todos' || a.origem === 'enviado') && (!cifrado || a.blob.size <= MAX_REGISTRO_CIFRADO));
  }

  /** Dados para a tela de backup: grupos (com tamanho do log) e quanto pesam os anexos. */
  async resumoParaBackup() {
    const grupos = [...this.grupos.values()].map((g) => ({
      id: g.id,
      dm: g.dm,
      nome: g.dm ? `Conversa com ${this.nomeContato(g.dm, g.estado)}` : g.estado.nome,
      entradas: g.entradas.length,
      bytes: JSON.stringify(g.entradas).length,
    }));
    return { grupos, contatos: await this.db.contatos.count() };
  }

  /** Quantos anexos e bytes entram no backup com essa escolha (e quantos ficam de fora por causa da senha). */
  async tamanhoAnexosBackup(gruposIds, modo, { cifrado = false } = {}) {
    const lista = await this.anexosParaBackup(gruposIds, modo, { cifrado });
    const res = { n: lista.length, bytes: lista.reduce((t, a) => t + a.blob.size, 0) };
    if (cifrado) res.foraPorTamanho = (await this.anexosParaBackup(gruposIds, modo)).length - lista.length;
    return res;
  }

  /**
   * Gera o arquivo de backup. anexos: 'nenhum' | 'enviados' | 'todos'.
   * Sem senha, quem tiver o arquivo lê suas conversas (e, com a identidade, vira você).
   */
  async exportarBackupCompleto({ identidade = true, grupos, anexos = 'enviados', senha = '' } = {}, opcoes) {
    const ids = (grupos ?? [...this.grupos.keys()]).filter((id) => this.grupos.has(id));
    const reg = identidade ? await this.identidadeParaBackup() : null;
    const lista = await Promise.all(
      ids.map(async (id) => {
        const g = this.grupos.get(id);
        return { id, secret: g.secret, dm: g.dm, entradas: await entradasDoGrupo(this.db, id) };
      }),
    );
    const arquivos = await this.anexosParaBackup(ids, anexos, { cifrado: !!senha });
    // Com a identidade, a foto e o fundo do perfil vão sempre (mesmo sem anexos).
    for (const meta of [reg?.foto, reg?.fundo]) {
      if (!meta || arquivos.some((a) => a.hash === meta.hash)) continue;
      const local = await this.arquivoLocal(meta.hash);
      if (local?.blob) arquivos.push({ ...local, origem: 'enviado' });
    }
    // Contatos sempre vão (são pequenos), marcados com a identidade dona deles.
    const contatos = await this.db.contatos.toArray();
    return gerarArquivoBackup({ identidade: reg, grupos: lista, arquivos, eu: this.eu, contatos }, senha, opcoes);
  }

  /** Abre um arquivo de backup. Devolve o conteúdo (para escolher o que importar) e um resumo. */
  async lerBackupCompleto(arquivo, senha = '') {
    const lido = await lerArquivoBackup(arquivo, senha);
    const { manifesto } = lido;
    const nomeDoContato = (pub) => manifesto.contatos.find((c) => c.pub === pub)?.nome ?? curta(pub);
    return {
      lido,
      identidade: manifesto.identidade ? { pub: manifesto.identidade.pub, nome: manifesto.identidade.nome, ehAtual: manifesto.identidade.pub === this.eu } : null,
      grupos: manifesto.grupos.map((g) => ({
        id: g.id,
        dm: g.dm ?? null,
        nome: g.dm
          ? `Conversa com ${nomeDoContato(g.dm)}`
          : (g.entradas.find((e) => e?.tipo === 'grupo.criar' && e.id === g.id)?.dados?.nome ?? null),
        entradas: g.entradas.length,
        jaTenho: this.grupos.has(g.id),
      })),
      // Contatos (e conversas diretas) só valem para a identidade que os criou (manifesto.eu).
      contatos: { n: manifesto.contatos.length, de: manifesto.eu },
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
    const res = { grupos: 0, conversas: 0, contatos: 0, entradas: 0, anexos: 0, rejeitadas: 0, ignoradas: 0, recarregar: false };

    const id = manifesto.identidade;
    // Sem identidade neste perfil (tela de início), só dá para importar junto com a do backup.
    if (!this.chaves && !(identidade && id)) throw new Error('Para começar por este backup, ele precisa conter a identidade.');
    // Contatos e conversas diretas são da identidade que gerou o backup: só entram se for a que fica.
    const dono = identidade && id ? id.pub : this.eu;
    const contatosValem = !!manifesto.eu && manifesto.eu === dono;
    const contatos = contatosValem ? manifesto.contatos : [];
    if (identidade && id && id.pub !== this.eu) {
      await conferirParDeChaves(id.pub, id.priv);
      await this.trocarIdentidade(id, [], contatos);
      res.contatos = contatos.length;
      res.recarregar = true;
    } else if (contatos.length) {
      res.contatos = (await this.contatos?.importar(contatos)) ?? 0;
    }
    // Foto e fundo do perfil entram com a identidade, mesmo sem os anexos.
    const doPerfil = new Set(identidade && id ? [id.perfil?.foto?.hash, id.perfil?.fundo?.hash].filter(Boolean) : []);

    const escolhidos = manifesto.grupos.filter((g) => !grupos || grupos.includes(g.id));
    for (const mg of escolhidos) {
      if (mg.dm && !contatosValem) {
        res.ignoradas++; // conversa de outra identidade: não teria com quem sincronizar
        continue;
      }
      const validas = [];
      for (const e of mg.entradas) {
        if (await validarEntrada(e, mg.id)) validas.push(e);
        else res.rejeitadas++;
      }
      if (!(await this.db.grupos.get(mg.id))) {
        // Grupo novo neste aparelho: não sabemos até que seq já publicamos nele.
        await this.db.grupos.put({ id: mg.id, secret: mg.secret, entrouEm: Date.now(), precisaSync: true, ...(mg.dm && { dm: mg.dm }) });
        if (mg.dm) res.conversas++;
        else res.grupos++;
      }
      const conflitos = { removidas: [], reenviar: [] };
      const novas = await inserirEntradas(this.db, mg.id, validas, conflitos);
      res.entradas += novas.length;

      if (res.recarregar) continue; // o app vai recarregar e abrir tudo do banco
      const g = this.grupos.get(mg.id);
      if (g) {
        for (const e of novas) this.relogio.observar(e.hlc);
        this.aplicarConflitos(g, novas, conflitos);
        if (novas.length) this.recalcular(g);
      } else {
        await this.abrirGrupo(await this.db.grupos.get(mg.id));
      }
    }

    if (anexos || doPerfil.size) {
      for (let i = 0; i < manifesto.arquivos.length; i++) {
        const a = manifesto.arquivos[i];
        if (!anexos && !doPerfil.has(a.hash)) continue;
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

    // Mesma identidade: o que faltar no perfil daqui (foto, fundo, descrição) vem do backup.
    if (identidade && id && id.pub === this.eu && !res.recarregar) await this.completarPerfil(id.perfil);

    this.avisar();
    return res;
  }

  /** Preenche o que falta no meu perfil (foto, fundo, descrição) e publica se algo mudou. */
  async completarPerfil(perfil = {}) {
    const novo = {};
    for (const k of ['foto', 'fundo', 'descricao']) if (!this[k] && perfil?.[k]) novo[k] = perfil[k];
    if (!Object.keys(novo).length) return;
    Object.assign(this, novo);
    this.imagensDoPerfil = !!(this.foto || this.fundo);
    await this.db.identidade.update('eu', novo);
    await this.publicarPerfil();
  }

  /**
   * Identidade restaurada pelo código (sem as imagens): busca a minha foto e o meu fundo com quem estiver
   * online no grupo e guarda como meus (origem 'enviado': não são limpos e posso servir aos contatos).
   */
  async recuperarImagensDoPerfil(g) {
    let faltam = 0;
    for (const [meta, nome] of [[this.foto, 'foto-perfil'], [this.fundo, 'fundo-perfil']]) {
      if (!meta) continue;
      const local = await this.arquivoLocal(meta.hash);
      if (local?.origem === 'enviado') continue;
      faltam++;
      if (this.recuperandoImagens.has(meta.hash)) continue;
      this.recuperandoImagens.add(meta.hash);
      try {
        if (!local) await this.obterArquivo(g.id, { ...meta, nome });
        await this.db.arquivos.update(meta.hash, { origem: 'enviado' });
        faltam--;
      } catch {
        // ninguém online tem: tenta de novo na próxima sincronização
      } finally {
        this.recuperandoImagens.delete(meta.hash);
      }
    }
    if (!faltam) this.imagensDoPerfil = false;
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
    return g && !g.dm ? `${g.id}.${g.secret}` : null;
  }

  async entrarPorConvite(texto) {
    if (/contato[=:]/.test(texto)) throw new Error('Isso é um cartão de contato: use "Adicionar contato"');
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
    this.desconectar(g);
    this.grupos.delete(id);
    clearTimeout(g.timerFoto);
    await this.db.transaction('rw', this.db.grupos, this.db.entradas, this.db.fotos, async () => {
      await this.db.grupos.delete(id);
      await this.db.entradas.where('g').equals(id).delete();
      await this.db.fotos.delete(id);
    });
    this.avisar();
  }

  async abrirGrupo({ id, secret, precisaSync = false, entrouEm = 0, secretAntigo = null, dm = null }) {
    const entradas = await entradasDoGrupo(this.db, id);
    for (const e of entradas) this.relogio.observar(e.hlc);
    // Fotografia do estado (grupos grandes): só aplica o que chegou depois dela, sem reprocessar o log.
    const foto = entradas.length >= FOTOGRAFIA_MIN ? await this.db.fotos.get(id).catch(() => null) : null;
    const resto = foto ? restoDaFotografia(foto.estado, entradas) : null;
    const g = {
      id, secret, entradas, estado: resto ? foto.estado : estadoVazio(id), sala: null, perfilEnviado: false, pedidoEnviado: false,
      meuStatus: null, precisaSync, seqRemoto: 0, resumosDe: new Set(), entrouEm, fotoTotal: resto ? foto.estado.total : 0,
      secretAntigo, // { secret, ate (ms) }: depois de revogar o convite, o segredo anterior vale um tempo, só para membros
      salaAntiga: null,
      dm, // conversa direta: chave pública do contato (null num grupo)
    };
    this.grupos.set(id, g);
    this.recalcular(g, resto);
    this.conectar(g);
  }

  /**
   * Cria e inicia a sala P2P do grupo com as opções de rede atuais. Depois de o convite ser revogado,
   * abre também uma sala no segredo antigo, só para membros aceitos: quem estava offline na troca
   * entra por ela, recebe o segredo novo pelo log e troca de sala.
   */
  conectar(g) {
    if (g.dm) {
      // Conversa direta: a sala roda sobre a conexão do contato (sem nó sempre ligado, sem contatos).
      if (this.contatos) g.sala = this.novaSala(g, g.secret, { transporte: this.contatos.rede.canal(g.dm) });
      return;
    }
    g.sala = this.novaSala(g, g.secret);
    const antigo = g.secretAntigo;
    if (antigo && antigo.ate > Date.now() && antigo.secret !== g.secret) {
      // Só quem já aparece no log como membro aceito (num grupo aberto, todo mundo "é aceito").
      const soMembros = (autor) => g.estado.membros.has(autor) && statusDe(g.estado, autor) === 'aceito';
      g.salaAntiga = this.novaSala(g, antigo.secret, { soMembros });
    }
  }

  desconectar(g) {
    g.sala?.destruir();
    g.salaAntiga?.destruir();
    g.sala = g.salaAntiga = null;
  }

  novaSala(g, secret, extra = {}) {
    const { trackers, rtcConfig } = opcoesRede((k) => this.config.get(k));
    const sala = this.criarSala({
      ...this.opcoesSala,
      ...extra,
      grupo: g.id,
      secret,
      eu: this.eu,
      trackers,
      rtcConfig,
      assinar: async (bytes) => b64url(await assinar(this.chaves.privateKey, bytes)),
      politica: (autor) => politica(g.estado, this.eu, autor),
      podeModerar: (ator, alvo) => podeModerar(g.estado, ator, alvo),
      // Sem autor = tudo (uso interno). Para um peer, só o que a política permite ele ver.
      obterEntradas: async (autor) =>
        autor == null || politica(g.estado, this.eu, autor).completo ? g.entradas : entradasVisiveis(g.entradas, autor),
      // O mesmo recorte, já resumido: membros aceitos (quase todos) usam o índice em cache do grupo.
      obterIndice: async (autor) =>
        autor == null || politica(g.estado, this.eu, autor).completo ? this.indiceDoGrupo(g) : indice(entradasVisiveis(g.entradas, autor)),
      // Perfis assinados: só os de membros aceitos deste grupo, nos dois sentidos.
      perfis: {
        resumo: () => this.perfis.resumo(this.membrosDoGrupo(g)),
        maisNovosQue: (r) => this.perfis.maisNovosQue(this.membrosDoGrupo(g), r),
        receber: (docs) => this.receberPerfis(docs, (pub) => this.membrosDoGrupo(g).has(pub)),
      },
      receber: (lista) => this.receber(g.id, lista),
      status: this.config.get('status'),
      obterArquivo: (hash) => this.arquivoLocal(hash),
      parciais: this.parciais,
    });
    sala.addEventListener('mudou', () => this.avisar());
    sala.addEventListener('resumo', (ev) => this.aoReceberResumo(g, ev.detail.r, ev.detail.autor));
    if (!extra.soMembros) sala.addEventListener('expulsoVoz', (ev) => this.aoExpulsarVoz(g, ev.detail));
    if (!extra.soMembros) sala.addEventListener('som', (ev) => this.aoReceberSom(g, ev.detail));
    sala.addEventListener('contato', (ev) => {
      const { autor, segredo, nome } = ev.detail;
      this.emSegundoPlano(() => this.contatos?.pedidoPorGrupo(autor, segredo, nome));
    });
    sala.iniciar().catch((err) => console.warn('[app] sala', err));
    return sala;
  }

  /**
   * Revoga o convite (admins): sorteia um segredo novo e o publica no log. Quem só tem o link antigo
   * não entra mais; os membros passam para o segredo novo sozinhos. Devolve o convite novo.
   */
  async revogarConvite(grupoId) {
    const g = this.grupos.get(grupoId);
    if (g?.dm) throw new Error('Conversas diretas não têm convite');
    if (!g || !ehAdmin(g.estado, this.eu)) throw new Error('Só admins revogam o convite');
    await this.publicar(grupoId, 'grupo.convite', { segredo: aleatorio(32) });
    await this.ocioso();
    return this.convite(grupoId);
  }

  /** O log diz que o segredo do grupo mudou: troca de sala (e guarda o antigo por um tempo). */
  async trocarSegredo(g, novo, desde) {
    if (g.secret === novo || !this.grupos.has(g.id)) return;
    g.secretAntigo = { secret: g.secret, ate: desde + SEGREDO_ANTIGO_MS };
    g.secret = novo;
    await this.db.grupos.update(g.id, { secret: novo, secretAntigo: g.secretAntigo });
    if (this.voz.atual?.grupo === g.id) await this.voz.sair();
    this.desconectar(g);
    this.conectar(g);
    this.avisar();
  }

  /** Recria todas as salas (após mudar trackers/ICE). Sai da voz, se estiver. */
  async reconectar() {
    await this.voz.sair();
    for (const g of this.grupos.values()) this.desconectar(g);
    await this.contatos?.reiniciarRede().catch((err) => console.warn('[app] contatos', err));
    for (const g of this.grupos.values()) this.conectar(g);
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
    this.emSegundoPlano(() => this.garantirDocPerfil()); // adiado enquanto o grupo sincronizava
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
    this.recalcular(g, [e]);
    g.sala?.difundir([e]);
    g.salaAntiga?.difundir([e]);
    this.avisar();
    return e;
  }

  /** Entradas vindas de outro peer: valida, guarda as novas e reconstrói o estado. */
  async receber(grupoId, lista) {
    const g = this.grupos.get(grupoId);
    if (!g) return;
    const validas = [];
    for (const e of lista) if (await validarEntrada(e, grupoId)) validas.push(e);
    const conflitos = { removidas: [], reenviar: [] };
    const novas = await inserirEntradas(this.db, grupoId, validas, conflitos);
    const trocou = this.aplicarConflitos(g, novas, conflitos);
    if (!novas.length) return;
    for (const e of novas) this.relogio.observar(e.hlc);
    // Entrada trocada por outra: o estado antigo pode depender dela, então reprocessa o log todo.
    // Adiada (sincronização em lotes): as notificações saem quando a reconstrução acontecer.
    if (this.recalcular(g, trocou ? null : novas, { adiavel: true })) this.avisarMensagens(g, novas);
    else g.reconstrucao?.novas.push(...novas);
    this.avisar();
  }

  /**
   * Leva para a memória o resultado de inserirEntradas: acrescenta as novas a g.entradas e, se houve
   * conflito (mesmo autor e seq), tira as perdedoras, descarta a fotografia do estado (que só confere
   * contagens e não perceberia a troca) e difunde as vencedoras. Devolve true se alguma entrada saiu.
   */
  aplicarConflitos(g, novas, conflitos) {
    g.entradas.push(...novas);
    if (conflitos.reenviar.length) {
      g.sala?.difundir(conflitos.reenviar);
      g.salaAntiga?.difundir(conflitos.reenviar);
    }
    if (!conflitos.removidas.length) return false;
    const saem = new Set(conflitos.removidas);
    g.entradas = g.entradas.filter((e) => !saem.has(e.id));
    g.fotoTotal = 0;
    this.db.fotos.delete(g.id).catch(() => {});
    return true;
  }

  /**
   * Evento 'mensagem' ({ grupo, m, mencao }) para cada mensagem nova de outra pessoa (notificações).
   * Histórico antigo que chega na sincronização não conta.
   */
  avisarMensagens(g, novas) {
    if (g.meuStatus !== 'aceito') return;
    for (const e of novas) {
      if (e.tipo !== 'msg.criar' || e.autor === this.eu) continue;
      if (Date.now() - lerHlc(e.hlc).ms > 2 * 60_000) continue;
      const m = g.estado.msgPorId.get(e.id);
      if (!m || m.apagado) continue;
      // Numa conversa direta, toda mensagem é para mim.
      const mencao = !!g.dm || mencionaA(m, this.eu, m.respondeA ? g.estado.msgPorId.get(m.respondeA) : null);
      this.dispatchEvent(new CustomEvent('mensagem', { detail: { grupo: g.id, m, mencao } }));
    }
  }

  /**
   * Atualiza o estado do grupo. Com `novas` (as entradas que acabaram de chegar), tenta aplicá-las
   * sobre o estado atual; se não der (ex.: entrada de membros, ou chegou fora de ordem), reprocessa o log.
   */
  recalcular(g, novas = null, { adiavel = false } = {}) {
    let notificar = null;
    if (g.reconstrucao) {
      if (adiavel) return false; // a reconstrução agendada inclui estas (já estão em g.entradas)
      notificar = this.encerrarReconstrucao(g);
      novas = null; // o estado ficou para trás: só reprocessando o log todo
    }
    let estado = novas && g.estado.pronto ? avancarEstado(g.estado, novas) : null;
    if (!estado) {
      // Sincronização chegando em lotes, vários fora de ordem: em vez de reprocessar o log a cada lote,
      // junta numa reconstrução só, logo adiante.
      if (adiavel && Date.now() - (g.reconstruidoEm ?? 0) < JANELA_RECONSTRUCAO_MS) {
        this.agendarReconstrucao(g);
        return false;
      }
      estado = construirEstado(g.id, g.entradas);
      g.reconstruidoEm = Date.now();
    }
    g.estado = estado;
    if (notificar?.length) this.avisarMensagens(g, notificar);
    this.recalcularDepois(g);
    return true;
  }

  /** Agenda a reconstrução do estado de `g` (recalcular a faz e cancela o agendamento). */
  agendarReconstrucao(g) {
    let fim;
    const promessa = new Promise((r) => (fim = r));
    const timer = setTimeout(() => {
      if (this.grupos.get(g.id) === g && g.reconstrucao?.timer === timer) {
        this.recalcular(g);
        this.avisar();
      }
      fim();
    }, ESPERA_RECONSTRUCAO_MS);
    timer.unref?.();
    g.reconstrucao = { timer, fim, novas: [] };
    // Conta como tarefa em segundo plano: ocioso() (testes, nó) espera por ela.
    this.tarefas.add(promessa);
    promessa.finally(() => this.tarefas.delete(promessa));
  }

  /** Cancela a reconstrução agendada; devolve as entradas que esperavam por ela (para notificar). */
  encerrarReconstrucao(g) {
    const r = g.reconstrucao;
    g.reconstrucao = null;
    clearTimeout(r.timer);
    r.fim();
    return r.novas;
  }

  /** O que depende do estado novo: pedidos automáticos, perfil, política da sala, voz, troca de convite. */
  recalcularDepois(g) {
    this.aplicarPerfis(g);
    this.agendarFotografia(g);
    const s = g.estado;
    const antes = g.meuStatus;
    g.meuStatus = s.pronto ? statusDe(s, this.eu) : null;

    if (s.pronto && !g.precisaSync) {
      // Grupo com aprovação em que nunca pedi para entrar: pede automaticamente.
      // (Se o pedido foi recusado, pedir de novo é uma escolha: pedirEntrada.)
      if (!g.dm && g.meuStatus === null && s.aprovacao && !g.pedidoEnviado && !s.membros.get(this.eu)?.pedidoEm) {
        g.pedidoEnviado = true;
        this.emSegundoPlano(() => this.pedirEntrada(g.id));
      }
      // Ao terminar de sincronizar um grupo em que entramos, publica nosso apelido.
      // Também quando meu perfil mudou enquanto este grupo estava fora de alcance (publicarPerfil pula
      // grupos ainda sincronizando).
      // O que o LOG diz de mim (sem o perfil assinado por cima): é o log que versões antigas leem.
      const euNoGrupo = s.membros.get(this.eu);
      const meu = euNoGrupo?.log ?? euNoGrupo;
      // Só o que tenho aqui (um backup restaurado não traz foto nem fundo: não apaga os dos grupos).
      const perfilDesatualizado =
        (!!meu?.nome && meu.nome !== this.nome) ||
        (!!this.foto && meu?.foto?.hash !== this.foto.hash) ||
        (!!this.fundo && meu?.fundo?.hash !== this.fundo.hash) ||
        (!!this.descricao && meu?.descricao !== this.descricao);
      if (this.imagensDoPerfil && !g.precisaSync && g.meuStatus === 'aceito') this.emSegundoPlano(() => this.recuperarImagensDoPerfil(g));
      if (g.meuStatus === 'aceito' && !g.perfilEnviado && this.nome && (!meu?.nome || perfilDesatualizado || (this.ehNo && !euNoGrupo?.no))) {
        g.perfilEnviado = true;
        this.emSegundoPlano(() => this.publicar(g.id, 'perfil.definir', this.dadosPerfil()));
      }
    }

    if (g.precisaSync) this.emSegundoPlano(() => this.liberarSeSincronizado(g));
    g.sala?.reavaliar?.();
    g.salaAntiga?.reavaliar?.();
    // Um admin revogou o convite: troca para o segredo novo.
    if (s.segredo && s.segredo !== g.secret && g.meuStatus === 'aceito') {
      const novo = s.segredo;
      this.emSegundoPlano(() => this.trocarSegredo(g, novo, lerHlc(s.segredoEm).ms));
    }
    if (this.voz.atual?.grupo === g.id) this.voz.atualizar(); // ex.: um admin me silenciou na voz
    // Acabei de ser aceito: peço o histórico a todos (antes eu só via o meu pedido).
    if (antes && antes !== 'aceito' && g.meuStatus === 'aceito') {
      g.sala?.ressincronizar?.();
      g.salaAntiga?.ressincronizar?.();
    }
  }

  /**
   * Resumo de sincronização do grupo (core/sync.js indice), em cache: é pedido a cada 30 s por peer e só
   * muda quando g.entradas muda. g.entradas só cresce por push, ou é trocada por outra lista (conflitos),
   * então lista e tamanho iguais garantem o mesmo conteúdo.
   */
  indiceDoGrupo(g) {
    const c = g.indice;
    if (c && c.lista === g.entradas && c.n === g.entradas.length) return c.valor;
    const valor = indice(g.entradas);
    g.indice = { lista: g.entradas, n: g.entradas.length, valor };
    return valor;
  }

  /** Salva uma fotografia do estado de grupos grandes, no máximo de tempos em tempos. */
  agendarFotografia(g) {
    if (g.entradas.length < FOTOGRAFIA_MIN || g.timerFoto) return;
    g.timerFoto = setTimeout(() => {
      g.timerFoto = null;
      if (!this.grupos.has(g.id) || g.estado.total === g.fotoTotal || !g.estado.pronto) return;
      const estado = g.estado;
      this.db.fotos
        .put({ g: g.id, estado })
        .then(() => (g.fotoTotal = estado.total))
        .catch((err) => console.debug('[app] fotografia', err?.message));
    }, FOTOGRAFIA_ESPERA_MS);
  }

  // ---------- membros ----------

  /** Pede para entrar num grupo com aprovação (o pedido leva o apelido). */
  pedirEntrada(grupoId) {
    return this.publicar(grupoId, 'membro.pedir', { nome: this.nome ?? '', ...(this.ehNo && { no: true }) });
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
    // Rebaixar leva ateSeq (como banir): moderações do ex-admin com seq maior não valem, mesmo com data antiga.
    const extra = cargo === 'membro' ? { ateSeq: this.ultimoSeqConhecido(g, chave) } : {};
    return this.publicar(grupoId, 'membro.cargo', { chave, cargo, ...extra });
  }

  /** Só o dono: liga/desliga a aprovação de novos membros. */
  async definirAprovacao(grupoId, ativa) {
    const g = this.grupos.get(grupoId);
    if (!g || g.estado.dono !== this.eu) throw new Error('Só o dono do grupo muda isso');
    if (g.estado.aprovacao === !!ativa) return null;
    return this.publicar(grupoId, 'grupo.aprovacao', { ativa: !!ativa });
  }

  // ---------- canais (só o dono) ----------

  exigirDono(grupoId) {
    const g = this.grupos.get(grupoId);
    if (!g || g.estado.dono !== this.eu) throw new Error('Só o dono do grupo gerencia os canais');
    return g;
  }

  renomearCanal(grupoId, id, nome) {
    this.exigirDono(grupoId);
    nome = (nome ?? '').trim().slice(0, 32);
    if (!nome) throw new Error('Escolha um nome');
    return this.publicar(grupoId, 'canal.renomear', { id, nome });
  }

  async apagarCanal(grupoId, id) {
    this.exigirDono(grupoId);
    if (this.voz.atual?.grupo === grupoId && this.voz.atual?.canal === id) await this.voz.sair();
    return this.publicar(grupoId, 'canal.apagar', { id });
  }

  /** Move um canal uma posição (delta -1 = sobe, +1 = desce) entre os do mesmo tipo. */
  moverCanal(grupoId, id, delta) {
    const { estado } = this.exigirDono(grupoId);
    const canal = estado.canais.get(id);
    if (!canal || canal.apagado) throw new Error('Canal não encontrado');
    const mesmos = canaisVisiveis(estado, canal.tipo);
    const i = mesmos.indexOf(canal);
    const j = i + delta;
    if (j < 0 || j >= mesmos.length) return null;
    [mesmos[i], mesmos[j]] = [mesmos[j], mesmos[i]];
    const outros = canaisVisiveis(estado, canal.tipo === 'texto' ? 'voz' : 'texto');
    const ids = (canal.tipo === 'texto' ? [...mesmos, ...outros] : [...outros, ...mesmos]).map((c) => c.id);
    return this.publicar(grupoId, 'canal.ordenar', { ids });
  }

  // ---------- fixar e buscar ----------

  fixarMensagem(grupoId, msgId, fixar = true) {
    const g = this.grupos.get(grupoId);
    if (!g || !ehAdmin(g.estado, this.eu)) throw new Error('Só admins fixam mensagens');
    return this.publicar(grupoId, fixar ? 'msg.fixar' : 'msg.desfixar', { alvo: msgId });
  }

  /** Busca no texto (e nos nomes de anexos) de todos os canais de texto do grupo; mais recentes primeiro. */
  buscarMensagens(grupoId, termo, limite = 50) {
    const g = this.grupos.get(grupoId);
    const normalizar = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const q = normalizar((termo ?? '').trim());
    if (!g?.estado.pronto || !q) return [];
    const est = g.estado;
    const nome = (pub) => nomeDe(est, pub) ?? curta(pub);
    const achadas = [];
    for (const canal of canaisVisiveis(est, 'texto')) {
      for (const m of est.mensagens.get(canal.id) ?? []) {
        if (m.apagado) continue;
        const texto = [textoSimples(m.texto, nome), ...m.anexos.map((a) => a.nome)].join(' ');
        if (normalizar(texto).includes(q)) achadas.push(m);
      }
    }
    return achadas.sort((a, b) => (a.hlc < b.hlc ? 1 : -1)).slice(0, limite);
  }

  // ---------- leitura (não lidas) ----------

  /** hlc da última mensagem lida no canal (antes do primeiro uso / de entrar no grupo conta como lido). */
  lidaDe(grupoId, canal) {
    const salva = this.config.get('lidas')?.[grupoId]?.[canal];
    if (salva) return salva;
    const g = this.grupos.get(grupoId);
    return formatarHlc(Math.max(this.config.get('lidasDesde') ?? 0, g?.entrouEm ?? 0), 0);
  }

  async marcarLido(grupoId, canal, hlc) {
    if (!hlc || hlc <= this.lidaDe(grupoId, canal)) return;
    const lidas = this.config.get('lidas') ?? {};
    this.versaoLidas++;
    await this.config.definir({ lidas: { ...lidas, [grupoId]: { ...lidas[grupoId], [canal]: hlc } } });
  }

  /** { total, mencoes, canais: Map(canal -> { n, mencoes }) } de mensagens de outros ainda não lidas. */
  naoLidas(grupoId) {
    const g = this.grupos.get(grupoId);
    const vazio = { total: 0, mencoes: 0, canais: new Map() };
    if (!g?.estado.pronto || g.meuStatus !== 'aceito') return vazio;
    const cache = this.cacheNaoLidas.get(g.estado);
    if (cache?.versao === this.versaoLidas) return cache.r;

    const est = g.estado;
    const r = { total: 0, mencoes: 0, canais: new Map() };
    for (const canal of canaisVisiveis(est, 'texto')) {
      const lida = this.lidaDe(g.id, canal.id);
      let n = 0;
      let mencoes = 0;
      const msgs = est.mensagens.get(canal.id) ?? [];
      // Do fim para o começo: para no primeiro já lido (a lista está em ordem de hlc).
      for (let i = msgs.length - 1; i >= 0 && msgs[i].hlc > lida; i--) {
        const m = msgs[i];
        if (m.apagado || m.autor === this.eu) continue;
        n++;
        if (g.dm || mencionaA(m, this.eu, m.respondeA ? est.msgPorId.get(m.respondeA) : null)) mencoes++;
      }
      if (n) r.canais.set(canal.id, { n, mencoes });
      r.total += n;
      r.mencoes += mencoes;
    }
    this.cacheNaoLidas.set(est, { versao: this.versaoLidas, r });
    return r;
  }

  // ---------- presença: status e "digitando" ----------

  async definirStatus(status) {
    if (!STATUS.includes(status)) throw new Error('Status inválido');
    await this.config.definir({ status });
    for (const g of this.grupos.values()) g.sala?.anunciarStatus?.(status);
    this.avisar();
  }

  /** 'online' | 'ausente' | 'ocupado' para quem está conectado; null = offline. */
  statusDe(grupoId, pub) {
    if (pub === this.eu) return this.config.get('status');
    return this.salaDe(grupoId)?.statusDe?.(pub) ?? null;
  }

  /** Avisa os outros que estou digitando (no máximo a cada 3 s por canal). */
  anunciarDigitando(grupoId, canal) {
    const chave = `${grupoId}|${canal}`;
    const agora = Date.now();
    if (agora - (this.ultimoDigitando.get(chave) ?? 0) < 3000) return;
    this.ultimoDigitando.set(chave, agora);
    this.salaDe(grupoId)?.anunciarDigitando?.(canal);
  }

  quemDigita(grupoId, canal) {
    return (this.salaDe(grupoId)?.quemDigita?.(canal) ?? []).filter((a) => a !== this.eu);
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
    await this.garantirEspaco(arquivos.reduce((t, f) => t + f.size, 0));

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
    this.ultimoDigitando.delete(`${grupoId}|${canal}`); // a próxima digitação avisa na hora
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
   * O conteúdo baixado só é aceito se o SHA-256 bater com o hash da mensagem (a Sala real confere enquanto
   * baixa; senão, é conferido aqui).
   */
  async obterArquivo(grupoId, anexo, aoProgresso) {
    const local = await this.arquivoLocal(anexo.hash);
    if (local) return local.blob;
    if (this.baixando.has(anexo.hash)) return this.baixando.get(anexo.hash);

    const sala = this.salaDe(grupoId);
    if (!sala) throw new Error('Grupo não encontrado');
    const p = (async () => {
      // Com parciais, o arquivo ocupa o dobro até ser copiado para o banco.
      await this.garantirEspaco(anexo.tamanho * (this.parciais ? 2 : 1));
      const blob = await sala.baixarArquivo(anexo.hash, { tamanho: anexo.tamanho, aoProgresso });
      if (blob.size !== anexo.tamanho || (!sala.confereHash && (await hashDe(blob)) !== anexo.hash)) {
        await this.parciais?.apagar(anexo.hash).catch(() => {});
        throw new Error('Arquivo recebido não confere com o original');
      }
      const final = new Blob([blob], { type: anexo.mime });
      // Transação explícita: só depois do commit o banco tem a própria cópia e o parcial pode sumir.
      await this.db.transaction('rw', this.db.arquivos, () =>
        this.db.arquivos.put({ hash: anexo.hash, blob: final, mime: anexo.mime, nome: anexo.nome, origem: 'baixado' }),
      );
      if (!this.parciais) return final;
      await this.parciais.apagar(anexo.hash).catch((err) => console.warn('[app] parcial', err));
      return (await this.arquivoLocal(anexo.hash))?.blob ?? final;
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

  /** Lança se o navegador disser que não cabem mais `bytes` (sem a informação, deixa tentar). */
  async garantirEspaco(bytes) {
    if (!(bytes > 0)) return;
    const est = await globalThis.navigator?.storage?.estimate?.().catch(() => null);
    if (!est?.quota) return;
    const livre = est.quota - (est.usage ?? 0);
    if (bytes > livre) {
      const mb = (n) => `${Math.ceil(n / 1024 / 1024)} MB`;
      throw new Error(`Falta espaço neste aparelho: precisa de ${mb(bytes)} e há ${mb(Math.max(livre, 0))} livres`);
    }
    // Arquivos grandes: pede para o navegador não apagar os dados quando o disco apertar.
    if (bytes > 100 * 1024 * 1024) this.pedirPersistencia()?.catch?.(() => {});
  }

  /** Pede ao navegador para não apagar os dados do app quando faltar espaço. */
  async pedirPersistencia() {
    if (!globalThis.navigator?.storage?.persist) return null;
    return navigator.storage.persist();
  }

  /**
   * Ao abrir a identidade: se os dados ainda não estão protegidos, pede a proteção. Chrome e Safari decidem
   * sozinhos (uso do site, app instalado), sem perguntar; o Firefox pergunta uma vez e lembra a resposta.
   * Sem isso, o navegador pode apagar tudo (identidade, grupos, mensagens) quando o disco aperta.
   */
  async garantirPersistencia() {
    const st = globalThis.navigator?.storage;
    if (!st?.persist || !st.persisted) return null;
    if (await st.persisted()) return true;
    return st.persist();
  }

  /**
   * Apaga só os anexos baixados de outros (podem ser baixados de novo de quem estiver online).
   * Os enviados por este aparelho ficam: podem ser a única cópia.
   */
  async limparArquivosBaixados() {
    const n = await this.db.arquivos.filter((a) => a.origem === 'baixado').delete();
    // Downloads interrompidos também (menos os que estão em andamento).
    await this.parciais?.limpar(new Set(this.baixando.keys())).catch((err) => console.warn('[app] parciais', err));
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
    for (const p of lista) {
      p.silenciado = this.silenciadoNaVoz(grupoId, p.autor);
      p.mutadoPorMim = p.chave !== 'eu' && this.voz.mutadoPorMim(p.autor);
    }
    return lista;
  }

  /** Um admin silenciou esta pessoa na voz do grupo? */
  silenciadoNaVoz(grupoId, pub) {
    return !!this.grupos.get(grupoId)?.estado.membros.get(pub)?.silenciadoVoz;
  }

  /** Silencia (ou libera) alguém na voz do grupo, para todos. Fica no log até ser desfeito. */
  silenciarVoz(grupoId, chave, silenciado = true) {
    return this.moderar(grupoId, 'voz.silenciar', chave, { silenciado: !!silenciado });
  }

  /** Tira alguém do canal de voz em que está agora (não impede de voltar). */
  expulsarVoz(grupoId, chave, canal) {
    const g = this.grupos.get(grupoId);
    if (!g?.sala) throw new Error('Grupo desconhecido');
    if (!podeModerar(g.estado, this.eu, chave)) throw new Error('Você não tem permissão para isso');
    g.sala.expulsarVoz(chave, canal);
  }

  /** Um admin me tirou do canal de voz em que estou: saio e aviso a interface. */
  aoExpulsarVoz(g, { alvo, canal, por }) {
    if (alvo !== this.eu || this.voz.atual?.grupo !== g.id || this.voz.atual?.canal !== canal) return;
    this.voz.sair().catch(() => {});
    this.dispatchEvent(new CustomEvent('expulsoVoz', { detail: { grupo: g.id, canal, por: nomeDe(g.estado, por) ?? curta(por) } }));
  }

  // ---------- efeitos sonoros (soundboard) ----------
  //
  // O som é um anexo (pelo hash) + `som.add` no log. Tocar = avisar a sala; cada um toca a própria cópia
  // (app/voz.js decide se toca: limites, silenciados, volume). O preparo do arquivo fica em app/sons.js.

  /** Sons do grupo e se estão ligados: { ativos, lista: [{ hash, nome, emoji, ..., meu, podeApagar }] }. */
  sonsDe(grupoId) {
    const s = this.grupos.get(grupoId)?.estado;
    if (!s?.pronto) return { ativos: false, lista: [] };
    const admin = ehAdmin(s, this.eu);
    return {
      ativos: s.sonsAtivos,
      lista: [...s.sons.values()].map((som) => ({ ...som, meu: som.autor === this.eu, podeApagar: som.autor === this.eu || admin })),
    };
  }

  /**
   * Cadastra um som no grupo. `preparado` vem de prepararSom() (app/sons.js): { blob, mime, duracao (ms) }.
   * O arquivo fica guardado como "enviado" (nunca é limpo) e os outros baixam pelo hash.
   */
  async adicionarSom(grupoId, { blob, mime, duracao }, { nome, emoji = null } = {}) {
    const g = this.grupos.get(grupoId);
    if (!g?.estado.pronto) throw new Error('Grupo desconhecido');
    const s = g.estado;
    if (!s.sonsAtivos) throw new Error('O dono desligou os efeitos sonoros neste grupo');
    if (s.sons.size >= MAX_SONS) throw new Error(`O grupo já tem o máximo de ${MAX_SONS} sons`);
    nome = (nome ?? '').trim();
    if (!nome || nome.length > 32) throw new Error('Dê ao som um nome de até 32 letras');
    if (emoji && !emojiValido(emoji)) throw new Error('Emoji inválido');
    if (!MIMES_SOM.includes(mime)) throw new Error('Formato de áudio não suportado');
    if (!blob?.size || blob.size > MAX_SOM_BYTES) throw new Error(`O som passa de ${MAX_SOM_BYTES / 1024} KB`);
    if (!Number.isInteger(duracao) || duracao <= 0 || duracao > MAX_SOM_MS) throw new Error(`O som passa de ${MAX_SOM_MS / 1000} s`);
    const hash = await hashDe(blob);
    if (s.sons.has(hash)) throw new Error(`Este som já está no grupo ("${s.sons.get(hash).nome}")`);
    const existente = await this.db.arquivos.get(hash);
    if (!existente) await this.db.arquivos.put({ hash, blob: new Blob([blob], { type: mime }), mime, nome, origem: 'enviado' });
    else if (existente.origem !== 'enviado') await this.db.arquivos.update(hash, { origem: 'enviado' });
    return this.publicar(grupoId, 'som.add', { hash, nome, emoji: emoji || null, mime, tamanho: blob.size, duracao });
  }

  /** Apaga um som do grupo (quem cadastrou ou um admin). */
  removerSom(grupoId, hash) {
    const s = this.grupos.get(grupoId)?.estado;
    const som = s?.sons.get(hash);
    if (!som) throw new Error('Som não encontrado');
    if (som.autor !== this.eu && !ehAdmin(s, this.eu)) throw new Error('Só quem cadastrou o som ou um admin pode apagá-lo');
    return this.publicar(grupoId, 'som.remover', { hash });
  }

  /** O dono liga/desliga os efeitos sonoros no grupo. */
  async definirSonsAtivos(grupoId, ativos) {
    this.exigirDono(grupoId);
    if (this.grupos.get(grupoId).estado.sonsAtivos === !!ativos) return null;
    return this.publicar(grupoId, 'grupo.sons', { ativos: !!ativos });
  }

  /** Toca um som do grupo no canal de voz em que estou: aqui e para quem está no canal. */
  async tocarSom(hash) {
    const atual = this.voz.atual;
    const g = atual && this.grupos.get(atual.grupo);
    if (!g) throw new Error('Entre num canal de voz para tocar sons');
    const som = g.estado.sons.get(hash);
    if (!som) throw new Error('Som não encontrado');
    if (!g.estado.sonsAtivos) throw new Error('O dono desligou os efeitos sonoros neste grupo');
    if (this.voz.silenciado) throw new Error('Um admin silenciou você nesta voz');
    if (!this.voz.podeTocarSom()) throw new Error('Espere um pouco para tocar outro som');
    const tocou = await this.voz.tocarSom(som, { autor: this.eu, local: true });
    if (tocou) g.sala?.tocarSom?.(atual.canal, hash);
    return tocou;
  }

  /** Alguém do meu canal de voz tocou um som. */
  aoReceberSom(g, { peerId, autor, canal, hash }) {
    const atual = this.voz.atual;
    if (atual?.grupo !== g.id || atual.canal !== canal || !g.estado.sonsAtivos) return;
    const som = g.estado.sons.get(hash);
    if (!som || this.silenciadoNaVoz(g.id, autor)) return;
    this.voz.tocarSom(som, { autor, peerId }).catch(() => {});
  }

  // ---------- consultas para a interface ----------

  listaGrupos() {
    return [...this.grupos.values()].filter((g) => this.conversaValida(g)).map((g) => ({
      id: g.id,
      dm: g.dm, // conversa direta: chave pública do contato
      nome: g.dm ? this.nomeContato(g.dm, g.estado) : g.estado.nome,
      contatoConectado: g.dm ? !!this.contatos?.conectado(g.dm) : false,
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

  /** Conversa direta só vale se foi criada por um dos dois (o log diz quem criou). */
  conversaValida(g) {
    if (!g.dm || !g.estado.pronto) return true;
    return g.estado.dono === this.eu || g.estado.dono === g.dm;
  }

  /** Nome de um contato: o apelido publicado na conversa, o do pedido de contato, ou a chave curta. */
  nomeContato(pub, estado = null) {
    return (estado?.pronto && estado.membros.get(pub)?.nome) || this.contatos?.registro(pub)?.nome || curta(pub);
  }

  /**
   * Tudo o que se sabe do perfil de alguém, para o cartão de perfil: nome e foto (do grupo indicado, de
   * outro grupo em comum, ou do que a pessoa mandou pela conexão de contato), grupos em comum, se está
   * online e a situação do contato.
   */
  perfilDe(pub, grupoId = null) {
    const souEu = pub === this.eu;
    const r = this.contatos?.registro(pub) ?? null;
    // Fora dos grupos: o perfil guardado (assinado, ou o legado), senão o que os contatos sabem.
    const visto = this.perfis.de(pub) ?? this.contatos?.perfilVisto(pub) ?? { nome: null, foto: null, fundo: null, descricao: null };
    const comuns = [...this.grupos.values()].filter(
      (g) => !g.dm && g.estado.pronto && g.meuStatus === 'aceito' && statusDe(g.estado, pub) === 'aceito' && g.estado.membros.has(pub),
    );
    const daqui = this.grupos.get(grupoId);
    const comFoto = [daqui, ...comuns, r?.dm && this.grupos.get(r.dm)].find((g) => g?.estado.membros.get(pub)?.nome);
    const m = comFoto?.estado.membros.get(pub) ?? null;
    const onlineNoGrupo = comuns.filter((g) => g.sala?.online.has(pub));
    const status = r && r.status !== 'recusado' ? r.status : null;
    return {
      pub,
      souEu,
      nome: souEu ? this.nome : (m?.nome ?? visto.nome ?? curta(pub)),
      foto: souEu ? this.foto : (m?.foto ?? visto.foto ?? null),
      fundo: souEu ? this.fundo : (m ? (m.fundo ?? null) : (visto.fundo ?? null)),
      descricao: souEu ? this.descricao : (m ? (m.descricao ?? null) : (visto.descricao ?? null)),
      grupoFoto: comFoto?.id ?? null, // de onde baixar a foto (sem grupo: pela conexão de contato)
      contato: status, // null | 'enviado' | 'recebido' | 'aceito'
      dm: status === 'aceito' ? (r.dm ?? null) : null,
      online: !souEu && (!!this.contatos?.conectado(pub) || onlineNoGrupo.length > 0),
      // Pedido pelo grupo: só se ela estiver online num grupo em comum (ou se eu já tiver o cartão dela).
      podePedir: !souEu && !!this.contatos && status !== 'aceito' && status !== 'enviado' && (onlineNoGrupo.length > 0 || HASH_RE_CARTAO.test(r?.segredo ?? '')),
      grupos: comuns.map((g) => ({ id: g.id, nome: g.estado.nome })),
    };
  }

  /** Manda `msg` direto para `pub` pelas salas dos grupos em comum em que ele está online. Devolve para quantas conexões. */
  mandarNosGrupos(pub, msg) {
    let n = 0;
    for (const g of this.grupos.values()) if (!g.dm) n += g.sala?.paraAutor?.(pub, msg) ?? 0;
    return n;
  }

  // ---------- conversas diretas ----------

  /**
   * Cria a conversa direta com um contato aceito: um grupo de 2, com aprovação (ninguém mais entra),
   * o contato como admin (aceito) e um canal de texto e outro de voz. Devolve o id.
   */
  async criarConversa(pub) {
    const genesis = await criarEntrada(this.chaves, {
      grupo: null, seq: 1, hlc: this.relogio.agora(), tipo: 'grupo.criar',
      dados: { nome: 'conversa', nonce: aleatorio(16), aprovacao: true, dm: pub },
    });
    const id = genesis.id;
    await inserirEntradas(this.db, id, [genesis]);
    const g = { id, secret: id, entrouEm: Date.now(), dm: pub }; // secret não é usado: o tráfego vai pela conexão do contato
    await this.db.grupos.put(g);
    await this.abrirGrupo(g);
    await this.publicar(id, 'membro.cargo', { chave: pub, cargo: 'admin' });
    await this.publicar(id, 'canal.criar', { id: 'conversa', nome: 'conversa' });
    await this.publicar(id, 'canal.criar', { id: 'chamada', nome: 'Chamada', tipo: 'voz' });
    this.avisar();
    return id;
  }

  /** O contato criou a conversa: guarda e conecta (o log chega pela conexão dele). Devolve o id ou null. */
  async entrarConversa(id, pub) {
    const existente = this.grupos.get(id);
    if (existente) return existente.dm === pub ? id : null; // não deixa um contato "virar" um grupo meu
    const g = { id, secret: id, entrouEm: Date.now(), dm: pub }; // secret não é usado: o tráfego vai pela conexão do contato
    await this.db.grupos.put(g);
    await this.abrirGrupo(g);
    this.avisar();
    return id;
  }

  /** Diagnóstico de conexão de todos os grupos (para a tela de configurações). */
  async diagnostico() {
    return Promise.all(
      [...this.grupos.values()].map(async (g) => ({
        id: g.id,
        nome: g.dm ? `Conversa com ${this.nomeContato(g.dm, g.estado)}` : g.estado.nome,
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
