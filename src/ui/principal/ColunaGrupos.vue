<script setup>
import { usarApp, doApp } from '../contexto.js';
import { nav, pedirTexto, selecionar } from '../estado-ui.js';
import { iniciais } from '../util.js';

const { app } = usarApp();
const grupos = doApp(() => app.listaGrupos().map((g) => ({ ...g, naoLidas: app.naoLidas(g.id) })));

async function criarGrupo() {
  const nome = await pedirTexto('Nome do novo grupo', { botao: 'Criar' });
  if (!nome) return;
  try {
    selecionar(await app.criarGrupo(nome));
  } catch (err) {
    alert(err.message);
  }
}

async function entrarConvite() {
  const texto = await pedirTexto('Cole o link ou código de convite', { botao: 'Entrar' });
  if (!texto) return;
  try {
    selecionar(await app.entrarPorConvite(texto));
  } catch (err) {
    alert(err.message);
  }
}

const base = 'grid size-12 flex-none place-items-center font-semibold transition-all';
</script>

<template>
  <nav class="flex flex-col items-center gap-2 overflow-y-auto bg-fundo-0 py-3">
    <div v-for="gr in grupos" :key="gr.id" class="relative flex w-full justify-center">
      <!-- marca à esquerda: grupo aberto (alta) ou com mensagens não lidas (bolinha) -->
      <span
        v-if="gr.id === nav.grupo || gr.naoLidas.total"
        class="absolute top-1/2 left-0 w-1 -translate-y-1/2 rounded-r-full bg-white transition-all"
        :class="gr.id === nav.grupo ? 'h-10' : 'h-2'"
      />
      <button
        type="button"
        :title="(gr.estado.nome ?? 'Sincronizando…') + (gr.naoLidas.total ? ` — ${gr.naoLidas.total} não lida(s)` : '')"
        :class="[
          base,
          gr.id === nav.grupo ? 'rounded-2xl bg-destaque text-white' : 'rounded-full bg-fundo-2 hover:rounded-2xl hover:bg-destaque hover:text-white',
        ]"
        @click="selecionar(gr.id)"
      >
        {{ iniciais(gr.estado.nome) }}
      </button>
      <span
        v-if="gr.naoLidas.mencoes"
        class="pointer-events-none absolute right-2 -bottom-0.5 grid min-w-5 place-items-center rounded-full border-[3px] border-fundo-0 bg-perigo px-1 text-[11px] leading-4 font-bold text-white"
      >
        {{ gr.naoLidas.mencoes > 99 ? '99+' : gr.naoLidas.mencoes }}
      </span>
    </div>
    <button type="button" title="Criar grupo" :class="[base, 'rounded-full bg-fundo-2 text-[22px] text-sucesso hover:rounded-2xl hover:bg-sucesso hover:text-white']" @click="criarGrupo">
      <span class="icon-[lucide--plus]"></span>
    </button>
    <button type="button" title="Entrar com convite" :class="[base, 'rounded-full bg-fundo-2 text-[22px] text-sucesso hover:rounded-2xl hover:bg-sucesso hover:text-white']" @click="entrarConvite">
      <span class="icon-[lucide--link]"></span>
    </button>
  </nav>
</template>
