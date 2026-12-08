<script setup>
// <video> ligado a um MediaStream. Sempre mudo: o áudio (microfone e som da tela) é tocado pelo módulo de voz.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({ stream: { type: Object, required: true }, espelho: Boolean });
const video = ref(null);

const ligar = () => {
  if (!video.value) return;
  video.value.muted = true;
  if (video.value.srcObject !== props.stream) video.value.srcObject = props.stream;
};
onMounted(ligar);
watch(() => props.stream, ligar);
onBeforeUnmount(() => video.value && (video.value.srcObject = null));
</script>

<template>
  <video ref="video" autoplay playsinline muted class="size-full bg-black object-contain" :class="espelho && '-scale-x-100'" />
</template>
