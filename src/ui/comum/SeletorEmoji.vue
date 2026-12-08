<script setup>
// Popup com emojis comuns + campo para colar qualquer emoji. Fecha ao escolher, ao clicar fora ou com Esc.
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { seletorEmoji } from '../estado-ui.js';

const EMOJIS = [
  '👍', '👎', '❤️', '😂', '😮', '😢', '😡', '🎉',
  '🔥', '👀', '🙏', '👏', '💯', '✅', '❌', '🤔',
  '😍', '😎', '🥲', '😭', '🤣', '🙌', '💀', '🚀',
];

const pop = ref(null);
const outro = ref('');
const posicao = ref(null); // null até medir o popup (evita piscar no lugar errado)

watch(seletorEmoji, async (s) => {
  outro.value = '';
  posicao.value = null;
  if (!s) return;
  await nextTick();
  const { width, height } = pop.value.getBoundingClientRect();
  const r = s.rect;
  posicao.value = {
    left: `${Math.max(8, Math.min(r.right - width, innerWidth - width - 8))}px`,
    top: `${r.top - height - 6 > 8 ? r.top - height - 6 : r.bottom + 6}px`,
  };
});

const fechar = () => (seletorEmoji.value = null);

function escolher(emoji) {
  const s = seletorEmoji.value;
  fechar();
  s?.aoEscolher(emoji);
}

const fora = (ev) => seletorEmoji.value && pop.value && !pop.value.contains(ev.target) && fechar();
const esc = (ev) => ev.key === 'Escape' && seletorEmoji.value && (ev.stopPropagation(), fechar());
document.addEventListener('pointerdown', fora, true);
document.addEventListener('keydown', esc, true);
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', fora, true);
  document.removeEventListener('keydown', esc, true);
});
</script>

<template>
  <div
    v-if="seletorEmoji"
    ref="pop"
    class="fixed z-50 w-72 rounded-lg border border-fundo-0 bg-fundo-1 p-2 shadow-[0_8px_24px_#0008]"
    :class="!posicao && 'invisible'"
    :style="posicao"
  >
    <div class="grid grid-cols-8 gap-0.5">
      <button v-for="e in EMOJIS" :key="e" type="button" class="rounded py-1 text-xl hover:bg-fundo-3" @click="escolher(e)">{{ e }}</button>
    </div>
    <form @submit.prevent="outro.trim() && escolher(outro.trim())">
      <input v-model="outro" class="campo mt-2 w-full py-1.5" placeholder="Ou cole um emoji" maxlength="16" />
    </form>
  </div>
</template>
