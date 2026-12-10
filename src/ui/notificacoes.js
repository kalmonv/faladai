// Notificações de mensagens novas (som e notificação do sistema) e o contador no título/ícone.
//
// Só funcionam com o app aberto (ou minimizado): sem servidor não há "push" com o app fechado.

import { janela, nav, irParaMensagem } from './estado-ui.js';
import { nomeDe } from '../core/estado.js';
import { curta } from '../core/identidade.js';
import { textoSimples } from '../core/mencoes.js';

const TITULO = 'faladai';

/** O navegador permite notificações? 'granted' | 'denied' | 'default' | null (sem suporte). */
export const permissaoNotificacao = () => globalThis.Notification?.permission ?? null;

/** Pede permissão (precisa vir de um clique). Resolve com a permissão final. */
export async function pedirPermissaoNotificacao() {
  if (!globalThis.Notification) throw new Error('Este navegador não tem notificações');
  return Notification.requestPermission();
}

let ctxSom = null;
let ultimoSom = 0;

/** "Plim" curto, gerado na hora (sem arquivo de áudio). */
export function tocarSom() {
  const agora = Date.now();
  if (agora - ultimoSom < 1500) return; // várias mensagens juntas: um som só
  ultimoSom = agora;
  try {
    ctxSom ??= new AudioContext();
    ctxSom.resume?.().catch(() => {});
    const t = ctxSom.currentTime;
    for (const [freq, atraso] of [
      [880, 0],
      [1320, 0.09],
    ]) {
      const osc = ctxSom.createOscillator();
      const vol = ctxSom.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      vol.gain.setValueAtTime(0.0001, t + atraso);
      vol.gain.exponentialRampToValueAtTime(0.15, t + atraso + 0.01);
      vol.gain.exponentialRampToValueAtTime(0.0001, t + atraso + 0.25);
      osc.connect(vol).connect(ctxSom.destination);
      osc.start(t + atraso);
      osc.stop(t + atraso + 0.3);
    }
  } catch {}
}

async function mostrarNotificacao(titulo, corpo, tag, aoClicar) {
  const opcoes = { body: corpo, tag, icon: `${import.meta.env.BASE_URL}icon.svg` };
  try {
    const n = new Notification(titulo, opcoes);
    n.onclick = () => {
      window.focus();
      aoClicar();
      n.close();
    };
  } catch {
    // Android: notificações só pelo service worker (o clique apenas abre o app).
    const reg = await navigator.serviceWorker?.getRegistration?.().catch(() => null);
    await reg?.showNotification(titulo, opcoes).catch(() => {});
  }
}

/** Liga as notificações e o contador de não lidas. Chamar uma vez, depois de app.iniciar(). */
export function iniciarNotificacoes(app) {
  app.addEventListener('mensagem', (ev) => {
    const { grupo, m, mencao } = ev.detail;
    const cfg = app.config;
    if (cfg.get('status') === 'ocupado' || cfg.get('gruposSilenciados').includes(grupo)) return;
    const nivel = cfg.get('notificar');
    if (nivel === 'nenhuma' || (nivel === 'mencoes' && !mencao)) return;

    const olhandoApp = janela.visivel && janela.foco;
    if (olhandoApp && nav.grupo === grupo && nav.canal === m.canal) return; // já está vendo a mensagem

    if (cfg.get('somNotificacao')) tocarSom();
    if (olhandoApp || !cfg.get('notificarSistema') || permissaoNotificacao() !== 'granted') return;

    const estado = app.grupos.get(grupo)?.estado;
    const nome = (pub) => (estado && nomeDe(estado, pub)) ?? curta(pub);
    const canal = estado?.canais.get(m.canal)?.nome ?? m.canal;
    const corpo = textoSimples(m.texto, nome) || (m.anexos.length ? `📎 ${m.anexos.map((a) => a.nome).join(', ')}` : '');
    // Conversa direta: só o nome de quem mandou.
    const titulo = app.grupos.get(grupo)?.dm ? nome(m.autor) : `${nome(m.autor)} (#${canal}, ${estado?.nome ?? 'grupo'})`;
    mostrarNotificacao(
      titulo,
      corpo.length > 160 ? `${corpo.slice(0, 157)}…` : corpo,
      `${grupo}:${m.canal}`,
      () => irParaMensagem(grupo, m.canal, m.id),
    );
  });

  // Título da aba e ícone do app instalado: "(3) faladai".
  let agendado = false;
  const atualizarContador = () => {
    agendado = false;
    const silenciados = app.config.get('gruposSilenciados');
    let total = 0;
    for (const id of app.grupos.keys()) if (!silenciados.includes(id)) total += app.naoLidas(id).total;
    document.title = total ? `(${total > 99 ? '99+' : total}) ${TITULO}` : TITULO;
    if (total) navigator.setAppBadge?.(total).catch(() => {});
    else navigator.clearAppBadge?.().catch(() => {});
  };
  app.addEventListener('mudou', () => {
    if (agendado) return;
    agendado = true;
    setTimeout(atualizarContador, 200);
  });
  atualizarContador();
}
