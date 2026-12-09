// Opções de rede vindas das configurações: trackers, servidores ICE e modo "só relay".
// Também valida endereços e testa trackers e servidores STUN/TURN.

import { ICE_SERVERS } from './ice.js';

/** Trackers padrão do peerlink: sempre usados, para que todos tenham ao menos um em comum. */
export const TRACKERS_PADRAO = [
  'wss://tracker.guarix.com.br:2096', // servidor do grupo (server/)
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',  
];

export function trackerValido(url) {
  try {
    const u = new URL(url);
    return (u.protocol === 'wss:' || u.protocol === 'ws:') && !!u.hostname;
  } catch {
    return false;
  }
}

const ICE_URL_RE = /^(stun|stuns|turn|turns):[^\s]+$/i;

export const iceUrlValida = (url) => typeof url === 'string' && ICE_URL_RE.test(url.trim());
export const ehTurn = (url) => /^turns?:/i.test(url);

/** Normaliza { urls, username, credential }; devolve null se inválido. */
export function normalizarIce(s) {
  const urls = (Array.isArray(s?.urls) ? s.urls : [s?.urls]).map((u) => String(u ?? '').trim()).filter(Boolean);
  if (!urls.length || !urls.every(iceUrlValida)) return null;
  const temTurn = urls.some(ehTurn);
  if (temTurn && (!s.username || !s.credential)) return null; // TURN exige usuário e senha
  const out = { urls };
  if (s.username) out.username = String(s.username);
  if (s.credential) out.credential = String(s.credential);
  return out;
}

/**
 * Monta as opções do peerlink a partir das configurações.
 * @returns {{ trackers: string[], rtcConfig: object, relaySemTurn: boolean }}
 */
export function opcoesRede(get) {
  const extras = (get('trackersExtras') ?? []).filter(trackerValido);
  const trackers = [...new Set([...TRACKERS_PADRAO, ...extras])];

  const iceServers = [
    ...(get('usarIcePadrao') ? ICE_SERVERS : []),
    ...(get('iceExtras') ?? []).map(normalizarIce).filter(Boolean),
  ];
  const apenasRelay = !!get('apenasRelay');
  const temTurn = iceServers.some((s) => [].concat(s.urls).some(ehTurn));

  return {
    trackers,
    rtcConfig: { iceServers, iceTransportPolicy: apenasRelay ? 'relay' : 'all' },
    relaySemTurn: apenasRelay && !temTurn, // "esconder IP" sem TURN = ninguém conecta
  };
}

/** Abre um WebSocket com o tracker: resolve com o tempo (ms) ou rejeita. */
export function testarTracker(url, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const inicio = performance.now();
    let ws;
    const fim = (fn, v) => {
      clearTimeout(t);
      try {
        ws?.close();
      } catch {}
      fn(v);
    };
    const t = setTimeout(() => fim(reject, new Error('sem resposta')), timeoutMs);
    try {
      ws = new WebSocket(url);
    } catch (err) {
      return fim(reject, err);
    }
    ws.onopen = () => fim(resolve, Math.round(performance.now() - inicio));
    ws.onerror = () => fim(reject, new Error('falha ao conectar'));
  });
}

/**
 * Testa um servidor ICE coletando candidatos: STUN funciona se aparecer um candidato
 * "srflx" (IP público), TURN se aparecer "relay".
 * @returns {Promise<{ stun: boolean, turn: boolean, ip: string|null }>}
 */
export async function testarIce(servidor, timeoutMs = 8000) {
  const pc = new RTCPeerConnection({ iceServers: [servidor] });
  const r = { stun: false, turn: false, ip: null };
  try {
    pc.createDataChannel('teste');
    const pronto = new Promise((resolve) => {
      const t = setTimeout(resolve, timeoutMs);
      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return clearTimeout(t), resolve();
        const c = ev.candidate;
        const tipo = c.type ?? / typ (\w+)/.exec(c.candidate)?.[1];
        if (tipo === 'srflx') {
          r.stun = true;
          r.ip ??= c.address ?? null;
        }
        if (tipo === 'relay') r.turn = true;
      };
    });
    await pc.setLocalDescription(await pc.createOffer());
    await pronto;
    return r;
  } finally {
    pc.close();
  }
}
