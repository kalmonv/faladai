// Mudança de tom da voz (AudioWorklet), para os efeitos Grave, Esquilo e Demônio (efeitos.js).
//
// Técnica de "linha de atraso variável": o áudio é gravado num buffer circular e lido por duas
// cabeças cujo atraso muda numa velocidade constante. Ler com atraso diminuindo toca o som mais
// rápido (mais agudo); com atraso aumentando, mais devagar (mais grave). Quando uma cabeça chega ao
// fim da janela, ela salta de volta; as duas andam meia janela defasadas e cada uma entra e sai com
// uma rampa (Hann) que soma 1 com a outra, então o salto não se ouve como clique.
//
// O timbre muda junto com o tom (é o que dá a voz de esquilo). Atraso médio: ~meia janela (~21 ms a 48 kHz).
//
// Sem imports: o arquivo é servido como está (?url) e carregado com audioWorklet.addModule().

const JANELA_PADRAO = 2048;

class Tom extends AudioWorkletProcessor {
  constructor(opcoes) {
    super();
    const o = opcoes?.processorOptions ?? {};
    this.razao = Number.isFinite(o.razao) && o.razao > 0 ? o.razao : 1; // 2 = uma oitava acima
    this.janela = o.janela ?? JANELA_PADRAO;
    this.tamanho = this.janela * 2;
    this.buffer = new Float32Array(this.tamanho);
    this.escrita = 0;
    this.fase = 0; // 0..1: posição da primeira cabeça na janela
    this.vivo = true;
    this.port.onmessage = (ev) => {
      if (ev.data === 'parar') this.vivo = false;
    };
  }

  /** Amostra de `atraso` amostras atrás da escrita, com interpolação linear. */
  ler(atraso) {
    let pos = this.escrita - atraso;
    if (pos < 0) pos += this.tamanho;
    const i = Math.floor(pos);
    const f = pos - i;
    const a = this.buffer[i % this.tamanho];
    const b = this.buffer[(i + 1) % this.tamanho];
    return a + (b - a) * f;
  }

  process(entradas, saidas) {
    const entrada = entradas[0]?.[0];
    const saida = saidas[0];
    if (!saida?.length) return this.vivo;
    const n = saida[0].length;
    const passo = (1 - this.razao) / this.janela;
    const canal = saida[0];
    for (let k = 0; k < n; k++) {
      this.buffer[this.escrita] = entrada ? entrada[k] : 0;
      const f1 = this.fase;
      const f2 = f1 + 0.5 < 1 ? f1 + 0.5 : f1 - 0.5;
      const g1 = 0.5 - 0.5 * Math.cos(2 * Math.PI * f1);
      // +2: a cabeça nunca lê a amostra que acabou de ser escrita (nem a seguinte, na interpolação).
      canal[k] = this.ler(2 + f1 * this.janela) * g1 + this.ler(2 + f2 * this.janela) * (1 - g1);
      this.escrita = this.escrita + 1 === this.tamanho ? 0 : this.escrita + 1;
      this.fase += passo;
      this.fase -= Math.floor(this.fase);
    }
    for (let c = 1; c < saida.length; c++) saida[c].set(canal);
    return this.vivo;
  }
}

registerProcessor('faladai-tom', Tom);
