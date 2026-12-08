// Configurações do usuário (por perfil), salvas no IndexedDB.
// Emite 'mudou' com detail = { chaves: [...] } a cada alteração.

const CHAVE_LEGADA_RNNOISE = 'faladai:supressao-avancada'; // versões antigas guardavam isso no localStorage

function ehCelular() {
  const nav = globalThis.navigator;
  return nav?.userAgentData?.mobile ?? /Mobi|Android|iPhone|iPad/i.test(nav?.userAgent ?? '');
}

export function padroes() {
  return {
    // Voz e vídeo
    supressaoAvancada: !ehCelular(), // RNNoise: ligado no desktop, desligado no celular (bateria/CPU)
    microfoneId: null, // deviceId (null = padrão do sistema)
    altoFalanteId: null,
    cameraId: null,
    // Conexão
    trackersExtras: [], // somados aos padrão; nunca os substituem
    usarIcePadrao: true,
    iceExtras: [], // [{ urls: string[], username?, credential? }]
    apenasRelay: false, // "Esconder meu IP": só conexões via TURN
    // Armazenamento
    autoBaixarMidia: true,
    limiteAutoBaixarMB: 25,
  };
}

export class Config extends EventTarget {
  constructor(db) {
    super();
    this.db = db;
    this.valores = padroes();
  }

  async carregar() {
    const salvo = await this.db.config.get('prefs');
    if (salvo) {
      const { chave, ...resto } = salvo;
      Object.assign(this.valores, resto);
    } else {
      // Migra a preferência antiga do RNNoise, se houver.
      try {
        const legado = globalThis.localStorage?.getItem(CHAVE_LEGADA_RNNOISE);
        if (legado != null) this.valores.supressaoAvancada = legado === '1';
      } catch {}
    }
    return this;
  }

  get(chave) {
    return this.valores[chave];
  }

  /** Altera e salva. Só avisa as chaves que realmente mudaram. */
  async definir(patch) {
    const mudaram = Object.keys(patch).filter((k) => JSON.stringify(this.valores[k]) !== JSON.stringify(patch[k]));
    if (!mudaram.length) return [];
    Object.assign(this.valores, patch);
    await this.db.config.put({ chave: 'prefs', ...this.valores });
    this.dispatchEvent(new CustomEvent('mudou', { detail: { chaves: mudaram } }));
    return mudaram;
  }
}
