// Configuração do Opus (áudio das chamadas) para a malha P2P.
//
// Duas partes, porque o WebRTC as controla por caminhos diferentes:
//
// 1. Parâmetros do SDP (fmtp do Opus): cada lado escreve no PRÓPRIO SDP como quer RECEBER,
//    e o encoder do outro lado segue. Como todos rodam este app, todos enviam assim:
//      usedtx=1              DTX: em silêncio (mudo, apertar para falar, abaixo da sensibilidade)
//                            manda ~1 pacote a cada 400 ms em vez de 50/s para cada pessoa.
//      useinbandfec=1        FEC: recupera pacotes perdidos isolados (o Chrome já liga; fica explícito).
//      maxaveragebitrate     32 kbps: voz em banda larga soa bem; acima disso se multiplica por N−1 cópias.
//      stereo=0, sprop-stereo=0  o microfone é mono.
//    Um peer com versão antiga só deixa de ter o ganho; nada quebra.
//
// 2. Parâmetros do sender (setParameters), por cópia enviada:
//      priority/networkPriority 'high' no microfone: quando falta banda, o vídeo cai antes da voz.
//      maxBitrate igual ao teto do SDP.
//    E o contentHint da faixa ('speech' no microfone, 'music' no som da tela).
//
// O peerlink não expõe o RTCPeerConnection nem o sdpTransform do simple-peer: o acesso é pelos
// campos internos (peer.peer._pc / peer.peer.sdpTransform), como em sala.js. Se mudarem, isto
// simplesmente não se aplica e a chamada segue com o padrão do navegador.

export const OPUS_FMTP = {
  usedtx: '1',
  useinbandfec: '1',
  maxaveragebitrate: '32000',
  stereo: '0',
  'sprop-stereo': '0',
};

/** Perfil de envio por tipo de mídia (só as faixas de áudio). */
export const PERFIS_AUDIO = {
  audio: { contentHint: 'speech', maxBitrate: 32000, priority: 'high', networkPriority: 'high' },
  // Som da tela (jogo, vídeo, música): por ora segue o mesmo teto do SDP; só muda a dica de conteúdo.
  tela: { contentHint: 'music' },
};

/**
 * Ajusta os parâmetros do Opus em todas as seções de áudio do SDP.
 * Mantém os demais parâmetros (ex.: minptime) e cria a linha fmtp se não houver.
 */
export function ajustarSdpOpus(sdp, params = OPUS_FMTP) {
  if (typeof sdp !== 'string' || !/opus\/48000/i.test(sdp)) return sdp;
  const fim = sdp.includes('\r\n') ? '\r\n' : '\n';
  const linhas = sdp.split(fim);
  const payloads = new Set();
  for (const l of linhas) {
    const m = l.match(/^a=rtpmap:(\d+) opus\/48000/i);
    if (m) payloads.add(m[1]);
  }
  if (!payloads.size) return sdp;

  const mesclar = (atual) => {
    const mapa = new Map();
    for (const par of atual.split(';')) {
      const [k, ...v] = par.trim().split('=');
      if (k) mapa.set(k.toLowerCase(), v.join('='));
    }
    for (const [k, v] of Object.entries(params)) mapa.set(k, v);
    return [...mapa].map(([k, v]) => (v === '' ? k : `${k}=${v}`)).join(';');
  };

  const saida = [];
  const comFmtp = new Set(); // "seção|payload" que já tinham fmtp
  let secao = 0;
  for (const l of linhas) {
    if (l.startsWith('m=')) secao++;
    const f = l.match(/^a=fmtp:(\d+) (.*)$/);
    if (f && payloads.has(f[1])) {
      comFmtp.add(`${secao}|${f[1]}`);
      saida.push(`a=fmtp:${f[1]} ${mesclar(f[2])}`);
    } else saida.push(l);
  }
  // Seções sem fmtp do Opus: cria logo depois do rtpmap.
  secao = 0;
  const final = [];
  for (const l of saida) {
    if (l.startsWith('m=')) secao++;
    final.push(l);
    const m = l.match(/^a=rtpmap:(\d+) opus\/48000/i);
    if (m && !comFmtp.has(`${secao}|${m[1]}`)) final.push(`a=fmtp:${m[1]} ${mesclar('')}`);
  }
  return final.join(fim);
}

/** Liga o ajuste do Opus no simple-peer interno do peerlink (mantém um sdpTransform que já exista). */
export function instalarOpus(peer) {
  const sp = peer?.peer;
  if (!sp || typeof sp.sdpTransform !== 'function' || sp.sdpTransform.opusFaladai) return false;
  const anterior = sp.sdpTransform;
  const novo = (sdp) => ajustarSdpOpus(anterior(sdp));
  novo.opusFaladai = true;
  sp.sdpTransform = novo;
  return true;
}

async function aplicarNoSender(sender, perfil) {
  const p = sender.getParameters();
  if (!p.encodings?.length) return false;
  const e = p.encodings[0];
  if (perfil.maxBitrate) e.maxBitrate = perfil.maxBitrate;
  if (perfil.priority) e.priority = perfil.priority;
  if (perfil.networkPriority) e.networkPriority = perfil.networkPriority;
  await sender.setParameters(p);
  return true;
}

/** Espera a próxima negociação terminar (signalingState volta a 'stable'), ou desiste depois de `ms`. */
function proximaNegociacao(pc, ms = 15000) {
  return new Promise((resolve) => {
    const fim = () => {
      clearTimeout(t);
      pc.removeEventListener?.('signalingstatechange', ver);
      resolve();
    };
    const ver = () => pc.signalingState === 'stable' && fim();
    const t = setTimeout(fim, ms);
    pc.addEventListener?.('signalingstatechange', ver);
  });
}

/**
 * Aplica o perfil de áudio às faixas de um stream que acabou de ser enviado por `pc`.
 * Aplica já e de novo quando a negociação terminar: antes dela, alguns navegadores ainda não
 * têm `encodings` no sender. Falhas só são registradas: o áudio segue com o padrão.
 */
export function ajustarEnvioAudio(pc, stream, tipo) {
  const perfil = PERFIS_AUDIO[tipo];
  if (!perfil || !stream?.getAudioTracks) return;
  for (const track of stream.getAudioTracks()) {
    if (perfil.contentHint && 'contentHint' in track) track.contentHint = perfil.contentHint;
    if (!perfil.maxBitrate && !perfil.priority && !perfil.networkPriority) continue;
    const sender = pc?.getSenders?.().find((s) => s.track === track);
    if (!sender?.getParameters) continue;
    const aplicar = () => aplicarNoSender(sender, perfil).catch((err) => console.debug('[opus] setParameters', err?.message));
    aplicar();
    proximaNegociacao(pc).then(() => sender.track === track && aplicar());
  }
}
