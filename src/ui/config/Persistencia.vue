<script setup>
import { onMounted, ref } from 'vue';
import { usarApp } from '../contexto.js';
import Bloco from '../comum/Bloco.vue';

const { app } = usarApp();
const persistente = ref(undefined); // undefined = verificando; null = navegador não informa

const atualizar = async () => (persistente.value = (await app.infoArmazenamento()).persistente);
onMounted(atualizar);

async function proteger() {
  const ok = await app.pedirPersistencia();
  if (!ok) alert('O navegador recusou. Instalar o app (PWA) ou usá-lo com frequência costuma permitir. Faça um backup de qualquer forma.');
  atualizar();
}
</script>

<template>
  <Bloco titulo="Proteção dos dados">
    <p class="ajuda">
      <template v-if="persistente === undefined">Verificando…</template>
      <template v-else-if="persistente === null">Este navegador não informa se os dados estão protegidos.</template>
      <template v-else-if="persistente"><span class="icon-[lucide--circle-check] text-sucesso"></span> Protegido: o navegador não apagará os dados do app sozinho.</template>
      <template v-else><span class="icon-[lucide--triangle-alert] text-alerta"></span> Não protegido: se faltar espaço, o navegador pode apagar os dados do app (inclusive sua identidade).</template>
    </p>
    <button v-if="persistente === false" type="button" class="btn btn-md self-start" @click="proteger">Proteger dados</button>
  </Bloco>
</template>
