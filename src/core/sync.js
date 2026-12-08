// Protocolo de sincronização entre dois peers.
//
// Cada lado manda um RESUMO: "de cada autor, tenho todas as entradas de 1 até N".
// O outro responde com as entradas que faltam (seq > N). Usamos o maior N *contíguo*
// para que buracos (entradas perdidas no meio) sejam pedidos de novo.

export function resumo(entradas) {
  const porAutor = new Map();
  for (const e of entradas) {
    let set = porAutor.get(e.autor);
    if (!set) porAutor.set(e.autor, (set = new Set()));
    set.add(e.seq);
  }
  const r = {};
  for (const [autor, seqs] of porAutor) {
    let n = 0;
    while (seqs.has(n + 1)) n++;
    r[autor] = n;
  }
  return r;
}

export function faltantes(entradas, resumoRemoto) {
  const r = resumoRemoto && typeof resumoRemoto === 'object' ? resumoRemoto : {};
  return entradas
    .filter((e) => e.seq > (Number.isInteger(r[e.autor]) ? r[e.autor] : 0))
    .sort((a, b) => (a.autor < b.autor ? -1 : a.autor > b.autor ? 1 : a.seq - b.seq));
}

/** Divide uma lista em lotes para não estourar o tamanho máximo de mensagem do peerlink. */
export function emLotes(lista, tamanho = 100) {
  const lotes = [];
  for (let i = 0; i < lista.length; i += tamanho) lotes.push(lista.slice(i, i + tamanho));
  return lotes;
}
