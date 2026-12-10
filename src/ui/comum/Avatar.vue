<script setup>
// Avatar: a foto de perfil (se houver) ou as iniciais na cor da chave.
// `falante`: anel verde enquanto a pessoa fala; laranja (e um balão com o emoji) enquanto toca um efeito sonoro
// que está tocando aqui. `status`: bolinha de presença no canto.
import { computed } from 'vue';
import { usarApp } from '../contexto.js';
import { corDe, iniciais } from '../util.js';
import { urlDaFoto } from '../fotos.js';

const props = defineProps({
  pub: { type: String, default: '?' },
  nome: { type: String, default: null },
  grupo: { type: String, default: null }, // de onde vem a foto (estado do grupo) e de quem baixar
  foto: { type: Object, default: undefined }, // a foto já conhecida (cartão de perfil, contatos); sem ela, a do grupo
  tamanho: { type: String, default: 'size-10 text-sm' },
  falante: { type: String, default: null }, // chave de voz ('eu' ou peerId)
  status: { type: String, default: null }, // 'online' | 'ausente' | 'ocupado' | null (sem bolinha)
  semAnel: Boolean,
});

const { app, tick, falando } = usarApp();
const fala = computed(() => !!props.falante && (tick.value, !!app.voz.atual) && falando.value.has(props.falante));
const som = computed(() => (props.falante && (tick.value, app.voz.atual) ? app.voz.somDe(props.falante) : null));
// Tocando um som vale mais que falando: deixa claro que o barulho é o efeito, não a voz.
const anel = computed(() =>
  // Anel com um "respiro" sólido (--f1) entre o avatar e a cor, e um brilho suave em volta.
  props.semAnel
    ? null
    : som.value
      ? 'shadow-[0_0_0_2px_var(--f1),0_0_0_4px_var(--color-som),0_0_14px_2px_var(--color-som)]'
      : fala.value
        ? 'shadow-[0_0_0_2px_var(--f1),0_0_0_4px_var(--color-sucesso),0_0_14px_2px_var(--color-sucesso)]'
        : null,
);
const foto = computed(() => {
  tick.value;
  const f = props.pub === app.eu ? app.foto : props.foto !== undefined ? props.foto : app.grupos.get(props.grupo)?.estado.membros.get(props.pub)?.foto;
  return urlDaFoto(app, props.grupo, f ?? null, props.pub);
});

const COR_STATUS = { online: 'bg-sucesso', ausente: 'bg-alerta', ocupado: 'bg-perigo' };
const TITULO_STATUS = { online: 'Disponível', ausente: 'Ausente', ocupado: 'Não perturbe' };
</script>

<template>
  <div class="relative flex-none" :class="tamanho">
    <div
      class="grid size-full place-items-center overflow-hidden rounded-full font-semibold text-white transition-shadow"
      :class="anel"
      :style="foto ? null : { background: corDe(pub) }"
    >
      <img v-if="foto" :src="foto" alt="" class="size-full object-cover" draggable="false" />
      <template v-else>{{ iniciais(nome) }}</template>
    </div>
    <span
      v-if="status && COR_STATUS[status]"
      class="absolute -right-0.5 -bottom-0.5 size-[38%] max-h-3.5 max-w-3.5 min-h-2 min-w-2 rounded-full border-2 border-[var(--f1)]"
      :class="COR_STATUS[status]"
      :title="TITULO_STATUS[status]"
    />
    <!-- :key = um balão novo (e a animação de novo) a cada som. -->
    <span
      v-if="som && !semAnel"
      :key="som.id"
      class="pointer-events-none absolute -top-2 -right-2.5 z-10 grid min-w-5 animate-balao-som place-items-center rounded-full border border-som bg-[var(--f2)] px-0.5 text-xs leading-5 shadow"
      aria-hidden="true"
    >
      <template v-if="som.emoji">{{ som.emoji }}</template>
      <span v-else class="icon-[lucide--music] text-som"></span>
    </span>
  </div>
</template>
