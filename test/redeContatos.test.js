// net/contatos.js com um peerlink falso em memória (listen/dial por segredo, sem WebRTC).

import { describe, it, expect, vi } from 'vitest';
import { RedeContatos } from '../src/net/contatos.js';
import { Sala } from '../src/net/sala.js';
import { criarEntrada } from '../src/core/entrada.js';
import { gerarChaves, carregarChaves, assinar } from '../src/core/identidade.js';
import { b64url } from '../src/core/bytes.js';

class Central {
  escutando = new Map(); // segredo -> PeerlinkFalso
}

let ids = 0;
class PeerlinkFalso {
  constructor(central) {
    this.central = central;
    this.ouvintes = new Map();
    this.peers = new Map();
    this.enviados = [];
  }
  on(ev, fn) {
    (this.ouvintes.get(ev) ?? this.ouvintes.set(ev, []).get(ev)).push(fn);
  }
  emit(ev, ...args) {
    for (const fn of this.ouvintes.get(ev) ?? []) fn(...args);
  }
  async listen({ secret }) {
    for (const [s, pl] of this.central.escutando) if (pl === this) this.central.escutando.delete(s);
    this.central.escutando.set(secret, this);
  }
  novoPeer(source) {
    const peer = { id: `p${++ids}`, source, getFingerprints: () => ({ local: '', remote: '' }) };
    peer.close = () => {
      for (const p of [peer, peer.par]) {
        if (!p.pl.peers.delete(p.id)) continue;
        p.pl.emit('peerclose', p);
      }
    };
    peer.pl = this;
    this.peers.set(peer.id, peer);
    return peer;
  }
  async dial({ secret }) {
    const alvo = this.central.escutando.get(secret);
    if (!alvo) throw Object.assign(new Error('timeout'), { code: 'TIMEOUT' });
    const meu = this.novoPeer('dial');
    const dele = alvo.novoPeer('listen');
    meu.par = dele;
    dele.par = meu;
    alvo.emit('peerconnect', dele);
    this.emit('peerconnect', meu);
    return meu;
  }
  async send(peer, data) {
    this.enviados.push({ para: peer.id, data });
    const copia = structuredClone(data);
    await null;
    if (peer.par && peer.par.pl.peers.has(peer.par.id)) peer.par.pl.emit('msg', peer.par, { data: copia });
    return [];
  }
  destroy() {
    for (const p of [...this.peers.values()]) p.close();
  }
}

async function pessoa(central, { segredo = `seg-${++ids}`, chave } = {}) {
  const k = chave ?? (await carregarChaves(await gerarChaves()));
  const rede = new RedeContatos({
    eu: k.pub,
    segredo,
    assinar: async (bytes) => b64url(await assinar(k.privateKey, bytes)),
    criarPeerlink: () => new PeerlinkFalso(central),
  });
  await rede.iniciar();
  return { rede, pub: k.pub, segredo, chave: k };
}

const esperar = () => new Promise((r) => setTimeout(r, 20));

describe('RedeContatos', () => {
  it('discar: os dois lados provam a chave e se identificam', async () => {
    const central = new Central();
    const ana = await pessoa(central);
    const bia = await pessoa(central);
    const vistos = [];
    ana.rede.addEventListener('identificado', (ev) => vistos.push(['ana viu', ev.detail]));
    bia.rede.addEventListener('identificado', (ev) => vistos.push(['bia viu', ev.detail]));

    expect(await bia.rede.discar(ana.pub, ana.segredo)).toBe(true);
    await esperar();
    expect(vistos).toContainEqual(['ana viu', { pub: bia.pub, origem: 'listen' }]);
    expect(vistos).toContainEqual(['bia viu', { pub: ana.pub, origem: 'dial' }]);
    expect(ana.rede.conectado(bia.pub)).toBe(true);
    expect(bia.rede.conectado(ana.pub)).toBe(true);
  });

  it('quem atende com outra chave é desconectado', async () => {
    const central = new Central();
    const ana = await pessoa(central);
    const bia = await pessoa(central);
    // Cida escuta no segredo da Ana (ex.: um contato da Ana que copiou o cartão dela).
    const cida = await pessoa(central, { segredo: ana.segredo });
    expect(await bia.rede.discar(ana.pub, ana.segredo)).toBe(false);
    await esperar();
    expect(bia.rede.conectado(cida.pub)).toBe(false);
    expect(bia.rede.pl.peers.size).toBe(0);
  });

  it('prova falsa (assinada com outra chave) derruba a conexão', async () => {
    const central = new Central();
    const ana = await pessoa(central);
    const outra = await carregarChaves(await gerarChaves());
    // Bia declara a chave da Ana como dela, mas assina com outra.
    const falsa = new RedeContatos({
      eu: ana.pub, segredo: 'x', assinar: async (bytes) => b64url(await assinar(outra.privateKey, bytes)),
      criarPeerlink: () => new PeerlinkFalso(central),
    });
    await falsa.iniciar();
    const bia = await pessoa(central);
    falsa.pl.dial({ secret: bia.segredo });
    await esperar();
    expect(bia.rede.conectado(ana.pub)).toBe(false);
  });

  it('protocolo da conversa: espera na fila até liberar e vai para o canal do contato', async () => {
    const central = new Central();
    const ana = await pessoa(central);
    const bia = await pessoa(central);
    const canalAna = ana.rede.canal(bia.pub);
    const recebidas = [];
    const conexoes = [];
    canalAna.on('msg', (peer, msg) => recebidas.push(msg.data));
    canalAna.on('peerconnect', (peer) => conexoes.push(peer.id));
    await canalAna.start();

    await bia.rede.discar(ana.pub, ana.segredo);
    await esperar();
    // Bia já liberou a Ana e a Sala dela mandou o desafio; a Ana ainda não aceitou.
    bia.rede.liberar(ana.pub);
    const canalBia = bia.rede.canal(ana.pub);
    await canalBia.start();
    const [peerBia] = canalBia.peers.values();
    await canalBia.send(peerBia, { t: 'desafio', n: 'abc' });
    await esperar();
    expect(recebidas).toEqual([]);
    expect(conexoes).toEqual([]);

    ana.rede.liberar(bia.pub);
    expect(conexoes).toHaveLength(1);
    expect(recebidas).toEqual([{ t: 'desafio', n: 'abc' }]);

    // Controle ('c-*') não vai para o canal.
    const controle = vi.fn();
    ana.rede.addEventListener('mensagem', (ev) => controle(ev.detail));
    bia.rede.mandar(ana.pub, { t: 'c-ola', nome: 'Bia' });
    await esperar();
    expect(controle).toHaveBeenCalledWith({ pub: bia.pub, d: { t: 'c-ola', nome: 'Bia' } });
    expect(recebidas).toHaveLength(1);
  });

  it('canal: start() entrega conexões existentes; fechar avisa o canal e a rede', async () => {
    const central = new Central();
    const ana = await pessoa(central);
    const bia = await pessoa(central);
    ana.rede.liberar(bia.pub);
    await bia.rede.discar(ana.pub, ana.segredo);
    await esperar();

    const canal = ana.rede.canal(bia.pub);
    const eventos = [];
    canal.on('peerconnect', () => eventos.push('connect'));
    canal.on('peerclose', () => eventos.push('close'));
    await canal.start();
    expect(eventos).toEqual(['connect']);

    const fechados = [];
    ana.rede.addEventListener('fechado', (ev) => fechados.push(ev.detail));
    ana.rede.esquecer(bia.pub);
    expect(eventos).toEqual(['connect', 'close']);
    expect(fechados).toContainEqual({ pub: bia.pub, conectado: false });
    expect(ana.rede.conectado(bia.pub)).toBe(false);
  });

  it('arquivo de quem não foi liberado é recusado', async () => {
    const central = new Central();
    const ana = await pessoa(central);
    const bia = await pessoa(central);
    await bia.rede.discar(ana.pub, ana.segredo);
    await esperar();
    const [peer] = ana.rede.pl.peers.values();
    const oferta = { reject: vi.fn() };
    ana.rede.pl.emit('file', peer, oferta);
    expect(oferta.reject).toHaveBeenCalled();
  });

  it('cartão novo: quem só tem o segredo antigo não acha mais', async () => {
    const central = new Central();
    const ana = await pessoa(central);
    const bia = await pessoa(central);
    await ana.rede.definirSegredo('novo-segredo');
    expect(await bia.rede.discar(ana.pub, ana.segredo)).toBe(false);
    expect(await bia.rede.discar(ana.pub, 'novo-segredo')).toBe(true);
  });

  it('Sala de verdade sobre o canal: o desafio mandado antes de o outro lado criar a sala não se perde', async () => {
    const central = new Central();
    const ana = await pessoa(central);
    const bia = await pessoa(central);
    await bia.rede.discar(ana.pub, ana.segredo);
    await esperar();
    ana.rede.liberar(bia.pub);
    bia.rede.liberar(ana.pub);

    const genesis = await criarEntrada(ana.chave, {
      grupo: null, seq: 1, hlc: '0000000000001:0000', tipo: 'grupo.criar', dados: { nome: 'conversa', nonce: 'n', aprovacao: true },
    });
    const sala = (quem, entradas, recebidas) =>
      new Sala({
        grupo: genesis.id, secret: genesis.id, eu: quem.pub,
        assinar: async (bytes) => b64url(await assinar(quem.chave.privateKey, bytes)),
        obterEntradas: async () => entradas,
        receber: async (lista) => recebidas.push(...lista),
        obterArquivo: async () => null,
        transporte: quem.rede.canal(quem === ana ? bia.pub : ana.pub),
      });

    // Ana (quem criou a conversa) começa primeiro: o desafio dela chega à Bia antes de existir a sala da Bia.
    const salaAna = sala(ana, [genesis], []);
    await salaAna.iniciar();
    await esperar();
    const recebidasBia = [];
    const salaBia = sala(bia, [], recebidasBia);
    await salaBia.iniciar();
    await esperar();
    await esperar();

    const autores = (s) => [...s.auth.values()].map((a) => a.autor);
    expect(autores(salaAna)).toEqual([bia.pub]);
    expect(autores(salaBia)).toEqual([ana.pub]);
    expect(recebidasBia.map((e) => e.id)).toContain(genesis.id);
    salaAna.destruir();
    salaBia.destruir();
  });
});
