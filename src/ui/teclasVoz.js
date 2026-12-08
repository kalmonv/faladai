// Teclado da voz: "apertar para falar" e aviso de quando um admin tira você do canal.
// O navegador só entrega as teclas com a aba em foco: com a janela em segundo plano, a tecla não funciona
// (limitação de app web; o botão no painel de voz funciona no celular).

const NOMES = {
  Space: 'Espaço', Backquote: '`', Backslash: '\\', IntlBackslash: '\\', CapsLock: 'Caps Lock', Tab: 'Tab',
  ShiftLeft: 'Shift esq.', ShiftRight: 'Shift dir.', ControlLeft: 'Ctrl esq.', ControlRight: 'Ctrl dir.',
  AltLeft: 'Alt', AltRight: 'AltGr', MetaLeft: 'Win/Cmd', MetaRight: 'Win/Cmd dir.',
};

/** Nome legível de um KeyboardEvent.code ('KeyV' → 'V'). */
export function nomeTecla(code) {
  if (!code) return '—';
  if (NOMES[code]) return NOMES[code];
  const m = code.match(/^(?:Key|Digit|Numpad)(.+)$/);
  return m ? m[1] : code;
}

/** Teclas que não servem: digitam no navegador ou fecham coisas. */
export const teclaValida = (code) => !!code && !['Escape', 'Enter', 'Backspace'].includes(code);

/** Foco num campo de texto: letras e espaço são digitação, não "apertar para falar". */
function digitando(ev) {
  const el = ev.target;
  const editavel = el?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName);
  return editavel && !/^(Shift|Control|Alt|Meta|F\d+)/.test(ev.code);
}

export function iniciarTeclasVoz(app) {
  let apertada = false;
  const ehPtt = (ev) => app.voz.atual && app.voz.modoPtt && ev.code === app.config.get('teclaPtt');

  window.addEventListener('keydown', (ev) => {
    if (!ehPtt(ev) || digitando(ev)) return;
    ev.preventDefault();
    if (ev.repeat || apertada) return;
    apertada = true;
    app.voz.apertarPtt(true);
  });
  const soltar = () => {
    if (!apertada) return;
    apertada = false;
    app.voz.apertarPtt(false);
  };
  window.addEventListener('keyup', (ev) => ev.code === app.config.get('teclaPtt') && soltar());
  // Trocou de janela com a tecla apertada: o keyup nunca chega.
  window.addEventListener('blur', soltar);

  app.addEventListener('expulsoVoz', (ev) => {
    setTimeout(() => alert(`${ev.detail.por} tirou você do canal de voz.`));
  });
}
