// Helpers mínimos de DOM. Todo texto entra via textContent (nunca innerHTML) para evitar XSS
// vindo de mensagens de outros peers.

export function h(tag, props = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos.flat()) {
    if (f == null || f === false) continue;
    el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return el;
}

/**
 * Como el.replaceChildren, mas ignora null/false/undefined (o nativo escreveria "null"/"false" na tela),
 * permitindo `cond && h(...)` como em h().
 */
export function trocarFilhos(el, ...filhos) {
  el.replaceChildren(...filhos.flat().filter((f) => f != null && f !== false));
}

/** Caixa de diálogo simples que pede um texto. Resolve com o texto ou null se cancelar. */
export function pedirTexto(titulo, { valor = '', dica = '', botao = 'OK', obrigatorio = false } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { value: valor, placeholder: dica, maxlength: 4000 });
    const fechar = (v) => {
      fundo.remove();
      resolve(v);
    };
    const form = h(
      'form',
      {
        class: 'dialogo',
        onsubmit: (ev) => {
          ev.preventDefault();
          const v = input.value.trim();
          if (v) fechar(v);
        },
      },
      h('h2', { text: titulo }),
      input,
      h(
        'div',
        { class: 'acoes' },
        !obrigatorio && h('button', { type: 'button', class: 'sec', text: 'Cancelar', onclick: () => fechar(null) }),
        h('button', { type: 'submit', text: botao }),
      ),
    );
    const fundo = h('div', { class: 'fundo' }, form);
    document.body.append(fundo);
    input.focus();
    input.select();
  });
}

export function hora(hlc) {
  const d = new Date(Number(hlc.split('-')[0]));
  const hoje = new Date().toDateString() === d.toDateString();
  return hoje
    ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

const EMOJIS = [
  '👍', '👎', '❤️', '😂', '😮', '😢', '😡', '🎉',
  '🔥', '👀', '🙏', '👏', '💯', '✅', '❌', '🤔',
  '😍', '😎', '🥲', '😭', '🤣', '🙌', '💀', '🚀',
];

/**
 * Popup com emojis comuns + campo para colar qualquer emoji.
 * Fecha ao escolher, ao clicar fora ou com Esc.
 */
export function abrirSeletorEmoji(ancora, aoEscolher) {
  document.querySelector('.seletor-emoji')?.remove();
  const fechar = () => {
    pop.remove();
    document.removeEventListener('pointerdown', fora, true);
    document.removeEventListener('keydown', esc, true);
  };
  const escolher = (emoji) => {
    fechar();
    aoEscolher(emoji);
  };
  const outro = h('input', { placeholder: 'Ou cole um emoji', maxlength: 16 });
  const pop = h(
    'div',
    { class: 'seletor-emoji' },
    h('div', { class: 'grade-emoji' }, ...EMOJIS.map((e) => h('button', { type: 'button', text: e, onclick: () => escolher(e) }))),
    h(
      'form',
      { onsubmit: (ev) => (ev.preventDefault(), outro.value.trim() && escolher(outro.value.trim())) },
      outro,
    ),
  );
  const fora = (ev) => !pop.contains(ev.target) && fechar();
  const esc = (ev) => ev.key === 'Escape' && fechar();
  document.addEventListener('pointerdown', fora, true);
  document.addEventListener('keydown', esc, true);

  document.body.append(pop);
  const r = ancora.getBoundingClientRect();
  const { width, height } = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(r.right - width, innerWidth - width - 8))}px`;
  pop.style.top = `${r.top - height - 6 > 8 ? r.top - height - 6 : r.bottom + 6}px`;
}

export function tamanhoLegivel(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** Cor estável derivada da chave pública, para o avatar. */
export function corDe(pub) {
  let n = 0;
  for (const ch of pub) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${n % 360} 55% 50%)`;
}
