// Texto da rota de uma conexão na tela de Diagnóstico (ver rotaDoPeer em net/sala.js).

const ms = (v) => `${Math.round(v)} ms`;

/** Onde está o outro lado, pelos tipos de candidato: 'host' dos dois lados = mesma rede local. */
function alcance(rota) {
  if (rota.local === 'host' && rota.remoto === 'host') return 'rede local';
  if (rota.local || rota.remoto) return 'internet';
  return null;
}

/**
 * Partes do texto de um peer: [conexão, detalhe da rota, latência].
 * @param {{ latencia: number|null, conexao: string|null, rota: object|null }} p
 */
export function partesRota(p) {
  const rota = p.rota ?? null;
  const conexao = p.conexao ?? rota?.conexao ?? null;
  let tipo = '? conexão';
  let detalhe = null;
  if (conexao === 'relay') {
    tipo = 'via TURN';
    // Até o TURN: TLS (porta 443) costuma ser o último recurso de redes restritas, e é o mais lento.
    detalhe = rota?.protocoloRelay ? rota.protocoloRelay.toUpperCase() : null;
  } else if (conexao === 'direta') {
    tipo = 'direta';
    detalhe = [alcance(rota ?? {}), rota?.protocolo?.toUpperCase()].filter(Boolean).join(', ') || null;
  }
  const lat = p.latencia ? ms(p.latencia) : '— ms';
  const latencia = rota?.rtt != null ? `${lat} (ICE ${ms(rota.rtt)})` : lat;
  return [tipo, detalhe, latencia];
}

/** "direta (rede local, UDP) · 12 ms (ICE 8 ms)" */
export function textoRota(p) {
  const [tipo, detalhe, latencia] = partesRota(p);
  return `${detalhe ? `${tipo} (${detalhe})` : tipo} · ${latencia}`;
}
