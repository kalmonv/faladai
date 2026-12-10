<script setup>
// Estado das conexões de cada grupo, atualizado a cada 2 segundos.
import { onBeforeUnmount, onMounted, shallowRef } from 'vue';
import { usarApp } from '../contexto.js';
import { curta } from '../../core/identidade.js';
import Bloco from '../comum/Bloco.vue';

const { app } = usarApp();
const grupos = shallowRef(null);

async function atualizar() {
  const lista = await app.diagnostico();
  grupos.value = lista.map((g) => ({
    ...g,
    peers: g.peers.map((p) => {
      const estado = app.grupos.get(g.id)?.estado;
      const nome = (p.autor && estado?.membros.get(p.autor)?.nome) || (p.autor ? curta(p.autor) : p.peerId.slice(0, 8));
      const conexao = p.conexao === 'relay' ? 'via TURN' : p.conexao === 'direta' ? 'direta' : '? conexão';
      return { id: p.peerId, texto: `${nome} · ${conexao} · ${p.latencia ? `${Math.round(p.latencia)} ms` : '— ms'}` };
    }),
  }));
}

let timer;
onMounted(() => {
  atualizar();
  timer = setInterval(atualizar, 2000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <Bloco titulo="Diagnóstico">
    <p class="ajuda">Atualiza a cada 2 segundos.</p>
    <p v-if="grupos && !grupos.length" class="ajuda">Você ainda não está em nenhum grupo.</p>
    <div v-for="g in grupos" :key="g.id" class="w-full rounded-xl border border-borda bg-fundo-0 px-3 py-2.5">
      <strong>{{ g.nome ?? 'Sincronizando…' }}</strong>
      <span class="ajuda"> — trackers {{ g.trackersOk }}/{{ g.trackersTotal }}, {{ g.peers.length }} peer(s)</span>
      <div v-for="p in g.peers" :key="p.id" class="pt-0.5 pl-3 text-[13px] text-texto-fraco">{{ p.texto }}</div>
    </div>
  </Bloco>
</template>
