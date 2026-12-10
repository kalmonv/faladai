// Estado só da interface, compartilhado entre componentes: navegação, diálogos e popups.

import { reactive, shallowRef } from 'vue';
import { copiar } from './util.js';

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

/** Segue um link #convite= ou #contato= (quando já há identidade). */
export async function tratarConvite(app) {
  const m = /#(convite|contato)=(.+)$/.exec(location.hash);
  if (!m || !app.temIdentidade) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    if (m[1] === 'contato') await adicionarContatoPorCartao(app, m[2]);
    else selecionar(await app.entrarPorConvite(m[2]));
  } catch (err) {
    alert(err.message);
  }
}

// ---------- contatos (conversas diretas) ----------

/** Link do meu cartão de contato: quem abrir manda um pedido de contato. */
export const linkCartao = (app) => `${location.origin}${location.pathname}#contato=${app.contatos.cartao()}`;

export async function copiarCartao(app) {
  const link = linkCartao(app);
  if (await copiar(link)) {
    alert('Cartão copiado! Quem abrir este link manda um pedido de contato, que você aceita ou recusa.');
  } else {
    await pedirTexto('Copie o seu cartão de contato', { valor: link });
  }
}

/** Abre o cartão de perfil de quem mandou o cartão de contato: dá para ver antes de adicionar. */
async function adicionarContatoPorCartao(app, texto) {
  if (!app.contatos) throw new Error('Conversas diretas não estão disponíveis aqui');
  const { pub } = app.contatos.previa(texto);
  if (pub === app.eu) throw new Error('Esse é o seu próprio cartão');
  abrirPerfil(pub, { cartao: texto });
}

/**
 * Cartão de perfil aberto: { pub, grupo (de onde veio o clique: nome e foto dali), cartao (texto do cartão de
 * contato, na prévia antes de adicionar) } ou null.
 */
export const perfilAberto = shallowRef(null);

export function abrirPerfil(pub, { grupo = null, cartao = null } = {}) {
  if (pub) perfilAberto.value = { pub, grupo, cartao };
}

/** Pede o cartão (link ou código) e adiciona o contato. */
export async function adicionarContato(app) {
  const texto = await pedirTexto('Cole o cartão de contato (link ou código)', { botao: 'Adicionar' });
  if (!texto) return;
  try {
    await adicionarContatoPorCartao(app, texto);
  } catch (err) {
    alert(err.message);
  }
}
