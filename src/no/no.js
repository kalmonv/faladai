// Nó sempre ligado: um App sem interface que fica online guardando e repassando o histórico dos grupos.
//
// Ele é um membro comum, com identidade própria, marcado como nó no perfil (`no: true`): precisa ser
// aceito por um admin como qualquer pessoa e só vê o que um membro veria. Não publica nada além do
// próprio pedido e perfil. Além de sincronizar o log (o App já faz isso), baixa os anexos e fotos
// de perfil para tê-los quando o autor estiver offline.

const VARREDURA_MS = 60_000;
const ESPERA_MUDANCA_MS = 2_000;
const ESPERA_FALHA_MS = [60_000, 5 * 60_000, 30 * 60_000]; // tenta de novo cada vez mais devagar

export class No {
  /**
   * @param {import('../app/app.js').App} app
   * @param {object} [o]
   * @param {number} [o.limiteAnexoMB]  anexos maiores não são guardados (0 = nenhum anexo)
   * @param {(msg: string) => void} [o.log]
   * @param {() => number} [o.agora]
   */
  constructor(app, { limiteAnexoMB = 100, log = () => {}, agora = Date.now } = {}) {
    this.app = app;
    this.limite = limiteAnexoMB * 1024 * 1024;
    this.log = log;
    this.agora = agora;
    this.falhas = new Map(); // hash -> { n, ate }
    this.varrendo = null;
    this.intervalo = null;
    this.espera = null;
  }

  iniciar() {
    this.aoMudar = () => {
      clearTimeout(this.espera);
      this.espera = setTimeout(() => this.varrer(), ESPERA_MUDANCA_MS);
    };
    this.app.addEventListener('mudou', this.aoMudar);
    this.intervalo = setInterval(() => this.varrer(), VARREDURA_MS);
    return this.varrer();
  }

  parar() {
    this.app.removeEventListener('mudou', this.aoMudar);
    clearTimeout(this.espera);
    clearInterval(this.intervalo);
  }

  /** O que este nó deveria guardar: [{ grupo, anexo }] (anexos de mensagens e fotos de perfil). */
  pendentes() {
    const lista = [];
    const vistos = new Set();
    for (const g of this.app.grupos.values()) {
      if (g.meuStatus !== 'aceito') continue;
      const s = g.estado;
      const add = (a) => {
        if (!a?.hash || vistos.has(a.hash) || a.tamanho > this.limite) return;
        vistos.add(a.hash);
        lista.push({ grupo: g.id, anexo: a });
      };
      for (const m of s.membros.values()) if (m.foto) add({ ...m.foto, nome: 'foto-perfil' });
      for (const msgs of s.mensagens.values()) for (const m of msgs) if (!m.apagado) for (const a of m.anexos) add(a);
    }
    return lista;
  }

  /** Baixa o que falta (um de cada vez, para não sobrecarregar quem envia). */
  varrer() {
    this.varrendo ??= (async () => {
      try {
        for (const { grupo, anexo } of this.pendentes()) {
          if (await this.app.arquivoLocal(anexo.hash)) continue;
          const falha = this.falhas.get(anexo.hash);
          if (falha && falha.ate > this.agora()) continue;
          try {
            await this.app.obterArquivo(grupo, anexo);
            this.falhas.delete(anexo.hash);
            this.log(`guardado: ${anexo.nome ?? anexo.hash} (${Math.round(anexo.tamanho / 1024)} KB)`);
          } catch {
            const n = (falha?.n ?? 0) + 1;
            this.falhas.set(anexo.hash, { n, ate: this.agora() + ESPERA_FALHA_MS[Math.min(n, ESPERA_FALHA_MS.length) - 1] });
          }
        }
      } finally {
        this.varrendo = null;
      }
    })();
    return this.varrendo;
  }

  /** Resumo de cada grupo, para o terminal. */
  situacao() {
    return [...this.app.grupos.values()].map((g) => ({
      grupo: g.estado.nome ?? g.id.slice(0, 8),
      status: g.meuStatus ?? (g.estado.pronto ? 'sem pedido' : 'sincronizando'),
      peers: g.sala?.conectados ?? 0,
      entradas: g.entradas.length,
    }));
  }
}
