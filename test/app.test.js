// Testa o App completo (banco + log + estado + protocolo de sync) com uma rede falsa em memória,
// no lugar do peerlink/WebRTC.

import { describe, it, expect } from 'vitest';
import { App } from '../src/app/app.js';
import { resumo, faltantes } from '../src/core/sync.js';

class RedeFalsa {
  constructor() {
    this.salas = new Set();
    this.pendentes = new Set();
  }
  rastrear(p) {
    this.pendentes.add(p);
    p.finally(() => this.pendentes.delete(p));
  }
  async ocioso() {
    while (this.pendentes.size) await Promise.all([...this.pendentes]);
    await new Promise((r) => setTimeout(r, 0)); // microtasks (ex.: publicação automática do apelido)
    if (this.pendentes.size) return this.ocioso();
  }
  fabrica = (o) => new SalaFalsa(this, o);
}

class SalaFalsa extends EventTarget {
  constructor(rede, o) {
    super();
    this.rede = rede;
    Object.assign(this, o);
  }
  vizinhos() {
    return [...this.rede.salas].filter((s) => s !== this && s.grupo === this.grupo && s.secret === this.secret);
  }
  async enviarFaltantesPara(outra) {
    const lista = faltantes(await this.obterEntradas(), resumo(await outra.obterEntradas()));
    if (lista.length) await outra.receber(lista);
  }
  async iniciar() {
    this.rede.salas.add(this);
    for (const v of this.vizinhos()) {
      this.rede.rastrear(this.enviarFaltantesPara(v));
      this.rede.rastrear(v.enviarFaltantesPara(this));
    }
  }
  difundir(lista) {
    for (const v of this.vizinhos()) this.rede.rastrear(v.receber(lista));
  }
  async baixarArquivo(hash) {
    for (const v of this.vizinhos()) {
      const arq = await v.obterArquivo(hash);
      if (arq) return this.rede.adulterar ? new Blob(['adulterado']) : arq.blob;
    }
    throw new Error('Nenhum peer online tem este arquivo');
  }
  participantesVoz() {
    return [];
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
  const app = new App({ perfil: `teste-${nome}-${n++}`, criarSala: rede.fabrica });
  await app.iniciar();
  await app.definirNome(nome);
  return app;
}

describe('App com rede falsa', () => {
  it('quem entra depois recria o grupo inteiro a partir do log', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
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
    await bia.entrarPorConvite(ana.convite(g));
    await rede.ocioso();

    await bia.publicar(g, 'canal.criar', { id: 'pirata', nome: 'pirata' });
    await rede.ocioso();
    for (const app of [ana, bia]) expect(app.grupo(g).estado.canais.has('pirata')).toBe(false);
  });

  it('anexo: o log leva só metadados e o conteúdo é baixado e conferido pelo hash', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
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
    await bia.entrarPorConvite(ana.convite(g));
    await rede.ocioso();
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
    const enorme = { name: 'grande.bin', size: 200 * 1024 * 1024, type: '' };
    await expect(ana.enviarComAnexos(g, 'geral', '', [enorme])).rejects.toThrow('limite');
  });

  it('responder e reagir sincronizam entre peers', async () => {
    const rede = new RedeFalsa();
    const ana = await pessoa(rede, 'Ana');
    const g = await ana.criarGrupo('Amigos');
    const bia = await pessoa(rede, 'Bia');
    await bia.entrarPorConvite(ana.convite(g));
    await rede.ocioso();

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

  it('persiste: reabrir o app recupera o grupo do IndexedDB', async () => {
    const rede = new RedeFalsa();
    const perfil = `teste-persist-${n++}`;
    const a1 = new App({ perfil, criarSala: rede.fabrica });
    await a1.iniciar();
    await a1.definirNome('Ana');
    const g = await a1.criarGrupo('Amigos');
    await a1.publicar(g, 'msg.criar', { canal: 'geral', texto: 'salvo' });
    await rede.ocioso();
    a1.grupos.get(g).sala.destruir();

    const a2 = new App({ perfil, criarSala: rede.fabrica });
    await a2.iniciar();
    expect(a2.eu).toBe(a1.eu);
    expect(a2.nome).toBe('Ana');
    expect(a2.grupo(g).estado.mensagens.get('geral')[0].texto).toBe('salvo');
  });
});
