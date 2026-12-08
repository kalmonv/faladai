<script setup>
defineProps({ titulo: { type: String, required: true } });
</script>

<template>
  <section class="flex flex-col gap-2.5 border-b border-borda py-5">
    <h2 class="rotulo-secao">{{ titulo }}</h2>
    <slot />
  </section>
</template>
