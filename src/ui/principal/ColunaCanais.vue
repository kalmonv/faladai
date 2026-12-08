<script setup>
// Coluna 2: nome do grupo, convite, canais de texto e de voz (com quem está em cada um),
// painel da voz conectada e o rodapé com microfone, fone e configurações.
import { computed } from 'vue';
import { usarApp, doApp } from '../contexto.js';
import { nav, pedirTexto, selecionar, abrirConfiguracoes } from '../estado-ui.js';
import { canaisVisiveis } from '../../core/estado.js';
import { copiar, nomeNoGrupo } from '../util.js';
import Avatar from '../comum/Avatar.vue';
import PainelVoz from './PainelVoz.vue';

const props = defineProps({ g: { type: Object, default: null } });
const { app } = usarApp();

const estado = computed(() => props.g?.estado ?? null);
const souDono = computed(() => estado.value?.dono === app.eu);
const textos = computed(() => (estado.value ? canaisVisiveis(estado.value, 'texto') : []));
const vozes = doApp(() =>
  estado.value
    ? canaisVisiveis(estado.value, 'voz').map((c) => ({
        ...c,
        conectado: app.voz.atual?.grupo === props.g.id && app.voz.atual?.canal === c.id,
        participantes: app.participantesVoz(props.g.id, c.id),
      }))
    : [],
);
const voz = doApp(() => ({
  ativa: !!app.voz.atual,
  mudo: app.voz.mudo,
  surdo: app.voz.surdo,
  semMic: app.voz.semMicrofone,
  nome: app.nome,
  eu: app.eu,
}));

async function copiarConvite() {
  const link = `${location.origin}${location.pathname}#convite=${app.convite(props.g.id)}`;
  if (await copiar(link)) alert('Convite copiado! Quem tiver este link entra no grupo.');
  else await pedirTexto('Copie o convite', { valor: link });
}

async function criarCanal(tipo) {
  const nome = await pedirTexto(tipo === 'voz' ? 'Nome do canal de voz' : 'Nome do canal de texto', { botao: 'Criar' });
  if (!nome) return;
  const base =
    nome
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28) || 'canal';
  const grupoId = props.g.id;
  const { estado } = app.grupo(grupoId);
  let id = base;
  for (let i = 2; estado.canais.has(id); i++) id = `${base}-${i}`;
  try {
    await app.publicar(grupoId, 'canal.criar', { id, nome, tipo });
    if (tipo === 'texto') selecionar(grupoId, id);
  } catch (err) {
    alert(err.message);
  }
}

async function entrarVoz(canalId) {
  try {
    await app.voz.entrar(props.g.id, canalId);
  } catch (err) {
    // Falta de microfone não chega aqui (entra só ouvindo); só erros inesperados.
    alert(`Não foi possível entrar na voz: ${err.message}`);
  }
}

const canalBase = 'mx-2 truncate rounded px-2 py-1.5 text-left toque:py-2.5';
const canalClasse = (ativo) => [canalBase, ativo ? 'bg-fundo-3 text-white' : 'text-texto-fraco hover:bg-fundo-3 hover:text-texto'];
</script>

<template>
  <aside class="flex min-w-0 flex-col bg-fundo-1">
    <template v-if="g">
      <div class="truncate border-b border-fundo-0 px-4 py-3.5 font-bold">{{ estado.nome ?? 'Sincronizando…' }}</div>
      <button type="button" class="btn mx-3 mt-3" @click="copiarConvite">Copiar convite</button>

      <div class="flex flex-1 flex-col overflow-y-auto pb-2">
        <div class="flex items-center justify-between px-4 pt-4 pb-1 text-xs font-bold text-texto-fraco">
          <span>CANAIS DE TEXTO</span>
          <button v-if="souDono" type="button" class="mini" title="Criar canal" @click="criarCanal('texto')">+</button>
        </div>
        <button v-for="c in textos" :key="c.id" type="button" :class="canalClasse(c.id === nav.canal)" @click="selecionar(g.id, c.id)">
          # {{ c.nome }}
        </button>

        <div class="flex items-center justify-between px-4 pt-4 pb-1 text-xs font-bold text-texto-fraco">
          <span>CANAIS DE VOZ</span>
          <button v-if="souDono" type="button" class="mini" title="Criar canal" @click="criarCanal('voz')">+</button>
        </div>
        <template v-for="c in vozes" :key="c.id">
          <button type="button" :class="canalClasse(c.conectado)" @click="entrarVoz(c.id)">🔊 {{ c.nome }}</button>
          <div v-for="p in c.participantes" :key="p.chave" class="flex items-center gap-2 py-0.5 pr-2 pl-9 text-sm text-texto-fraco">
            <Avatar :pub="p.autor" :nome="nomeNoGrupo(estado, p.autor)" :falante="p.chave" tamanho="size-6 text-[10px]" />
            <span class="reticencias flex-1">{{ nomeNoGrupo(estado, p.autor) }}</span>
            <span v-if="p.tela" title="Compartilhando a tela">🖥</span>
            <span v-if="p.camera" title="Câmera ligada">📷</span>
            <!-- Ensurdecer também silencia o microfone: mostra só o 🔕. -->
            <span v-if="p.surdo" title="Ensurdecido (não está ouvindo)">🔕</span>
            <span v-else-if="p.semMic" title="Sem microfone (só ouvindo)">👂</span>
            <span v-else-if="p.mudo" title="Mudo">🔇</span>
          </div>
        </template>
      </div>
    </template>
    <div v-else class="flex-1 p-6 text-center text-texto-fraco">Crie um grupo ou entre com um convite.</div>

    <PainelVoz v-if="voz.ativa" />

    <!-- Rodapé sempre visível: dá acesso às configurações mesmo sem grupo. -->
    <div class="flex items-center gap-2 bg-rodape px-2 py-2">
      <Avatar :pub="voz.eu" :nome="voz.nome" falante="eu" tamanho="size-8 text-xs" />
      <div class="min-w-0 flex-1">
        <div class="truncate text-sm font-semibold">{{ voz.nome }}</div>
        <div class="truncate text-xs text-texto-fraco">{{ g ? `${g.conectados} peer(s) conectado(s)` : 'Sem grupo' }}</div>
      </div>
      <button v-if="voz.semMic" type="button" class="mini" disabled title='Sem microfone — use "Tentar de novo" no painel de voz'>🚫</button>
      <button v-else type="button" class="mini" :title="voz.mudo ? 'Ativar microfone' : 'Silenciar microfone'" @click="app.voz.alternarMudo()">
        {{ voz.mudo ? '🔇' : '🎤' }}
      </button>
      <button type="button" class="mini" :title="voz.surdo ? 'Voltar a ouvir' : 'Ensurdecer'" @click="app.voz.alternarSurdo()">
        {{ voz.surdo ? '🔕' : '🎧' }}
      </button>
      <button type="button" class="mini" title="Configurações" @click="abrirConfiguracoes()">⚙</button>
    </div>
  </aside>
</template>
