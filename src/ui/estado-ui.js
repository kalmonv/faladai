// Estado só da interface, compartilhado entre componentes: navegação, diálogos e popups.

import { reactive, shallowRef } from 'vue';

/**
 * Tamanho e tipo de tela, como nos breakpoints do Tailwind: md (≥768px) mostra a coluna de canais,
 * lg (≥1024px) a de membros. `toque` = tela de toque sem mouse (não há hover).
 * Fora do navegador (testes) vale o desktop.
 */
export const tela = reactive({ md: true, lg: true, toque: false });

for (const [chave, consulta] of [
  ['md', '(min-width: 768px)'],
  ['lg', '(min-width: 1024px)'],
  ['toque', '(hover: none) and (pointer: coarse)'],
]) {
  const mq = globalThis.matchMedia?.(consulta);
  if (!mq) continue;
  tela[chave] = mq.matches;
  mq.addEventListener('change', (ev) => (tela[chave] = ev.matches));
}

/** Gavetas das telas estreitas: esquerda = grupos e canais, direita = membros. */
// esquerdo/direito: gavetas abertas (telas estreitas). lateralOculta: barra lateral escondida pelo botão do cabeçalho (md+).
export const paineis = reactive({ esquerdo: false, direito: false, lateralOculta: false });

export function fecharPaineis() {
  paineis.esquerdo = false;
  paineis.direito = false;
}

/** Grupo e canal de texto abertos. canal null = o primeiro canal de texto do grupo. */
export const nav = reactive({ grupo: null, canal: null });

export function selecionar(grupo, canal = null) {
  nav.grupo = grupo;
  nav.canal = canal;
  // Escolheu um canal: no celular, a gaveta fecha e mostra a conversa.
  if (canal) paineis.esquerdo = false;
}

/** Mensagem com as ações abertas por toque (sem mouse não há hover). */
export const msgAtiva = shallowRef(null);

/**
 * Mensagem para onde a lista deve rolar (e piscar): definida pela busca, pelas fixadas e pelas citações.
 * A lista de mensagens limpa depois de chegar lá.
 */
export const alvoMensagem = shallowRef(null);

export function irParaMensagem(grupo, canal, id) {
  if (nav.grupo !== grupo || nav.canal !== canal) selecionar(grupo, canal);
  alvoMensagem.value = id;
}

/** A pessoa está olhando para o app? (aba visível e janela com foco) — decide notificações e leitura. */
export const janela = reactive({ visivel: true, foco: true });
if (globalThis.document?.addEventListener && globalThis.window?.addEventListener) {
  const atualizar = () => {
    janela.visivel = document.visibilityState !== 'hidden';
    janela.foco = document.hasFocus?.() ?? true;
  };
  atualizar();
  document.addEventListener('visibilitychange', atualizar);
  window.addEventListener('focus', atualizar);
  window.addEventListener('blur', atualizar);
}

/** Composição de mensagem: id da mensagem sendo respondida e o campo de texto (para dar foco). */
export const composicao = reactive({ respondendo: null });
export const campoMensagem = shallowRef(null);

export function responder(m) {
  composicao.respondendo = m?.id ?? null;
  if (m) campoMensagem.value?.focus();
}

/** Tela de configurações: null = fechada; senão, a seção aberta. */
export const configuracoes = shallowRef(null);

export function abrirConfiguracoes(secao = 'perfil') {
  configuracoes.value = secao;
}

/** Diálogo "pedir um texto". Resolve com o texto ou null se cancelar. */
export const dialogo = shallowRef(null);

export function pedirTexto(titulo, { valor = '', dica = '', botao = 'OK', obrigatorio = false } = {}) {
  return new Promise((resolve) => {
    dialogo.value?.resolve(null);
    dialogo.value = { titulo, valor, dica, botao, obrigatorio, resolve };
  });
}

/** Seletor de emoji (popup ancorado num botão). */
export const seletorEmoji = shallowRef(null);

export function abrirSeletorEmoji(ancora, aoEscolher) {
  seletorEmoji.value = { rect: ancora.getBoundingClientRect(), aoEscolher };
}

/** Menu de uma pessoa na voz (volume, silenciar para mim, moderação): { grupo, canal, autor, x, y }. */
export const menuVoz = shallowRef(null);

export function abrirMenuVoz(ev, grupo, canal, autor) {
  menuVoz.value = { grupo, canal, autor, x: ev.clientX, y: ev.clientY };
}

/** Segue um link #convite= (quando já há identidade). */
export async function tratarConvite(app) {
  const m = /#convite=(.+)$/.exec(location.hash);
  if (!m || !app.temIdentidade) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    selecionar(await app.entrarPorConvite(m[1]));
  } catch (err) {
    alert(err.message);
  }
}
