// Servidor do grupo: tracker WebSocket (WebTorrent) + TURN, tudo em Node.
//
// Tracker: apresenta os peers uns aos outros (é o mesmo protocolo dos trackers públicos que o app usa).
//   O app roda em HTTPS, então o navegador só aceita wss://. Duas formas:
//   - TLS aqui mesmo: TLS_CERT e TLS_KEY apontando para os arquivos do certificado;
//   - ou atrás de um proxy com TLS (Caddy, nginx, Cloudflare Tunnel): sem TLS aqui e TRUST_PROXY=1.
//
// TURN (node-turn): retransmite áudio/vídeo/dados quando a conexão direta é impossível (4G, CGNAT, rede de empresa).
//   Só UDP (o node-turn não tem TCP nem TLS). Precisa de IP público: a porta TURN_PORT/udp e a faixa
//   TURN_MIN_PORT–TURN_MAX_PORT/udp abertas. Atrás de NAT (servidor em casa, algumas nuvens), defina TURN_EXTERNAL_IP.
//   O usuário e a senha vão para a configuração de cada membro: trate como "do grupo", não como segredo forte.
//
// Configuração: variáveis de ambiente ou um arquivo .env nesta pasta (veja .env.example).
// No app: Configurações → Conexão → adicionar o tracker (wss://…) e o servidor TURN (turn:IP:3478 + usuário e senha).

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { Server as Tracker } from 'bittorrent-tracker';
import Turn from 'node-turn';

// ---------- configuração ----------

const env = process.env;
const int = (nome, padrao) => {
  const v = env[nome];
  if (v == null || v === '') return padrao;
  const n = Number.parseInt(v, 10);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${nome} inválido: ${v}`);
  return n;
};
const sim = (nome, padrao = false) => (env[nome] == null || env[nome] === '' ? padrao : /^(1|true|sim|yes|on)$/i.test(env[nome]));
const lista = (nome) => (env[nome] ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const cfg = {
  host: env.HOST || '0.0.0.0',
  tracker: {
    ativo: sim('TRACKER', true),
    porta: int('TRACKER_PORT', 8000),
    cert: env.TLS_CERT,
    key: env.TLS_KEY,
    trustProxy: sim('TRUST_PROXY'),
    // De quanto em quanto tempo (s) o cliente anuncia de novo. A biblioteca manda aos clientes WebSocket
    // 1/5 do `interval` que recebe, por isso o ×5.
    intervalo: int('TRACKER_INTERVAL', 120) * 5 * 1000,
  },
  turn: {
    ativo: sim('TURN', true),
    porta: int('TURN_PORT', 3478),
    usuario: env.TURN_USER,
    senha: env.TURN_PASS,
    realm: env.TURN_REALM || 'faladai',
    ipExterno: env.TURN_EXTERNAL_IP,
    ipsEscuta: lista('TURN_LISTEN_IPS'),
    ipsRelay: lista('TURN_RELAY_IPS'),
    portaMin: int('TURN_MIN_PORT', 49160),
    portaMax: int('TURN_MAX_PORT', 49200),
    log: env.TURN_LOG || 'WARN', // OFF, FATAL, ERROR, WARN, INFO, DEBUG, TRACE, ALL
  },
};

const log = (...a) => console.log(new Date().toISOString(), ...a);
const aviso = (...a) => console.warn(new Date().toISOString(), ...a);

// ---------- tracker ----------

function iniciarTracker() {
  const { porta, cert, key, trustProxy, intervalo } = cfg.tracker;
  if (!!cert !== !!key) throw new Error('Defina TLS_CERT e TLS_KEY juntos (ou nenhum dos dois).');
  const comTls = !!cert;

  // O servidor HTTP(S) é nosso; o tracker só cuida do WebSocket (noServer), assim o TLS funciona direto.
  const tracker = new Tracker({ http: false, udp: false, stats: false, ws: { noServer: true }, trustProxy, interval: intervalo });
  tracker.on('error', (err) => aviso('[tracker] erro:', err.message));
  tracker.on('warning', (err) => aviso('[tracker] aviso:', err.message));

  const responder = (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`faladai: tracker ativo (${contarPeers(tracker)} peer(s) em ${Object.keys(tracker.torrents).length} sala(s))\n`);
  };
  const servidor = comTls
    ? https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, responder)
    : http.createServer(responder);

  servidor.on('upgrade', (req, socket, head) => {
    tracker.ws.handleUpgrade(req, socket, head, (ws) => tracker.ws.emit('connection', ws, req));
  });
  servidor.on('error', (err) => {
    aviso('[tracker] falha no servidor:', err.message);
    process.exitCode = 1;
  });
  servidor.listen(porta, cfg.host, () => {
    log(`[tracker] ouvindo em ${comTls ? 'wss' : 'ws'}://${cfg.host}:${porta}${comTls || trustProxy ? '' : '  (sem TLS: use um proxy com TLS para o app aceitar)'}`);
  });

  return {
    tracker,
    fechar: () => new Promise((r) => (tracker.close(), servidor.close(() => r()))),
  };
}

function contarPeers(tracker) {
  let n = 0;
  for (const sala of Object.values(tracker.torrents)) n += sala.peers?.length ?? 0;
  return n;
}

// ---------- TURN ----------

function iniciarTurn() {
  const t = cfg.turn;
  if (!t.usuario || !t.senha) throw new Error('Defina TURN_USER e TURN_PASS (ou TURN=0 para desligar o TURN).');
  if (t.portaMin > t.portaMax) throw new Error('TURN_MIN_PORT maior que TURN_MAX_PORT.');
  const NIVEIS = ['OFF', 'FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'ALL'];
  const limite = NIVEIS.indexOf(t.log.toUpperCase());
  if (limite < 0) throw new Error(`TURN_LOG inválido: ${t.log} (use ${NIVEIS.join(', ')})`);

  const turn = new Turn({
    listeningPort: t.porta,
    ...(t.ipsEscuta.length && { listeningIps: t.ipsEscuta }),
    ...(t.ipsRelay.length && { relayIps: t.ipsRelay }),
    ...(t.ipExterno && { externalIps: t.ipExterno }),
    minPort: t.portaMin,
    maxPort: t.portaMax,
    authMech: 'long-term',
    credentials: { [t.usuario]: t.senha },
    realm: t.realm,
    debugLevel: t.log,
    // O node-turn chama esta função em todos os níveis, ignorando debugLevel: o filtro é aqui.
    debug: (nivel, msg) => {
      if (NIVEIS.indexOf(nivel) > limite) return;
      console.log(new Date().toISOString(), `[turn] ${nivel}:`, nivel === 'TRACE' ? String(msg).split('\n')[0] : msg);
    },
  });
  turn.start();
  log(`[turn] ouvindo em udp ${t.ipsEscuta.join(',') || '*'}:${t.porta}; relay nas portas ${t.portaMin}-${t.portaMax}/udp`);
  if (!t.ipExterno) log('[turn] sem TURN_EXTERNAL_IP: o endereço de relay anunciado é o IP local (defina-o se o servidor estiver atrás de NAT)');
  return { turn, fechar: async () => turn.stop() };
}

// ---------- início e encerramento ----------

const servicos = [];
try {
  if (cfg.tracker.ativo) servicos.push(iniciarTracker());
  if (cfg.turn.ativo) servicos.push(iniciarTurn());
} catch (err) {
  console.error('Erro de configuração:', err.message);
  process.exit(1);
}
if (!servicos.length) {
  console.error('Nada para iniciar: TRACKER=0 e TURN=0.');
  process.exit(1);
}

const rastreador = servicos.find((s) => s.tracker)?.tracker;
const INTERVALO_RESUMO_MS = 10 * 60 * 1000;
if (rastreador) setInterval(() => log(`[tracker] ${contarPeers(rastreador)} peer(s) em ${Object.keys(rastreador.torrents).length} sala(s)`), INTERVALO_RESUMO_MS).unref();

let encerrando = false;
async function encerrar(sinal) {
  if (encerrando) return;
  encerrando = true;
  log(`${sinal}: encerrando…`);
  setTimeout(() => process.exit(0), 3000).unref(); // não fica preso a conexões abertas
  await Promise.allSettled(servicos.map((s) => s.fechar()));
  process.exit(0);
}
process.on('SIGINT', () => encerrar('SIGINT'));
process.on('SIGTERM', () => encerrar('SIGTERM'));
