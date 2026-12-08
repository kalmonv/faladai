<script setup>
import { usarApp, doApp } from '../contexto.js';
import { nav, pedirTexto, selecionar } from '../estado-ui.js';
import { iniciais } from '../util.js';

const { app } = usarApp();
const grupos = doApp(() => app.listaGrupos());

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
    <button
      v-for="gr in grupos"
      :key="gr.id"
      type="button"
      :title="gr.estado.nome ?? 'Sincronizando…'"
      :class="[
        base,
        gr.id === nav.grupo ? 'rounded-2xl bg-destaque text-white' : 'rounded-full bg-fundo-2 hover:rounded-2xl hover:bg-destaque hover:text-white',
      ]"
      @click="selecionar(gr.id)"
    >
      {{ iniciais(gr.estado.nome) }}
    </button>
    <button type="button" title="Criar grupo" :class="[base, 'rounded-full bg-fundo-2 text-[22px] text-sucesso hover:rounded-2xl hover:bg-sucesso hover:text-white']" @click="criarGrupo">
      +
    </button>
    <button type="button" title="Entrar com convite" :class="[base, 'rounded-full bg-fundo-2 text-[22px] text-sucesso hover:rounded-2xl hover:bg-sucesso hover:text-white']" @click="entrarConvite">
      ⇲
    </button>
  </nav>
</template>
