// Formatação de mensagens (subconjunto de Markdown, como no Discord), sem HTML:
// o texto vira uma árvore de nós que o componente TextoFormatado desenha. Nada do texto
// é interpretado como HTML, então não há como injetar marcação.
//
//   **negrito**  *itálico* ou _itálico_  ~~riscado~~  ||spoiler||  `código`  ```bloco de código```
//   links http(s) viram clicáveis; <@chave> vira menção.
//
// Nós: { t: 'texto', v } | { t: 'negrito'|'italico'|'riscado'|'spoiler', filhos }
//      | { t: 'codigo', v } | { t: 'bloco', v } | { t: 'link', url } | { t: 'mencao', pub }

const INLINE = new RegExp(
  [
    '`([^`\\n]+)`', // 1 código
    '<@([A-Za-z0-9_-]{43})>', // 2 menção
    "(https?:\\/\\/[^\\s<>]*[^\\s<>.,;:!?'\")\\]])", // 3 link (sem a pontuação final)
    '\\|\\|([\\s\\S]+?)\\|\\|', // 4 spoiler
    '\\*\\*([\\s\\S]+?)\\*\\*', // 5 negrito
    '~~([\\s\\S]+?)~~', // 6 riscado
    '\\*(?![\\s*])([\\s\\S]*?[^\\s*])\\*', // 7 itálico com *
    '(?<![\\p{L}\\p{N}_])_(?![\\s_])([\\s\\S]*?[^\\s_])_(?![\\p{L}\\p{N}_])', // 8 itálico com _
  ].join('|'),
  'gu',
);

const MAX_PROFUNDIDADE = 6;

function inline(texto, nivel = 0) {
  const nos = [];
  const empurrarTexto = (v) => {
    if (!v) return;
    const ult = nos.at(-1);
    if (ult?.t === 'texto') ult.v += v;
    else nos.push({ t: 'texto', v });
  };
  if (nivel > MAX_PROFUNDIDADE) {
    empurrarTexto(texto);
    return nos;
  }
  let ultimo = 0;
  for (const m of texto.matchAll(INLINE)) {
    empurrarTexto(texto.slice(ultimo, m.index));
    ultimo = m.index + m[0].length;
    const filhos = (s) => inline(s, nivel + 1);
    if (m[1] !== undefined) nos.push({ t: 'codigo', v: m[1] });
    else if (m[2] !== undefined) nos.push({ t: 'mencao', pub: m[2] });
    else if (m[3] !== undefined) nos.push({ t: 'link', url: m[3] });
    else if (m[4] !== undefined) nos.push({ t: 'spoiler', filhos: filhos(m[4]) });
    else if (m[5] !== undefined) nos.push({ t: 'negrito', filhos: filhos(m[5]) });
    else if (m[6] !== undefined) nos.push({ t: 'riscado', filhos: filhos(m[6]) });
    else nos.push({ t: 'italico', filhos: filhos(m[7] ?? m[8]) });
  }
  empurrarTexto(texto.slice(ultimo));
  return nos;
}

/** Texto da mensagem → lista de nós. Blocos ``` são separados primeiro (dentro deles nada é formatado). */
export function formatar(texto) {
  if (!texto) return [];
  const nos = [];
  const BLOCO = /```(?:[a-zA-Z0-9+#-]{1,20}\n)?([\s\S]*?)```/g;
  let ultimo = 0;
  for (const m of texto.matchAll(BLOCO)) {
    nos.push(...inline(texto.slice(ultimo, m.index)));
    nos.push({ t: 'bloco', v: m[1].replace(/^\n|\n$/g, '') });
    ultimo = m.index + m[0].length;
  }
  nos.push(...inline(texto.slice(ultimo)));
  return nos;
}
