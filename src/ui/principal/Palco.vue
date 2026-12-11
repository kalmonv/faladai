<script setup>
// Vídeos do canal de voz: telas compartilhadas primeiro, depois as pessoas (câmera ou avatar grande).
// Clique destaca um quadro; duplo clique abre em tela cheia.
// A tela dos outros é sob demanda: o quadro dela aparece com um botão "Assistir" e só então o vídeo é pedido.
//
// Tamanho dos quadros: calculado em JS a partir do espaço do <main> (sem barra de rolagem). O palco usa até
// 45% da altura (70% com um quadro em destaque); escolhe o número de colunas que deixa os quadros 16:9 maiores.
// Em destaque: o quadro escolhido ocupa a largura e o resto da altura, e os outros vão numa faixa embaixo.
// O vídeo é absoluto sobre o quadro com object-contain: telas de qualquer proporção cabem inteiras.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { abrirMenuVoz } from '../estado-ui.js';
import { corDe, nomeNoGrupo } from '../util.js';
import { urlDaFoto } from '../fotos.js';
import Avatar from '../comum/Avatar.vue';
import VideoStream from '../comum/VideoStream.vue';

const { app, falando } = usarApp();
const foco = ref(null);
const grupoVoz = doApp(() => app.voz.atual?.grupo ?? null);

const quadros = doApp(() => {
  const voz = app.voz.atual;
  if (!voz) return [];
  const estado = app.grupo(voz.grupo)?.estado;
  const participantes = app.participantesVoz(voz.grupo, voz.canal);
  const videos = app.voz.videos();
  const camera = new Map(videos.filter((v) => v.tipo === 'camera').map((v) => [v.peerId, v]));
  const autorDe = new Map(participantes.map((p) => [p.chave, p.autor]));
  const rotulo = (chave) => (estado ? nomeNoGrupo(estado, autorDe.get(chave) ?? '?') : '?');

  // Telas vêm da presença (quem anunciou que compartilha), não dos vídeos recebidos: a dos outros só chega se eu pedir.
  const tela = new Map(videos.filter((v) => v.tipo === 'tela').map((v) => [v.peerId, v]));
  const telas = participantes
    .filter((p) => p.tela)
    .map((p) => {
      const eu = p.chave === 'eu';
      const assistindo = eu || app.voz.assistindoA(p.chave, 'tela');
      return {
        id: `tela:${p.chave}`,
        stream: assistindo ? (tela.get(p.chave)?.stream ?? null) : null,
        tela: eu ? null : { peerId: p.chave, assistindo },
        icone: 'icon-[lucide--monitor-up]',
        texto: eu ? 'Sua tela' : 'Tela de ' + rotulo(p.chave),
      };
    });
  const pessoas = participantes.map((p) => {
    const cam = camera.get(p.chave);
    const eu = p.chave === 'eu';
    // Sem câmera, o quadro leva o fundo do perfil da pessoa (como no cartão de perfil); sem fundo, a cor dela.
    const meta = cam ? null : eu ? app.fundo : (estado?.membros.get(p.autor)?.fundo ?? null);
    // Até a imagem chegar, a miniatura do perfil assinado (rascunho), se houver.
    const url = meta ? (urlDaFoto(app, voz.grupo, meta, eu ? null : p.autor) ?? meta.mini ?? null) : null;
    return {
      fundo: cam
        ? null
        : url
          ? { backgroundImage: `url(${url})`, backgroundSize: 'cover', backgroundPosition: 'center' }
          : { background: `linear-gradient(135deg, ${corDe(p.autor)}, var(--a1))` },
      id: cam ? cam.chave : `p:${p.chave}`,
      stream: cam?.stream ?? null,
      espelho: !!cam && p.chave === 'eu',
      falante: p.chave,
      som: app.voz.somDe(p.chave), // tocando um efeito sonoro agora: { emoji, id } | null
      autor: p.autor,
      eu: p.chave === 'eu',
      texto: rotulo(p.chave),
      icone: p.silenciado ? 'icon-[lucide--ban]' : p.surdo ? 'icon-[lucide--headphone-off]' : p.semMic ? 'icon-[lucide--ear]' : p.mudo ? 'icon-[lucide--mic-off]' : p.mutadoPorMim ? 'icon-[lucide--volume-x]' : '',
    };
  });
  return [...telas, ...pessoas];
});

// Quem parou de transmitir (ou saiu) perde o destaque.
watch(quadros, (q) => {
  if (foco.value && !q.some((x) => x.id === foco.value)) foco.value = null;
});

// ---------- tamanho dos quadros ----------

const PROPORCAO = 16 / 9;
const ESPACO = 8; // gap-2 entre quadros e p-2 em volta
const MAX_SO_AVATARES = 320; // sem nenhum vídeo, quadros menores: o palco não toma metade do chat
const MIN = 80;

const raiz = ref(null);
const area = ref({ w: 0, h: 0 }); // tamanho do <main> em que o palco está
let observador = null;
watch(raiz, (el) => {
  observador?.disconnect();
  observador = null;
  const pai = el?.parentElement;
  if (!pai || typeof ResizeObserver === 'undefined') return;
  const medir = () => (area.value = { w: pai.clientWidth, h: pai.clientHeight });
  medir();
  observador = new ResizeObserver(medir);
  observador.observe(pai);
}, { flush: 'post' }); // depois do DOM: o ref do <section> já está ligado
onBeforeUnmount(() => observador?.disconnect());

/** Colunas que deixam n quadros 16:9 maiores dentro de W×H (empate: menos linhas, palco mais baixo). */
function grade(n, W, H, maxW) {
  let melhor = null;
  for (let cols = 1; cols <= n; cols++) {
    const linhas = Math.ceil(n / cols);
    const w = Math.min((W - ESPACO * (cols - 1)) / cols, ((H - ESPACO * (linhas - 1)) / linhas) * PROPORCAO, maxW);
    if (!melhor || w > melhor.w + 0.5 || (Math.abs(w - melhor.w) <= 0.5 && linhas < melhor.linhas)) melhor = { linhas, w };
  }
  return melhor.w;
}

/** quadro.id -> { width, height } em px; null até medir. */
const tamanhos = computed(() => {
  const q = quadros.value;
  const W = area.value.w - 2 * ESPACO;
  if (!q.length || W <= 0) return null;
  const H = area.value.h * (foco.value ? 0.7 : 0.45) - 2 * ESPACO;
  const px = (w, h = w / PROPORCAO) => ({ width: `${Math.max(MIN, Math.floor(w))}px`, height: `${Math.max(MIN / PROPORCAO, Math.floor(h))}px` });
  const mapa = new Map();

  if (foco.value) {
    const outros = q.filter((x) => x.id !== foco.value);
    const faixa = outros.length ? Math.min(90, H * 0.25) : 0; // altura da faixa de baixo
    mapa.set(foco.value, px(W, H - (outros.length ? faixa + ESPACO : 0)));
    const w = Math.min(faixa * PROPORCAO, (W - ESPACO * (outros.length - 1)) / outros.length);
    for (const x of outros) mapa.set(x.id, px(w));
    return mapa;
  }
  const w = grade(q.length, W, H, q.some((x) => x.stream) ? Infinity : MAX_SO_AVATARES);
  for (const x of q) mapa.set(x.id, px(w));
  return mapa;
});

const comFoco = computed(() => !!foco.value);
// Em destaque, o quadro escolhido vem primeiro (ocupa a linha de cima; os outros ficam na faixa de baixo).
const exibidos = computed(() => {
  const q = quadros.value;
  const i = q.findIndex((x) => x.id === foco.value);
  return i <= 0 ? q : [q[i], ...q.slice(0, i), ...q.slice(i + 1)];
});
const alternarFoco = (id) => (foco.value = foco.value === id ? null : id);
const telaCheia = (ev) => ev.currentTarget.requestFullscreen?.();
const assistir = (t) => app.voz.assistir(t.peerId, 'tela');
const pararDeAssistir = (q) => {
  if (foco.value === q.id) foco.value = null;
  app.voz.pararDeAssistir(q.tela.peerId, 'tela');
};
// Botão direito (ou toque longo): volume e opções de quem está no quadro.
const menu = (ev, q) => q.autor && !q.eu && abrirMenuVoz(ev, grupoVoz.value, app.voz.atual?.canal, q.autor);
</script>

<template>
  <section
    v-if="quadros.length"
    ref="raiz"
    class="flex flex-none flex-wrap content-center justify-center gap-2 overflow-hidden border-b border-borda bg-palco/85 p-2"
    :class="!tamanhos && 'invisible'"
  >
    <div
      v-for="q in exibidos"
      :key="q.id"
      class="relative grid flex-none cursor-pointer place-items-center overflow-hidden rounded-xl border border-white/10 bg-[color-mix(in_oklab,var(--a1)_18%,#11141b)] transition-shadow"
      :class="[
        q.som
          ? 'shadow-[0_0_18px_-2px_var(--color-som)] outline-3 -outline-offset-3 outline-som'
          : q.falante && falando.has(q.falante) && 'shadow-[0_0_18px_-2px_var(--color-sucesso)] outline-3 -outline-offset-3 outline-sucesso',
      ]"
      :style="[q.fundo, tamanhos?.get(q.id)]"
      :title="q.autor && !q.eu ? 'Clique para destacar; duplo clique para tela cheia; botão direito para volume e opções' : 'Clique para destacar; duplo clique para tela cheia'"
      @click="alternarFoco(q.id)"
      @contextmenu.prevent="menu($event, q)"
      @dblclick="telaCheia"
    >
      <!-- Véu escuro sobre o fundo: avatar, nome e anel de fala legíveis em qualquer imagem. -->
      <div v-if="q.fundo" class="pointer-events-none absolute inset-0 bg-black/45"></div>
      <VideoStream v-if="q.stream":stream="q.stream" :espelho="q.espelho" />
      <Avatar v-else-if="!q.tela" :pub="q.autor" :nome="q.texto" :grupo="grupoVoz" :falante="q.falante" tamanho="aspect-square h-[55%] max-h-18 text-2xl" />
      <button
        v-else-if="!q.tela.assistindo"
        type="button"
        class="flex flex-col items-center gap-1.5 rounded-xl border border-white/15 bg-black/40 px-4 py-2.5 text-sm text-white backdrop-blur-sm hover:bg-black/60"
        title="Começar a receber esta tela"
        @click.stop="assistir(q.tela)"
        @dblclick.stop
      >
        <span class="icon-[lucide--monitor-play] text-3xl"></span>Assistir
      </button>
      <div v-else class="flex flex-col items-center gap-1.5 text-sm text-white/70">
        <span class="icon-[lucide--loader-circle] animate-spin text-3xl"></span>Conectando…
      </div>
      <!-- Fora da cadeia v-if acima (senão a quebra). Com câmera não há Avatar: o balão do efeito sonoro vai no canto do quadro. -->
      <span
        v-if="q.stream && q.som"
        :key="q.som.id"
        class="pointer-events-none absolute top-2 right-2 grid min-w-8 animate-balao-som place-items-center rounded-full border border-som bg-black/70 px-1 text-lg leading-8 shadow"
        aria-hidden="true"
      >
        <template v-if="q.som.emoji">{{ q.som.emoji }}</template>
        <span v-else class="icon-[lucide--music] text-som"></span>
      </span>
      <button
        v-if="q.tela?.assistindo"
        type="button"
        class="absolute top-2 right-2 grid size-8 place-items-center rounded-lg bg-black/55 text-white backdrop-blur-sm hover:bg-black/80"
        title="Parar de assistir"
        aria-label="Parar de assistir"
        @click.stop="pararDeAssistir(q)"
        @dblclick.stop
      >
        <span class="icon-[lucide--eye-off]"></span>
      </button>
      <div class="absolute bottom-2 left-2 max-w-[calc(100%-16px)] truncate rounded-lg bg-black/55 px-2 py-0.5 text-[13px] text-white backdrop-blur-sm">
        <span v-if="q.icone" class="mr-1" :class="q.icone"></span>{{ q.texto }}
      </div>
    </div>
  </section>
</template>
