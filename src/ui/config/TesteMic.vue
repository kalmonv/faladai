<script setup>
// Medidor de nível do microfone escolhido (sem filtro). Para sozinho ao sair da seção.
import { onBeforeUnmount, ref } from 'vue';
import { usarApp } from '../contexto.js';
import Bloco from '../comum/Bloco.vue';

const { app } = usarApp();
const nivel = ref(0);
const testando = ref(false);
let parar = null;

async function iniciar() {
  try {
    const id = app.config.get('microfoneId');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: id ? { deviceId: { ideal: id } } : true });
    const ctx = new AudioContext();
    const analisador = ctx.createAnalyser();
    analisador.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analisador);
    const buf = new Float32Array(analisador.fftSize);
    let quadro;
    const medir = () => {
      analisador.getFloatTimeDomainData(buf);
      let soma = 0;
      for (const x of buf) soma += x * x;
      nivel.value = Math.min(1, Math.sqrt(soma / buf.length) * 6);
      quadro = requestAnimationFrame(medir);
    };
    medir();
    parar = () => {
      cancelAnimationFrame(quadro);
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
      nivel.value = 0;
      testando.value = false;
      parar = null;
    };
    testando.value = true;
  } catch (err) {
    alert(`Não foi possível abrir o microfone: ${err.message}`);
  }
}

const alternar = () => (parar ? parar() : iniciar());
onBeforeUnmount(() => parar?.());
</script>

<template>
  <Bloco titulo="Teste de microfone">
    <p class="ajuda">Fale algo: a barra deve se mexer. (Mede o microfone sem filtro.)</p>
    <div class="medidor">
      <div class="medidor-nivel" :style="{ width: `${Math.round(nivel * 100)}%` }" />
    </div>
    <button type="button" class="btn btn-md self-start" @click="alternar">{{ testando ? 'Parar teste' : 'Testar microfone' }}</button>
  </Bloco>
</template>
