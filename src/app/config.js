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
    supressaoAvancada: !ehCelular(), // supressão por IA: ligada no desktop, desligada no celular (bateria/CPU)
    motorRuido: 'rnnoise', // 'rnnoise' (leve) | 'deepfilter' (DeepFilterNet3: melhor, ~10 MB e mais CPU)
    efeitoVoz: 'nenhum', // efeito de voz (app/efeitos.js): fica ligado entre chamadas
    ganhoMic: 1, // volume do microfone (ganho de software, 0.5..4; 1 = normal)
    microfoneId: null, // deviceId (null = padrão do sistema)
    altoFalanteId: null,
    cameraId: null,
    modoTela: 'fluidez', // compartilhamento de tela: 'nitidez' | 'fluidez' | 'fluidez60' (net/video.js)
    modoMic: 'voz', // 'voz' (detecção de voz) | 'ptt' (apertar para falar)
    teclaPtt: 'KeyV', // KeyboardEvent.code
    limiarMic: null, // sensibilidade: null = automática (sempre transmite); número = limiar em dB
    volumes: {}, // { [chave pública]: 0..2 } volume de cada pessoa, só para mim (1 = normal)
    mutadosPorMim: [], // chaves públicas que eu não quero ouvir
    // Efeitos sonoros (soundboard)
    volumeSons: 1, // 0..1, para todos os sons (cada som já é normalizado ao tocar)
    sonsDosOutros: true, // false = não toco os sons dos outros (os meus continuam indo para eles)
    sonsMutadosPorMim: [], // chaves públicas cujos sons eu não quero ouvir
    avisosVoz: true, // som quando alguém (ou eu) entra ou sai do canal de voz
    lerNomesVoz: true, // lê em voz alta o nome de quem entra e sai do canal de voz (app/fala.js)
    // Conexão
    trackersExtras: [], // somados aos padrão; nunca os substituem
    usarIcePadrao: true,
    iceExtras: [], // [{ urls: string[], username?, credential? }]
    apenasRelay: false, // "Esconder meu IP": só conexões via TURN
    // Armazenamento
    autoBaixarMidia: true,
    limiteAutoBaixarMB: 25,
    // Notificações
    notificar: 'todas', // 'todas' | 'mencoes' | 'nenhuma'
    notificarSistema: false, // notificações do navegador (pede permissão ao ligar)
    somNotificacao: true,
    gruposSilenciados: [], // ids de grupos sem notificação
    // Presença
    status: 'online', // 'online' | 'ausente' | 'ocupado' (ocupado = não perturbe: sem notificações)
    // Leitura: { [grupo]: { [canal]: hlc da última mensagem lida } }. lidasDesde = antes disto conta como lido.
    lidas: {},
    lidasDesde: null,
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
