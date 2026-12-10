// Perfis do compartilhamento de tela e ajuste do envio do vídeo na malha P2P.
//
// Quem compartilha escolhe o modo (fica salvo nas configurações):
//   nitidez    texto e código: contentHint 'detail', 15 fps, sob pressão baixa o FPS e mantém a resolução;
//   fluidez    jogos e vídeo: contentHint 'motion', 30 fps, sob pressão baixa a resolução e mantém o FPS;
//   fluidez60  igual, a 60 fps (pede mais banda e CPU: cada espectador recebe uma codificação própria).
// Todos capturam até 1920×1080: uma tela 4K não gasta CPU à toa.
//
// Três partes, por caminhos diferentes do WebRTC:
//   1. captura: restricoesTela() no getDisplayMedia (e applyConstraints ao trocar de modo);
//   2. contentHint da faixa: diz ao encoder o que preservar;
//   3. envio: H.264 primeiro (costuma ter codificação por hardware) e, no sender, maxBitrate, maxFramerate
//      e degradationPreference. O teto padrão do navegador (~2,5 Mbps) não sustenta 1080p em movimento.
// Como em opus.js, o RTCPeerConnection vem dos campos internos do peerlink; sem eles, vale o padrão.

export const MODOS_TELA = ['nitidez', 'fluidez', 'fluidez60'];
export const MODO_TELA_PADRAO = 'fluidez';

export const PERFIS_TELA = {
  nitidez: {
    nome: 'Nitidez',
    descricao: 'Texto e código: imagem nítida, até 15 fps',
    icone: 'icon-[lucide--type]',
    contentHint: 'detail',
    fps: 15,
    maxBitrate: 2_500_000,
    degradacao: 'maintain-resolution',
  },
  fluidez: {
    nome: 'Fluidez',
    descricao: 'Jogos e vídeo: movimento suave, até 30 fps',
    icone: 'icon-[lucide--gauge]',
    contentHint: 'motion',
    fps: 30,
    maxBitrate: 4_000_000,
    degradacao: 'maintain-framerate',
  },
  fluidez60: {
    nome: 'Fluidez 60 fps',
    descricao: 'Jogos rápidos: até 60 fps (pede mais internet e CPU)',
    icone: 'icon-[lucide--zap]',
    contentHint: 'motion',
    fps: 60,
    maxBitrate: 6_000_000,
    degradacao: 'maintain-framerate',
  },
};

export const modoTelaValido = (m) => (MODOS_TELA.includes(m) ? m : MODO_TELA_PADRAO);

const LARGURA_MAX = 1920;
const ALTURA_MAX = 1080;

/** Restrições de vídeo da captura de tela para o modo. */
export function restricoesTela(modo) {
  const { fps } = PERFIS_TELA[modoTelaValido(modo)];
  return {
    width: { ideal: LARGURA_MAX, max: LARGURA_MAX },
    height: { ideal: ALTURA_MAX, max: ALTURA_MAX },
    frameRate: { ideal: fps, max: fps },
  };
}

// Som da tela: é o som da aba ou do sistema, não uma voz. Por isso vai sem o processamento de microfone
// (cancelamento de eco, supressão de ruído e ganho automático estragam música e jogo).
// restrictOwnAudio tira da captura o que o próprio faladai toca (as vozes da chamada). Sem isso, quem
// compartilha a tela inteira com som devolve a cada um a própria voz, atrasada.
export const AUDIO_TELA = {
  restrictOwnAudio: true,
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

/**
 * Opções do getDisplayMedia. selfBrowserSurface 'exclude' tira a aba do faladai do seletor: ela só
 * mostraria a própria chamada e levaria junto o som dela. systemAudio 'include' oferece o som do sistema
 * ao compartilhar a tela inteira (restrictOwnAudio tira dele a chamada, onde o navegador suporta).
 * O navegador ignora as opções que não conhece.
 */
export function opcoesCapturaTela(modo) {
  return {
    video: restricoesTela(modo),
    audio: { ...AUDIO_TELA },
    selfBrowserSurface: 'exclude',
    systemAudio: 'include',
  };
}

/** Lista de codecs com o H.264 na frente (a ordem relativa dos demais, e o fallback, se mantêm). */
export function h264Primeiro(codecs) {
  const h264 = (c) => /\/h264$/i.test(c.mimeType);
  return [...codecs.filter(h264), ...codecs.filter((c) => !h264(c))];
}

function preferirH264(pc, track) {
  const caps = globalThis.RTCRtpReceiver?.getCapabilities?.('video')?.codecs;
  if (!caps?.some((c) => /\/h264$/i.test(c.mimeType))) return;
  const t = pc.getTransceivers?.().find((x) => x.sender?.track === track);
  if (typeof t?.setCodecPreferences !== 'function') return;
  try {
    t.setCodecPreferences(h264Primeiro(caps));
  } catch (err) {
    console.debug('[video] setCodecPreferences', err?.message);
  }
}

async function aplicarNoSender(sender, perfil) {
  const p = sender.getParameters();
  if (!p.encodings?.length) return false;
  const e = p.encodings[0];
  e.maxBitrate = perfil.maxBitrate;
  e.maxFramerate = perfil.fps;
  p.degradationPreference = perfil.degradacao;
  try {
    await sender.setParameters(p);
  } catch {
    // Navegador que não aceita degradationPreference: aplica ao menos o bitrate e o FPS.
    delete p.degradationPreference;
    await sender.setParameters(p);
  }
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
 * Ajusta o vídeo da tela que acabou de ser enviado por `pc`: contentHint, H.264 primeiro (antes da
 * negociação, que o peerlink dispara depois) e os parâmetros do sender (já e de novo ao fim da negociação,
 * quando os `encodings` existem em todos os navegadores). Falhas só são registradas.
 */
export function ajustarEnvioTela(pc, stream, modo) {
  if (!stream?.getVideoTracks) return;
  const perfil = PERFIS_TELA[modoTelaValido(modo)];
  for (const track of stream.getVideoTracks()) {
    if ('contentHint' in track) track.contentHint = perfil.contentHint;
    if (!pc) continue;
    preferirH264(pc, track);
    const sender = pc.getSenders?.().find((s) => s.track === track);
    if (!sender?.getParameters) continue;
    const aplicar = () => aplicarNoSender(sender, perfil).catch((err) => console.debug('[video] setParameters', err?.message));
    aplicar();
    proximaNegociacao(pc).then(() => sender.track === track && aplicar());
  }
}
