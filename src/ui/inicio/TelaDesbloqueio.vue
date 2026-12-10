<script setup>
// Identidade protegida pela senha do aparelho: pede a senha antes de abrir os grupos.
import { onMounted, ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import Avatar from '../comum/Avatar.vue';

const { app } = usarApp();
const quem = doApp(() => app.bloqueado);
const senha = ref('');
const erro = ref('');
const abrindo = ref(false);
const esqueci = ref(false);
const campo = ref(null);
onMounted(() => campo.value?.focus());

async function abrir() {
  erro.value = '';
  abrindo.value = true;
  try {
    await app.desbloquear(senha.value);
  } catch (err) {
    erro.value = err.message;
    senha.value = '';
    campo.value?.focus();
  } finally {
    abrindo.value = false;
  }
}

async function apagar() {
  if (!confirm('Apagar este perfil neste aparelho (identidade, grupos e conversas guardadas aqui)? Não dá para desfazer.')) return;
  await app.apagarPerfil();
  location.reload();
}
</script>

<template>
  <!-- Sem fundo próprio: a aurora aparece atrás do cartão. -->
  <div class="grid min-h-full place-items-center p-6">
    <section class="dialogo flex w-full max-w-sm flex-col items-center gap-4 p-6">
      <div class="rounded-full p-1 shadow-[0_0_30px_-6px_var(--a1)] ring-2 ring-[color-mix(in_oklab,var(--a1)_60%,transparent)]">
        <Avatar :pub="quem?.pub" :nome="quem?.nome" tamanho="size-16 text-xl" />
      </div>
      <h1 class="text-lg font-semibold text-texto">{{ quem?.nome ?? 'faladai' }}</h1>
      <form class="flex w-full flex-col gap-3" @submit.prevent="abrir">
        <label for="senha-aparelho" class="text-sm text-texto-fraco">Senha deste aparelho</label>
        <input
          id="senha-aparelho"
          ref="campo"
          v-model="senha"
          type="password"
          class="campo py-2.5 text-base"
          autocomplete="current-password"
        />
        <p v-if="erro" class="aviso aviso-erro">{{ erro }}</p>
        <button class="btn btn-md py-2.5 text-base" :disabled="abrindo || !senha">{{ abrindo ? 'Abrindo…' : 'Abrir' }}</button>
      </form>
      <button v-if="!esqueci" type="button" class="text-sm text-link hover:underline" @click="esqueci = true">Esqueci a senha</button>
      <div v-else class="flex flex-col gap-2 text-sm">
        <p class="ajuda">
          Sem conta, não há como recuperar a senha. Se você tem um backup (código da identidade ou arquivo .faladai), apague este
          perfil e restaure o backup na tela de início.
        </p>
        <button type="button" class="btn btn-perigo btn-md" @click="apagar">Apagar este perfil</button>
      </div>
    </section>
  </div>
</template>
