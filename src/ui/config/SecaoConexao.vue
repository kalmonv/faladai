<script setup>
// Rede: trackers, servidores ICE e privacidade. As alterações ficam num rascunho
// e só valem ao clicar em "Salvar e reconectar".
import { computed, reactive, ref } from 'vue';
import { usarApp } from '../contexto.js';
import { TRACKERS_PADRAO, trackerValido, normalizarIce, opcoesRede, testarTracker, testarIce, ehTurn } from '../../net/rede.js';
import { ICE_SERVERS } from '../../net/ice.js';
import { agir } from '../util.js';
import Bloco from '../comum/Bloco.vue';
import Interruptor from '../comum/Interruptor.vue';
import ItemTeste from './ItemTeste.vue';
import Diagnostico from './Diagnostico.vue';

const { app } = usarApp();
const CHAVES = ['trackersExtras', 'usarIcePadrao', 'iceExtras', 'apenasRelay'];
const original = () => Object.fromEntries(CHAVES.map((k) => [k, structuredClone(app.config.get(k))]));
const rascunho = reactive(original());
const mudou = computed(() => JSON.stringify(rascunho) !== JSON.stringify(original()));
const relaySemTurn = computed(() => opcoesRede((k) => rascunho[k]).relaySemTurn);

const descartar = () => Object.assign(rascunho, original());

async function salvar() {
  if (app.voz.atual && !confirm('Reconectar vai tirar você do canal de voz. Continuar?')) return;
  await agir(async () => {
    // Cópia simples (structuredClone não aceita os proxies reativos do Vue).
    await app.definirRede(JSON.parse(JSON.stringify(rascunho)));
    descartar();
  });
}

// ---- trackers ----
const novoTracker = ref('');
function adicionarTracker() {
  const url = novoTracker.value.trim();
  if (!trackerValido(url)) return alert('Endereço inválido. Use wss://…');
  if (TRACKERS_PADRAO.includes(url) || rascunho.trackersExtras.includes(url)) return alert('Este tracker já está na lista.');
  rascunho.trackersExtras = [...rascunho.trackersExtras, url];
  novoTracker.value = '';
}
const testeTracker = (url) => async () => ({ ok: true, texto: `✓ ${await testarTracker(url)} ms` });

// ---- ICE ----
const novoIce = reactive({ urls: '', usuario: '', senha: '' });
const descreverIce = (s) => [].concat(s.urls).join(', ') + (s.username ? ` (usuário: ${s.username})` : '');

function adicionarIce() {
  const s = normalizarIce({ urls: novoIce.urls.split(/[\s,]+/), username: novoIce.usuario.trim(), credential: novoIce.senha });
  if (!s) return alert('Servidor inválido. Use stun:, turn: ou turns: — e TURN precisa de usuário e senha.');
  rascunho.iceExtras = [...rascunho.iceExtras, s];
  Object.assign(novoIce, { urls: '', usuario: '', senha: '' });
}

const testeIce = (s) => async () => {
  const r = await testarIce(s);
  const pedeTurn = [].concat(s.urls).some(ehTurn);
  const partes = [r.stun ? `STUN ✓${r.ip ? ` (seu IP: ${r.ip})` : ''}` : 'STUN ✕'];
  if (pedeTurn) partes.push(r.turn ? 'TURN ✓' : 'TURN ✕');
  return { ok: pedeTurn ? r.turn : r.stun, texto: partes.join(' · ') };
};
</script>

<template>
  <Bloco titulo="Trackers">
    <p class="ajuda">
      Os trackers apresentam os peers uns aos outros. Dois aparelhos só se encontram se tiverem ao menos um tracker em comum — por isso os
      padrão estão sempre ativos e os seus são somados a eles.
    </p>
    <ItemTeste v-for="u in TRACKERS_PADRAO" :key="u" :texto="u" padrao :testar="testeTracker(u)" />
    <ItemTeste
      v-for="u in rascunho.trackersExtras"
      :key="u"
      :texto="u"
      :testar="testeTracker(u)"
      @remover="rascunho.trackersExtras = rascunho.trackersExtras.filter((x) => x !== u)"
    />
    <form class="flex flex-wrap items-center gap-2" @submit.prevent="adicionarTracker">
      <input v-model="novoTracker" class="campo min-w-40 flex-1" placeholder="wss://tracker.exemplo.com" spellcheck="false" />
      <button class="btn btn-md">Adicionar</button>
    </form>
  </Bloco>

  <Bloco titulo="Servidores ICE (STUN/TURN)">
    <p class="ajuda">
      STUN descobre seu IP público para a conexão direta. TURN retransmite o tráfego quando a conexão direta é impossível (4G, redes de
      empresa). As senhas ficam só neste aparelho.
    </p>
    <Interruptor :ligado="rascunho.usarIcePadrao" rotulo="Usar os servidores padrão do app" :ao-mudar="(v) => (rascunho.usarIcePadrao = v)" />
    <template v-if="rascunho.usarIcePadrao">
      <ItemTeste v-for="(s, i) in ICE_SERVERS" :key="`p${i}`" :texto="descreverIce(s)" padrao :testar="testeIce(s)" />
    </template>
    <ItemTeste
      v-for="(s, i) in rascunho.iceExtras"
      :key="`e${i}:${descreverIce(s)}`"
      :texto="descreverIce(s)"
      :testar="testeIce(s)"
      @remover="rascunho.iceExtras = rascunho.iceExtras.filter((_, j) => j !== i)"
    />
    <form class="flex flex-col gap-2" @submit.prevent="adicionarIce">
      <input v-model="novoIce.urls" class="campo" placeholder="turn:servidor.com:3478 (várias separadas por espaço)" spellcheck="false" />
      <div class="flex flex-wrap items-center gap-2">
        <input v-model="novoIce.usuario" class="campo min-w-40 flex-1" placeholder="Usuário (TURN)" autocomplete="off" />
        <input v-model="novoIce.senha" type="password" class="campo min-w-40 flex-1" placeholder="Senha (TURN)" autocomplete="new-password" />
        <button class="btn btn-md">Adicionar</button>
      </div>
    </form>
  </Bloco>

  <Bloco titulo="Privacidade">
    <Interruptor
      :ligado="rascunho.apenasRelay"
      rotulo="Esconder meu IP (só conexões via TURN)"
      descricao="Numa conexão direta, os membros do grupo podem ver seu endereço IP. Com isto ligado, tudo passa pelo servidor TURN: mais privacidade, um pouco mais de atraso e uso da cota do TURN."
      :ao-mudar="(v) => (rascunho.apenasRelay = v)"
    />
    <p v-if="relaySemTurn" class="aviso aviso-erro">
      Nenhum servidor TURN configurado: com esta opção ligada você não conseguirá se conectar a ninguém.
    </p>
  </Bloco>

  <Diagnostico />

  <div v-if="mudou" class="sticky bottom-4 mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-fundo-0 px-3 py-2.5 shadow-[0_4px_16px_#000a]">
    <span class="w-full text-sm sm:w-auto sm:flex-1">Alterações de conexão não salvas.</span>
    <button type="button" class="btn btn-sec btn-md" @click="descartar">Descartar</button>
    <button type="button" class="btn btn-md" title="Reconecta todos os grupos (e sai do canal de voz, se estiver em um)" @click="salvar">
      Salvar e reconectar
    </button>
  </div>
</template>
