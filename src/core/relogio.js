// Relógio lógico híbrido (HLC): ordem total entre aparelhos com relógios diferentes.
// Formato: "<ms com 13 dígitos>-<contador com 6 dígitos>", comparável como string.

export const HLC_RE = /^\d{13}-\d{6}$/;

/** Quanto uma entrada pode estar "no futuro" antes de ser recusada. */
export const TOLERANCIA_FUTURO_MS = 5 * 60 * 1000;

export const formatar = (ms, c) => `${String(ms).padStart(13, '0')}-${String(c).padStart(6, '0')}`;

export function ler(hlc) {
  const [ms, c] = hlc.split('-');
  return { ms: Number(ms), c: Number(c) };
}

export class Relogio {
  constructor(agora = () => Date.now()) {
    this.agoraFn = agora;
    this.ms = 0;
    this.c = 0;
  }

  /** Próximo carimbo local, sempre maior que qualquer um já visto. */
  agora() {
    const t = this.agoraFn();
    if (t > this.ms) {
      this.ms = t;
      this.c = 0;
    } else {
      this.c++;
    }
    return formatar(this.ms, this.c);
  }

  /** Avança o relógio ao ver um carimbo remoto (ignora carimbos absurdos no futuro). */
  observar(hlc) {
    const { ms, c } = ler(hlc);
    if (ms > this.agoraFn() + TOLERANCIA_FUTURO_MS) return;
    if (ms > this.ms || (ms === this.ms && c > this.c)) {
      this.ms = ms;
      this.c = c;
    }
  }
}
