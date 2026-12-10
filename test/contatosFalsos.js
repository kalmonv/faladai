// Rede de contatos falsa, em memória (no lugar de net/contatos.js): discar acha quem escuta com aquele
// segredo e aquela chave, e as duas pontas passam a estar "identificadas" uma para a outra.
// A conversa em si (Sala) continua com a SalaFalsa dos testes, que ignora o transporte.

export class CentralContatos {
  constructor() {
    this.redes = new Set();
    this.pendentes = new Set();
  }

  rastrear(p) {
    this.pendentes.add(p);
    p.finally(() => this.pendentes.delete(p));
    return p;
  }

  fabrica = (o) => new RedeContatosFalsa(this, o);
}

class RedeContatosFalsa extends EventTarget {
  constructor(central, o) {
    super();
    this.central = central;
    this.eu = o.eu;
    this.segredo = o.segredo;
    this.ligados = new Set(); // outras RedeContatosFalsa
    this.liberados = new Set();
    this.ativa = false;
    this.discagens = []; // { pub, segredo, ok }
  }

  async iniciar() {
    this.ativa = true;
    this.central.redes.add(this);
  }

  async definirSegredo(segredo) {
    this.segredo = segredo;
  }

  liberar(pub) {
    this.liberados.add(pub);
  }

  esquecer(pub) {
    this.liberados.delete(pub);
    for (const r of [...this.ligados]) if (r.eu === pub) this.desligar(r);
  }

  conectado(pub) {
    return [...this.ligados].some((r) => r.eu === pub);
  }

  conectados() {
    return [...new Set([...this.ligados].map((r) => r.eu))];
  }

  mandar(pub, d) {
    for (const r of this.ligados) {
      if (r.eu !== pub) continue;
      const copia = structuredClone(d);
      this.central.rastrear(Promise.resolve().then(() => r.dispatchEvent(new CustomEvent('mensagem', { detail: { pub: this.eu, d: copia } }))));
    }
  }

  async discar(pub, segredo) {
    const alvo = [...this.central.redes].find((r) => r !== this && r.ativa && r.eu === pub && r.segredo === segredo);
    this.discagens.push({ pub, segredo, ok: !!alvo });
    if (!alvo) return false;
    if (!this.ligados.has(alvo)) {
      this.ligados.add(alvo);
      alvo.ligados.add(this);
      alvo.dispatchEvent(new CustomEvent('identificado', { detail: { pub: this.eu, origem: 'listen' } }));
      this.dispatchEvent(new CustomEvent('identificado', { detail: { pub, origem: 'dial' } }));
    }
    return true;
  }

  desligar(outra) {
    if (!this.ligados.delete(outra)) return;
    outra.ligados.delete(this);
    this.dispatchEvent(new CustomEvent('fechado', { detail: { pub: outra.eu, conectado: false } }));
    outra.dispatchEvent(new CustomEvent('fechado', { detail: { pub: this.eu, conectado: false } }));
  }

  canal() {
    return null; // a SalaFalsa não usa transporte
  }

  destruir() {
    this.ativa = false;
    this.central.redes.delete(this);
    for (const r of [...this.ligados]) this.desligar(r);
  }
}

/** Rede de contatos que não faz nada (testes que não usam contatos). */
export const redeContatosMuda = (o) => {
  const r = new EventTarget();
  Object.assign(r, {
    segredo: o.segredo,
    iniciar: async () => {},
    definirSegredo: async () => {},
    liberar() {},
    esquecer() {},
    conectado: () => false,
    conectados: () => [],
    mandar() {},
    discar: async () => false,
    canal: () => null,
    destruir() {},
  });
  return r;
};
