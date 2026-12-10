<script setup>
import { usarApp, doApp } from '../contexto.js';
import { agir } from '../util.js';
import { NOME_MOTOR } from '../../app/voz.js';
import { GANHO_MIC_MIN, GANHO_MIC_MAX } from '../../app/efeitos.js';
import Bloco from '../comum/Bloco.vue';
import Interruptor from '../comum/Interruptor.vue';
import Dispositivos from './Dispositivos.vue';
import EfeitoVoz from './EfeitoVoz.vue';
import SonsVoz from './SonsVoz.vue';
import ModoMic from './ModoMic.vue';
import SensibilidadeMic from './SensibilidadeMic.vue';

const { app } = usarApp();
const v = app.voz;

const MOTORES = [
  { id: 'rnnoise', nome: 'RNNoise', descricao: 'Leve: download pequeno e pouca CPU. Bom para ventilador e chiado constante.' },
  {
    id: 'deepfilter',
    nome: 'DeepFilterNet3 (alta qualidade)',
    descricao: 'Remove melhor ruídos que variam (teclado, vozes ao fundo) e preserva mais a voz. Baixa ~10 MB na primeira vez e usa bem mais CPU — prefira em computadores.',
  },
];

const volumeMic = doApp(() => Math.round(v.ganhoMic * 100));

const filtro = doApp(() => {
  const escolhido = NOME_MOTOR[v.motorRuido];
  const ativo = NOME_MOTOR[v.motorAtivo];
  const ok = v.filtroAtivo && v.motorAtivo === v.motorRuido;
  return {
    ligada: v.supressaoAvancada,
    motor: v.motorRuido,
    icone: !v.supressaoAvancada || !v.microfone ? '' : ok ? 'icon-[lucide--circle-check] text-sucesso' : 'icon-[lucide--triangle-alert] text-alerta',
    status: !v.supressaoAvancada
      ? 'Usando a supressão de ruído do navegador.'
      : !v.microfone
        ? 'Será aplicada quando você entrar num canal de voz.'
        : ok
          ? `${ativo} ativo no seu microfone.`
          : v.filtroAtivo
            ? `${escolhido} indisponível (${v.erroFiltro ?? 'erro'}) — usando ${ativo}.`
            : `${escolhido} indisponível (${v.erroFiltro ?? 'erro'}) — usando a do navegador.`,
  };
});
</script>

<template>
  <Bloco titulo="Supressão de ruído">
    <Interruptor
      :ligado="filtro.ligada"
      rotulo="Supressão de ruído avançada (IA)"
      descricao="IA que roda no seu navegador e remove teclado, ventilador e barulho de fundo. Usa um pouco mais de CPU."
      :ao-mudar="(ligada) => v.definirSupressao(ligada)"
    />
    <template v-if="filtro.ligada">
      <label v-for="m in MOTORES" :key="m.id" class="flex cursor-pointer items-start gap-2 text-sm">
        <input
          type="radio"
          name="motorRuido"
          :checked="filtro.motor === m.id"
          class="mt-0.5 size-4 flex-none accent-destaque"
          @change="agir(() => v.definirMotorRuido(m.id))"
        />
        <span>
          {{ m.nome }}
          <span class="ajuda block">{{ m.descricao }}</span>
        </span>
      </label>
    </template>
    <p class="ajuda">
      <span v-if="filtro.icone" class="mr-1" :class="filtro.icone"></span>{{ filtro.status }}
    </p>
  </Bloco>
  <EfeitoVoz />
  <SonsVoz />
  <Bloco titulo="Dispositivos">
    <Dispositivos />
    <label class="block">
      <span class="flex justify-between text-sm">
        <span>Volume do microfone</span><span class="text-texto-fraco">{{ volumeMic }}%</span>
      </span>
      <input
        type="range"
        :min="GANHO_MIC_MIN * 100"
        :max="GANHO_MIC_MAX * 100"
        step="10"
        :value="volumeMic"
        class="mt-1 w-full accent-destaque"
        @change="(ev) => agir(() => v.definirGanhoMic(Number(ev.target.value) / 100))"
      />
      <span class="ajuda block">
        Aumenta (ou diminui) sua voz para os outros. Acima de 100% os picos são limitados para não distorcer, mas o
        ruído de fundo também sobe.
      </span>
    </label>
  </Bloco>
  <ModoMic />
  <SensibilidadeMic />
  <p class="ajuda">
    Volume de cada pessoa e "silenciar para mim": clique no nome dela no canal de voz (ou botão direito no quadro dela).
  </p>
</template>
