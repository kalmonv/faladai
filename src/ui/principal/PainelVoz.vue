<script setup>
// Painel da voz conectada: canal, sair, aviso de "só ouvindo" e botões de câmera, tela, supressão de ruído
// efeito de voz (menu com os efeitos; a escolha fica salva entre chamadas) e efeitos sonoros (soundboard).
import { onBeforeUnmount, ref } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { explicarErroMic } from '../util.js';
import { nomeTecla } from '../teclasVoz.js';
import { NOME_MOTOR } from '../../app/voz.js';
import { EFEITOS, NOME_EFEITO } from '../../app/efeitos.js';
import { MODOS_TELA, PERFIS_TELA } from '../../net/video.js';
import PainelSons from './PainelSons.vue';
import DialogoSom from './DialogoSom.vue';

const { app } = usarApp();

const menuEfeito = ref(false);
const raizEfeito = ref(null);
const menuSons = ref(false);
const raizSons = ref(null);
const menuTela = ref(false);
const raizTela = ref(null);
const adicionandoSom = ref(null); // id do grupo enquanto o diálogo de cadastro está aberto
const fora = (ev) => {
  if (menuEfeito.value && !raizEfeito.value?.contains(ev.target)) menuEfeito.value = false;
  if (menuSons.value && !raizSons.value?.contains(ev.target)) menuSons.value = false;
  if (menuTela.value && !raizTela.value?.contains(ev.target)) menuTela.value = false;
};
const esc = (ev) => {
  if (ev.key !== 'Escape' || !(menuEfeito.value || menuSons.value || menuTela.value)) return;
  ev.stopPropagation();
  menuEfeito.value = menuSons.value = menuTela.value = false;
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

// Tela: o menu escolhe o modo (e começa a compartilhar); compartilhando, troca o modo ou para.
const tela = doApp(() => ({
  modo: app.voz.modoTelaAtivo ?? app.voz.modoTela,
  modos: MODOS_TELA.map((id) => ({ id, ...PERFIS_TELA[id] })),
}));

function escolherModoTela(modo) {
  menuTela.value = false;
  usarMidia(() => app.voz.compartilharTela(modo), 'tela');
}

function pararTela() {
  menuTela.value = false;
  app.voz.pararLocal('tela');
}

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
  'flex flex-1 flex-col items-center gap-1 rounded-lg border px-1 py-1.5 text-[11px] leading-none transition-colors [&>span:first-child]:text-base',
  alerta
    ? 'border-alerta/30 bg-alerta/15 text-alerta'
    : ligado
      ? 'border-transparent bg-sucesso text-white shadow-[0_4px_12px_-4px_var(--color-sucesso)]'
      : 'border-borda bg-fundo-3 hover:bg-fundo-4',
];
</script>

<template>
  <!-- Cartão da voz conectada, acima do cartão "eu" na coluna de canais. -->
  <div class="bloco-sutil mx-1.5 mb-1.5 p-2.5 md:mx-1">
    <div class="flex items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="flex items-center gap-1.5 text-sm font-semibold text-sucesso">
          <span class="size-2 flex-none rounded-full motion-safe:animate-pulse bg-sucesso shadow-[0_0_8px_var(--color-sucesso)]"></span>
          Voz conectada
        </div>
        <div class="truncate text-xs text-texto-fraco">{{ v.local }}</div>
      </div>
      <button
        type="button"
        class="grid size-8 flex-none place-items-center rounded-lg text-lg text-perigo transition-colors hover:bg-perigo hover:text-white"
        title="Desconectar"
        @click="app.voz.sair()"
      >
        <span class="icon-[lucide--phone-off]"></span>
      </button>
    </div>
    <div v-if="v.semMic" class="mt-2 flex items-center gap-2 rounded-lg bg-alerta/10 px-2 py-1.5 text-xs text-alerta">
      <span class="icon-[lucide--ear] flex-none"></span>
      <span class="flex-1" :title="v.motivo">Só ouvindo — sem microfone</span>
      <button type="button" class="btn btn-xs flex-none" @click="tentarMicrofone">Tentar de novo</button>
    </div>
    <div v-if="v.silenciado" class="mt-2 rounded-lg bg-perigo/15 px-2 py-1.5 text-xs text-perigo"><span class="icon-[lucide--ban]"></span> Um admin silenciou você nesta voz</div>
    <button
      v-else-if="v.ptt"
      type="button"
      class="mt-2 w-full touch-none rounded-lg border py-2 text-sm font-semibold transition-colors select-none"
      :class="v.apertado ? 'border-transparent bg-sucesso text-white shadow-[0_0_16px_-2px_var(--color-sucesso)]' : 'border-borda bg-fundo-3 hover:bg-fundo-4'"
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
      <!-- Sem "relative": o menu ocupa a linha inteira de botões e não passa da coluna (que fica abaixo do chat). -->
      <div ref="raizTela" class="flex flex-1">
        <button
          type="button"
          :class="botao(v.tela)"
          :title="v.tela ? `Compartilhando a tela (${PERFIS_TELA[tela.modo].nome}). Clique para trocar o modo ou parar.` : 'Compartilhar tela'"
          aria-haspopup="menu"
          :aria-expanded="menuTela"
          @click="menuTela = !menuTela"
        >
          <span class="icon-[lucide--monitor-up]"></span> Tela
        </button>
        <div
          v-if="menuTela"
          class="popup absolute right-0 bottom-full left-0 z-20 mb-1.5"
          role="menu"
          aria-label="Compartilhar tela"
        >
          <div class="popup-titulo">{{ v.tela ? 'Trocar o modo' : 'Compartilhar tela' }}</div>
          <button
            v-for="m in tela.modos"
            :key="m.id"
            type="button"
            role="menuitemradio"
            :aria-checked="m.id === tela.modo"
            class="popup-item toque:py-2.5"
            @click="escolherModoTela(m.id)"
          >
            <span :class="m.icone" class="flex-none"></span>
            <span class="min-w-0 flex-1">
              <span class="block text-sm">{{ m.nome }}</span>
              <span class="block text-xs text-texto-fraco">{{ m.descricao }}</span>
            </span>
            <span v-if="m.id === tela.modo" class="icon-[lucide--check] flex-none text-xs"></span>
          </button>
          <div v-if="v.tela" class="popup-sep" />
          <button
            v-if="v.tela"
            type="button"
            role="menuitem"
            class="popup-item text-sm text-perigo toque:py-2.5"
            @click="pararTela"
          >
            <span class="icon-[lucide--monitor-off] flex-none"></span> Parar de compartilhar
          </button>
        </div>
      </div>
      <button type="button" :class="botao(v.supressao, v.falhou)" :title="v.tituloSupressao" @click="alternarSupressao">
        <span :class="v.falhou ? 'icon-[lucide--triangle-alert]' : 'icon-[lucide--audio-lines]'"></span> Ruído
      </button>
      <!-- Sem "relative": o menu ocupa a linha inteira de botões (ancorado no botão "Voz", saía pela esquerda da coluna e era cortado). -->
      <div ref="raizEfeito" class="flex flex-1">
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
          class="popup absolute right-0 bottom-full left-0 z-20 mb-1.5"
          role="menu"
          aria-label="Efeito de voz"
        >
          <div class="popup-titulo">Efeito de voz</div>
          <button
            v-for="e in efeito.opcoes"
            :key="e.id"
            type="button"
            role="menuitemradio"
            :aria-checked="e.id === efeito.escolhido"
            :disabled="!e.suportado"
            :title="e.suportado ? e.descricao : 'Este navegador não suporta este efeito'"
            class="popup-item text-sm toque:py-2.5"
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
