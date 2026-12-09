<script setup>
// Painel da voz conectada: canal, sair, aviso de "só ouvindo" e botões de câmera, tela, supressão de ruído
// efeito de voz (menu com os efeitos; a escolha fica salva entre chamadas) e efeitos sonoros (soundboard).
import { onBeforeUnmount, ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { explicarErroMic } from '../util.js';
import { nomeTecla } from '../teclasVoz.js';
import { NOME_MOTOR } from '../../app/voz.js';
import { EFEITOS, NOME_EFEITO } from '../../app/efeitos.js';
import PainelSons from './PainelSons.vue';
import DialogoSom from './DialogoSom.vue';

const { app } = usarApp();

const menuEfeito = ref(false);
const raizEfeito = ref(null);
const menuSons = ref(false);
const raizSons = ref(null);
const adicionandoSom = ref(null); // id do grupo enquanto o diálogo de cadastro está aberto
const fora = (ev) => {
  if (menuEfeito.value && !raizEfeito.value?.contains(ev.target)) menuEfeito.value = false;
  if (menuSons.value && !raizSons.value?.contains(ev.target)) menuSons.value = false;
};
const esc = (ev) => {
  if (ev.key !== 'Escape' || !(menuEfeito.value || menuSons.value)) return;
  ev.stopPropagation();
  menuEfeito.value = menuSons.value = false;
};
function adicionarSom() {
  menuSons.value = false;
  adicionandoSom.value = app.voz.atual?.grupo ?? null;
}
document.addEventListener('pointerdown', fora, true);
document.addEventListener('keydown', esc, true);
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', fora, true);
  document.removeEventListener('keydown', esc, true);
});

const efeito = doApp(() => {
  const voz = app.voz;
  const escolhido = voz.efeitoVoz;
  // Escolhido mas não aplicado (falhou ao entrar na chamada): avisa.
  const falhou = escolhido !== 'nenhum' && !!voz.microfone && voz.efeitoAtivo !== escolhido;
  return {
    escolhido,
    ligado: escolhido !== 'nenhum',
    falhou,
    icone: falhou ? 'icon-[lucide--triangle-alert]' : EFEITOS.find((e) => e.id === escolhido)?.icone,
    titulo: falhou
      ? `Efeito ${NOME_EFEITO[escolhido]} indisponível (${voz.erroEfeito ?? 'erro'}) — sua voz está saindo normal.`
      : escolhido === 'nenhum'
        ? 'Efeito de voz: nenhum. Clique para escolher.'
        : `Efeito de voz: ${NOME_EFEITO[escolhido]}. Clique para trocar.`,
    opcoes: EFEITOS.map((e) => ({ ...e, suportado: voz.suportaEfeito(e.id) })),
  };
});

async function escolherEfeito(id) {
  menuEfeito.value = false;
  try {
    await app.voz.definirEfeito(id);
  } catch (err) {
    alert(`Não foi possível usar o efeito ${NOME_EFEITO[id]}: ${err.message}`);
  }
}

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

// Ícone em cima e rótulo embaixo: quatro botões cabem na coluna de canais.
const botao = (ligado, alerta = false) => [
  'flex flex-1 flex-col items-center gap-0.5 rounded px-1 py-1.5 text-[11px] leading-none [&>span:first-child]:text-base',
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
    <div class="relative mt-2 flex gap-1">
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
      <div ref="raizEfeito" class="relative flex flex-1">
        <button
          type="button"
          :class="botao(efeito.ligado, efeito.falhou)"
          :title="efeito.titulo"
          aria-haspopup="menu"
          :aria-expanded="menuEfeito"
          @click="menuEfeito = !menuEfeito"
        >
          <span :class="efeito.icone"></span> Voz
        </button>
        <div
          v-if="menuEfeito"
          class="absolute right-0 bottom-full z-20 mb-1 w-56 overflow-hidden rounded-lg border border-fundo-0 bg-fundo-0 py-1 shadow-xl"
          role="menu"
          aria-label="Efeito de voz"
        >
          <div class="px-3 pt-1 pb-1.5 text-[11px] font-bold text-texto-fraco">EFEITO DE VOZ</div>
          <button
            v-for="e in efeito.opcoes"
            :key="e.id"
            type="button"
            role="menuitemradio"
            :aria-checked="e.id === efeito.escolhido"
            :disabled="!e.suportado"
            :title="e.suportado ? e.descricao : 'Este navegador não suporta este efeito'"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-fundo-3 disabled:opacity-40 toque:py-2.5"
            @click="escolherEfeito(e.id)"
          >
            <span :class="e.icone" class="flex-none"></span>
            <span class="flex-1">{{ e.nome }}</span>
            <span v-if="e.id === efeito.escolhido" class="icon-[lucide--check] text-xs"></span>
          </button>
        </div>
      </div>
      <!-- Sem "relative": o popup se posiciona pela linha inteira de botões. -->
      <div ref="raizSons" class="flex flex-1">
        <button
          type="button"
          :class="botao(menuSons)"
          title="Efeitos sonoros: toque um som para todos do canal"
          aria-haspopup="dialog"
          :aria-expanded="menuSons"
          @click="menuSons = !menuSons"
        >
          <span class="icon-[lucide--music]"></span> Sons
        </button>
        <PainelSons v-if="menuSons" @adicionar="adicionarSom" />
      </div>
    </div>
    <!-- No <body>: a coluna de canais usa translate (gaveta), que prenderia o "fixed" do diálogo dentro dela. -->
    <Teleport to="body">
      <DialogoSom v-if="adicionandoSom" :grupo="adicionandoSom" @fechar="adicionandoSom = null" />
    </Teleport>
  </div>
</template>
