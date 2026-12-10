// Fumaça da interface: renderiza as telas (no servidor, sem navegador) com um App de verdade,
// para pegar erros de template e de dados (propriedade inexistente, função que não existe...).
// Não testa interação nem layout.

import { describe, it, expect, beforeAll } from 'vitest';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { App } from '../src/app/app.js';
import { canaisVisiveis } from '../src/core/estado.js';
import { redeContatosMuda } from './contatosFalsos.js';

// O mínimo de navegador que os componentes tocam ao montar.
const nada = () => {};
globalThis.window ??= { addEventListener: nada, removeEventListener: nada };
globalThis.document ??= { addEventListener: nada, removeEventListener: nada };
globalThis.location ??= { hash: '', pathname: '/', search: '', origin: 'http://localhost' };

/** Sala que não conecta a ninguém. */
class SalaMuda extends EventTarget {
  constructor(o) {
    super();
    Object.assign(this, o);
    this.conectados = 0;
    this.online = new Set();
    this.trackers = [];
    this.trackersOk = new Set();
  }
  async iniciar() {}
  destruir() {}
  difundir() {}
  reavaliar() {}
  ressincronizar() {}
  participantesVoz() {
    return [];
  }
  anunciarVoz() {}
  async diagnostico() {
    return [];
  }
}

let n = 0;
async function novoApp() {
  const app = new App({ perfil: `ui-${++n}`, criarSala: (o) => new SalaMuda(o), criarRedeContatos: redeContatosMuda });
  await app.iniciar();
  return app;
}

let ui;
beforeAll(async () => {
  ui = {
    contexto: await import('../src/ui/contexto.js'),
    estado: await import('../src/ui/estado-ui.js'),
    Raiz: (await import('../src/ui/Raiz.vue')).default,
  };
});

async function render(app) {
  const vue = createSSRApp(ui.Raiz);
  ui.contexto.proverApp(vue, app);
  const avisos = [];
  vue.config.warnHandler = (msg) => avisos.push(msg);
  vue.config.errorHandler = (err) => {
    throw err;
  };
  const html = await renderToString(vue);
  expect(avisos).toEqual([]);
  return html;
}

describe('interface (fumaça)', () => {
  it('primeiro acesso mostra a tela de início', async () => {
    const app = await novoApp();
    const html = await render(app);
    expect(html).toContain('Como quer ser chamado?');
    expect(html).toContain('Restaurar backup');
  });

  it('sem grupos mostra o app com o rodapé', async () => {
    const app = await novoApp();
    await app.criarIdentidade('Ana');
    ui.estado.selecionar(null);
    const html = await render(app);
    expect(html).toContain('Crie um grupo ou entre com um convite.');
    expect(html).toContain('Ana');
  });

  it('grupo com mensagens, resposta, reação e anexo', async () => {
    const app = await novoApp();
    await app.criarIdentidade('Ana');
    const id = await app.criarGrupo('Turma');
    const canal = canaisVisiveis(app.grupo(id).estado, 'texto')[0].id;
    await app.enviarMensagem(id, canal, 'olá, **mundo** `código` https://exemplo.com <@' + app.eu + '>');
    const m = app.grupo(id).estado.mensagens.get(canal)[0];
    await app.alternarReacao(id, m.id, '👍');
    await app.enviarMensagem(id, canal, 'respondendo', {
      respondeA: m.id,
      arquivos: [new File(['abc'], 'nota.txt', { type: 'text/plain' })],
    });
    ui.estado.selecionar(id, canal);
    const html = await render(app);
    await app.fixarMensagem(id, m.id);
    const html2 = await render(app);
    expect(html2).toContain('<strong class="font-bold">mundo</strong>');
    expect(html2).toContain('href="https://exemplo.com"');
    expect(html2).toContain('@Ana');
    expect(html2).toContain('icon-[lucide--pin]');
    for (const t of ['Turma', 'olá, ', 'respondendo', '👍', 'nota.txt', 'Copiar convite', 'ONLINE', 'Aprovar novos membros', 'Efeitos sonoros na voz', 'Disponível']) {
      expect(html).toContain(t);
    }
  });

  it('menu de uma pessoa na voz: volume, silenciar para mim e moderação (para o dono)', async () => {
    const app = await novoApp();
    await app.criarIdentidade('Ana');
    const id = await app.criarGrupo('Turma');
    ui.estado.selecionar(id);
    ui.estado.menuVoz.value = { grupo: id, canal: 'voz', autor: 'B'.repeat(43), x: 10, y: 10 };
    const html = await render(app);
    ui.estado.menuVoz.value = null;
    for (const t of ['Volume (só para você)', '100%', 'Silenciar para mim', 'Silenciar efeitos para mim', 'Moderação', 'Silenciar para todos', 'Desconectar da voz']) {
      expect(html).toContain(t);
    }
  });

  it('canal grande: desenha só as últimas mensagens, com botão para carregar as anteriores', async () => {
    const app = await novoApp();
    await app.criarIdentidade('Ana');
    const id = await app.criarGrupo('Turma');
    const canal = canaisVisiveis(app.grupo(id).estado, 'texto')[0].id;
    for (let i = 0; i < 90; i++) await app.enviarMensagem(id, canal, `mensagem número ${i}`);
    ui.estado.selecionar(id, canal);
    const html = await render(app);
    expect(html).toContain('mensagem número 89');
    expect(html).not.toContain('mensagem número 5<');
    expect(html).toContain('Carregar mensagens anteriores (10)');
  });

  it('identidade com senha: mostra a tela de desbloqueio', async () => {
    const app = await novoApp();
    app.bloqueado = { pub: 'P'.repeat(43), nome: 'Ana' };
    const html = await render(app);
    expect(html).toContain('Senha deste aparelho');
    expect(html).toContain('Ana');
  });

  it('cada seção das configurações', async () => {
    const app = await novoApp();
    await app.criarIdentidade('Ana');
    await app.criarGrupo('Turma');
    for (const [secao, texto] of [
      ['perfil', 'Senha do aparelho'],
      ['aparencia', 'Modo leve'],
      ['aparencia', 'Oceano'],
      ['notificacoes', 'Quando avisar'],
      ['backup', 'Backup completo (arquivo)'],
      ['voz', 'Supressão de ruído'],
      ['voz', 'Ouvir minha voz'],
      ['voz', 'Tocar os efeitos sonoros dos outros'],
      ['conexao', 'Trackers'],
      ['armazenamento', 'Download automático'],
    ]) {
      ui.estado.abrirConfiguracoes(secao);
      expect(await render(app)).toContain(texto);
    }
    ui.estado.configuracoes.value = null;
  });
});

describe('interface: efeitos sonoros (fumaça)', () => {
  async function renderizar(app, caminho, props = {}) {
    const comp = (await import(caminho)).default;
    const vue = createSSRApp(comp, props);
    ui.contexto.proverApp(vue, app);
    const avisos = [];
    vue.config.warnHandler = (msg) => avisos.push(msg);
    vue.config.errorHandler = (err) => {
      throw err;
    };
    const html = await renderToString(vue);
    expect(avisos).toEqual([]);
    return html;
  }

  it('painel de voz com o botão Sons, grade de sons e diálogo de cadastro', async () => {
    const app = await novoApp();
    await app.criarIdentidade('Ana');
    const g = await app.criarGrupo('Turma');
    await app.adicionarSom(g, { blob: new Blob(['x'], { type: 'audio/ogg' }), mime: 'audio/ogg', duracao: 1000 }, { nome: 'Buzina', emoji: '📯' });
    app.voz.atual = { grupo: g, canal: 'voz' };

    expect(await renderizar(app, '../src/ui/principal/PainelVoz.vue')).toContain('Sons');
    const grade = await renderizar(app, '../src/ui/principal/PainelSons.vue');
    for (const t of ['Efeitos sonoros','Buzina', '📯', 'Adicionar som', '1/50']) expect(grade).toContain(t);
    expect(await renderizar(app, '../src/ui/principal/DialogoSom.vue', { grupo: g })).toContain('Adicionar efeito sonoro');

    await app.definirSonsAtivos(g, false);
    expect(await renderizar(app, '../src/ui/principal/PainelSons.vue')).toContain('O dono desligou');
    app.voz.atual = null;
  });
});

describe('interface: recorte de som (fumaça)', () => {
  it('faixa com forma de onda, alças e tamanho do trecho', async () => {
    const comp = (await import('../src/ui/principal/RecorteSom.vue')).default;
    const vue = createSSRApp(comp, { picos: [0.2, 0.8, 0.5], duracao: 12, modelValue: { inicio: 1, fim: 4.5 }, cursor: 2 });
    const avisos = [];
    vue.config.warnHandler = (msg) => avisos.push(msg);
    const html = await renderToString(vue);
    expect(avisos).toEqual([]);
    for (const t of ['Início do trecho', 'Fim do trecho', 'trecho de 3.5 s', '1.0 s', '4.5 s']) expect(html).toContain(t);
  });
});

describe('interface: anel de efeito sonoro (fumaça)', () => {
  it('avatar com anel laranja e balão do emoji enquanto a pessoa toca um som', async () => {
    const app = await novoApp();
    await app.criarIdentidade('Ana');
    app.voz.atual = { grupo: 'g', canal: 'voz' };
    app.voz.tocandoPor.set('p1', { fonte: {}, emoji: '📯', id: 1 });
    const comp = (await import('../src/ui/comum/Avatar.vue')).default;
    const vue = createSSRApp(comp, { pub: 'A'.repeat(43), nome: 'Bia', falante: 'p1' });
    ui.contexto.proverApp(vue, app);
    const html = await renderToString(vue);
    expect(html).toContain('--color-som');
    expect(html).toContain('📯');
    expect(html).toContain('animate-balao-som');
    app.voz.atual = null;
    app.voz.tocandoPor.clear();
  });
});
