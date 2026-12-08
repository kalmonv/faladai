<script setup>
// Escolha de microfone, alto-falante e câmera.
import { computed, onMounted, ref, shallowRef } from 'vue';
import { usarApp, doApp } from '../contexto.js';

const { app } = usarApp();
const md = navigator.mediaDevices;
const suportado = !!md?.enumerateDevices;
const temSaida = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
const lista = shallowRef([]);
const versao = ref(0); // força os <select> a voltar ao valor salvo quando uma troca falha

async function carregar() {
  if (suportado) lista.value = await md.enumerateDevices();
}
onMounted(carregar);

const semNomes = computed(() => lista.value.some((d) => d.deviceId && !d.label) || lista.value.every((d) => !d.label));
const config = doApp(() => ({
  microfoneId: app.config.get('microfoneId'),
  altoFalanteId: app.config.get('altoFalanteId'),
  cameraId: app.config.get('cameraId'),
}));

const SELETORES = [
  { tipo: 'audioinput', chave: 'microfoneId', rotulo: 'Microfone', definir: (id) => app.voz.definirMicrofone(id) },
  { tipo: 'audiooutput', chave: 'altoFalanteId', rotulo: 'Alto-falante', definir: (id) => app.voz.definirAltoFalante(id), desativado: !temSaida },
  { tipo: 'videoinput', chave: 'cameraId', rotulo: 'Câmera', definir: (id) => app.voz.definirCamera(id) },
];

const seletores = computed(() =>
  SELETORES.map((s) => {
    const opcoes = lista.value
      .filter((d) => d.kind === s.tipo && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d, i) => ({ id: d.deviceId, nome: d.label || `${s.rotulo} ${i + 1}` }));
    const atual = config.value[s.chave];
    return { ...s, opcoes, valor: opcoes.some((o) => o.id === atual) ? atual : '' };
  }),
);

async function mudar(s, ev) {
  try {
    await s.definir(ev.target.value || null);
  } catch (err) {
    alert(`Não foi possível usar este dispositivo: ${err.message}`);
    versao.value++;
  }
}

async function mostrarNomes() {
  // O navegador só mostra os nomes depois que você permite o acesso.
  for (const tipo of [{ audio: true }, { video: true }]) {
    try {
      const s = await md.getUserMedia(tipo);
      s.getTracks().forEach((t) => t.stop());
    } catch {}
  }
  carregar();
}
</script>

<template>
  <p v-if="!suportado" class="aviso">Este navegador não permite listar dispositivos aqui (é preciso HTTPS).</p>
  <template v-else>
    <template v-for="s in seletores" :key="s.chave">
      <label class="flex w-full flex-col gap-1.5 text-[13px] text-texto-fraco">
        <span>{{ s.rotulo }}</span>
        <select
          :key="versao"
          class="campo text-texto"
          :value="s.valor"
          :disabled="s.desativado || !s.opcoes.length"
          @change="mudar(s, $event)"
        >
          <option value="">Padrão do sistema</option>
          <option v-for="o in s.opcoes" :key="o.id" :value="o.id">{{ o.nome }}</option>
        </select>
      </label>
      <p v-if="s.chave === 'altoFalanteId' && !temSaida" class="ajuda">Este navegador não permite escolher o alto-falante; usa o padrão do sistema.</p>
    </template>
    <button
      v-if="semNomes"
      type="button"
      class="btn btn-sec btn-md self-start"
      title="O navegador só mostra os nomes depois que você permite o acesso"
      @click="mostrarNomes"
    >
      Mostrar nomes dos dispositivos
    </button>
  </template>
</template>
