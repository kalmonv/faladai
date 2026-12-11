// Protocolo de sincronização entre dois peers.
//
// Cada lado manda um RESUMO: "de cada autor, tenho todas as entradas de 1 até N".
// O outro responde com as entradas que faltam (seq > N). Usamos o maior N *contíguo*
// para que buracos (entradas perdidas no meio) sejam pedidos de novo.

export function resumo(entradas) {
  return indice(entradas).resumo;
}

/**
 * Resumo (maior seq contíguo por autor) e maximos (maior seq que tenho de cada autor, com buracos ou não).
 * Os máximos dizem, sem percorrer o log, se falta algo ao outro lado (nadaFalta).
 */
export function indice(entradas) {
  const porAutor = new Map();
  for (const e of entradas) {
    let set = porAutor.get(e.autor);
    if (!set) porAutor.set(e.autor, (set = new Set()));
    set.add(e.seq);
  }
  const r = {};
  const maximos = {};
  for (const [autor, seqs] of porAutor) {
    let n = 0;
    while (seqs.has(n + 1)) n++;
    r[autor] = n;
    let max = 0;
    for (const s of seqs) if (s > max) max = s;
    maximos[autor] = max;
  }
  return { resumo: r, maximos };
}

const seqRemoto = (r, autor) => (Number.isInteger(r[autor]) ? r[autor] : 0);

/** Verdadeiro se, pelos meus máximos, o outro lado já tem tudo o que eu tenho (faltantes daria vazio). */
export function nadaFalta(maximos, resumoRemoto) {
  const r = resumoRemoto && typeof resumoRemoto === 'object' ? resumoRemoto : {};
  for (const autor in maximos) if (maximos[autor] > seqRemoto(r, autor)) return false;
  return true;
}

/**
 * O que falta ao outro lado, na ordem do log (hlc; empate por autor e seq). Nessa ordem quem recebe aplica
 * cada lote sobre o estado que já tem, sem reprocessar o log inteiro (estado.js: avancarEstado). De cada
 * autor honesto as entradas continuam em ordem de seq (o hlc dele só cresce), então o resumo de quem
 * recebe fica contíguo mesmo se a conexão cair no meio.
 */
export function faltantes(entradas, resumoRemoto) {
  const r = resumoRemoto && typeof resumoRemoto === 'object' ? resumoRemoto : {};
  return entradas
    .filter((e) => e.seq > seqRemoto(r, e.autor))
    .sort((a, b) => {
      const ha = a.hlc ?? '';
      const hb = b.hlc ?? '';
      if (ha !== hb) return ha < hb ? -1 : 1;
      if (a.autor !== b.autor) return a.autor < b.autor ? -1 : 1;
      return a.seq - b.seq;
    });
}

/** Divide uma lista em lotes para não estourar o tamanho máximo de mensagem do peerlink. */
export function emLotes(lista, tamanho = 100) {
  const lotes = [];
  for (let i = 0; i < lista.length; i += tamanho) lotes.push(lista.slice(i, i + tamanho));
  return lotes;
}
