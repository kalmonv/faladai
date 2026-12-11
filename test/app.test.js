// Testa o App completo (banco + log + estado + protocolo de sync) com uma rede falsa em memória,
// no lugar do peerlink/WebRTC.

import { describe, it, expect, vi } from 'vitest';
import { App } from '../src/app/app.js';
import { resumo, faltantes, indice } from '../src/core/sync.js';
import { entradasVisiveis, filtrarRecebidas } from '../src/core/acesso.js';
import { marcarMencao } from '../src/core/mencoes.js';
import { canaisVisiveis } from '../src/core/estado.js';
import { TRACKERS_PADRAO } from '../src/net/rede.js';
import { CentralContatos } from './contatosFalsos.js';

class RedeFalsa {
  constructor() {
    this.salas = new Set();
    this.criadas = []; // todas as salas já iniciadas (inclusive destruídas)
    this.pendentes = new Set();
    this.apps = new Set();
    this.contatos = new CentralContatos();
  }
  rastrear(p) {
    this.pendentes.add(p);
    p.finally(() => this.pendentes.delete(p));
  }
  async ocioso() {
    do {
      while (this.pendentes.size || this.contatos.pendentes.size) await Promise.all([...this.pendentes, ...this.contatos.pendentes]);
      for (const app of this.apps) await app.ocioso(); // publicações automáticas (apelido, pedido de entrada)
      await new Promise((r) => setTimeout(r, 0));
    } while (this.pendentes.size || this.contatos.pendentes.size || [...this.apps].some((a) => a.tarefas.size));
  }
  /** Um App ligado a esta rede (registrado para ocioso() esperar as tarefas dele). */
  app(perfil) {
    const app = new App({ perfil, criarSala: this.fabrica, criarRedeContatos: this.contatos.fabrica });
    this.apps.add(app);
    return app;
  }
  fabrica = (o) => new SalaFalsa(this, o);
}

// Como a Sala real, depois da prova de identidade (aqui o `eu` de cada sala já é confiável):
// aplica a política de acesso (core/acesso.js) em tudo o que troca.
class SalaFalsa extends EventTarget {
  constructor(rede, o) {
    super();
    this.rede = rede;
    this.completos = new Map();
    Object.assign(this, o);
  }
  vizinhos() {
    return [...this.rede.salas].filter(
      (s) =>
        s !== this && s.grupo === this.grupo && s.secret === this.secret && !this.politica(s.eu).banido && !s.politica(this.eu).banido &&
        (!this.soMembros || this.soMembros(s.eu)) && (!s.soMembros || s.soMembros(this.eu)),
    );
  }
  receberDe(autor, lista) {
    return this.receber(this.politica(autor).restringir ? filtrarRecebidas(lista, autor) : lista);
  }
  async enviarFaltantesPara(outra) {
    const lista = faltantes(await this.obterEntradas(outra.eu), resumo(await outra.obterEntradas(this.eu)));
    if (lista.length) await outra.receberDe(this.eu, lista);
  }
  /** Como no protocolo real: cada lado recebe o resumo do outro (evento 'resumo') e manda o que falta. */
  async trocarCom(v) {
    if (!this.vizinhos().includes(v)) return;
    this.dispatchEvent(new CustomEvent('resumo', { detail: { r: resumo(await v.obterEntradas(this.eu)), autor: v.eu } }));
    v.dispatchEvent(new CustomEvent('resumo', { detail: { r: resumo(await this.obterEntradas(v.eu)), autor: this.eu } }));
    await this.enviarFaltantesPara(v);
    await v.enviarFaltantesPara(this);
    // Perfis assinados: como a Sala real, só entre membros aceitos (dos dois lados).
    if (this.perfis && v.perfis && this.politica(v.eu).completo && v.politica(this.eu).completo) {
      await v.perfis.receber(this.perfis.maisNovosQue(v.perfis.resumo()), this.eu);
      await this.perfis.receber(v.perfis.maisNovosQue(this.perfis.resumo()), v.eu);
    }
  }
  difundirPerfis(docs) {
    for (const v of this.vizinhos()) {
      if (this.politica(v.eu).completo && v.politica(this.eu).completo) this.rede.rastrear(v.perfis?.receber(docs, this.eu) ?? Promise.resolve());
    }
  }
  async iniciar() {
    this.rede.salas.add(this);
    this.rede.criadas.push(this);
    for (const v of this.vizinhos()) this.rede.rastrear(this.trocarCom(v));
  }
  difundir(lista) {
    for (const v of this.vizinhos()) {
      const parte = this.politica(v.eu).completo ? lista : entradasVisiveis(lista, v.eu);
      if (parte.length) this.rede.rastrear(v.receberDe(this.eu, parte));
    }
  }
  reavaliar() {
    // Banido: recebe só as entradas sobre ele (com o banimento) e perde a conexão.
    for (const v of this.rede.salas) {
      if (v === this || v.grupo !== this.grupo || !this.politica(v.eu).banido || this.expulsos?.has(v)) continue;
      (this.expulsos ??= new Set()).add(v);
      this.rede.rastrear(this.obterEntradas(v.eu).then((lista) => v.receber(lista)));
    }
    for (const v of this.vizinhos()) {
      const completo = this.politica(v.eu).completo;
      if (completo && this.completos.get(v) === false) this.rede.rastrear(this.trocarCom(v));
      this.completos.set(v, completo);
    }
  }
  ressincronizar() {
    for (const v of this.vizinhos()) this.rede.rastrear(this.trocarCom(v));
  }
  async baixarArquivo(hash) {
    for (const v of this.vizinhos().filter((v) => v.politica(this.eu).completo)) {
      const arq = await v.obterArquivo(hash);
      if (arq) return this.rede.adulterar ? new Blob(['adulterado']) : arq.blob;
    }
    throw new Error('Nenhum peer online tem este arquivo');
  }
  participantesVoz() {
    return [];
  }
  tocarSom(canal, hash) {
    for (const v of this.vizinhos()) v.dispatchEvent(new CustomEvent('som', { detail: { peerId: this.eu, autor: this.eu, canal, hash } }));
  }
  expulsarVoz(alvo, canal) {
    for (const v of this.vizinhos()) {
      if (v.podeModerar(this.eu, alvo)) v.dispatchEvent(new CustomEvent('expulsoVoz', { detail: { alvo, canal, por: this.eu } }));
    }
  }
  /** Mensagem direta para um autor online (como `Sala.paraAutor`): só 'contato' é usada pelo App. */
  paraAutor(autor, msg) {
    let n = 0;
    for (const v of this.vizinhos()) {
      if (v.eu !== autor || msg.t !== 'contato') continue;
      n++;
      this.rede.rastrear(Promise.resolve().then(() => v.dispatchEvent(new CustomEvent('contato', { detail: { autor: this.eu, segredo: msg.segredo, nome: msg.nome } }))));
    }
    return n;
  }
  get conectados() {
    return this.vizinhos().length;
  }
  get online() {
    return new Set(this.vizinhos().map((v) => v.eu));
  }
  destruir() {
    this.rede.salas.delete(this);
  }
}

let n = 0;
async function pessoa(rede, nome) {
  const app = rede.app(`teste-${nome}-${n++}`);
  await app.iniciar();
  await app.definirNome(nome);
  return app;
}

/** Entra pelo convite e um admin aceita o pedido. */
async function entrarAceito(rede, admin, quem, g) {
  await quem.entrarPorConvite(admin.convite(g));
  await rede.ocioso();
  await admin.aceitarMembro(g, quem.eu);
  await rede.ocioso();
}

describe('App com rede falsa', () => {
  it('grupo aberto: quem entra depois recria o grupo inteiro a partir do log', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos', { aprovacao: false });
    await ana.publicar(g, 'msg.criar', { canal: 'geral', texto: 'primeira' });

    const bia = await pessoa(rede, 'Bia');
    await bia.entrarPorConvite(`https://x/#convite=${ana.convite(g)}`);
    await rede.ocioso();

    const sb = bia.grupo(g).estado;
    expect(sb.pronto).toBe(true);
    expect(sb.nome).toBe('Amigos');
    expect(sb.mensagens.get('geral').map((m) => m.texto)).toEqual(['primeira']);
    expect(sb.membros.get(ana.eu).nome).toBe('Ana');

    // Bia responde em tempo real; a mensagem chega na Ana.
    await bia.publicar(g, 'msg.criar', { canal: 'geral', texto: 'oi Ana' });
    await rede.ocioso();
    expect(ana.grupo(g).estado.mensagens.get('geral').map((m) => m.texto)).toEqual(['primeira', 'oi Ana']);
    expect(ana.grupo(g).estado.membros.get(bia.eu).nome).toBe('Bia');

    // Ana sai do ar; Caio entra e recebe tudo só da Bia.
    ana.grupos.get(g).sala.destruir();
    const caio = await pessoa(rede, 'Caio');
    await caio.entrarPorConvite(ana.convite(g));
    await rede.ocioso();
    const sc = caio.grupo(g).estado;
    expect(sc.mensagens.get('geral').map((m) => m.texto)).toEqual(['primeira', 'oi Ana']);
    expect(sc.dono).toBe(ana.eu);
  });

  it('sem ninguém online, o grupo fica aguardando sincronização', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Solo');
    ana.grupos.get(g).sala.destruir();

    const bia = await pessoa(rede, 'Bia');
    await bia.entrarPorConvite(ana.convite(g));
    await rede.ocioso();
    expect(bia.grupo(g).estado.pronto).toBe(false);
  });

  it('entradas sem permissão são ignoradas por todos', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);

    await bia.publicar(g, 'canal.criar', { id: 'pirata', nome: 'pirata' });
    await rede.ocioso();
    for (const app of [ana, bia]) expect(app.grupo(g).estado.canais.has('pirata')).toBe(false);
  });

  it('anexo: o log leva só metadados e o conteúdo é baixado e conferido pelo hash', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos', { aprovacao: false });
    const bia = await pessoa(rede, 'Bia');
    await bia.entrarPorConvite(ana.convite(g));
    await rede.ocioso();

    const arquivo = new File(['olá mundo'], 'nota.txt', { type: 'text/plain' });
    await ana.enviarComAnexos(g, 'geral', '', [arquivo]);
    await rede.ocioso();

    const [m] = bia.grupo(g).estado.mensagens.get('geral');
    expect(m.texto).toBe('');
    expect(m.anexos).toEqual([{ hash: expect.any(String), nome: 'nota.txt', tamanho: arquivo.size, mime: 'text/plain' }]);
    expect(await bia.arquivoLocal(m.anexos[0].hash)).toBeNull(); // ainda não baixou

    const blob = await bia.obterArquivo(g, m.anexos[0]);
    expect(await blob.text()).toBe('olá mundo');
    expect(await bia.arquivoLocal(m.anexos[0].hash)).not.toBeNull(); // agora tem cópia e pode servir outros

    // Caio baixa da Bia, com a Ana fora do ar.
    ana.grupos.get(g).sala.destruir();
    const caio = await pessoa(rede, 'Caio');
    await caio.entrarPorConvite(ana.convite(g));
    await rede.ocioso();
    const blobCaio = await caio.obterArquivo(g, m.anexos[0]);
    expect(await blobCaio.text()).toBe('olá mundo');
  });

  it('anexo adulterado por um peer é recusado', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);
    await ana.enviarComAnexos(g, 'geral', 'veja', [new File(['original'], 'a.txt')]);
    await rede.ocioso();

    rede.adulterar = true;
    const [m] = bia.grupo(g).estado.mensagens.get('geral');
    await expect(bia.obterArquivo(g, m.anexos[0])).rejects.toThrow('não confere');
    expect(await bia.arquivoLocal(m.anexos[0].hash)).toBeNull();
  });

  it('anexo acima do limite é recusado antes de publicar', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const enorme = { name: 'grande.bin', size: 2 * 1024 * 1024 * 1024, type: '' };
    await expect(ana.enviarComAnexos(g, 'geral', '', [enorme])).rejects.toThrow('limite');
  });

  it('responder e reagir sincronizam entre peers', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);

    const pergunta = await ana.enviarMensagem(g, 'geral', 'pizza hoje?');
    await rede.ocioso();
    const resp = await bia.enviarMensagem(g, 'geral', 'bora!', { respondeA: pergunta.id });
    await bia.alternarReacao(g, pergunta.id, '🍕');
    await ana.alternarReacao(g, pergunta.id, '🍕');
    await rede.ocioso();

    const sa = ana.grupo(g).estado;
    expect(sa.msgPorId.get(resp.id).respondeA).toBe(pergunta.id);
    expect(sa.msgPorId.get(pergunta.id).reacoes.get('🍕')).toEqual(new Set([ana.eu, bia.eu]));

    // Alternar de novo remove só a reação de quem clicou.
    await ana.alternarReacao(g, pergunta.id, '🍕');
    await rede.ocioso();
    expect(bia.grupo(g).estado.msgPorId.get(pergunta.id).reacoes.get('🍕')).toEqual(new Set([bia.eu]));

    await expect(ana.alternarReacao(g, pergunta.id, 'oi')).rejects.toThrow('emoji');
  });

  it('backup: restaurar a identidade em outro aparelho e continuar sem repetir seq', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);
    await ana.enviarMensagem(g, 'geral', 'antes do backup');
    await rede.ocioso();

    const codigo = await ana.exportarIdentidade('senha-forte');
    ana.grupos.get(g).sala.destruir(); // aparelho antigo some

    // Aparelho novo: identidade diferente, restaurada a partir do backup.
    const perfil = `teste-novo-${n++}`;
    const novo = rede.app(perfil);
    await novo.iniciar();
    expect(novo.eu).not.toBe(ana.eu);
    await expect(novo.restaurarIdentidade(codigo, 'errada')).rejects.toThrow('Senha incorreta');
    expect(await novo.restaurarIdentidade(codigo, 'senha-forte')).toEqual({ grupos: 1, conversas: 0, contatos: 0 });

    // "Recarrega" o app: sem peers online, o grupo fica bloqueado para publicar.
    bia.grupos.get(g).sala.destruir();
    const recarregado = rede.app(perfil);
    await recarregado.iniciar();
    expect(recarregado.eu).toBe(ana.eu);
    expect(recarregado.nome).toBe('Ana');
    expect(recarregado.grupo(g).precisaSync).toBe(true);
    await expect(recarregado.publicar(g, 'msg.criar', { canal: 'geral', texto: 'x' })).rejects.toThrow('Aguardando');

    // Bia volta: o resumo dela libera o grupo e o histórico chega.
    bia.conectar(bia.grupos.get(g));
    await rede.ocioso();
    expect(recarregado.grupo(g).precisaSync).toBe(false);
    const msg = await recarregado.enviarMensagem(g, 'geral', 'depois do backup');
    expect(msg.seq).toBeGreaterThan(3); // genesis, canal, perfil e a mensagem antiga já usaram 1..4
    await rede.ocioso();
    expect(bia.grupo(g).estado.mensagens.get('geral').map((m) => m.texto)).toEqual(['antes do backup', 'depois do backup']);
  });

  it('backup com chave privada trocada é recusado', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const { exportarBackup } = await import('../src/core/backup.js');
    const regBia = await bia.db.identidade.get('eu');
    const regAna = await ana.db.identidade.get('eu');
    const falso = await exportarBackup({ pub: regAna.pub, priv: regBia.priv, nome: 'x', grupos: [] });
    await expect(ana.restaurarIdentidade(falso)).rejects.toThrow('não corresponde');
  });

  it('backup completo: recupera grupo, histórico e anexos mesmo sem ninguém online', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    await ana.enviarMensagem(g, 'geral', 'guardada no backup');
    await ana.enviarComAnexos(g, 'geral', 'foto', [new File(['conteúdo da foto'], 'foto.png', { type: 'image/png' })]);

    expect(await ana.tamanhoAnexosBackup([g], 'enviados')).toMatchObject({ n: 1 });
    expect(await ana.tamanhoAnexosBackup([g], 'nenhum')).toEqual({ n: 0, bytes: 0 });
    const arquivo = await ana.exportarBackupCompleto({ anexos: 'enviados', senha: 'forte' }, { iteracoes: 1000 });
    ana.grupos.get(g).sala.destruir(); // o único aparelho com o grupo some

    const perfil = `teste-completo-${n++}`;
    const novo = rede.app(perfil);
    await novo.iniciar();
    await expect(novo.lerBackupCompleto(arquivo, 'errada')).rejects.toThrow('Senha incorreta');
    const info = await novo.lerBackupCompleto(arquivo, 'forte');
    expect(info.identidade).toMatchObject({ pub: ana.eu, nome: 'Ana', ehAtual: false });
    expect(info.grupos).toEqual([{ id: g, dm: null, nome: 'Amigos', entradas: 5, jaTenho: false }]);
    expect(info.anexos.n).toBe(1);

    const r = await novo.importarBackupCompleto(info.lido, { identidade: true, grupos: [g], anexos: true });
    expect(r).toMatchObject({ grupos: 1, entradas: 5, anexos: 1, rejeitadas: 0, recarregar: true });

    // Recarregado: identidade da Ana, histórico e anexo presentes sem nenhum peer.
    const recarregado = rede.app(perfil);
    await recarregado.iniciar();
    expect(recarregado.eu).toBe(ana.eu);
    const msgs = recarregado.grupo(g).estado.mensagens.get('geral');
    expect(msgs.map((m) => m.texto)).toEqual(['guardada no backup', 'foto']);
    expect(await (await recarregado.obterArquivo(g, msgs[1].anexos[0])).text()).toBe('conteúdo da foto');
    expect(recarregado.grupo(g).precisaSync).toBe(true);

    // Sem nenhum membro online, o envio fica travado até a dona liberar à mão.
    await expect(recarregado.aceitarMembro(g, 'x'.repeat(43))).rejects.toThrow('Aguardando');
    await recarregado.liberarEnvio(g);
    expect(recarregado.grupo(g).precisaSync).toBe(false);

    // O grupo "ressuscita": quem entra (e é aceito) recebe o histórico de quem importou o backup.
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, recarregado, bia, g);
    expect(bia.grupo(g).estado.mensagens.get('geral').map((m) => m.texto)).toEqual(['guardada no backup', 'foto']);
  });

  it('backup completo: importar sem a identidade só junta grupos e recusa entradas adulteradas', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    await ana.enviarMensagem(g, 'geral', 'verdadeira');
    ana.grupos.get(g).sala.destruir();

    // Monta um backup com uma entrada adulterada (texto trocado depois de assinada).
    const { gerarArquivoBackup } = await import('../src/core/backupCompleto.js');
    const { entradasDoGrupo } = await import('../src/db/banco.js');
    const entradas = await entradasDoGrupo(ana.db, g);
    const falsa = structuredClone(entradas.find((e) => e.tipo === 'msg.criar'));
    falsa.dados.texto = 'adulterada';
    const arquivo = await gerarArquivoBackup({ grupos: [{ id: g, secret: ana.grupos.get(g).secret, entradas: [...entradas.filter((e) => e !== entradas.find((x) => x.tipo === 'msg.criar')), falsa] }] });

    const bia = await pessoa(rede, 'Bia');
    const euAntes = bia.eu;
    const info = await bia.lerBackupCompleto(arquivo);
    expect(info.identidade).toBeNull();
    const r = await bia.importarBackupCompleto(info.lido, { grupos: [g] });
    expect(r).toMatchObject({ grupos: 1, rejeitadas: 1, recarregar: false });
    expect(bia.eu).toBe(euAntes);
    expect(bia.grupo(g).estado.nome).toBe('Amigos');
    expect(bia.grupo(g).estado.mensagens.get('geral') ?? []).toEqual([]);

    // Importar de novo não duplica nada.
    expect(await bia.importarBackupCompleto(info.lido, { grupos: [g] })).toMatchObject({ grupos: 0, entradas: 0 });
  });

  it('aprovação: quem entra fica pendente sem ver nada até um admin aceitar', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    await ana.enviarMensagem(g, 'geral', 'só para membros');
    await ana.enviarComAnexos(g, 'geral', '', [new File(['secreto'], 's.txt')]);

    const bia = await pessoa(rede, 'Bia');
    await bia.entrarPorConvite(ana.convite(g));
    await rede.ocioso();

    // Bia: vê o grupo, mas não os canais nem as mensagens; o pedido saiu sozinho.
    expect(bia.grupo(g).meuStatus).toBe('pendente');
    expect(bia.grupo(g).estado.nome).toBe('Amigos');
    expect(bia.grupo(g).estado.canais.size).toBe(0);
    const entradasBia = bia.grupos.get(g).entradas.map((e) => e.tipo);
    expect(entradasBia).not.toContain('msg.criar');
    // Ana: vê o pedido, com o apelido.
    const pendentes = ana.grupo(g).estado.membros.get(bia.eu);
    expect(pendentes).toMatchObject({ status: 'pendente', nome: 'Bia' });

    // Pendente não baixa anexos de ninguém.
    const anexo = ana.grupo(g).estado.mensagens.get('geral')[1].anexos[0];
    await expect(bia.obterArquivo(g, anexo)).rejects.toThrow('Nenhum peer');

    // Ana aceita: Bia recebe o histórico inteiro e passa a conversar.
    await ana.aceitarMembro(g, bia.eu);
    await rede.ocioso();
    expect(bia.grupo(g).meuStatus).toBe('aceito');
    expect(bia.grupo(g).estado.mensagens.get('geral').map((m) => m.texto)).toEqual(['só para membros', '']);
    await bia.enviarMensagem(g, 'geral', 'cheguei');
    await rede.ocioso();
    expect(ana.grupo(g).estado.mensagens.get('geral').at(-1).texto).toBe('cheguei');
    expect(ana.grupo(g).estado.membros.get(bia.eu).nome).toBe('Bia');
  });

  it('aprovação: um admin nomeado pelo dono aceita outros, mesmo com o dono fora', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);
    await ana.definirCargo(g, bia.eu, 'admin');
    await rede.ocioso();
    expect(bia.grupo(g).souAdmin).toBe(true);
    ana.grupos.get(g).sala.destruir();

    const caio = await pessoa(rede, 'Caio');
    await entrarAceito(rede, bia, caio, g);
    expect(caio.grupo(g).meuStatus).toBe('aceito');
    expect(caio.grupo(g).estado.canais.has('geral')).toBe(true);
    await expect(caio.aceitarMembro(g, ana.eu)).rejects.toThrow('permissão');
  });

  it('banir: o banido é desconectado e nada do que ele publicar depois vale', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const bia = await pessoa(rede, 'Bia');
    const caio = await pessoa(rede, 'Caio');
    await entrarAceito(rede, ana, bia, g);
    await entrarAceito(rede, ana, caio, g);
    await bia.enviarMensagem(g, 'geral', 'antes do ban');
    await rede.ocioso();

    await ana.banirMembro(g, bia.eu);
    await rede.ocioso();
    expect(ana.grupo(g).estado.membros.get(bia.eu).status).toBe('banido');
    expect(bia.grupo(g).meuStatus).toBe('banido'); // o banimento chegou antes de a conexão cair
    expect(ana.grupos.get(g).sala.vizinhos()).not.toContain(bia.grupos.get(g).sala);

    // Mesmo que algum peer repasse, o que a Bia publicar depois é descartado.
    const depois = await bia.publicar(g, 'msg.criar', { canal: 'geral', texto: 'depois do ban' });
    await caio.receber(g, [depois]);
    await ana.receber(g, [depois]);
    for (const app of [ana, caio]) {
      expect(app.grupo(g).estado.mensagens.get('geral').map((m) => m.texto)).toEqual(['antes do ban']);
    }
  });

  it('ligar a aprovação num grupo aberto mantém quem já estava', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos', { aprovacao: false });
    const bia = await pessoa(rede, 'Bia');
    await bia.entrarPorConvite(ana.convite(g));
    await rede.ocioso();
    await ana.definirAprovacao(g, true);
    await rede.ocioso();
    expect(bia.grupo(g).meuStatus).toBe('aceito');

    const caio = await pessoa(rede, 'Caio');
    await caio.entrarPorConvite(ana.convite(g));
    await rede.ocioso();
    expect(caio.grupo(g).meuStatus).toBe('pendente');
    await expect(bia.definirAprovacao(g, false)).rejects.toThrow('Só o dono');
  });

  it('limpar arquivos apaga só os baixados, nunca os enviados', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);
    await ana.enviarComAnexos(g, 'geral', '', [new File(['da ana'], 'a.txt')]);
    await bia.enviarComAnexos(g, 'geral', '', [new File(['da bia'], 'b.txt')]);
    await rede.ocioso();
    const [ma] = bia.grupo(g).estado.mensagens.get('geral');
    await bia.obterArquivo(g, ma.anexos[0]);

    const info = await bia.infoArmazenamento();
    expect(info.arquivos).toMatchObject({ total: 2, baixados: 1 });
    expect(await bia.limparArquivosBaixados()).toBe(1);
    const depois = await bia.infoArmazenamento();
    expect(depois.arquivos).toMatchObject({ total: 1, baixados: 0 });
  });

  it('mudar trackers/ICE reconecta as salas com as novas opções', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const antiga = ana.grupos.get(g).sala;
    expect(antiga.trackers).toContain('wss://tracker.openwebtorrent.com');

    await ana.definirRede({ trackersExtras: ['wss://meu-tracker.com'], apenasRelay: true });

    const nova = ana.grupos.get(g).sala;
    expect(nova).not.toBe(antiga);
    expect(rede.salas.has(antiga)).toBe(false);
    expect(nova.trackers).toEqual([...TRACKERS_PADRAO, 'wss://meu-tracker.com']);
    expect(nova.rtcConfig.iceTransportPolicy).toBe('relay');
  });

  it('primeiro acesso: nenhuma chave é criada até o "Iniciar"', async () => {
    const rede = new RedeFalsa();
    const perfil = `teste-inicio-${n++}`;
    const app = rede.app(perfil);
    await app.iniciar();
    expect(app.temIdentidade).toBe(false);
    expect(await app.db.identidade.get('eu')).toBeUndefined();
    await expect(app.criarIdentidade('   ')).rejects.toThrow('apelido');

    await app.criarIdentidade('Ana');
    expect(app.temIdentidade).toBe(true);
    expect(app.nome).toBe('Ana');
    await expect(app.criarIdentidade('Outra')).rejects.toThrow('já tem');

    // Outra aba que mostrou a tela de início ao mesmo tempo não sobrescreve a identidade.
    const outraAba = rede.app(perfil);
    const reg = await app.db.identidade.get('eu');
    await outraAba.config.carregar();
    await expect(outraAba.criarIdentidade('Bia')).rejects.toMatchObject({ name: 'ConstraintError' });
    expect((await app.db.identidade.get('eu')).pub).toBe(reg.pub);

    const reaberto = rede.app(perfil);
    await reaberto.iniciar();
    expect(reaberto.eu).toBe(app.eu);
  });

  it('primeiro acesso: começar por um backup completo exige que ele tenha a identidade', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const semIdentidade = await ana.exportarBackupCompleto({ identidade: false, anexos: 'nenhum' });
    const completo = await ana.exportarBackupCompleto({ identidade: true, anexos: 'nenhum' });

    const novo = rede.app(`teste-inicio-backup-${n++}`);
    await novo.iniciar();
    const info = await novo.lerBackupCompleto(semIdentidade);
    await expect(novo.importarBackupCompleto(info.lido, { grupos: [g] })).rejects.toThrow('precisa conter a identidade');

    const r = await novo.importarBackupCompleto((await novo.lerBackupCompleto(completo)).lido, { identidade: true });
    expect(r).toMatchObject({ grupos: 1, recarregar: true });
    const recarregado = rede.app(novo.perfil);
    await recarregado.iniciar();
    expect(recarregado.eu).toBe(ana.eu);
    expect(recarregado.grupo(g).estado.nome).toBe('Amigos');
  });

  it('persiste: reabrir o app recupera o grupo do IndexedDB', async () => {
    const rede = new RedeFalsa();
    const perfil = `teste-persist-${n++}`;
    const a1 = rede.app(perfil);
    await a1.iniciar();
    await a1.definirNome('Ana');
    const g = await a1.criarGrupo('Amigos');
    await a1.publicar(g, 'msg.criar', { canal: 'geral', texto: 'salvo' });
    await rede.ocioso();
    a1.grupos.get(g).sala.destruir();

    const a2 = rede.app(perfil);
    await a2.iniciar();
    expect(a2.eu).toBe(a1.eu);
    expect(a2.nome).toBe('Ana');
    expect(a2.grupo(g).estado.mensagens.get('geral')[0].texto).toBe('salvo');
  });
});

describe('App: conversa (não lidas, menções, busca, canais, fixar, foto)', () => {
  async function dupla() {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Turma');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);
    return { rede, ana, bia, g };
  }

  it('não lidas: conta mensagens de outros depois da última lida; marcar lido zera', async () => {
    const { rede, ana, bia, g } = await dupla();
    expect(bia.naoLidas(g).total).toBe(0); // o que existia antes de entrar conta como lido

    await ana.enviarMensagem(g, 'geral', 'oi turma');
    await ana.enviarMensagem(g, 'geral', `fala ${marcarMencao(bia.eu)}`);
    await bia.enviarMensagem(g, 'geral', 'minha própria não conta');
    await rede.ocioso();

    const r = bia.naoLidas(g);
    expect(r).toMatchObject({ total: 2, mencoes: 1 });
    expect(r.canais.get('geral')).toEqual({ n: 2, mencoes: 1 });

    const ultima = bia.grupo(g).estado.mensagens.get('geral').at(-1);
    await bia.marcarLido(g, 'geral', ultima.hlc);
    expect(bia.naoLidas(g).total).toBe(0);
    // Lido não volta atrás.
    await bia.marcarLido(g, 'geral', '0000000000001-000000');
    expect(bia.lidaDe(g, 'geral')).toBe(ultima.hlc);
  });

  it('avisa cada mensagem nova de outra pessoa, marcando menções e respostas a mim', async () => {
    const { rede, ana, bia, g } = await dupla();
    const avisos = [];
    bia.addEventListener('mensagem', (ev) => avisos.push(ev.detail));

    const minha = await bia.enviarMensagem(g, 'geral', 'pergunta');
    await rede.ocioso();
    await ana.enviarMensagem(g, 'geral', 'sem menção');
    await ana.enviarMensagem(g, 'geral', 'resposta', { respondeA: minha.id });
    await ana.enviarMensagem(g, 'geral', `ei ${marcarMencao(bia.eu)}`);
    await rede.ocioso();

    expect(avisos.map((a) => [a.m.texto, a.mencao])).toEqual([
      ['sem menção', false],
      ['resposta', true],
      [`ei ${marcarMencao(bia.eu)}`, true],
    ]);
    expect(avisos.every((a) => a.grupo === g)).toBe(true);
  });

  it('busca em todos os canais, sem acento e sem maiúscula, mais recentes primeiro', async () => {
    const { rede, ana, bia, g } = await dupla();
    await ana.publicar(g, 'canal.criar', { id: 'avisos', nome: 'avisos' });
    await ana.enviarMensagem(g, 'geral', 'Reunião amanhã');
    await ana.enviarMensagem(g, 'avisos', `a reuniao com ${marcarMencao(bia.eu)} mudou`);
    await ana.enviarMensagem(g, 'geral', 'outra coisa');
    await rede.ocioso();

    expect(bia.buscarMensagens(g, 'REUNIÃO').map((m) => m.canal)).toEqual(['avisos', 'geral']);
    expect(bia.buscarMensagens(g, '@bia').length).toBe(1); // menção vira @apelido na busca
    expect(bia.buscarMensagens(g, ' ')).toEqual([]);
  });

  it('o dono renomeia, reordena e apaga canais; os outros não', async () => {
    const { rede, ana, bia, g } = await dupla();
    await ana.publicar(g, 'canal.criar', { id: 'b', nome: 'b' });
    await ana.publicar(g, 'canal.criar', { id: 'c', nome: 'c' });
    await ana.moverCanal(g, 'c', -1);
    await ana.renomearCanal(g, 'b', 'bate-papo');
    await rede.ocioso();

    const textos = () => canaisVisiveis(bia.grupo(g).estado, 'texto').map((c) => c.nome);
    expect(textos()).toEqual(['geral', 'c', 'bate-papo']);
    expect(() => bia.renomearCanal(g, 'b', 'x')).toThrow('Só o dono');
    expect(() => bia.moverCanal(g, 'b', -1)).toThrow('Só o dono');

    await ana.apagarCanal(g, 'c');
    await rede.ocioso();
    expect(textos()).toEqual(['geral', 'bate-papo']);
  });

  it('fixar: só admins; aparece para todos', async () => {
    const { rede, ana, bia, g } = await dupla();
    const m = await bia.enviarMensagem(g, 'geral', 'importante');
    await rede.ocioso();
    expect(() => bia.fixarMensagem(g, m.id)).toThrow('Só admins');
    await ana.fixarMensagem(g, m.id);
    await rede.ocioso();
    expect(bia.grupo(g).estado.msgPorId.get(m.id).fixada).toBe(true);
  });

  it('foto de perfil: vai para os grupos e os outros baixam pelo hash', async () => {
    const { rede, ana, bia, g } = await dupla();
    const foto = new Blob([new Uint8Array(500).fill(7)], { type: 'image/webp' });
    await bia.definirFoto(foto);
    await rede.ocioso();

    const meta = ana.grupo(g).estado.membros.get(bia.eu).foto;
    expect(meta).toMatchObject({ mime: 'image/webp', tamanho: 500 });
    const baixada = await ana.obterArquivo(g, { ...meta, nome: 'foto' });
    expect(baixada.size).toBe(500);

    await expect(bia.definirFoto(new Blob(['<svg/>'], { type: 'image/svg+xml' }))).rejects.toThrow('Formato');
    await bia.definirFoto(null);
    await rede.ocioso();
    expect(ana.grupo(g).estado.membros.get(bia.eu).foto).toBeNull();
    expect(bia.grupo(g).estado.membros.get(bia.eu).nome).toBe('Bia'); // o apelido continua
  });
});

describe('App: moderação de voz', () => {
  it('admin silencia na voz (vale para todos, pelo log) e libera; membro comum não pode', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Turma');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);

    await ana.silenciarVoz(g, bia.eu);
    await rede.ocioso();
    expect(bia.silenciadoNaVoz(g, bia.eu)).toBe(true);
    expect(ana.silenciadoNaVoz(g, bia.eu)).toBe(true);
    await expect(bia.silenciarVoz(g, ana.eu)).rejects.toThrow('permissão');

    await ana.silenciarVoz(g, bia.eu, false);
    await rede.ocioso();
    expect(bia.silenciadoNaVoz(g, bia.eu)).toBe(false);
  });

  it('tirar da voz: quem foi tirado sai do canal e é avisado; outro canal ou membro comum não', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Turma');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);
    bia.voz.atual = { grupo: g, canal: 'voz' };
    bia.voz.sair = vi.fn(async () => (bia.voz.atual = null));
    const avisos = [];
    bia.addEventListener('expulsoVoz', (ev) => avisos.push(ev.detail));

    ana.expulsarVoz(g, bia.eu, 'outro');
    expect(bia.voz.sair).not.toHaveBeenCalled();
    expect(() => bia.expulsarVoz(g, ana.eu, 'voz')).toThrow('permissão');

    ana.expulsarVoz(g, bia.eu, 'voz');
    expect(bia.voz.sair).toHaveBeenCalled();
    expect(avisos).toEqual([{ grupo: g, canal: 'voz', por: 'Ana' }]);
  });
});

describe('Nó sempre ligado', () => {
  it('aceito como membro, guarda log e anexos e os entrega quando o autor está offline', async () => {
    const { No } = await import('../src/no/no.js');
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Turma');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);

    const noApp = new App({ perfil: `teste-no-${n++}`, criarSala: rede.fabrica, ehNo: true });
    rede.apps.add(noApp);
    await noApp.iniciar();
    await noApp.criarIdentidade('Nó da turma');
    await noApp.entrarPorConvite(ana.convite(g));
    await rede.ocioso();
    expect(ana.grupo(g).estado.membros.get(noApp.eu)).toMatchObject({ status: 'pendente', no: true, nome: 'Nó da turma' });
    await ana.aceitarMembro(g, noApp.eu);
    await rede.ocioso();
    const no = new No(noApp);

    // Bia fica offline; Ana manda uma mensagem com anexo e também sai.
    bia.grupos.get(g).sala.destruir();
    await ana.enviarMensagem(g, 'geral', 'material', { arquivos: [new File(['conteúdo do pdf'], 'aula.pdf', { type: 'application/pdf' })] });
    await rede.ocioso();
    await no.varrer();
    const anexo = noApp.grupo(g).estado.mensagens.get('geral').at(-1).anexos[0];
    expect(await noApp.arquivoLocal(anexo.hash)).toBeTruthy();
    ana.grupos.get(g).sala.destruir();

    // Bia volta: só o nó está online, e ele entrega a mensagem e o anexo.
    bia.conectar(bia.grupos.get(g));
    await rede.ocioso();
    const m = bia.grupo(g).estado.mensagens.get('geral').at(-1);
    expect(m.texto).toBe('material');
    expect(await (await bia.obterArquivo(g, m.anexos[0])).text()).toBe('conteúdo do pdf');
    // O perfil do nó o identifica como nó (a interface mostra 🖥).
    expect(bia.grupo(g).estado.membros.get(noApp.eu).no).toBe(true);
  });

  it('não guarda anexos acima do limite e espera antes de tentar de novo o que falhou', async () => {
    const { No } = await import('../src/no/no.js');
    let agora = 0;
    const baixados = [];
    const app = new EventTarget();
    const anexo = (hash, tamanho) => ({ hash, tamanho, nome: hash, mime: '' });
    app.grupos = new Map([
      ['g', { id: 'g', meuStatus: 'aceito', estado: { membros: new Map(), mensagens: new Map([['c', [{ anexos: [anexo('a', 10), anexo('b', 5 * 1024 * 1024)] }]]]) } }],
    ]);
    app.arquivoLocal = async () => null;
    let falhar = true;
    app.obterArquivo = async (g, a) => {
      if (falhar) throw new Error('ninguém tem');
      baixados.push(a.hash);
    };
    const no = new No(app, { limiteAnexoMB: 1, agora: () => agora });
    await no.varrer();
    falhar = false;
    await no.varrer();
    expect(baixados).toEqual([]); // ainda esperando
    agora = 61_000;
    await no.varrer();
    expect(baixados).toEqual(['a']); // 'b' passa do limite
  });
});

describe('Senha do aparelho', () => {
  it('guarda a chave só cifrada; ao reabrir pede a senha; sem a senha certa não abre', async () => {
    const rede = new RedeFalsa();
    const perfil = `teste-senha-${n++}`;
    const ana = rede.app(perfil);
    await ana.iniciar();
    await ana.criarIdentidade('Ana');
    const g = await ana.criarGrupo('Turma');
    await ana.definirSenha('segredo123', { iteracoes: 1000 });
    const reg = await ana.db.identidade.get('eu');
    expect(reg.priv).toBeUndefined();
    expect(reg.cofre).toBeTruthy();
    // Backups continuam funcionando com a identidade aberta.
    expect(await ana.exportarIdentidade()).toBeTruthy();
    ana.grupos.get(g).sala.destruir();
    ana.db.close();

    const denovo = rede.app(perfil);
    await denovo.iniciar();
    expect(denovo.temIdentidade).toBe(false);
    expect(denovo.bloqueado).toMatchObject({ nome: 'Ana', pub: ana.eu });
    await expect(denovo.desbloquear('errada')).rejects.toThrow('Senha incorreta');
    await denovo.desbloquear('segredo123');
    expect(denovo.eu).toBe(ana.eu);
    expect(denovo.grupos.has(g)).toBe(true);
    await denovo.enviarMensagem(g, 'geral', 'assinada depois de desbloquear');

    // Tirar a senha volta a guardar a chave em claro.
    await denovo.definirSenha('');
    expect((await denovo.db.identidade.get('eu')).priv).toBeTruthy();
    expect(denovo.comSenha).toBe(false);
  });

  it('senha curta é recusada', async () => {
    const app = await pessoa(new RedeFalsa(), 'Ana');
    await expect(app.definirSenha('123')).rejects.toThrow('pelo menos');
  });
});

describe('Revogar convite', () => {
  it('em grupo aberto (sem aprovação), o link antigo também deixa de valer', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Turma', { aprovacao: false });
    const antigo = ana.convite(g);
    await ana.revogarConvite(g);
    await rede.ocioso();
    const dani = await pessoa(rede, 'Dani');
    await dani.entrarPorConvite(antigo);
    await rede.ocioso();
    expect(dani.grupo(g).estado.pronto).toBe(false); // não recebeu nem a criação do grupo
  });

  it('troca o segredo: membros online e offline passam para o novo; o link antigo não traz mais ninguém', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Turma');
    const bia = await pessoa(rede, 'Bia');
    await entrarAceito(rede, ana, bia, g);
    const caio = await pessoa(rede, 'Caio');
    await entrarAceito(rede, ana, caio, g);
    const antigo = ana.convite(g);

    // Caio está offline quando a Ana revoga; a Bia está online.
    caio.desconectar(caio.grupos.get(g));
    const novo = await ana.revogarConvite(g);
    await rede.ocioso();
    expect(novo).not.toBe(antigo);
    expect(bia.convite(g)).toBe(novo);

    // Quem tem só o link antigo pede para entrar, mas o pedido não chega a ninguém.
    const dani = await pessoa(rede, 'Dani');
    await dani.entrarPorConvite(antigo);
    await rede.ocioso();
    expect(ana.grupo(g).estado.membros.has(dani.eu)).toBe(false);

    // Caio volta com o segredo antigo: a sala antiga (só membros) o atualiza.
    caio.conectar(caio.grupos.get(g));
    await rede.ocioso();
    expect(caio.convite(g)).toBe(novo);
    await caio.enviarMensagem(g, 'geral', 'cheguei');
    await rede.ocioso();
    expect(ana.grupo(g).estado.mensagens.get('geral').at(-1).texto).toBe('cheguei');

    // Com o link novo, entra normalmente (como pedido).
    const edu = await pessoa(rede, 'Edu');
    await edu.entrarPorConvite(novo);
    await rede.ocioso();
    expect(ana.grupo(g).estado.membros.get(edu.eu)?.status).toBe('pendente');
    await expect(bia.revogarConvite(g)).rejects.toThrow('Só admins');
  });
});

describe('Fotografia do estado no App', () => {
  it('grupo grande reabre a partir da fotografia (e aplica o que veio depois)', async () => {
    const rede = new RedeFalsa();
    const perfil = `teste-foto-${n++}`;
    const ana = rede.app(perfil);
    await ana.iniciar();
    await ana.criarIdentidade('Ana');
    const g = await ana.criarGrupo('Turma');
    for (let i = 0; i < 500; i++) await ana.enviarMensagem(g, 'geral', `m${i}`);
    const grupo = ana.grupos.get(g);
    clearTimeout(grupo.timerFoto);
    await ana.db.fotos.put({ g, estado: grupo.estado }); // o que o timer faria
    await ana.enviarMensagem(g, 'geral', 'depois da fotografia');
    ana.desconectar(grupo);
    clearTimeout(grupo.timerFoto);
    ana.db.close();

    const denovo = rede.app(perfil);
    await denovo.iniciar();
    const g2 = denovo.grupos.get(g);
    clearTimeout(g2.timerFoto);
    expect(g2.fotoTotal).toBeGreaterThan(500); // abriu pela fotografia
    const msgs = g2.estado.mensagens.get('geral');
    expect(msgs.length).toBe(501);
    expect(msgs.at(-1).texto).toBe('depois da fotografia');
    expect(g2.estado.total).toBe(g2.entradas.length);
    denovo.desconectar(g2);
  }, 30_000);
});

describe('App: efeitos sonoros', () => {
  const preparado = (texto = 'som') => ({ blob: new Blob([texto], { type: 'audio/ogg' }), mime: 'audio/ogg', duracao: 1200 });

  async function turma() {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Turma', { aprovacao: false });
    const bia = await pessoa(rede, 'Bia');
    await bia.entrarPorConvite(ana.convite(g));
    await rede.ocioso();
    return { rede, ana, bia, g };
  }

  it('qualquer membro cadastra; os outros veem e baixam pelo hash; só quem cadastrou ou admin apaga', async () => {
    const { rede, ana, bia, g } = await turma();
    await bia.adicionarSom(g, preparado('buzina'), { nome: 'Buzina', emoji: '📯' });
    await rede.ocioso();

    const [som] = ana.sonsDe(g).lista;
    expect(som).toMatchObject({ nome: 'Buzina', emoji: '📯', autor: bia.eu, duracao: 1200, meu: false, podeApagar: true }); // Ana é dona
    expect(bia.sonsDe(g).lista[0]).toMatchObject({ meu: true, podeApagar: true });
    expect(await (await ana.obterArquivo(g, som)).text()).toBe('buzina');
    expect(ana.hashesDeAnexos([g]).has(som.hash)).toBe(true); // entra no backup

    await expect(bia.adicionarSom(g, preparado('buzina'), { nome: 'De novo' })).rejects.toThrow('já está no grupo');
    await ana.adicionarSom(g, preparado('sino'), { nome: 'Sino' });
    await rede.ocioso();
    const sino = bia.sonsDe(g).lista.find((s) => s.nome === 'Sino');
    expect(sino.podeApagar).toBe(false);
    expect(() => bia.removerSom(g, sino.hash)).toThrow('admin');

    await ana.removerSom(g, som.hash);
    await rede.ocioso();
    expect(bia.sonsDe(g).lista.map((s) => s.nome)).toEqual(['Sino']);
  });

  it('recusa nome vazio, formato e tamanho inválidos antes de publicar', async () => {
    const { ana, g } = await turma();
    await expect(ana.adicionarSom(g, preparado(), { nome: '  ' })).rejects.toThrow('nome');
    await expect(ana.adicionarSom(g, { ...preparado(), mime: 'video/mp4' }, { nome: 'X' })).rejects.toThrow('Formato');
    await expect(ana.adicionarSom(g, { ...preparado(), duracao: 6000 }, { nome: 'X' })).rejects.toThrow('5 s');
    const grande = { blob: new Blob([new Uint8Array(400 * 1024)]), mime: 'audio/wav', duracao: 1000 };
    await expect(ana.adicionarSom(g, grande, { nome: 'X' })).rejects.toThrow('KB');
    expect(ana.sonsDe(g).lista).toEqual([]);
  });

  it('o dono desliga os sons no grupo: ninguém cadastra nem toca; membro comum não desliga', async () => {
    const { rede, ana, bia, g } = await turma();
    await bia.adicionarSom(g, preparado(), { nome: 'Buzina' });
    await rede.ocioso();
    await expect(bia.definirSonsAtivos(g, false)).rejects.toThrow('dono');

    await ana.definirSonsAtivos(g, false);
    await rede.ocioso();
    expect(bia.sonsDe(g).ativos).toBe(false);
    await expect(bia.adicionarSom(g, preparado('outro'), { nome: 'Outro' })).rejects.toThrow('desligou');
    bia.voz.atual = { grupo: g, canal: 'voz' };
    await expect(bia.tocarSom(bia.sonsDe(g).lista[0].hash)).rejects.toThrow('desligou');
  });

  it('tocar: toca aqui, avisa quem está no canal, e quem foi silenciado por um admin não é ouvido', async () => {
    const { rede, ana, bia, g } = await turma();
    await ana.adicionarSom(g, preparado(), { nome: 'Buzina' });
    await rede.ocioso();
    const { hash } = ana.sonsDe(g).lista[0];
    for (const app of [ana, bia]) {
      app.voz.atual = { grupo: g, canal: 'voz' };
      app.voz.tocarSom = vi.fn(async () => true);
    }

    await ana.tocarSom(hash);
    expect(ana.voz.tocarSom).toHaveBeenCalledWith(expect.objectContaining({ hash }), { autor: ana.eu, local: true });
    expect(bia.voz.tocarSom).toHaveBeenCalledWith(expect.objectContaining({ hash }), expect.objectContaining({ autor: ana.eu, peerId: expect.any(String) }));

    // Bia em outro canal: não ouve.
    bia.voz.tocarSom.mockClear();
    bia.voz.atual = { grupo: g, canal: 'outro' };
    ana.voz.ultimoSom.clear();
    await ana.tocarSom(hash);
    expect(bia.voz.tocarSom).not.toHaveBeenCalled();

    // Ana silencia a Bia: a Bia não consegue tocar e o que chegar dela não toca.
    bia.voz.atual = { grupo: g, canal: 'voz' };
    await ana.silenciarVoz(g, bia.eu);
    await rede.ocioso();
    await expect(bia.tocarSom(hash)).rejects.toThrow('silenciou');
    ana.voz.tocarSom.mockClear();
    ana.aoReceberSom(ana.grupos.get(g), { autor: bia.eu, canal: 'voz', hash });
    expect(ana.voz.tocarSom).not.toHaveBeenCalled();
  });
});

describe('Contatos e conversas diretas', () => {
  /** Bia adiciona o cartão da Ana; Ana aceita. Devolve o id da conversa. */
  async function amigas() {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    await bia.contatos.adicionar(ana.contatos.cartao());
    await rede.ocioso();
    await ana.contatos.aceitar(bia.eu);
    await rede.ocioso();
    return { rede, ana, bia };
  }

  it('pedido: chega para quem tem o cartão, só vira conversa depois de aceitar', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const pedidos = [];
    ana.contatos.addEventListener('pedido', (ev) => pedidos.push(ev.detail));

    await bia.contatos.adicionar(`https://x/#contato=${ana.contatos.cartao()}`);
    await rede.ocioso();
    expect(pedidos).toEqual([{ pub: bia.eu, nome: 'Bia' }]);
    expect(ana.contatos.registro(bia.eu)).toMatchObject({ status: 'recebido', nome: 'Bia' });
    expect(bia.contatos.registro(ana.eu)).toMatchObject({ status: 'enviado' });
    expect(ana.listaGrupos().some((g) => g.dm) || bia.listaGrupos().some((g) => g.dm)).toBe(false);

    await ana.contatos.aceitar(bia.eu);
    await rede.ocioso();
    expect(ana.contatos.registro(bia.eu).status).toBe('aceito');
    expect(bia.contatos.registro(ana.eu)).toMatchObject({ status: 'aceito', nome: 'Ana' });
    const da = ana.listaGrupos().find((g) => g.dm === bia.eu);
    const db = bia.listaGrupos().find((g) => g.dm === ana.eu);
    expect(da.id).toBe(db.id);
    expect(da.nome).toBe('Bia');
    expect(db.nome).toBe('Ana');
    // Quem cria é a menor chave; o outro vira admin (aceito). Texto e voz.
    expect(da.estado.dono).toBe(ana.eu < bia.eu ? ana.eu : bia.eu);
    expect(da.meuStatus).toBe('aceito');
    expect(db.meuStatus).toBe('aceito');
    expect(canaisVisiveis(db.estado, 'texto').map((c) => c.id)).toEqual(['conversa']);
    expect(canaisVisiveis(db.estado, 'voz').map((c) => c.id)).toEqual(['chamada']);
    expect(ana.convite(da.id)).toBeNull();
  });

  it('mensagens da conversa contam como menção e notificam', async () => {
    const { rede, ana, bia } = await amigas();
    const dm = ana.listaGrupos().find((g) => g.dm === bia.eu).id;
    const avisos = [];
    ana.addEventListener('mensagem', (ev) => avisos.push(ev.detail));
    await bia.enviarMensagem(dm, 'conversa', 'oi, Ana');
    await rede.ocioso();
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ grupo: dm, mencao: true });
    expect(ana.naoLidas(dm)).toMatchObject({ total: 1, mencoes: 1 });
  });

  it('pedidos cruzados viram contato sem precisar aceitar, com uma conversa só', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    await ana.contatos.adicionar(bia.contatos.cartao());
    await bia.contatos.adicionar(ana.contatos.cartao());
    await rede.ocioso();
    expect(ana.contatos.registro(bia.eu).status).toBe('aceito');
    expect(bia.contatos.registro(ana.eu).status).toBe('aceito');
    const ids = [...ana.listaGrupos(), ...bia.listaGrupos()].filter((g) => g.dm).map((g) => g.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(1);
  });

  it('recusado: os pedidos seguintes são ignorados', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    await bia.contatos.adicionar(ana.contatos.cartao());
    await rede.ocioso();
    await ana.contatos.recusar(bia.eu);
    await rede.ocioso();
    expect(ana.contatos.lista()).toEqual([]);
    expect(ana.contatos.conectado(bia.eu)).toBe(false);
    bia.contatos.discarAgora(ana.eu);
    await rede.ocioso();
    expect(ana.contatos.registro(bia.eu).status).toBe('recusado');
    expect(ana.listaGrupos().some((g) => g.dm)).toBe(false);
  });

  it('cartão novo: o antigo deixa de achar, os contatos recebem o novo', async () => {
    const { rede, ana, bia } = await amigas();
    const antigo = ana.contatos.cartao();
    const novo = await ana.contatos.novoCartao();
    await rede.ocioso();
    expect(novo).not.toBe(antigo);
    expect(bia.contatos.registro(ana.eu).segredo).toBe(novo.split('.')[1]);

    const cida = await pessoa(rede, 'Cida');
    await cida.contatos.adicionar(antigo);
    await rede.ocioso();
    expect(ana.contatos.registro(cida.eu)).toBeNull();
  });

  it('remover o contato apaga a conversa deste aparelho', async () => {
    const { rede, ana, bia } = await amigas();
    const dm = ana.listaGrupos().find((g) => g.dm === bia.eu).id;
    await ana.contatos.remover(bia.eu);
    await rede.ocioso();
    expect(ana.grupos.has(dm)).toBe(false);
    expect(ana.contatos.lista()).toEqual([]);
  });

  it('remover e adicionar de novo (dos dois lados) volta para a mesma conversa, com o histórico', async () => {
    const { rede, ana, bia } = await amigas();
    const [criadora, outra] = ana.eu < bia.eu ? [ana, bia] : [bia, ana];
    const dm = criadora.listaGrupos().find((g) => g.dm).id;
    await outra.enviarMensagem(dm, 'conversa', 'primeira');
    await rede.ocioso();

    for (const quem of [outra, criadora]) {
      const contato = quem === ana ? bia : ana;
      await quem.contatos.remover(contato.eu);
      await rede.ocioso();
      expect(quem.grupos.has(dm)).toBe(false);
      await quem.contatos.adicionar(contato.contatos.cartao());
      await rede.ocioso();
      expect(quem.contatos.registro(contato.eu)).toMatchObject({ status: 'aceito', dm });
      expect(contato.contatos.registro(quem.eu)).toMatchObject({ status: 'aceito', dm });
      const textos = quem.grupo(dm).estado.mensagens.get('conversa').map((m) => m.texto);
      expect(textos).toEqual(['primeira']);
    }
  });

  it('cartão inválido, o meu próprio, e cartão colado como convite', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    await expect(ana.contatos.adicionar('nada')).rejects.toThrow('inválido');
    await expect(ana.contatos.adicionar(ana.contatos.cartao())).rejects.toThrow('próprio');
    await expect(ana.entrarPorConvite(`#contato=${ana.contatos.cartao()}`)).rejects.toThrow('cartão de contato');
  });

  it('cartão de perfil: nome, foto, grupos em comum e situação do contato', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);

    const p = ana.perfilDe(bia.eu, g);
    expect(p).toMatchObject({ pub: bia.eu, souEu: false, nome: 'Bia', contato: null, dm: null, online: true, podePedir: true, grupoFoto: g });
    expect(p.grupos).toEqual([{ id: g, nome: 'Turma' }]);
    expect(ana.perfilDe(ana.eu)).toMatchObject({ souEu: true, nome: 'Ana', podePedir: false, online: false });
  });

  it('pedido pelo grupo: sem cartão, chega pela sala e vira conversa ao aceitar', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);

    await bia.contatos.pedirPorGrupo(ana.eu);
    await rede.ocioso();
    expect(bia.contatos.registro(ana.eu)).toMatchObject({ status: 'enviado', segredo: null });
    expect(ana.contatos.registro(bia.eu)).toMatchObject({ status: 'recebido', nome: 'Bia' });
    expect(bia.perfilDe(ana.eu, g)).toMatchObject({ contato: 'enviado', podePedir: false });

    await ana.contatos.aceitar(bia.eu);
    await rede.ocioso();
    expect(ana.contatos.registro(bia.eu).status).toBe('aceito');
    expect(bia.contatos.registro(ana.eu)).toMatchObject({ status: 'aceito' });
    const dm = ana.perfilDe(bia.eu).dm;
    expect(dm).toBeTruthy();
    expect(bia.perfilDe(ana.eu).dm).toBe(dm);
  });

  it('pedido pelo grupo: sem a pessoa online em grupo nenhum, avisa', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    await expect(bia.contatos.pedirPorGrupo(ana.eu)).rejects.toThrow('online');
    expect(bia.contatos.registro(ana.eu)).toBeNull();
  });

  it('cancelar um pedido enviado: o registro some', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    await bia.contatos.adicionar(ana.contatos.cartao());
    await rede.ocioso();
    await bia.contatos.cancelar(ana.eu);
    expect(bia.contatos.registro(ana.eu)).toBeNull();
    expect(bia.perfilDe(ana.eu).contato).toBeNull();
  });

  it('prévia do cartão: o perfil chega sem adicionar e a conexão cai ao fechar', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const { pub } = bia.contatos.previa(ana.contatos.cartao());
    await rede.ocioso();
    expect(pub).toBe(ana.eu);
    expect(bia.perfilDe(ana.eu)).toMatchObject({ nome: 'Ana', contato: null });
    expect(bia.contatos.registro(ana.eu)).toBeNull();
    expect(ana.contatos.registro(bia.eu)).toBeNull(); // a Ana não recebe pedido só por eu olhar
    bia.contatos.fecharPrevia(ana.eu);
    await rede.ocioso();
    expect(bia.contatos.conectado(ana.eu)).toBe(false);
  });

  it('fundo e descrição: chegam pelo grupo e pelo cartão, sem ser contato', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const cris = await pessoa(rede, 'Cris');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);

    const gif = new Blob([new Uint8Array(1.2 * 1024 * 1024).fill(7)], { type: 'image/gif' });
    await ana.definirFundo(gif);
    await ana.definirDescricao('  Oi, eu sou a Ana  ');
    await rede.ocioso();
    expect(ana.perfilDe(ana.eu)).toMatchObject({ descricao: 'Oi, eu sou a Ana', fundo: { mime: 'image/gif', tamanho: gif.size } });

    // Pelo grupo (log): a Bia vê sem ser contato.
    const pb = bia.perfilDe(ana.eu, g);
    expect(pb.descricao).toBe('Oi, eu sou a Ana');
    expect(pb.fundo).toEqual(ana.fundo);

    // Pelo cartão (prévia): a Cris não tem grupo em comum; o fundo vem pela conexão, conferido pelo hash.
    cris.contatos.previa(ana.contatos.cartao());
    await rede.ocioso();
    const pc = cris.perfilDe(ana.eu);
    expect(pc).toMatchObject({ descricao: 'Oi, eu sou a Ana', fundo: ana.fundo, contato: null });
    const blob = await cris.contatos.baixarFoto(ana.eu, pc.fundo);
    expect(blob.size).toBe(gif.size);
    expect(blob.type).toBe('image/gif');
    // Só a foto e o fundo atuais: outro hash não é servido.
    expect(await cris.contatos.baixarFoto(ana.eu, { ...pc.fundo, hash: 'A'.repeat(43) }, 50)).toBeNull();

    // Tirar: some para todos.
    await ana.definirFundo(null);
    await ana.definirDescricao('');
    await rede.ocioso();
    expect(bia.perfilDe(ana.eu, g)).toMatchObject({ fundo: null, descricao: null });
    expect(cris.perfilDe(ana.eu)).toMatchObject({ fundo: null, descricao: null });
  });

  it('fundo: até 1,5 MB e só imagem (sem SVG); descrição até 300 caracteres', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    await expect(ana.definirFundo(new Blob([new Uint8Array(1.5 * 1024 * 1024 + 1)], { type: 'image/gif' }))).rejects.toThrow('1,5 MB');
    await expect(ana.definirFundo(new Blob(['<svg/>'], { type: 'image/svg+xml' }))).rejects.toThrow('imagem');
    await expect(ana.definirFundo(new Blob(['x'], { type: 'video/mp4' }))).rejects.toThrow('imagem');
    await expect(ana.definirDescricao('x'.repeat(301))).rejects.toThrow('300');
    await ana.definirFundo(new Blob([new Uint8Array(1.5 * 1024 * 1024)], { type: 'image/gif' }));
    expect(ana.fundo.tamanho).toBe(1.5 * 1024 * 1024);
  });

  /** Ana "perde o aparelho": as conexões dela somem (a Bia continua online). */
  function desligar(app) {
    app.contatos.destruir();
    for (const g of app.grupos.values()) app.desconectar(g);
  }

  it('código da identidade: contatos, cartão e conversa voltam; o histórico chega pela contato', async () => {
    const { rede, ana, bia } = await amigas();
    const dm = ana.listaGrupos().find((g) => g.dm === bia.eu).id;
    await bia.enviarMensagem(dm, 'conversa', 'antes do backup');
    await rede.ocioso();
    const cartao = ana.contatos.cartao();
    const codigo = await ana.exportarIdentidade();
    desligar(ana);

    const perfil = `teste-novo-${n++}`;
    const novo = rede.app(perfil);
    await novo.iniciar();
    expect(await novo.restaurarIdentidade(codigo)).toEqual({ grupos: 0, conversas: 1, contatos: 1 });
    const recarregado = rede.app(perfil);
    await recarregado.iniciar();
    await rede.ocioso();

    // Mesmo cartão: a Bia (que só tem o antigo) continua achando a Ana.
    expect(recarregado.contatos.cartao()).toBe(cartao);
    expect(recarregado.contatos.registro(bia.eu)).toMatchObject({ status: 'aceito', nome: 'Bia', dm });
    bia.contatos.discarAgora(ana.eu);
    recarregado.contatos.discarAgora(bia.eu);
    await rede.ocioso();
    const g = recarregado.grupo(dm);
    expect(g.nome).toBe('Bia');
    expect(g.precisaSync).toBe(false);
    expect(g.estado.mensagens.get('conversa').map((m) => m.texto)).toEqual(['antes do backup']);
    await recarregado.enviarMensagem(dm, 'conversa', 'voltei');
    await rede.ocioso();
    expect(bia.grupo(dm).estado.mensagens.get('conversa').map((m) => m.texto)).toEqual(['antes do backup', 'voltei']);
  });

  it('arquivo completo: a conversa volta com o histórico mesmo com o contato offline', async () => {
    const { rede, ana, bia } = await amigas();
    const dm = ana.listaGrupos().find((g) => g.dm === bia.eu).id;
    await bia.enviarMensagem(dm, 'conversa', 'guardada');
    await rede.ocioso();
    const { grupos, contatos } = await ana.resumoParaBackup();
    expect(grupos).toEqual([expect.objectContaining({ id: dm, dm: bia.eu, nome: 'Conversa com Bia' })]);
    expect(contatos).toBe(1);
    const arquivo = await ana.exportarBackupCompleto({ anexos: 'nenhum' });
    desligar(ana);
    desligar(bia); // ninguém online

    const perfil = `teste-completo-${n++}`;
    const novo = rede.app(perfil);
    await novo.iniciar();
    const info = await novo.lerBackupCompleto(arquivo);
    expect(info.grupos).toEqual([expect.objectContaining({ id: dm, dm: bia.eu, nome: 'Conversa com Bia' })]);
    expect(info.contatos).toEqual({ n: 1, de: ana.eu });
    const r = await novo.importarBackupCompleto(info.lido, { identidade: true });
    expect(r).toMatchObject({ grupos: 0, conversas: 1, contatos: 1, ignoradas: 0, recarregar: true });

    const recarregado = rede.app(perfil);
    await recarregado.iniciar();
    expect(recarregado.contatos.registro(bia.eu)).toMatchObject({ status: 'aceito', dm });
    expect(recarregado.grupo(dm).nome).toBe('Bia');
    expect(recarregado.grupo(dm).estado.mensagens.get('conversa').map((m) => m.texto)).toEqual(['guardada']);
  });

  /** Ana com foto, fundo e descrição, num grupo com a Bia (que já baixou as imagens). */
  async function anaComPerfil() {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);
    await ana.definirFoto(new Blob([new Uint8Array(2000).fill(1)], { type: 'image/webp' }));
    await ana.definirFundo(new Blob([new Uint8Array(4000).fill(2)], { type: 'image/gif' }));
    await ana.definirDescricao('Sobre a Ana');
    await rede.ocioso();
    await bia.obterArquivo(g, { ...ana.foto, nome: 'f' });
    await bia.obterArquivo(g, { ...ana.fundo, nome: 'f' });
    return { rede, ana, bia, g };
  }

  it('código da identidade: descrição volta; foto e fundo são buscados nos grupos e ficam como meus', async () => {
    const { rede, ana, g } = await anaComPerfil();
    const { foto, fundo } = ana;
    const codigo = await ana.exportarIdentidade();
    desligar(ana); // só a Bia tem as imagens

    const perfil = `teste-perfil-${n++}`;
    const novo = rede.app(perfil);
    await novo.iniciar();
    await novo.restaurarIdentidade(codigo);
    const recarregado = rede.app(perfil);
    await recarregado.iniciar();
    await rede.ocioso();

    expect(recarregado.grupo(g).precisaSync).toBe(false);
    expect(recarregado).toMatchObject({ foto, fundo, descricao: 'Sobre a Ana' });
    expect(await recarregado.arquivoLocal(foto.hash)).toMatchObject({ origem: 'enviado' });
    expect(await recarregado.arquivoLocal(fundo.hash)).toMatchObject({ origem: 'enviado', mime: 'image/gif' });
    expect(recarregado.imagensDoPerfil).toBe(false);
  });

  it('arquivo completo: foto, fundo e descrição vão junto, mesmo sem anexos', async () => {
    const { rede, ana, bia } = await anaComPerfil();
    const { foto, fundo } = ana;
    const arquivo = await ana.exportarBackupCompleto({ anexos: 'nenhum' });
    desligar(ana);
    desligar(bia); // ninguém online: as imagens só podem vir do arquivo

    const perfil = `teste-perfil-arq-${n++}`;
    const novo = rede.app(perfil);
    await novo.iniciar();
    const r = await novo.importarBackupCompleto((await novo.lerBackupCompleto(arquivo)).lido, { identidade: true, anexos: false });
    expect(r.recarregar).toBe(true);
    const recarregado = rede.app(perfil);
    await recarregado.iniciar();
    expect(recarregado).toMatchObject({ foto, fundo, descricao: 'Sobre a Ana' });
    expect(await recarregado.arquivoLocal(foto.hash)).toMatchObject({ origem: 'enviado' });
    expect(await recarregado.arquivoLocal(fundo.hash)).toMatchObject({ origem: 'enviado' });
  });

  it('arquivo de outra identidade: contatos e conversas diretas ficam de fora; grupos entram', async () => {
    const { ana, bia } = await amigas();
    const g = await ana.criarGrupo('Turma');
    const arquivo = await ana.exportarBackupCompleto({ identidade: false, anexos: 'nenhum' });

    const rede2 = new RedeFalsa();
    const cida = await pessoa(rede2, 'Cida');
    const info = await cida.lerBackupCompleto(arquivo);
    const r = await cida.importarBackupCompleto(info.lido, {});
    expect(r).toMatchObject({ grupos: 1, conversas: 0, contatos: 0, ignoradas: 1 });
    expect(cida.grupos.has(g)).toBe(true);
    expect(cida.contatos.lista()).toEqual([]);
    expect(cida.listaGrupos().some((x) => x.dm === bia.eu)).toBe(false);
  });

  it('mesma identidade: importar junta os contatos que faltam e não mexe nos que existem', async () => {
    const { rede, ana, bia } = await amigas();
    const cida = await pessoa(rede, 'Cida');
    await cida.contatos.adicionar(ana.contatos.cartao());
    await rede.ocioso(); // pedido recebido pela Ana
    const arquivo = await ana.exportarBackupCompleto({ identidade: false, anexos: 'nenhum' });
    await ana.contatos.remover(bia.eu); // depois do backup
    await rede.ocioso();
    await ana.db.contatos.delete(cida.eu); // como se nunca tivesse chegado
    ana.contatos.registros.delete(cida.eu);

    const info = await ana.lerBackupCompleto(arquivo);
    const r = await ana.importarBackupCompleto(info.lido, { grupos: [] });
    expect(r.contatos).toBe(1); // só a Cida: a Bia (recusada depois do backup) continua como está
    expect(ana.contatos.registro(cida.eu)).toMatchObject({ status: 'recebido' });
    expect(ana.contatos.registro(bia.eu)).toMatchObject({ status: 'recusado' });
  });
});

describe('correções: perfil, cargos, conflitos e persistência', () => {
  const desligar = (app) => {
    app.contatos?.destruir();
    for (const g of app.grupos.values()) app.desconectar(g);
  };

  it('nome trocado enquanto o grupo sincroniza (backup restaurado) chega ao grupo quando a sincronização termina', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);
    const codigo = await ana.exportarIdentidade();
    desligar(ana);

    const perfil = `teste-renomear-${n++}`;
    const novo = rede.app(perfil);
    await novo.iniciar();
    await novo.restaurarIdentidade(codigo);
    bia.desconectar(bia.grupos.get(g)); // ninguém online: o grupo fica esperando sincronizar
    const recarregado = rede.app(perfil);
    await recarregado.iniciar();
    expect(recarregado.grupo(g).precisaSync).toBe(true);
    await recarregado.definirNome('Ana Nova'); // publicarPerfil pula o grupo (ainda sincronizando)

    bia.conectar(bia.grupos.get(g));
    await rede.ocioso();
    expect(recarregado.grupo(g).precisaSync).toBe(false);
    expect(bia.grupo(g).estado.membros.get(ana.eu).nome).toBe('Ana Nova');
  });

  it('rebaixar um admin leva ateSeq (a última entrada dele que o dono viu)', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);
    expect((await ana.definirCargo(g, bia.eu, 'admin')).dados).toEqual({ chave: bia.eu, cargo: 'admin' });
    await bia.enviarMensagem(g, 'geral', 'oi');
    await rede.ocioso();
    const ultimo = ana.ultimoSeqConhecido(ana.grupos.get(g), bia.eu);
    expect(ultimo).toBeGreaterThan(0);
    expect((await ana.definirCargo(g, bia.eu, 'membro')).dados).toEqual({ chave: bia.eu, cargo: 'membro', ateSeq: ultimo });
  });

  it('entradas conflitantes (mesmo autor e seq): os dois lados ficam com a de menor id', async () => {
    const { criarEntrada } = await import('../src/core/entrada.js');
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);
    const original = await ana.enviarMensagem(g, 'geral', 'original');
    await rede.ocioso();

    // A Ana assina outra entrada com o mesmo seq; escolhe uma de id menor, para a Bia ter de trocar.
    let outra = null;
    for (let i = 0; !outra || outra.id > original.id; i++) {
      outra = await criarEntrada(ana.chaves, { grupo: g, seq: original.seq, hlc: original.hlc, tipo: 'msg.criar', dados: { canal: 'geral', texto: `outra ${i}` } });
    }
    await bia.receber(g, [outra]);
    await rede.ocioso(); // a Bia difunde a vencedora; a Ana troca a dela

    const textos = (app) => app.grupo(g).estado.mensagens.get('geral').map((m) => m.texto);
    expect(textos(bia)).toEqual([outra.dados.texto]);
    expect(textos(ana)).toEqual([outra.dados.texto]);
    for (const app of [ana, bia]) {
      expect(app.grupos.get(g).entradas.filter((e) => e.autor === ana.eu && e.seq === original.seq)).toEqual([outra]);
    }

    // A perdedora chegando de novo não muda nada.
    await bia.receber(g, [original]);
    await rede.ocioso();
    expect(textos(bia)).toEqual([outra.dados.texto]);
  });

  it('ao abrir a identidade, pede a proteção dos dados só se ainda não estiverem protegidos', async () => {
    const rede = new RedeFalsa();
    const perfil = `teste-persist-${n++}`;
    const ana = rede.app(perfil);
    await ana.iniciar();
    await ana.definirNome('Ana');

    let protegido = false;
    const persist = vi.fn(async () => (protegido = true));
    vi.stubGlobal('navigator', { userAgent: 'teste', storage: { persisted: async () => protegido, persist } });
    try {
      await rede.app(perfil).iniciar();
      await rede.ocioso();
      expect(persist).toHaveBeenCalledTimes(1);
      await rede.app(perfil).iniciar();
      await rede.ocioso();
      expect(persist).toHaveBeenCalledTimes(1); // já protegido: não pede de novo
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('sincronização: índice em cache e reconstruções juntadas', () => {
  /** Ana manda 30 mensagens com a Bia desconectada; devolve as entradas, para entregar à Bia à mão. */
  async function bia30() {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);
    bia.desconectar(bia.grupos.get(g));
    const msgs = [];
    for (let i = 0; i < 30; i++) msgs.push(await ana.enviarMensagem(g, 'geral', `m${String(i).padStart(2, '0')}`));
    const notificadas = [];
    bia.addEventListener('mensagem', (ev) => notificadas.push(ev.detail.m.texto));
    const gb = bia.grupos.get(g);
    gb.reconstruidoEm = Date.now(); // como no meio de uma sincronização: acabou de reconstruir
    return { rede, ana, bia, g, gb, msgs, notificadas, textos: msgs.map((m) => m.dados.texto) };
  }
  /** 10 lotes, do mais novo para o mais antigo: a partir do 2º, cada um vem antes do anterior (fora de ordem). */
  async function entregarAoContrario(bia, g, msgs) {
    for (let i = 27; i >= 0; i -= 3) await bia.receber(g, msgs.slice(i, i + 3));
  }

  it('lotes fora de ordem viram uma reconstrução só; as notificações saem depois', async () => {
    const { rede, bia, g, gb, msgs, notificadas, textos } = await bia30();
    const depois = vi.spyOn(bia, 'recalcularDepois');
    await entregarAoContrario(bia, g, msgs);
    expect(depois).toHaveBeenCalledTimes(1); // o 1º lote, em ordem, aplicado na hora
    expect(gb.reconstrucao).toBeTruthy();
    expect(notificadas).toHaveLength(3);

    await rede.ocioso();
    expect(depois).toHaveBeenCalledTimes(2);
    expect(gb.reconstrucao).toBeNull();
    expect(bia.grupo(g).estado.mensagens.get('geral').map((m) => m.texto)).toEqual(textos);
    expect(notificadas.sort()).toEqual(textos);
  });

  it('publicar durante a espera reconstrói na hora (o estado nunca fica para trás para quem age)', async () => {
    const { bia, g, gb, msgs, notificadas, textos } = await bia30();
    await entregarAoContrario(bia, g, msgs);
    expect(gb.reconstrucao).toBeTruthy();
    await bia.enviarMensagem(g, 'geral', 'resposta');
    expect(gb.reconstrucao).toBeNull();
    expect(bia.grupo(g).estado.mensagens.get('geral').map((m) => m.texto)).toEqual([...textos, 'resposta']);
    expect(notificadas.sort()).toEqual(textos);
  });

  it('índice do grupo em cache: só é recalculado quando o log muda', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Turma');
    const ga = ana.grupos.get(g);
    const i1 = ana.indiceDoGrupo(ga);
    expect(ana.indiceDoGrupo(ga)).toBe(i1);
    await ana.enviarMensagem(g, 'geral', 'x');
    const i2 = ana.indiceDoGrupo(ga);
    expect(i2).not.toBe(i1);
    expect(i2.resumo[ana.eu]).toBe(i1.resumo[ana.eu] + 1);
    expect(i2).toEqual(indice(ga.entradas));
  });
});

describe('perfil assinado entre grupos e contatos', () => {
  const nomeEm = (app, g, pub) => app.grupo(g).estado.membros.get(pub)?.nome;

  it('ao entrar e ao mudar, o perfil assinado chega aos membros; o log continua sendo publicado', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);
    expect(bia.perfis.doc(ana.eu)).toMatchObject({ nome: 'Ana' });
    expect(ana.perfis.doc(bia.eu)).toMatchObject({ nome: 'Bia' });

    await ana.definirNome('Ana Nova');
    await rede.ocioso();
    expect(bia.perfis.doc(ana.eu).nome).toBe('Ana Nova');
    expect(nomeEm(bia, g, ana.eu)).toBe('Ana Nova');
    const doLog = bia.grupos.get(g).entradas.filter((e) => e.autor === ana.eu && e.tipo === 'perfil.definir').at(-1);
    expect(doLog.dados.nome).toBe('Ana Nova');
  });

  it('um perfil mais novo que o log passa por cima dele; um perfil.definir mais novo volta a valer', async () => {
    const { criarPerfil } = await import('../src/core/perfil.js');
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);

    const doc = await criarPerfil(ana.chaves, Date.now() + 1000, { nome: 'Só no perfil' });
    await bia.receberPerfis([doc], () => true);
    const m = bia.grupo(g).estado.membros.get(ana.eu);
    expect(m.nome).toBe('Só no perfil');
    expect(m.log.nome).toBe('Ana');

    await new Promise((r) => setTimeout(r, 1100));
    await ana.publicar(g, 'perfil.definir', { nome: 'Do log' }); // log mais novo que o perfil
    await rede.ocioso();
    expect(nomeEm(bia, g, ana.eu)).toBe('Do log');
    expect(bia.grupo(g).estado.membros.get(ana.eu).log).toBeNull();
  });

  it('repassa o perfil por outro grupo em que a pessoa está, mas não a quem não tem grupo com ela', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const caio = await pessoa(rede, 'Caio');
    const davi = await pessoa(rede, 'Davi');
    const g1 = await ana.criarGrupo('Um'); // Ana e Bia
    await entrarAceito(rede, ana, bia, g1);
    const g2 = await bia.criarGrupo('Dois'); // Bia, Caio e Ana
    await entrarAceito(rede, bia, caio, g2);
    await entrarAceito(rede, bia, ana, g2);
    const g3 = await bia.criarGrupo('Três'); // Bia e Davi (sem a Ana)
    await entrarAceito(rede, bia, davi, g3);

    ana.desconectar(ana.grupos.get(g2)); // o Caio só fica sabendo da Ana pela Bia
    await ana.definirNome('Ana Nova');
    await rede.ocioso();
    expect(caio.perfis.doc(ana.eu).nome).toBe('Ana Nova');
    expect(nomeEm(caio, g2, ana.eu)).toBe('Ana Nova'); // o perfil.definir no grupo Dois ainda não chegou
    expect(davi.perfis.doc(ana.eu)).toBeNull();
  });

  it('contatos: o perfil assinado vai pela conexão de contato, e o próprio só', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    await bia.contatos.adicionar(ana.contatos.cartao());
    await rede.ocioso();
    await ana.contatos.aceitar(bia.eu);
    await rede.ocioso();
    expect(bia.perfis.doc(ana.eu)).toMatchObject({ nome: 'Ana' });

    await ana.definirDescricao('Oi, sou a Ana');
    await rede.ocioso();
    expect(bia.perfilDe(ana.eu)).toMatchObject({ nome: 'Ana', descricao: 'Oi, sou a Ana' });

    // Um perfil de terceiro pela conexão de contato não é aceito.
    const { criarPerfil } = await import('../src/core/perfil.js');
    const cida = await pessoa(rede, 'Cida');
    const deCida = await criarPerfil(cida.chaves, Date.now(), { nome: 'Cida' });
    await bia.contatos.aoReceber(ana.eu, { t: 'c-perfil-doc', doc: deCida });
    expect(bia.perfis.doc(cida.eu)).toBeNull();
  });

  it('o mesmo usuário em outro aparelho: o perfil mais novo é adotado aqui', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const bia = await pessoa(rede, 'Bia');
    const g = await ana.criarGrupo('Turma');
    await entrarAceito(rede, ana, bia, g);
    const codigo = await ana.exportarIdentidade();

    const perfil = `teste-outro-aparelho-${n++}`;
    const novo = rede.app(perfil);
    await novo.iniciar();
    await novo.restaurarIdentidade(codigo);
    const outro = rede.app(perfil);
    await outro.iniciar();
    await rede.ocioso();
    expect(outro.grupo(g).precisaSync).toBe(false);

    await outro.definirNome('Ana do celular');
    await rede.ocioso();
    expect(ana.nome).toBe('Ana do celular');
    expect((await ana.db.identidade.get('eu')).nome).toBe('Ana do celular');
  });
});
