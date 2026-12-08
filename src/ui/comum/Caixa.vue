<script setup>
// Caixa de marcar com rótulo (v-model).
const marcado = defineModel({ type: Boolean, default: false });
defineProps({ rotulo: { type: String, required: true } });
</script>

<template>
  <label class="flex cursor-pointer items-center gap-2 text-sm">
    <input v-model="marcado" type="checkbox" class="size-4 flex-none accent-destaque" />
    <span>{{ rotulo }}</span>
  </label>
</template>
