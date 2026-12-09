<script setup>
// Painel da voz conectada: canal, sair, aviso de "só ouvindo" e botões de câmera, tela e supressão de ruído.
import { usarApp, doApp } from '../contexto.js';
import { explicarErroMic } from '../util.js';
import { nomeTecla } from '../teclasVoz.js';
import { NOME_MOTOR } from '../../app/voz.js';

const { app } = usarApp();

const v = doApp(() => {
  const voz = app.voz;
  const g = app.grupo(voz.atual?.grupo);
  // Ligada mas sem conseguir filtrar (navegador sem suporte, falha ao carregar...): avisa e usa a nativa.
  const falhou = voz.supressaoAvancada && !voz.filtroAtivo && !!voz.microfone;
  // O motor escolhido falhou, mas outro (RNNoise) assumiu.
  const trocou = voz.filtroAtivo && voz.motorAtivo !== voz.motorRuido;
  const motor = NOME_MOTOR[voz.motorAtivo ?? voz.motorRuido];
  return {
    local: `${g?.estado.canais.get(voz.atual?.canal)?.nome ?? '?'} / ${g?.estado.nome ?? '?'}`,
    semMic: voz.semMicrofone,
    silenciado: voz.silenciado,
    ptt: voz.modoPtt && !voz.semMicrofone,
    apertado: voz.ptt,
    tecla: nomeTecla(app.config.get('teclaPtt')),
    motivo: explicarErroMic(voz.motivoSemMic),
    camera: voz.camera,
    tela: voz.tela,
    supressao: voz.supressaoAvancada,
    falhou,
    tituloSupressao: !voz.supressaoAvancada
      ? `Supressão de ruído avançada (IA/${NOME_MOTOR[voz.motorRuido]}): desligada — usando a do navegador. Clique para ligar.`
      : falhou
        ? `Supressão avançada indisponível (${voz.erroFiltro ?? 'erro'}) — usando a do navegador.`
        : `Supressão de ruído avançada (IA/${motor}): ligada${trocou ? ` (${NOME_MOTOR[voz.motorRuido]} indisponível: ${voz.erroFiltro ?? 'erro'})` : ''}. Remove teclado, ventilador e barulho de fundo. Troque o motor nas configurações de voz. Clique para desligar.`,
  };
});

async function usarMidia(fn, oque) {
  try {
    await fn();
  } catch (err) {
    // Cancelar o seletor de tela também gera NotAllowedError: não é erro para o usuário.
    if (err.name === 'NotAllowedError' && oque === 'tela') return;
    alert(err.name === 'NotAllowedError' ? `Permissão de ${oque} negada.` : `Não foi possível usar a ${oque}: ${err.message}`);
  }
}

async function tentarMicrofone() {
  try {
    await app.voz.tentarMicrofone();
  } catch (err) {
    alert(explicarErroMic(err.name));
  }
}

async function alternarSupressao() {
  try {
    await app.voz.alternarSupressao();
  } catch (err) {
    alert(`Não foi possível trocar a supressão de ruído: ${err.message}`);
  }
}

// Botão de "apertar para falar" (principalmente para o celular, sem teclado).
function segurar(ev, sim) {
  if (sim) ev.currentTarget.setPointerCapture?.(ev.pointerId);
  app.voz.apertarPtt(sim);
}

const botao = (ligado, alerta = false) => [
  'flex-1 rounded px-1 py-1.5 text-[13px]',
  alerta ? 'bg-alerta/20 text-alerta' : ligado ? 'bg-sucesso text-white' : 'bg-fundo-3 hover:bg-fundo-4',
];
</script>

<template>
  <div class="border-b border-fundo-1 bg-rodape px-3 py-2">
    <div class="flex items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="text-sm font-semibold text-sucesso">Voz conectada</div>
        <div class="truncate text-xs text-texto-fraco">{{ v.local }}</div>
      </div>
      <button type="button" class="text-lg text-perigo hover:text-white" title="Desconectar" @click="app.voz.sair()"><span class="icon-[lucide--phone-off]"></span></button>
    </div>
    <div v-if="v.semMic" class="mt-2 flex items-center gap-2 rounded bg-alerta/10 px-2 py-1.5 text-xs text-alerta">
      <span class="icon-[lucide--ear] flex-none"></span>
      <span class="flex-1" :title="v.motivo">Só ouvindo — sem microfone</span>
      <button type="button" class="btn btn-xs flex-none" @click="tentarMicrofone">Tentar de novo</button>
    </div>
    <div v-if="v.silenciado" class="mt-2 rounded bg-perigo/15 px-2 py-1.5 text-xs text-perigo"><span class="icon-[lucide--ban]"></span> Um admin silenciou você nesta voz</div>
    <button
      v-else-if="v.ptt"
      type="button"
      class="mt-2 w-full touch-none rounded py-2 text-sm font-semibold select-none"
      :class="v.apertado ? 'bg-sucesso text-white' : 'bg-fundo-3 hover:bg-fundo-4'"
      :title="`Segure para falar (ou a tecla ${v.tecla})`"
      @pointerdown="segurar($event, true)"
      @pointerup="segurar($event, false)"
      @pointercancel="segurar($event, false)"
      @contextmenu.prevent
    >
      <span class="icon-[lucide--mic]"></span> {{ v.apertado ? 'Falando…' : `Segure para falar · ${v.tecla}` }}
    </button>
    <div class="mt-2 flex gap-1.5">
      <button
        type="button"
        :class="botao(v.camera)"
        :title="v.camera ? 'Desligar câmera' : 'Ligar câmera'"
        @click="usarMidia(() => app.voz.alternarCamera(), 'câmera')"
      >
        <span class="icon-[lucide--video]"></span> Câmera
      </button>
      <button
        type="button"
        :class="botao(v.tela)"
        :title="v.tela ? 'Parar de compartilhar' : 'Compartilhar tela'"
        @click="usarMidia(() => app.voz.alternarTela(), 'tela')"
      >
        <span class="icon-[lucide--monitor-up]"></span> Tela
      </button>
      <button type="button" :class="botao(v.supressao, v.falhou)" :title="v.tituloSupressao" @click="alternarSupressao">
        <span :class="v.falhou ? 'icon-[lucide--triangle-alert]' : 'icon-[lucide--audio-lines]'"></span> Ruído
      </button>
    </div>
  </div>
</template>
