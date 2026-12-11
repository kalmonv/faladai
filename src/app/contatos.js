// Contatos e conversas diretas.
//
// Cartão de contato = "<minha chave pública>.<meu segredo de contato>". Quem tem o meu cartão consegue me
// chamar (net/contatos.js escuta no segredo); para virar contato, eu preciso aceitar o pedido.
//
// Estados de um contato (tabela `contatos`, por chave pública):
//   'enviado'   adicionei o cartão dele; espero ele aceitar
//   'recebido'  ele adicionou o meu e mandou um pedido; falta eu aceitar
//   'aceito'    os dois aceitaram: a conversa direta existe
//   'recusado'  recusei ou removi: conexões dele são ignoradas (até eu adicionar o cartão dele de novo)
//
// Mensagens de controle, depois da prova de identidade:
//   { t: 'c-pedido', nome, segredo }    de quem está em 'enviado'
//   { t: 'c-ola', nome, segredo, dm }   de quem já aceitou; dm = id da conversa (ou null)
//   { t: 'c-perfil', nome, foto, fundo, descricao }  perfil público, para quem ainda não tem grupo em comum (cartão de perfil)
//   { t: 'c-foto-pedir', hash }         pede a foto (ou o fundo) do perfil...
//   { t: 'c-foto', hash, mime, dados }  ...e ela vem (base64url), conferida pelo hash. Só a foto e o fundo atuais, nada mais.
// Pedido cruzado (os dois adicionaram o cartão um do outro) vira aceito na hora.
//
// Pedido pelo grupo: sem o cartão da pessoa, mando o MEU pela sala de um grupo em comum ({ t: 'contato' },
// net/sala.js), e fico em 'enviado' sem segredo. Se ela aceitar, ela liga para mim.
//
// A conversa é um grupo de 2 (log, anexos e chamada como num grupo), criado por quem tem a MENOR chave
// pública, para os dois não criarem uma cada um. O outro é promovido a admin (fica aceito) e recebe o id
// pelo c-ola. O tráfego dela passa pela conexão do contato (CanalContato), não por uma sala no tracker.

import { aleatorio, b64url, fromB64url } from '../core/bytes.js';
import { hashDe } from '../core/hashArquivo.js';
import { MAX_FOTO, fundoValido, descricaoValida } from '../core/estado.js';
import { RedeContatos } from '../net/contatos.js';
import { opcoesRede } from '../net/rede.js';

const HASH_RE = /^[A-Za-z0-9_-]{43}$/;
const CARTAO_RE = /([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})/;
const MAX_NOME = 32;
// Discagem para quem não está conectado: começa logo e espaça até 5 min (cada tentativa sem ninguém do
// outro lado é só uma consulta ao tracker, sem conexão WebRTC).
const ESPERA_MIN_MS = 15_000;
const ESPERA_MAX_MS = 5 * 60_000;

const MIMES_FOTO = ['image/webp', 'image/png', 'image/jpeg'];
const ESPERA_FOTO_MS = 15_000;

const nomeValido = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= MAX_NOME;
/** Metadados de foto de perfil válidos ({ hash, mime, tamanho }) ou null. */
const fotoValida = (f) =>
  f && HASH_RE.test(f.hash ?? '') && MIMES_FOTO.includes(f.mime) && Number.isInteger(f.tamanho) && f.tamanho > 0 && f.tamanho <= MAX_FOTO
    ? { hash: f.hash, mime: f.mime, tamanho: f.tamanho }
    : null;

/** Lê um cartão (ou link #contato=) e devolve { pub, segredo }, ou null. */
export function lerCartao(texto) {
  const m = CARTAO_RE.exec(String(texto ?? ''));
  return m ? { pub: m[1], segredo: m[2] } : null;
}

export class Contatos extends EventTarget {
  /**
   * @param {import('./app.js').App} app
   * @param {object} [o]
   * @param {(o: object) => RedeContatos} [o.criarRede]  para testes
   */
  constructor(app, { criarRede = (o) => new RedeContatos(o) } = {}) {
    super();
    this.app = app;
    this.criarRede = criarRede;
    this.registros = new Map(); // pub -> { pub, nome, segredo, status, dm, desde }
    this.segredo = null;
    this.rede = null;
    this.timers = new Map(); // pub -> { timer, espera }
    this.filas = new Map(); // pub -> Promise: o que mexe num contato roda em ordem, um de cada vez
    this.perfis = new Map(); // pub -> { nome, foto }: perfil que a pessoa mandou pela conexão (c-perfil)
    this.previas = new Map(); // pub -> segredo: cartões abertos para ver o perfil antes de adicionar
    this.fotos = new Map(); // hash -> { resolve, timer }: fotos pedidas pela conexão
    this.destruido = false;
  }

  get db() {
    return this.app.db;
  }

  /** Carrega contatos e o meu segredo, e monta a rede (sem conectar ainda: ver iniciar()). */
  async carregar() {
    for (const r of await this.db.contatos.toArray()) this.registros.set(r.pub, r);
    const reg = await this.db.identidade.get('eu');
    this.segredo = reg?.contato;
    if (!HASH_RE.test(this.segredo ?? '')) {
      this.segredo = aleatorio(32);
      await this.db.identidade.update('eu', { contato: this.segredo });
    }
    this.montarRede();
  }

  montarRede() {
    const { trackers, rtcConfig } = opcoesRede((k) => this.app.config.get(k));
    const rede = this.criarRede({
      eu: this.app.eu,
      assinar: (bytes) => this.app.assinarTexto(bytes),
      segredo: this.segredo,
      trackers,
      rtcConfig,
      ...(this.app.opcoesSala?.wrtc && { wrtc: this.app.opcoesSala.wrtc }),
    });
    rede.addEventListener('identificado', (ev) => this.aoIdentificar(ev.detail.pub));
    rede.addEventListener('mensagem', (ev) => {
      const { pub, d } = ev.detail;
      this.app.emSegundoPlano(() => this.emOrdem(pub, () => this.aoReceber(pub, d)));
    });
    rede.addEventListener('fechado', (ev) => {
      const { pub, conectado } = ev.detail;
      if (pub && !conectado) this.agendar(pub, ESPERA_MIN_MS / 3);
    });
    rede.addEventListener('mudou', () => this.mudou());
    for (const r of this.registros.values()) if (r.status === 'aceito') rede.liberar(r.pub);
    this.rede = rede;
  }

  /** Conecta: escuta no meu segredo e disca para os contatos. */
  async iniciar() {
    await this.rede.iniciar();
    for (const r of this.registros.values()) if (this.deveDiscar(r)) this.agendar(r.pub, Math.random() * 3000);
  }

  /** Recria a rede (trackers/ICE mudaram). As salas das conversas precisam ser recriadas depois. */
  async reiniciarRede() {
    this.pararDiscagens();
    this.rede?.destruir();
    this.montarRede();
    await this.iniciar();
  }

  destruir() {
    this.destruido = true;
    this.pararDiscagens();
    for (const f of this.fotos.values()) {
      clearTimeout(f.timer);
      f.resolve(null);
    }
    this.fotos.clear();
    this.rede?.destruir();
  }

  // ---------- consultas ----------

  /** Meu cartão de contato (para passar a quem pode me chamar). */
  cartao() {
    return `${this.app.eu}.${this.segredo}`;
  }

  registro(pub) {
    return this.registros.get(pub) ?? null;
  }

  /** Contatos para a interface (sem os recusados), com quem está conectado agora. */
  lista() {
    return [...this.registros.values()]
      .filter((r) => r.status !== 'recusado')
      .map((r) => {
        // Nome e foto do perfil guardado (o mais novo, mesmo que tenha chegado por um grupo).
        const p = this.app.perfis?.de(r.pub);
        return { ...r, ...(p && { nome: p.nome ?? r.nome, foto: p.foto }), conectado: !!this.rede?.conectado(r.pub) };
      });
  }

  get pedidosRecebidos() {
    return [...this.registros.values()].filter((r) => r.status === 'recebido');
  }

  conectado(pub) {
    return !!this.rede?.conectado(pub);
  }

  // ---------- ações da interface ----------

  /** Adiciona um contato pelo cartão dele. Devolve a chave pública. */
  async adicionar(texto) {
    const c = lerCartao(texto);
    if (!c) throw new Error('Cartão de contato inválido');
    if (c.pub === this.app.eu) throw new Error('Esse é o seu próprio cartão');
    const r = this.registros.get(c.pub);
    if (r?.status === 'recebido') {
      // Ele já tinha pedido: adicionar o cartão dele é aceitar.
      await this.salvar({ ...r, segredo: c.segredo });
      await this.aceitar(c.pub);
    } else if (r?.status === 'aceito') {
      await this.salvar({ ...r, segredo: c.segredo });
    } else {
      await this.salvar({ pub: c.pub, nome: r?.nome ?? null, segredo: c.segredo, status: 'enviado', dm: null, desde: Date.now() });
      if (this.rede?.conectado(c.pub)) this.aoIdentificar(c.pub);
    }
    this.discarJa(c.pub);
    return c.pub;
  }

  aceitar(pub) {
    return this.emOrdem(pub, () => this.aceitarJa(pub));
  }

  async aceitarJa(pub) {
    const r = this.registros.get(pub);
    if (!r || r.status === 'aceito') return;
    await this.salvar({ ...r, status: 'aceito' });
    this.rede?.liberar(pub);
    this.mandarOla(pub);
    await this.garantirConversa(pub);
    this.discarJa(pub);
  }

  /** Recusa um pedido: as conexões dele passam a ser ignoradas. */
  async recusar(pub) {
    const r = this.registros.get(pub);
    if (!r) return;
    await this.salvar({ ...r, status: 'recusado' });
    this.pararDiscagem(pub);
    this.rede?.esquecer(pub);
  }

  /** Desiste de um pedido que eu mandei (ele ainda não aceitou): esquece a pessoa, sem bloquear. */
  async cancelar(pub) {
    if (this.registros.get(pub)?.status !== 'enviado') return;
    this.registros.delete(pub);
    await this.db.contatos.delete(pub);
    this.pararDiscagem(pub);
    this.rede?.esquecer(pub);
    this.mudou();
  }

  /** Remove o contato e apaga a conversa com ele deste aparelho. */
  async remover(pub) {
    const r = this.registros.get(pub);
    if (!r) return;
    const dm = r.dm;
    await this.salvar({ ...r, status: 'recusado', dm: null });
    this.pararDiscagem(pub);
    this.rede?.esquecer(pub);
    if (dm) await this.app.sairDoGrupo(dm);
  }

  /**
   * Cartão novo: quem só tem o antigo deixa de me encontrar. Os contatos aceitos recebem o segredo novo
   * na próxima conexão (eu também disco para eles).
   */
  async novoCartao() {
    this.segredo = aleatorio(32);
    await this.db.identidade.update('eu', { contato: this.segredo });
    await this.rede?.definirSegredo(this.segredo);
    for (const r of this.registros.values()) if (r.status === 'aceito') this.mandarOla(r.pub);
    this.mudou();
    return this.cartao();
  }

  /**
   * Contatos vindos de um backup (já limpos, da minha identidade): entram os que não existem aqui;
   * os daqui nunca são substituídos (podem ser mais novos). Devolve quantos entraram.
   */
  async importar(lista) {
    let n = 0;
    for (const c of lista) {
      if (c.pub === this.app.eu || this.registros.has(c.pub)) continue;
      await this.salvar(c);
      if (c.status === 'aceito') this.rede?.liberar(c.pub);
      if (this.deveDiscar(c)) this.discarJa(c.pub);
      n++;
    }
    if (n) this.mudou();
    return n;
  }

  /** Disca já (ex.: abriu a conversa e o contato não está conectado). */
  discarAgora(pub) {
    const r = this.registros.get(pub);
    if (r && this.deveDiscar(r) && !this.rede?.conectado(pub)) this.discarJa(pub);
  }

  // ---------- protocolo ----------

  aoIdentificar(pub) {
    const r = this.registros.get(pub);
    if (r?.status === 'recusado') return this.rede?.esquecer(pub);
    // Meu perfil público vai para quem está do outro lado (ele tem o meu cartão, ou eu o dele).
    this.mandarPerfil(pub);
    if (r?.status === 'aceito') this.mandarOla(pub);
    else if (r?.status === 'enviado') this.mandarPedido(pub);
    // Desconhecido ou 'recebido': espero ele dizer algo (pedido).
    this.pararDiscagem(pub);
    this.mudou();
  }

  mandarPerfil(pub) {
    // O assinado primeiro (versões novas ficam com ele); c-perfil para as versões antigas.
    const doc = this.app.perfis?.doc(this.app.eu);
    if (doc) this.rede?.mandar(pub, { t: 'c-perfil-doc', doc });
    const { nome, foto = null, descricao = null } = this.app;
    const fundo = this.app.fundo ? { hash: this.app.fundo.hash, mime: this.app.fundo.mime, tamanho: this.app.fundo.tamanho } : null;
    this.rede?.mandar(pub, { t: 'c-perfil', nome, foto, fundo, descricao });
  }

  /** Meu nome ou foto mudou: avisa quem está conectado agora (os outros recebem ao conectar). */
  anunciarPerfil() {
    for (const pub of this.rede?.conectados() ?? []) if (this.registros.get(pub)?.status !== 'recusado') this.mandarPerfil(pub);
  }

  mandarPedido(pub) {
    this.rede?.mandar(pub, { t: 'c-pedido', nome: this.app.nome, segredo: this.segredo });
  }

  mandarOla(pub) {
    const r = this.registros.get(pub);
    this.rede?.mandar(pub, { t: 'c-ola', nome: this.app.nome, segredo: this.segredo, dm: r?.dm ?? null });
  }

  async aoReceber(pub, d) {
    if (this.registros.get(pub)?.status === 'recusado') return;
    if (d.t === 'c-perfil') return this.aoReceberPerfil(pub, d);
    // Perfil assinado: pela conexão de contato, só o da própria pessoa (não repasso perfis de terceiros aqui).
    if (d.t === 'c-perfil-doc') {
      await this.app.receberPerfis?.([d.doc], (autor) => autor === pub);
      return this.mudou();
    }
    if (d.t === 'c-foto-pedir') return this.servirFoto(pub, d.hash);
    if (d.t === 'c-foto') return this.aoReceberFoto(d);
    if (d.t !== 'c-pedido' && d.t !== 'c-ola') return;
    if (!HASH_RE.test(d.segredo ?? '')) return;
    const nome = nomeValido(d.nome) ? d.nome.trim() : null;
    const r = this.registros.get(pub);
    if (r?.status === 'recusado') return this.rede?.esquecer(pub);

    const base = { ...(r ?? { pub, status: null, dm: null, desde: Date.now() }), segredo: d.segredo, nome: nome ?? r?.nome ?? null };

    if (d.t === 'c-pedido') {
      if (!r) {
        await this.salvar({ ...base, status: 'recebido' });
        this.dispatchEvent(new CustomEvent('pedido', { detail: { pub, nome } }));
      } else if (r.status === 'enviado') {
        // Pedido cruzado: os dois querem.
        await this.salvar(base);
        return this.aceitarJa(pub);
      } else {
        await this.salvar(base);
        if (r.status === 'aceito') this.mandarOla(pub); // ele perdeu o estado: respondo como contato
      }
      return this.mudou();
    }

    // c-ola: ele já me aceitou.
    if (!r || r.status === 'recebido') {
      // Não fui eu que pedi (ou ainda não aceitei): vale como pedido.
      await this.salvar({ ...base, status: 'recebido' });
      if (!r) this.dispatchEvent(new CustomEvent('pedido', { detail: { pub, nome } }));
      return this.mudou();
    }
    if (r.status === 'enviado') {
      await this.salvar({ ...base, status: 'aceito' });
      this.rede?.liberar(pub);
      this.mandarOla(pub);
    } else {
      await this.salvar(base);
    }
    // Qual é a conversa: a de quem cria (a menor chave). Se ele começou outra (ex.: removeu o contato e
    // adicionou de novo), troco para a dele: duas conversas diferentes na mesma conexão não se entendem
    // (a prova da Sala inclui o id do grupo).
    const atual = this.registros.get(pub).dm;
    if (HASH_RE.test(d.dm ?? '') && d.dm !== atual && (!atual || pub < this.app.eu)) {
      if (atual) await this.app.sairDoGrupo(atual);
      const id = await this.app.entrarConversa(d.dm, pub);
      await this.salvar({ ...this.registros.get(pub), dm: id });
    }
    await this.garantirConversa(pub);
    this.mudou();
  }

  // ---------- perfil (cartão de perfil de quem ainda não tem grupo em comum) ----------

  async aoReceberPerfil(pub, d) {
    const perfil = {
      nome: nomeValido(d.nome) ? d.nome.trim() : null,
      foto: fotoValida(d.foto),
      fundo: fundoValido(d.fundo),
      descricao: descricaoValida(d.descricao),
    };
    this.perfis.set(pub, perfil);
    // Sem assinatura: vale só aqui (app/perfis.js), e um perfil assinado da pessoa passa por cima.
    if (perfil.nome) await this.app.perfis?.receberLegado(pub, perfil);
    const r = this.registros.get(pub);
    // Guarda no registro (para mostrar o cartão com a pessoa offline).
    if (r && (r.nome !== (perfil.nome ?? r.nome) || r.foto?.hash !== perfil.foto?.hash || r.fundo?.hash !== perfil.fundo?.hash || (r.descricao ?? null) !== perfil.descricao)) {
      await this.salvar({ ...r, nome: perfil.nome ?? r.nome, foto: perfil.foto, fundo: perfil.fundo, descricao: perfil.descricao });
    }
    this.mudou();
  }

  /** Só a minha foto ou o meu fundo atuais: o pedido não serve para baixar outros arquivos deste aparelho. */
  async servirFoto(pub, hash) {
    const minha = [this.app.foto, this.app.fundo].find((f) => f && f.hash === hash);
    if (!minha) return;
    const arq = await this.app.arquivoLocal(hash);
    if (!arq?.blob) return;
    const dados = b64url(new Uint8Array(await arq.blob.arrayBuffer()));
    this.rede?.mandar(pub, { t: 'c-foto', hash, mime: minha.mime, dados });
  }

  async aoReceberFoto(d) {
    const espera = this.fotos.get(d.hash);
    // Tem de ser exatamente o que o perfil anunciou (tipo e tamanho), conferido pelo hash.
    if (!espera || typeof d.dados !== 'string' || d.mime !== espera.mime || d.dados.length > Math.ceil((espera.tamanho * 4) / 3) + 4) return;
    let blob;
    try {
      blob = new Blob([fromB64url(d.dados)], { type: d.mime });
    } catch {
      return;
    }
    if (blob.size !== espera.tamanho || (await hashDe(blob)) !== d.hash) return; // não confere: continua esperando outra
    // origem 'perfil': sai sozinha quando nenhum perfil conhecido a usar mais (app/perfis.js).
    await this.db.arquivos.put({ hash: d.hash, blob, mime: d.mime, nome: 'foto-perfil', origem: 'perfil' });
    clearTimeout(espera.timer);
    this.fotos.delete(d.hash);
    espera.resolve(blob);
  }

  /** Baixa a foto (ou o fundo) de `pub` pela conexão com ele (se houver). Resolve com o Blob ou null. */
  baixarFoto(pub, foto, espera = ESPERA_FOTO_MS) {
    // fotoValida devolve false (não null) para o que não é foto, como um fundo GIF: por isso ||, não ??.
    foto = fotoValida(foto) || fundoValido(foto);
    if (!foto || !this.rede?.conectado(pub)) return Promise.resolve(null);
    const existente = this.fotos.get(foto.hash);
    if (existente) return existente.promessa;
    let resolve;
    const promessa = new Promise((r) => (resolve = r));
    const timer = setTimeout(() => {
      this.fotos.delete(foto.hash);
      resolve(null);
    }, espera);
    timer.unref?.();
    this.fotos.set(foto.hash, { resolve, timer, promessa, mime: foto.mime, tamanho: foto.tamanho });
    this.rede.mandar(pub, { t: 'c-foto-pedir', hash: foto.hash });
    return promessa;
  }

  /** O que sei do perfil de `pub` pelos contatos: o que ele mandou, ou o que ficou guardado no registro. */
  perfilVisto(pub) {
    const guardado = this.app.perfis?.de(pub);
    if (guardado) return guardado;
    const p = this.perfis.get(pub);
    const r = this.registros.get(pub);
    const de = p ?? r;
    return { nome: p?.nome ?? r?.nome ?? null, foto: p?.foto ?? r?.foto ?? null, fundo: de?.fundo ?? null, descricao: de?.descricao ?? null };
  }

  // ---------- prévia do cartão e pedido pelo grupo ----------

  /**
   * Abre um cartão só para ver o perfil (antes de adicionar): conecta, se der, para receber o c-perfil.
   * Devolve { pub, segredo }.
   */
  previa(texto) {
    const c = lerCartao(texto);
    if (!c) throw new Error('Cartão de contato inválido');
    if (c.pub !== this.app.eu) {
      this.previas.set(c.pub, c.segredo);
      if (!this.rede?.conectado(c.pub) && this.registros.get(c.pub)?.status !== 'recusado') {
        this.app.emSegundoPlano(() => this.rede?.discar(c.pub, c.segredo));
      }
    }
    return c;
  }

  /** Fechou a prévia sem adicionar: a conexão aberta só para ela cai. */
  fecharPrevia(pub) {
    if (!this.previas.delete(pub)) return;
    if (!this.registros.has(pub)) this.rede?.esquecer(pub);
  }

  /**
   * Adicionar alguém de um grupo em comum, sem o cartão dele: mando o meu pela sala do grupo (ele precisa
   * estar online lá). Se ele já tinha me pedido, é aceitar.
   */
  pedirPorGrupo(pub) {
    return this.emOrdem(pub, async () => {
      if (pub === this.app.eu) throw new Error('Esse é você');
      const r = this.registros.get(pub);
      if (r?.status === 'aceito') return;
      if (r?.status === 'recebido') return this.aceitarJa(pub);
      const n = this.app.mandarNosGrupos(pub, { t: 'contato', segredo: this.segredo, nome: this.app.nome });
      // Sem ninguém online, ainda dá se eu já tiver o cartão dela (de antes): ligo e mando o pedido.
      if (!n && !HASH_RE.test(r?.segredo ?? '')) throw new Error('Para mandar o pedido, a pessoa precisa estar online num grupo em comum.');
      const visto = this.perfilVisto(pub);
      await this.salvar({
        pub, nome: r?.nome ?? visto.nome ?? this.app.nomeContato(pub), segredo: r?.segredo ?? null, status: 'enviado', dm: null,
        desde: Date.now(), ...(visto.foto && { foto: visto.foto }),
      });
      if (this.deveDiscar(this.registros.get(pub))) this.discarJa(pub);
      this.mudou();
    });
  }

  /** Pedido que chegou pela sala de um grupo, com o cartão de quem pede. */
  pedidoPorGrupo(pub, segredo, nome) {
    return this.emOrdem(pub, async () => {
      if (pub === this.app.eu || !HASH_RE.test(segredo ?? '')) return;
      const r = this.registros.get(pub);
      if (r?.status === 'recusado') return;
      const base = { ...(r ?? { pub, status: null, dm: null, desde: Date.now() }), segredo, nome: (nomeValido(nome) && nome.trim()) || r?.nome || null };
      if (r?.status === 'enviado') {
        // Pedido cruzado.
        await this.salvar(base);
        return this.aceitarJa(pub);
      }
      if (r?.status === 'aceito') {
        await this.salvar(base); // ele perdeu o estado: ligo para ele, e o c-ola resolve
        return this.discarJa(pub);
      }
      await this.salvar({ ...base, status: 'recebido' });
      if (!r) this.dispatchEvent(new CustomEvent('pedido', { detail: { pub, nome: base.nome } }));
      this.mudou();
    });
  }

  /** Contato aceito sem conversa: quem tem a menor chave cria e avisa o outro. */
  async garantirConversa(pub) {
    const r = this.registros.get(pub);
    if (!r || r.status !== 'aceito' || r.dm || !(this.app.eu < pub)) return;
    const id = await this.app.criarConversa(pub);
    await this.salvar({ ...this.registros.get(pub), dm: id });
    this.mandarOla(pub);
  }

  /**
   * Roda fn depois do que já está em andamento para este contato. Mensagens dele, aceitar e criar a
   * conversa não podem se cruzar (ex.: dois c-ola abririam a mesma conversa duas vezes).
   */
  emOrdem(pub, fn) {
    const p = (this.filas.get(pub) ?? Promise.resolve()).then(fn);
    const fim = p.catch(() => {});
    this.filas.set(pub, fim);
    fim.then(() => this.filas.get(pub) === fim && this.filas.delete(pub));
    return p;
  }

  // ---------- discagem ----------

  deveDiscar(r) {
    return (r.status === 'aceito' || r.status === 'enviado') && HASH_RE.test(r.segredo ?? '');
  }

  agendar(pub, ms) {
    if (this.destruido) return;
    const t = this.timers.get(pub) ?? { timer: null, espera: ESPERA_MIN_MS };
    clearTimeout(t.timer);
    t.timer = setTimeout(() => this.tentar(pub), ms);
    t.timer.unref?.();
    this.timers.set(pub, t);
  }

  /** Disca agora (fora do agendamento); se não achar, volta ao agendamento normal. */
  discarJa(pub) {
    this.app.emSegundoPlano(() => this.tentar(pub));
  }

  async tentar(pub) {
    const r = this.registros.get(pub);
    if (!this.timers.has(pub)) this.timers.set(pub, { timer: null, espera: ESPERA_MIN_MS });
    const t = this.timers.get(pub);
    if (!r || !this.deveDiscar(r) || !this.rede || this.destruido) return;
    if (this.rede.conectado(pub)) return void (t.espera = ESPERA_MIN_MS);
    const ok = await this.rede.discar(pub, r.segredo);
    if (ok || this.rede?.conectado(pub)) {
      t.espera = ESPERA_MIN_MS;
      return;
    }
    const espera = t.espera;
    t.espera = Math.min(espera * 2, ESPERA_MAX_MS);
    this.agendar(pub, espera * (0.8 + Math.random() * 0.4));
  }

  pararDiscagem(pub) {
    const t = this.timers.get(pub);
    if (t) clearTimeout(t.timer);
    this.timers.delete(pub);
  }

  pararDiscagens() {
    for (const t of this.timers.values()) clearTimeout(t.timer);
    this.timers.clear();
  }

  // ---------- persistência ----------

  async salvar(r) {
    this.registros.set(r.pub, r);
    await this.db.contatos.put(r);
  }

  mudou() {
    this.dispatchEvent(new Event('mudou'));
  }
}
