// Menções dentro do texto das mensagens: "<@chave pública>".
// A chave identifica a pessoa (o apelido pode mudar e não é único); a interface mostra "@apelido".

export const MENCAO_RE = /<@([A-Za-z0-9_-]{43})>/g;

export const marcarMencao = (pub) => `<@${pub}>`;

/** Chaves mencionadas num texto. */
export function mencionados(texto) {
  return new Set(typeof texto === 'string' ? [...texto.matchAll(MENCAO_RE)].map((m) => m[1]) : []);
}

/**
 * A mensagem chama a atenção de `eu`? (menção direta ou resposta a uma mensagem minha).
 * `citada` = mensagem respondida, se houver.
 */
export function mencionaA(m, eu, citada = null) {
  if (!m || m.apagado || m.autor === eu) return false;
  return mencionados(m.texto).has(eu) || citada?.autor === eu;
}

/** Texto para exibição simples (notificações, prévias): troca "<@chave>" por "@apelido". */
export function textoSimples(texto, nomeDe) {
  return (texto ?? '').replace(MENCAO_RE, (_, pub) => `@${nomeDe(pub)}`);
}

/**
 * Para editar no campo de texto: "<@chave>" vira "@apelido" e o mapa guarda o caminho de volta.
 * deEdicao() refaz os marcadores para os apelidos que continuarem no texto.
 */
export function paraEdicao(texto, nomeDe) {
  const mapa = new Map();
  const t = (texto ?? '').replace(MENCAO_RE, (_, pub) => {
    const nome = nomeDe(pub);
    mapa.set(nome, pub);
    return `@${nome}`;
  });
  return { texto: t, mapa };
}

export function deEdicao(texto, mapa) {
  let t = texto;
  // Nomes mais longos primeiro: "@Ana Maria" não pode virar "<@ana> Maria".
  for (const [nome, pub] of [...mapa].sort((a, b) => b[0].length - a[0].length)) {
    t = t.split(`@${nome}`).join(marcarMencao(pub));
  }
  return t;
}
