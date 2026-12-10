<script setup>
// Tema visual (Glass / Aurora). Preferência deste aparelho: muda na hora e fica no localStorage (ver tema.js).
import { tema, ESPACOS } from '../tema.js';
import Bloco from '../comum/Bloco.vue';
import Interruptor from '../comum/Interruptor.vue';
</script>

<template>
  <p class="ajuda">Vale só para este aparelho: cada celular ou computador guarda o seu.</p>

  <Bloco titulo="Prévia">
    <!-- Miniatura do app com o tema atual: aurora, painéis de vidro e balões. -->
    <div class="relative h-44 overflow-hidden rounded-2xl border border-borda bg-base" aria-hidden="true">
      <div class="absolute -top-1/2 -left-1/4 size-[110%] rounded-full bg-[radial-gradient(closest-side,var(--a1),transparent)] opacity-[var(--aurora-opacidade)]"></div>
      <div class="absolute -right-1/4 -bottom-1/2 size-[110%] rounded-full bg-[radial-gradient(closest-side,var(--a2),transparent)] opacity-[var(--aurora-opacidade)]"></div>
      <div class="absolute top-0 left-1/3 size-[70%] rounded-full bg-[radial-gradient(closest-side,var(--a3),transparent)] opacity-[var(--aurora-opacidade)]"></div>
      <div class="relative flex h-full gap-2 p-3">
        <div class="vidro flex w-11 flex-col items-center gap-1.5 rounded-xl py-2">
          <span class="size-6 rounded-lg bg-destaque"></span>
          <span class="size-6 rounded-lg bg-fundo-3"></span>
          <span class="size-6 rounded-lg bg-fundo-3"></span>
        </div>
        <div class="vidro flex min-w-0 flex-1 flex-col justify-end gap-1.5 rounded-xl p-3 text-xs">
          <div class="vidro-forte self-start rounded-xl rounded-tl-sm px-3 py-1.5">Fala aí! 👋</div>
          <div class="self-end rounded-xl rounded-tr-sm bg-destaque px-3 py-1.5 text-white">Tô na Taverna 🎲</div>
          <div class="vidro-forte mt-1 rounded-lg px-3 py-1.5 text-texto-fraco">Fala aí em #geral</div>
        </div>
      </div>
    </div>
  </Bloco>

  <Bloco titulo="Espaço">
    <div class="flex flex-wrap gap-4" role="radiogroup" aria-label="Espaço">
      <button
        v-for="e in ESPACOS"
        :key="e.id"
        type="button"
        role="radio"
        :aria-checked="tema.espaco === e.id"
        class="group flex w-16 flex-col items-center gap-1.5 text-xs"
        :class="tema.espaco === e.id ? 'text-texto' : 'text-texto-fraco hover:text-texto'"
        @click="tema.espaco = e.id"
      >
        <span
          :data-espaco="e.id"
          class="size-10 rounded-full bg-[conic-gradient(var(--a1),var(--a2),var(--a3),var(--a4),var(--a1))] ring-offset-2 ring-offset-base transition-transform group-hover:scale-105"
          :class="tema.espaco === e.id ? 'scale-110 ring-2 ring-texto' : ''"
        ></span>
        {{ e.nome }}
      </button>
    </div>
    <p class="ajuda">Muda as cores do fundo e dos destaques.</p>
  </Bloco>

  <Bloco titulo="Modo">
    <Interruptor :ligado="tema.claro" rotulo="Modo claro" descricao="Fundo claro, em tons pastéis." :ao-mudar="(v) => (tema.claro = v)" />
    <Interruptor
      :ligado="tema.leve"
      rotulo="Modo leve"
      descricao="Painéis sólidos, sem desfoque nem animação: gasta menos bateria e roda bem em celular mais simples. Desligue para o efeito de vidro."
      :ao-mudar="(v) => (tema.leve = v)"
    />
  </Bloco>
</template>
