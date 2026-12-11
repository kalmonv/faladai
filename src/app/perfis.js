// Perfis conhecidos (o meu e o dos outros), num lugar só, com validade.
//
// Registro (tabela `perfis`, um por pessoa):
//   { pub, doc, legado, renovado, recebidoEm }
//   doc:      o perfil assinado mais novo (core/perfil.js), que pode ser repassado
//   legado:   { nome, foto, fundo, descricao } de quem ainda usa a versão antiga (c-perfil, sem assinatura):
//             vale só aqui, nunca é repassado, e qualquer doc o substitui
//   renovado: o "tempo online" (abaixo) da última vez em que soube da pessoa (perfil recebido, mesmo igual,
//             ou ela online numa sala ou conexão de contato)
//
// Validade: 15 dias de tempo ONLINE sem notícia da pessoa. O tempo online só corre com o app aberto e com
// rede, então quem passa semanas sem abrir o app não volta para uma lista de perfis apagados.
// Ao vencer: de contato aceito fica só o apelido (a lista de contatos não vira códigos); dos outros, tudo sai.
// Depois, saem as imagens de perfil (origem 'perfil') que nenhum perfil atual ainda usa.

import { validarPerfil, maisNovo } from '../core/perfil.js';

export const VALIDADE_MS = 15 * 24 * 60 * 60 * 1000;
const PASSO_MS = 60_000; // o relógio online avança de minuto em minuto
const GRAVAR_RENOVACAO_MS = 60 * 60 * 1000; // renovar de novo antes disso só muda a memória
const PRIMEIRA_LIMPEZA_MS = 5 * 60_000; // depois de uns minutos online (dá tempo de as renovações chegarem)
const INTERVALO_LIMPEZA_MS = 6 * 60 * 60 * 1000;

const camposDe = (d) => ({ nome: d.nome ?? null, foto: d.foto ?? null, fundo: d.fundo ?? null, descricao: d.descricao ?? null });

export class Perfis extends EventTarget {
  /**
   * @param {object} app  App (db, eu, e as consultas usadas na limpeza)
   * @param {object} [o]
   * @param {() => number} [o.agora]
   * @param {() => boolean} [o.comRede]  há rede agora? (padrão: navigator.onLine)
   */
  constructor(app, { agora = () => Date.now(), comRede = () => globalThis.navigator?.onLine !== false } = {}) {
    super();
    this.app = app;
    this.agora = agora;
    this.comRede = comRede;
    this.registros = new Map(); // pub -> registro
    this.online = 0; // tempo online acumulado (ms)
    this.ultimoPasso = null;
    this.timers = [];
  }

  get db() {
    return this.app.db;
  }

  async carregar() {
    for (const r of await this.db.perfis.toArray()) this.registros.set(r.pub, r);
    this.online = (await this.db.config.get('perfis'))?.online ?? 0;
  }

  /** Liga o relógio online e a limpeza periódica. */
  iniciar() {
    if (this.timers.length) return;
    this.ultimoPasso = this.agora();
    const relogio = setInterval(() => this.passo(), PASSO_MS);
    const primeira = setTimeout(() => this.limpar().catch((err) => console.warn('[perfis] limpeza', err)), PRIMEIRA_LIMPEZA_MS);
    const periodica = setInterval(() => this.limpar().catch((err) => console.warn('[perfis] limpeza', err)), INTERVALO_LIMPEZA_MS);
    for (const t of [relogio, primeira, periodica]) t.unref?.();
    this.timers.push(relogio, primeira, periodica);
  }

  destruir() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  /** Avança o relógio online. Intervalos longos (aparelho suspenso) contam no máximo dois passos. */
  async passo() {
    const agora = this.agora();
    const decorrido = Math.min(Math.max(agora - (this.ultimoPasso ?? agora), 0), 2 * PASSO_MS);
    this.ultimoPasso = agora;
    if (!this.comRede()) return;
    this.online += decorrido;
    await this.db.config.put({ chave: 'perfis', online: this.online }).catch(() => {});
  }

  // ---------- consultas ----------

  /** { nome, foto, fundo, descricao, versao } do perfil conhecido de `pub` (versao 0 = legado), ou null. */
  de(pub) {
    const r = this.registros.get(pub);
    if (r?.doc) return { ...camposDe(r.doc), versao: r.doc.versao };
    if (r?.legado) return { ...camposDe(r.legado), versao: 0 };
    return null;
  }

  /** O documento assinado de `pub` (para repassar), ou null. */
  doc(pub) {
    return this.registros.get(pub)?.doc ?? null;
  }

  /** { pub: versao } dos que têm documento, entre `pubs`. */
  resumo(pubs) {
    const r = {};
    for (const pub of pubs) {
      const d = this.doc(pub);
      if (d) r[pub] = d.versao;
    }
    return r;
  }

  /** Documentos de `pubs` mais novos que os do resumo do outro lado. */
  maisNovosQue(pubs, resumoRemoto) {
    const r = resumoRemoto && typeof resumoRemoto === 'object' ? resumoRemoto : {};
    const out = [];
    for (const pub of pubs) {
      const d = this.doc(pub);
      const dele = Number.isSafeInteger(r[pub]) ? r[pub] : 0;
      if (d && d.versao > dele) out.push(d);
    }
    return out;
  }

  // ---------- chegada ----------

  /**
   * Documentos recebidos de alguém. `permitido(autor)`: o autor tem contexto em comum comigo por onde
   * chegou (membro do grupo, ou o próprio contato)? Guarda os mais novos e renova quem mandou de novo o
   * mesmo. Devolve os que entraram (substituíram o anterior).
   */
  async receber(lista, permitido = () => true) {
    if (!Array.isArray(lista)) return [];
    const novos = [];
    for (const bruto of lista.slice(0, 500)) {
      const atual = this.registros.get(bruto?.autor)?.doc ?? null;
      if (atual && bruto?.id === atual.id) {
        await this.renovar(atual.autor);
        continue;
      }
      if (atual && !(bruto?.versao > atual.versao || (bruto?.versao === atual.versao && bruto?.id > atual.id))) continue;
      if (!permitido(bruto?.autor)) continue;
      const doc = await validarPerfil(bruto, this.agora());
      if (!doc || !maisNovo(doc, this.registros.get(doc.autor)?.doc)) continue;
      await this.salvar({ ...this.registros.get(doc.autor), pub: doc.autor, doc, legado: null, renovado: this.online, recebidoEm: this.agora() });
      novos.push(doc);
    }
    if (novos.length) this.dispatchEvent(new CustomEvent('mudou', { detail: { pubs: novos.map((d) => d.autor) } }));
    return novos;
  }

  /** Meu documento novo (acabei de assinar). */
  async guardarMeu(doc) {
    await this.salvar({ pub: doc.autor, doc, legado: null, renovado: this.online, recebidoEm: this.agora() });
  }

  /** Perfil sem assinatura (c-perfil de quem usa a versão antiga), recebido da própria pessoa. */
  async receberLegado(pub, campos) {
    const r = this.registros.get(pub);
    if (r?.doc) return this.renovar(pub); // já tenho o assinado: ele manda
    const legado = camposDe(campos);
    if (r && JSON.stringify(r.legado) === JSON.stringify(legado)) return this.renovar(pub);
    await this.salvar({ ...r, pub, doc: null, legado, renovado: this.online, recebidoEm: this.agora() });
    this.dispatchEvent(new CustomEvent('mudou', { detail: { pubs: [pub] } }));
  }

  /** Soube de `pub` (perfil igual, ou online): adia a validade. Grava no banco no máximo de hora em hora. */
  async renovar(pub) {
    const r = this.registros.get(pub);
    if (!r) return;
    const gravar = this.online - (r.renovado ?? 0) >= GRAVAR_RENOVACAO_MS;
    r.renovado = this.online;
    if (gravar) await this.db.perfis.put(r).catch(() => {});
  }

  async salvar(r) {
    this.registros.set(r.pub, r);
    await this.db.perfis.put(r);
  }

  // ---------- validade ----------

  /**
   * Tira os perfis vencidos e as imagens de perfil que nenhum perfil atual usa. Antes, renova quem está
   * online agora. Devolve { perfis, imagens }: quantos saíram.
   */
  async limpar() {
    for (const pub of this.app.quemEstaOnline?.() ?? []) await this.renovar(pub);
    let perfis = 0;
    for (const r of [...this.registros.values()]) {
      if (r.pub === this.app.eu || this.online - (r.renovado ?? 0) < VALIDADE_MS) continue;
      perfis++;
      const nome = r.doc?.nome ?? r.legado?.nome ?? null;
      if (this.app.contatos?.registro(r.pub)?.status === 'aceito' && nome) {
        // Contato aceito: fica o apelido (sem doc, que não dá para repassar pela metade).
        await this.salvar({ pub: r.pub, doc: null, legado: { nome, foto: null, fundo: null, descricao: null }, renovado: r.renovado, recebidoEm: r.recebidoEm });
      } else {
        this.registros.delete(r.pub);
        await this.db.perfis.delete(r.pub);
      }
    }
    const imagens = await this.limparImagens();
    if (perfis) this.dispatchEvent(new CustomEvent('mudou', { detail: { pubs: [] } }));
    return { perfis, imagens };
  }

  /** Apaga as imagens de perfil baixadas (origem 'perfil') que nenhum perfil conhecido usa mais. */
  async limparImagens() {
    const emUso = new Set(this.app.imagensDePerfilEmUso?.() ?? []);
    for (const r of this.registros.values()) {
      for (const f of [r.doc?.foto, r.doc?.fundo, r.legado?.foto, r.legado?.fundo]) if (f?.hash) emUso.add(f.hash);
    }
    return this.db.arquivos.filter((a) => a.origem === 'perfil' && !emUso.has(a.hash)).delete();
  }
}
