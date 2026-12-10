<script setup>
// Restauração de backup (arquivo .faladai ou código de identidade), usada nas Configurações
// e na tela de início. Sem identidade neste perfil (primeiro acesso), a do backup é obrigatória.
import { computed, nextTick, reactive, ref } from 'vue';
import { usarApp } from './contexto.js';
import { inspecionarBackup } from '../core/backup.js';
import { ehArquivoBackup, inspecionarArquivoBackup } from '../core/backupCompleto.js';
import { curta } from '../core/identidade.js';
import { tamanhoLegivel } from './util.js';
import Caixa from './comum/Caixa.vue';

const AVISO_SYNC = 'Até sincronizar com um membro de cada grupo, você não poderá enviar mensagens nele.';

const { app } = usarApp();
const novo = !app.temIdentidade;

// ---- código de identidade ----
const codigo = ref('');
const senhaCodigo = ref('');
const seletor = ref(null);
const codigoPedeSenha = computed(() => {
  try {
    return inspecionarBackup(codigo.value).precisaSenha;
  } catch {
    return false;
  }
});

async function restaurarCodigo() {
  try {
    inspecionarBackup(codigo.value);
  } catch (err) {
    return alert(err.message);
  }
  if (!novo && !confirm('Isto SUBSTITUI a identidade atual deste aparelho. Se você não tiver backup dela, ela será perdida. Continuar?')) return;
  try {
    const r = await app.restaurarIdentidade(codigo.value, senhaCodigo.value);
    const partes = [`${r.grupos} grupo(s)`];
    if (r.conversas) partes.push(`${r.conversas} conversa(s) direta(s)`);
    if (r.contatos) partes.push(`${r.contatos} contato(s)`);
    alert(`Identidade restaurada (${partes.join(', ')}). O app vai recarregar.\n\n${AVISO_SYNC}`);
    location.reload();
  } catch (err) {
    alert(err.message);
  }
}

// ---- arquivo .faladai: senha (se houver) → prévia → escolher o que importar ----
// fase: null (sem arquivo) | 'erro' | 'senha' | 'abrindo' | 'previa'
const arq = reactive({ arquivo: null, fase: null, erro: null, senha: '', info: null, importando: false });
const escolha = reactive({ identidade: false, grupos: {}, anexos: false });
const campoSenhaArq = ref(null);

function cancelarArquivo() {
  Object.assign(arq, { arquivo: null, fase: null, erro: null, senha: '', info: null, importando: false });
}

async function aoEscolherArquivo(ev) {
  const f = ev.target.files[0];
  ev.target.value = '';
  if (!f) return;
  if (!(await ehArquivoBackup(f))) {
    codigo.value = (await f.text()).trim();
    return;
  }
  cancelarArquivo();
  arq.arquivo = f;
  try {
    const { precisaSenha } = await inspecionarArquivoBackup(f);
    if (precisaSenha) {
      arq.fase = 'senha';
      await nextTick();
      campoSenhaArq.value?.focus();
    } else abrir('');
  } catch (err) {
    arq.fase = 'erro';
    arq.erro = err.message;
  }
}

async function abrir(senha) {
  const anterior = arq.fase;
  arq.fase = 'abrindo';
  try {
    const info = await app.lerBackupCompleto(arq.arquivo, senha);
    if (novo && !info.identidade) {
      arq.fase = 'erro';
      arq.erro = 'Este backup não tem identidade. Comece com "Iniciar" e depois importe os grupos em Configurações → Backup.';
      return;
    }
    // Primeiro acesso: a identidade do backup é obrigatória (não há outra a perder).
    escolha.identidade = novo;
    escolha.grupos = Object.fromEntries(info.grupos.map((g) => [g.id, true]));
    escolha.anexos = info.anexos.n > 0;
    arq.info = info;
    arq.fase = 'previa';
  } catch (err) {
    arq.fase = anterior === 'senha' ? 'senha' : 'erro';
    if (arq.fase === 'erro') arq.erro = err.message;
    else alert(err.message);
  }
}

const id = computed(() => arq.info?.identidade ?? null);
const rotuloId = computed(() => id.value && `${id.value.nome ? `${id.value.nome} — ` : ''}${curta(id.value.pub)}…`);
// Contatos e conversas diretas só servem para a identidade que os criou: a que fica depois de importar.
const donoFinal = computed(() => (id.value && (novo || escolha.identidade) ? id.value.pub : app.eu));
const contatosValem = computed(() => !!arq.info?.contatos.de && arq.info.contatos.de === donoFinal.value);
const gruposVisiveis = computed(() => (arq.info?.grupos ?? []).filter((g) => !g.dm || contatosValem.value));
const contatosDeOutro = computed(() => !contatosValem.value && !!(arq.info?.contatos.n || arq.info?.grupos.some((g) => g.dm)));

async function importar() {
  const grupos = Object.keys(escolha.grupos).filter((g) => escolha.grupos[g]);
  if (!grupos.length && !escolha.identidade && !escolha.anexos) return alert('Nada escolhido para importar.');
  if (escolha.identidade && !novo && !confirm('Isto SUBSTITUI a identidade atual deste aparelho. Continuar?')) return;
  arq.importando = true;
  try {
    const r = await app.importarBackupCompleto(arq.info.lido, { identidade: escolha.identidade, grupos, anexos: escolha.anexos });
    const partes = [`${r.grupos} grupo(s) novo(s)`];
    if (r.conversas) partes.push(`${r.conversas} conversa(s) direta(s) nova(s)`);
    if (r.contatos) partes.push(`${r.contatos} contato(s) novo(s)`);
    partes.push(`${r.entradas} entrada(s) nova(s)`, `${r.anexos} anexo(s)`);
    if (r.ignoradas) partes.push(`${r.ignoradas} conversa(s) direta(s) de outra identidade deixada(s) de fora`);
    if (r.rejeitadas) partes.push(`${r.rejeitadas} item(ns) rejeitado(s) por não conferirem (assinatura ou hash)`);
    alert(`Backup importado: ${partes.join(', ')}.` + (r.recarregar ? `\n\nO app vai recarregar. ${AVISO_SYNC}` : ''));
    if (r.recarregar) return location.reload();
    cancelarArquivo();
  } catch (err) {
    alert(err.message);
    arq.importando = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-2.5">
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class="btn btn-sec" @click="seletor.click()">Abrir arquivo…</button>
      <input ref="seletor" type="file" accept=".faladai,.txt,text/plain" hidden @change="aoEscolherArquivo" />
    </div>

    <!-- arquivo .faladai -->
    <div v-if="arq.arquivo" class="flex flex-col gap-2.5 rounded-xl border border-borda bg-fundo-0 p-3">
      <p class="text-sm"><span class="icon-[lucide--package] mr-1"></span>{{ arq.arquivo.name }} ({{ tamanhoLegivel(arq.arquivo.size) }})</p>

      <template v-if="arq.fase === 'erro'">
        <p class="aviso aviso-erro">{{ arq.erro }}</p>
        <button type="button" class="btn btn-sec self-start" @click="cancelarArquivo">Cancelar</button>
      </template>

      <form v-else-if="arq.fase === 'senha'" class="flex flex-wrap items-center gap-2" @submit.prevent="abrir(arq.senha)">
        <input
          ref="campoSenhaArq"
          v-model="arq.senha"
          type="password"
          class="campo min-w-0 flex-1"
          placeholder="Senha do backup"
          autocomplete="current-password"
        />
        <button class="btn">Abrir</button>
        <button type="button" class="btn btn-sec" @click="cancelarArquivo">Cancelar</button>
      </form>

      <p v-else-if="arq.fase === 'abrindo'" class="ajuda">Abrindo…</p>

      <form v-else-if="arq.fase === 'previa'" class="flex flex-col gap-2.5" @submit.prevent="importar">
        <p v-if="arq.info.criadoEm" class="ajuda">Criado em {{ new Date(arq.info.criadoEm).toLocaleString('pt-BR') }}.</p>

        <p v-if="!id" class="ajuda">Este backup não tem identidade.</p>
        <p v-else-if="novo" class="ajuda">Identidade: {{ rotuloId }}</p>
        <p v-else-if="id.ehAtual" class="ajuda">Identidade: a mesma deste aparelho{{ id.nome ? ` (${id.nome})` : '' }}.</p>
        <template v-else>
          <Caixa v-model="escolha.identidade" :rotulo="`Trocar minha identidade pela do backup (${rotuloId})`" />
          <p v-if="escolha.identidade" class="aviso aviso-erro">
            A identidade atual deste aparelho será SUBSTITUÍDA. Se você não tiver backup dela, ela será perdida.
          </p>
        </template>

        <div v-if="gruposVisiveis.length" class="text-sm font-semibold">Grupos e conversas:</div>
        <p v-else class="ajuda">Este backup não tem grupos.</p>
        <Caixa
          v-for="g in gruposVisiveis"
          :key="g.id"
          v-model="escolha.grupos[g.id]"
          :rotulo="`${g.nome ?? 'Grupo sem nome'} — ${g.entradas} entrada(s)${g.jaTenho ? ' (já está aqui: só junta o que faltar)' : ''}`"
        />
        <p v-if="contatosValem && arq.info.contatos.n" class="ajuda">
          {{ arq.info.contatos.n }} contato(s): entram junto (os que já estão aqui não mudam).
        </p>
        <p v-else-if="contatosDeOutro" class="ajuda">
          Os contatos e as conversas diretas deste backup são de outra identidade: ficam de fora.
        </p>
        <Caixa
          v-if="arq.info.anexos.n > 0"
          v-model="escolha.anexos"
          :rotulo="`Anexos: ${arq.info.anexos.n} (${tamanhoLegivel(arq.info.anexos.bytes)})`"
        />
        <p v-if="!novo" class="ajuda">
          Nada deste aparelho é apagado: o backup só acrescenta. Mensagens e anexos são conferidos (assinatura e hash) antes de entrar.
        </p>
        <div class="flex flex-wrap gap-2">
          <button class="btn" :disabled="arq.importando">{{ arq.importando ? 'Importando…' : novo ? 'Restaurar' : 'Importar' }}</button>
          <button type="button" class="btn btn-sec" @click="cancelarArquivo">Cancelar</button>
        </div>
      </form>
    </div>

    <!-- código de identidade -->
    <form v-else class="flex flex-col gap-2.5" @submit.prevent="restaurarCodigo">
      <textarea v-model="codigo" class="campo resize-y font-mono text-xs break-all" rows="3" placeholder="Cole aqui o código de backup…" />
      <input
        v-if="codigoPedeSenha"
        v-model="senhaCodigo"
        type="password"
        class="campo"
        placeholder="Senha do backup"
        autocomplete="current-password"
      />
      <button class="btn self-start" :class="!novo && 'btn-perigo'">Restaurar identidade</button>
    </form>
  </div>
</template>
