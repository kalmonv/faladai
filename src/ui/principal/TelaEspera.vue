<script setup>
// Para quem ainda não é membro aceito: pedido pendente, recusado ou banido.
import { computed } from 'vue';
import { usarApp } from '../contexto.js';
import { agir } from '../util.js';

const props = defineProps({ g: { type: Object, required: true } });
const { app } = usarApp();

const tela = computed(() => {
  const { estado, meuStatus } = props.g;
  if (meuStatus === 'banido') return { icone: 'icon-[lucide--ban]', titulo: 'Você foi banido deste grupo', texto: 'Os membros não trocam mais mensagens com você.' };
  if (meuStatus === 'pendente') {
    return {
      icone: 'icon-[lucide--hourglass]',
      titulo: 'Pedido enviado',
      texto: `Um admin de "${estado.nome}" precisa aceitar sua entrada. Quando aceitar, o histórico e os canais aparecem aqui — não precisa ficar com o app aberto.`,
    };
  }
  if (estado.membros.get(app.eu)?.pedidoEm) return { titulo: 'Seu pedido foi recusado', texto: 'Você pode pedir de novo.', pedir: true };
  return { titulo: 'Pedindo para entrar…', texto: 'Este grupo só aceita novos membros aprovados por um admin.' };
});

// Sair: a navegação volta sozinha para o primeiro grupo (ver Principal).
const sair = () => agir(() => app.sairDoGrupo(props.g.id), `Sair de "${props.g.estado.nome}"?`);
const pedirDeNovo = () => agir(() => app.pedirEntrada(props.g.id));
</script>

<template>
  <div class="flex flex-1 items-center justify-center overflow-y-auto p-6">
    <div class="max-w-[440px] text-center text-texto-fraco">
      <h2 class="mb-2 text-lg font-semibold text-texto"><span v-if="tela.icone" class="mr-1.5" :class="tela.icone"></span>{{ tela.titulo }}</h2>
      <p>{{ tela.texto }}</p>
      <div class="mt-4 flex justify-center gap-2">
        <button v-if="tela.pedir" type="button" class="btn btn-md" @click="pedirDeNovo">Pedir de novo</button>
        <button type="button" class="btn btn-sec btn-md" @click="sair">Sair do grupo</button>
      </div>
    </div>
  </div>
</template>
