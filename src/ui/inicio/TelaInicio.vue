<script setup>
// Tela de início: aparece só no primeiro acesso (perfil sem identidade).
// Apresenta o app, cria a identidade no "Iniciar" ou restaura um backup.
import { nextTick, onMounted, ref } from 'vue';
import { usarApp } from '../contexto.js';
import { instalavel, instalar } from './instalacao.js';
import FormRestaurar from '../FormRestaurar.vue';

defineProps({ convite: Boolean });

const RECURSOS = [
  ['icon-[lucide--key-round]', 'Sem cadastro', 'Nada de e-mail nem senha: sua identidade é uma chave criada neste aparelho.'],
  ['icon-[lucide--link]', 'Direto entre vocês', 'As mensagens vão de aparelho para aparelho, cifradas. Nenhum servidor guarda suas conversas.'],
  ['icon-[lucide--mic]', 'Voz, vídeo e tela', 'Canais de voz com supressão de ruído, câmera e compartilhamento de tela.'],
  ['icon-[lucide--shield]', 'Grupos fechados', 'Quem entra pelo convite só participa depois que um admin aceitar.'],
];

const { app } = usarApp();
const tela = ref('iniciar'); // 'iniciar' | 'restaurar'
const nome = ref('');
const campo = ref(null);
const criando = ref(false);
const erro = ref(null);
const base = import.meta.env.BASE_URL;

async function iniciar() {
  if (!nome.value.trim()) return campo.value?.focus();
  criando.value = true;
  erro.value = null;
  try {
    await app.criarIdentidade(nome.value);
    app.pedirPersistencia().catch(() => {}); // aproveita o clique: navegadores aceitam melhor assim
  } catch (err) {
    // Outra aba criou a identidade ao mesmo tempo: usa a dela.
    if (err?.name === 'ConstraintError') return location.reload();
    erro.value = err.message;
    criando.value = false;
  }
}

async function voltar() {
  tela.value = 'iniciar';
  await nextTick();
  campo.value?.focus();
}

onMounted(() => campo.value?.focus());
</script>

<template>
  <div class="min-h-full overflow-y-auto">
    <div class="mx-auto grid max-w-5xl items-center gap-10 px-6 py-12 md:grid-cols-[1fr_380px] md:py-20">
      <div class="flex flex-col gap-5">
        <header class="flex items-center gap-3 text-2xl font-bold">
          <img :src="`${base}icon.svg`" alt="" width="48" height="48" />
          <span>faladai</span>
          <span class="ml-1 flex items-center gap-1.5 rounded-full border border-borda bg-fundo-1 px-2.5 py-1 text-xs font-medium text-texto-fraco">
            <span class="size-1.5 rounded-full bg-sucesso shadow-[0_0_6px_var(--color-sucesso)]"></span> P2P · sem servidor
          </span>
        </header>
        <h1 class="text-3xl leading-tight font-extrabold text-texto md:text-4xl">
          Converse com seus grupos,
          <span class="bg-linear-to-r from-[var(--a1)] via-[var(--a2)] to-[var(--a3)] bg-clip-text text-transparent">sem conta e sem servidor</span>
          guardando suas conversas.
        </h1>
        <p class="text-base text-texto-fraco">
          Grupos com canais de texto e de voz que funcionam direto entre os aparelhos de quem participa. Nada para cadastrar: escolha um
          apelido e comece.
        </p>
        <ul class="grid gap-3 sm:grid-cols-2">
          <li v-for="[icone, titulo, texto] in RECURSOS" :key="titulo" class="vidro flex gap-3 rounded-2xl p-3.5">
            <!-- ícone num quadrado em degradê com as cores do espaço -->
            <span class="grid size-10 flex-none place-items-center rounded-xl bg-linear-to-br from-[var(--a3)] to-[var(--a1)] text-xl text-white shadow-[0_6px_16px_-8px_var(--a1)]">
              <span :class="icone"></span>
            </span>
            <div>
              <strong class="text-sm text-texto">{{ titulo }}</strong>
              <p class="mt-0.5 text-[13px] text-texto-fraco">{{ texto }}</p>
            </div>
          </li>
        </ul>
        <p class="ajuda">
          Como não há servidor, o histórico de um grupo chega quando alguém dele estiver online. Faça backup em Configurações: sem conta,
          não há "esqueci minha senha".
        </p>
        <button v-if="instalavel" type="button" class="btn btn-sec btn-md self-start" @click="instalar"><span class="icon-[lucide--download]"></span> Instalar app</button>
      </div>

      <section class="dialogo flex flex-col gap-4 p-6">
        <template v-if="tela === 'iniciar'">
          <div v-if="convite" class="rounded-xl border border-destaque/30 bg-destaque/15 px-3 py-2.5 text-sm text-destaque-claro">
            <span class="icon-[lucide--mail] mr-1"></span> Você foi convidado para um grupo. Escolha um apelido para entrar.
          </div>
          <form class="flex flex-col gap-3" @submit.prevent="iniciar">
            <label for="apelido-inicio" class="text-lg font-semibold text-texto">Como quer ser chamado?</label>
            <input
              id="apelido-inicio"
              ref="campo"
              v-model="nome"
              class="campo py-2.5 text-base"
              placeholder="Seu apelido"
              maxlength="32"
              autocomplete="nickname"
            />
            <p v-if="erro" class="aviso aviso-erro">{{ erro }}</p>
            <button class="btn btn-md py-2.5 text-base" :disabled="criando">{{ criando ? 'Criando sua identidade…' : 'Iniciar' }}</button>
          </form>
          <p class="ajuda">Seu apelido aparece para os membros dos seus grupos e pode ser trocado depois.</p>
          <div class="h-px bg-borda" />
          <button type="button" class="self-center text-sm text-link hover:underline" @click="tela = 'restaurar'">
            Já usa o faladai? Restaurar backup
          </button>
        </template>

        <template v-else>
          <button type="button" class="self-start text-sm text-link hover:underline" @click="voltar"><span class="icon-[lucide--arrow-left]"></span> Voltar</button>
          <h2 class="text-lg font-semibold text-texto">Restaurar backup</h2>
          <p class="ajuda">
            Abra o arquivo .faladai (backup completo) ou o código da identidade, gerados em Configurações → Backup no seu outro aparelho.
          </p>
          <FormRestaurar />
        </template>
      </section>
    </div>
  </div>
</template>
