<script setup>
// Efeito de voz (robô, eco...): escolha (salva entre chamadas) e "Ouvir minha voz" para testar.
import { onBeforeUnmount } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { agir, explicarErroMic } from '../util.js';
import { EFEITOS, NOME_EFEITO } from '../../app/efeitos.js';
import Bloco from '../comum/Bloco.vue';

const { app } = usarApp();
const v = app.voz;

const info = doApp(() => {
  const escolhido = v.efeitoVoz;
  const falhou = escolhido !== 'nenhum' && !!v.microfone && v.efeitoAtivo !== escolhido;
  return {
    escolhido,
    ouvindo: v.ouvindoMinhaVoz,
    naChamada: !!v.atual,
    opcoes: EFEITOS.map((e) => ({ ...e, suportado: v.suportaEfeito(e.id) })),
    status: falhou ? `${NOME_EFEITO[escolhido]} indisponível (${v.erroEfeito ?? 'erro'}) — sua voz está saindo normal.` : '',
  };
});

async function ouvir() {
  try {
    await v.alternarOuvirMinhaVoz();
  } catch (err) {
    // Erros do getUserMedia têm nome próprio (NotAllowedError...); os do efeito são Error comuns.
    alert(err.name && err.name !== 'Error' ? explicarErroMic(err.name) : `Não foi possível ouvir sua voz: ${err.message}`);
  }
}

// Fora da chamada, a prévia abre um microfone só para ela: fecha ao sair das configurações.
onBeforeUnmount(() => {
  if (v.ouvindoMinhaVoz && !v.atual) v.alternarOuvirMinhaVoz();
});
</script>

<template>
  <Bloco titulo="Efeito de voz">
    <p class="ajuda">Muda a sua voz para quem ouve. Fica ligado nas próximas chamadas até você escolher "Normal".</p>
    <div class="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Efeito de voz">
      <button
        v-for="e in info.opcoes"
        :key="e.id"
        type="button"
        role="radio"
        :aria-checked="e.id === info.escolhido"
        :disabled="!e.suportado"
        :title="e.suportado ? e.descricao : 'Este navegador não suporta este efeito'"
        class="flex items-start gap-2 rounded-xl border px-2.5 py-2 text-left text-sm transition-colors disabled:opacity-40"
        :class="e.id === info.escolhido ? 'border-destaque bg-destaque/15 shadow-[0_0_14px_-6px_var(--destaque)]' : 'border-borda bg-fundo-0 hover:bg-hover-msg'"
        @click="agir(() => v.definirEfeito(e.id))"
      >
        <span :class="e.icone" class="mt-0.5 flex-none"></span>
        <span class="min-w-0">
          {{ e.nome }}
          <span class="ajuda block">{{ e.descricao }}</span>
        </span>
      </button>
    </div>
    <p v-if="info.status" class="ajuda text-alerta"><span class="icon-[lucide--triangle-alert] mr-1"></span>{{ info.status }}</p>
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class="btn" :class="!info.ouvindo && 'btn-sec'" @click="ouvir">
        <span :class="info.ouvindo ? 'icon-[lucide--square]' : 'icon-[lucide--headphones]'"></span>
        {{ info.ouvindo ? 'Parar de ouvir' : 'Ouvir minha voz' }}
      </button>
      <span class="ajuda">
        Use fone: sem ele o som volta para o microfone.{{ info.naChamada ? '' : ' Fora da chamada, a prévia não usa a supressão por IA.' }}
      </span>
    </div>
  </Bloco>
</template>
