<script setup>
// Menu de uma pessoa no canal de voz (clique no nome na lista do canal, ou botão direito / toque longo no palco):
// volume só para mim (0–200%), silenciar só para mim e, para admins, silenciar para todos e tirar da voz.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { menuVoz } from '../estado-ui.js';
import { agir, nomeNoGrupo } from '../util.js';
import { podeModerar } from '../../core/estado.js';
import { VOLUME_MAX } from '../../app/voz.js';

const { app } = usarApp();
const pop = ref(null);
const posicao = ref(null);

const info = doApp(() => {
  const m = menuVoz.value;
  if (!m) return null;
  const estado = app.grupo(m.grupo)?.estado;
  if (!estado) return null;
  return {
    nome: nomeNoGrupo(estado, m.autor),
    volume: Math.round(app.voz.volumeDe(m.autor) * 100),
    mutado: app.voz.mutadoPorMim(m.autor),
    sonsMutados: app.voz.sonsMutadosPorMim(m.autor),
    silenciado: app.silenciadoNaVoz(m.grupo, m.autor),
    moderar: podeModerar(estado, app.eu, m.autor),
    naVoz: app.participantesVoz(m.grupo, m.canal).some((p) => p.autor === m.autor),
  };
});
const max = VOLUME_MAX * 100;

// Saiu da voz enquanto o menu estava aberto: fecha.
watch(info, (i) => menuVoz.value && (!i || !i.naVoz) && fechar());

watch(menuVoz, async (m) => {
  posicao.value = null;
  if (!m) return;
  await nextTick();
  if (!pop.value) return;
  const { width, height } = pop.value.getBoundingClientRect();
  posicao.value = {
    left: `${Math.max(8, Math.min(m.x, innerWidth - width - 8))}px`,
    top: `${Math.max(8, Math.min(m.y, innerHeight - height - 8))}px`,
  };
});

const fechar = () => (menuVoz.value = null);
const volume = computed({
  get: () => info.value?.volume ?? 100,
  set: (v) => agir(() => app.voz.definirVolume(menuVoz.value.autor, Number(v) / 100)),
});

const alternarMutado = () => agir(() => app.voz.alternarMutadoPorMim(menuVoz.value.autor));
const alternarSons = () => agir(() => app.voz.alternarSonsMutadosPorMim(menuVoz.value.autor));
function silenciar() {
  const { grupo, autor } = menuVoz.value;
  agir(() => app.silenciarVoz(grupo, autor, !info.value.silenciado));
}
function desconectar() {
  const { grupo, autor, canal } = menuVoz.value;
  fechar();
  agir(() => app.expulsarVoz(grupo, autor, canal));
}

const fora = (ev) => menuVoz.value && pop.value && !pop.value.contains(ev.target) && fechar();
const esc = (ev) => ev.key === 'Escape' && menuVoz.value && (ev.stopPropagation(), fechar());
document.addEventListener('pointerdown', fora, true);
document.addEventListener('keydown', esc, true);
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', fora, true);
  document.removeEventListener('keydown', esc, true);
});

const item = 'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-fundo-3 toque:py-2.5';
</script>

<template>
  <div
    v-if="menuVoz && info"
    ref="pop"
    class="fixed z-50 w-64 rounded-lg border border-fundo-0 bg-fundo-0 p-2 shadow-[0_8px_24px_#0008]"
    :class="!posicao && 'invisible'"
    :style="posicao"
    role="menu"
    :aria-label="`Voz de ${info.nome}`"
  >
    <div class="truncate px-2 pt-1 pb-2 text-sm font-semibold">{{ info.nome }}</div>
    <label class="block px-2 pb-2">
      <span class="flex justify-between text-xs text-texto-fraco">
        <span>Volume (só para você)</span><span>{{ volume }}%</span>
      </span>
      <input v-model.number="volume" type="range" min="0" :max="max" step="5" class="mt-1 w-full accent-destaque" :disabled="info.mutado" />
    </label>
    <button type="button" role="menuitemcheckbox" :aria-checked="info.mutado" :class="item" @click="alternarMutado">
      <span :class="info.mutado ? 'icon-[lucide--volume-2]' : 'icon-[lucide--volume-x]'"></span>
      <span class="flex-1">{{ info.mutado ? 'Voltar a ouvir' : 'Silenciar para mim' }}</span>
    </button>
    <button
      type="button"
      role="menuitemcheckbox"
      :aria-checked="info.sonsMutados"
      :class="item"
      title="Não tocar os efeitos sonoros (soundboard) que esta pessoa tocar. O efeito de voz dela vem embutido na voz e não dá para tirar."
      @click="alternarSons"
    >
      <span :class="info.sonsMutados ? 'icon-[lucide--music]' : 'icon-[lucide--bell-off]'"></span>
      <span class="flex-1">{{ info.sonsMutados ? 'Voltar a ouvir efeitos' : 'Silenciar efeitos para mim' }}</span>
    </button>
    <template v-if="info.moderar">
      <div class="mx-2 my-1 border-t border-fundo-3" />
      <div class="px-2 pt-1 text-[11px] font-bold text-texto-fraco">MODERAÇÃO</div>
      <button type="button" role="menuitem" :class="item" @click="silenciar">
        <span :class="info.silenciado ? 'icon-[lucide--mic]' : 'icon-[lucide--ban]'"></span>
        {{ info.silenciado ? 'Permitir falar' : 'Silenciar para todos' }}
      </button>
      <button type="button" role="menuitem" :class="[item, 'text-perigo']" @click="desconectar"><span class="icon-[lucide--phone-off]"></span> Desconectar da voz</button>
    </template>
  </div>
</template>
