// Interface: 4 colunas no estilo Discord (grupos | canais | mensagens | membros).
// O layout é montado uma vez. As colunas laterais são redesenhadas a cada mudança;
// a lista de mensagens só quando o estado do grupo ou o canal muda (para não reiniciar
// vídeos/áudios em reprodução). O indicador de fala só troca classes CSS.

import { h, trocarFilhos, pedirTexto, hora, corDe, tamanhoLegivel, abrirSeletorEmoji } from './dom.js';
import { canaisVisiveis, nomeDe } from '../core/estado.js';
import { curta } from '../core/identidade.js';
import { abrirConfiguracoes } from './configuracoes.js';

export function montarUI(raiz, app) {
  const ui = { grupo: null, canal: null, pendentes: [], foco: null, respondendo: null }; // respondendo = id da mensagem
  const ultimo = { estado: null, canal: null };

  const colGrupos = h('nav', { class: 'col-grupos' });
  const colCanais = h('aside', { class: 'col-canais' });
  const cabecalho = h('header', { class: 'cabecalho' });
  const lista = h('div', { class: 'mensagens' });
  const entrada = h('textarea', { rows: 1, placeholder: 'Escolha um canal', disabled: true });
  const seletor = h('input', { type: 'file', multiple: true, hidden: true });
  const btnAnexo = h('button', { type: 'button', class: 'btn-anexo', title: 'Anexar arquivos', text: '+', onclick: () => seletor.click() });
  const pendentesEl = h('div', { class: 'pendentes' });
  const barraResposta = h('div', { class: 'barra-resposta', hidden: true });
  const compositor = h(
    'form',
    { class: 'compositor', onsubmit: (ev) => (ev.preventDefault(), enviar()) },
    barraResposta,
    pendentesEl,
    h('div', { class: 'linha' }, btnAnexo, entrada, seletor),
  );
  const palco = h('section', { class: 'palco', hidden: true });
  const chat = h('main', { class: 'chat' }, cabecalho, palco, lista, compositor);
  const colMembros = h('aside', { class: 'col-membros' });

  raiz.replaceChildren(h('div', { class: 'layout' }, colGrupos, colCanais, chat, colMembros));

  // ---------- envio ----------

  entrada.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      enviar();
    } else if (ev.key === 'Escape' && ui.respondendo) {
      responder(null);
    }
  });
  seletor.addEventListener('change', () => {
    adicionarPendentes([...seletor.files]);
    seletor.value = '';
  });
  entrada.addEventListener('paste', (ev) => {
    const arquivos = [...(ev.clipboardData?.files ?? [])];
    if (arquivos.length) {
      ev.preventDefault();
      adicionarPendentes(arquivos);
    }
  });
  // Evita que soltar um arquivo fora da área navegue para ele.
  window.addEventListener('dragover', (ev) => ev.preventDefault());
  window.addEventListener('drop', (ev) => ev.preventDefault());
  chat.addEventListener('drop', (ev) => {
    if (!entrada.disabled) adicionarPendentes([...(ev.dataTransfer?.files ?? [])]);
  });

  function adicionarPendentes(arquivos) {
    if (entrada.disabled || !arquivos.length) return;
    ui.pendentes.push(...arquivos);
    desenharPendentes();
    entrada.focus();
  }

  function desenharPendentes() {
    pendentesEl.replaceChildren(
      ...ui.pendentes.map((f, i) =>
        h(
          'div',
          { class: 'pendente' },
          h('span', { text: `📎 ${f.name}` }),
          h('small', { text: tamanhoLegivel(f.size) }),
          h('button', {
            type: 'button', title: 'Remover', text: '×',
            onclick: () => (ui.pendentes.splice(i, 1), desenharPendentes()),
          }),
        ),
      ),
    );
  }

  async function enviar() {
    const texto = entrada.value.trim();
    const arquivos = ui.pendentes;
    if ((!texto && !arquivos.length) || !ui.grupo || !ui.canal) return;
    const respondeA = ui.respondendo ?? undefined;
    entrada.value = '';
    ui.pendentes = [];
    desenharPendentes();
    responder(null);
    try {
      await app.enviarMensagem(ui.grupo, ui.canal, texto, { arquivos, respondeA });
    } catch (err) {
      alert(err.message);
    }
  }

  /** Começa (ou cancela, com null) uma resposta à mensagem `m`. */
  function responder(m) {
    ui.respondendo = m?.id ?? null;
    if (!m) {
      barraResposta.hidden = true;
      return barraResposta.replaceChildren();
    }
    const estado = app.grupo(ui.grupo).estado;
    barraResposta.hidden = false;
    barraResposta.replaceChildren(
      h('span', {}, 'Respondendo a ', h('strong', { text: nome(estado, m.autor) })),
      h('button', { type: 'button', title: 'Cancelar resposta (Esc)', text: '×', onclick: () => responder(null) }),
    );
    entrada.focus();
  }

  function irParaMensagem(id) {
    const el = lista.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('piscar');
    void el.offsetWidth; // reinicia a animação
    el.classList.add('piscar');
  }

  const nome = (estado, pub) => nomeDe(estado, pub) ?? curta(pub);
  const iniciais = (t) => (t ?? '?').trim().slice(0, 2).toUpperCase();

  // ---------- coluna 1: grupos ----------

  function desenharGrupos() {
    colGrupos.replaceChildren(
      ...app.listaGrupos().map((g) =>
        h('button', {
          class: 'grupo' + (g.id === ui.grupo ? ' ativo' : ''),
          title: g.estado.nome ?? 'Sincronizando…',
          text: iniciais(g.estado.nome),
          onclick: () => selecionar(g.id),
        }),
      ),
      h('button', { class: 'grupo acao', title: 'Criar grupo', text: '+', onclick: criarGrupo }),
      h('button', { class: 'grupo acao', title: 'Entrar com convite', text: '⇲', onclick: entrarConvite }),
    );
  }

  async function criarGrupo() {
    const nome = await pedirTexto('Nome do novo grupo', { botao: 'Criar' });
    if (nome) selecionar(await app.criarGrupo(nome));
  }

  async function entrarConvite() {
    const texto = await pedirTexto('Cole o link ou código de convite', { botao: 'Entrar' });
    if (!texto) return;
    try {
      selecionar(await app.entrarPorConvite(texto));
    } catch (err) {
      alert(err.message);
    }
  }

  function selecionar(grupoId, canalId = null) {
    ui.grupo = grupoId;
    const g = app.grupo(grupoId);
    ui.canal = canalId ?? (g ? canaisVisiveis(g.estado, 'texto')[0]?.id : null) ?? null;
    if (ui.pendentes.length) {
      ui.pendentes = [];
      desenharPendentes();
    }
    responder(null);
    desenhar(true);
  }

  // ---------- coluna 2: canais ----------

  function desenharCanais(g) {
    if (!g) return colCanais.replaceChildren(h('div', { class: 'vazio', text: 'Crie um grupo ou entre com um convite.' }));
    const { estado } = g;
    const souDono = estado.dono === app.eu;
    const voz = app.voz.atual;

    const secao = (titulo, tipo) =>
      h(
        'div',
        { class: 'secao' },
        h('span', { text: titulo }),
        souDono && h('button', { class: 'mini', title: 'Criar canal', text: '+', onclick: () => criarCanal(g.id, tipo) }),
      );

    const canalVoz = (c) => {
      const participantes = app.participantesVoz(g.id, c.id);
      const conectado = voz?.grupo === g.id && voz?.canal === c.id;
      return [
        h('button', {
          class: 'canal' + (conectado ? ' ativo' : ''),
          text: '🔊 ' + c.nome,
          onclick: () => entrarVoz(g.id, c.id),
        }),
        ...participantes.map((p) =>
          h(
            'div',
            { class: 'participante' },
            h('div', { class: 'avatar', 'data-falante': p.chave, style: `background:${corDe(p.autor)}`, text: iniciais(nome(estado, p.autor)) }),
            h('span', { class: 'nome-part', text: nome(estado, p.autor) }),
            p.tela && h('span', { title: 'Compartilhando a tela', text: '🖥' }),
            p.camera && h('span', { title: 'Câmera ligada', text: '📷' }),
            p.semMic
              ? h('span', { title: 'Sem microfone (só ouvindo)', text: '👂' })
              : p.chave === 'eu' && (app.voz.surdo ? h('span', { title: 'Ensurdecido', text: '🔕' }) : app.voz.mudo && h('span', { title: 'Mudo', text: '🔇' })),
          ),
        ),
      ];
    };

    trocarFilhos(
      colCanais,
      h('div', { class: 'titulo-grupo', text: estado.nome ?? 'Sincronizando…' }),
      h('button', { class: 'convite', text: 'Copiar convite', onclick: () => copiarConvite(g.id) }),
      h(
        'div',
        { class: 'lista-canais' },
        secao('CANAIS DE TEXTO', 'texto'),
        ...canaisVisiveis(estado, 'texto').map((c) =>
          h('button', {
            class: 'canal' + (c.id === ui.canal ? ' ativo' : ''),
            text: '# ' + c.nome,
            onclick: () => selecionar(g.id, c.id),
          }),
        ),
        secao('CANAIS DE VOZ', 'voz'),
        ...canaisVisiveis(estado, 'voz').flatMap(canalVoz),
      ),
      painelVoz(),
      h(
        'div',
        { class: 'rodape' },
        h('div', { class: 'avatar', style: `background:${corDe(app.eu)}`, text: iniciais(app.nome) }),
        h('div', {}, h('div', { class: 'meu-nome', text: app.nome }), h('div', { class: 'status', text: `${g.conectados} peer(s) conectado(s)` })),
        app.voz.semMicrofone
          ? h('button', { class: 'mini', disabled: true, title: 'Sem microfone — use "Tentar de novo" no painel de voz', text: '🚫' })
          : h('button', { class: 'mini', title: app.voz.mudo ? 'Ativar microfone' : 'Silenciar microfone', text: app.voz.mudo ? '🔇' : '🎤', onclick: () => app.voz.alternarMudo() }),
        h('button', { class: 'mini', title: app.voz.surdo ? 'Voltar a ouvir' : 'Ensurdecer', text: app.voz.surdo ? '🔕' : '🎧', onclick: () => app.voz.alternarSurdo() }),
        h('button', { class: 'mini', title: 'Configurações', text: '⚙', onclick: () => abrirConfiguracoes(app) }),
      ),
    );
    marcarFalantes();
  }

  function painelVoz() {
    const voz = app.voz.atual;
    if (!voz) return null;
    const g = app.grupo(voz.grupo);
    const canal = g?.estado.canais.get(voz.canal);
    return h(
      'div',
      { class: 'painel-voz' },
      h(
        'div',
        { class: 'linha-voz' },
        h('div', {}, h('div', { class: 'voz-ok', text: 'Voz conectada' }), h('div', { class: 'status', text: `${canal?.nome ?? '?'} / ${g?.estado.nome ?? '?'}` })),
        h('button', { class: 'mini sair-voz', title: 'Desconectar', text: '✆', onclick: () => app.voz.sair() }),
      ),
      app.voz.semMicrofone &&
        h(
          'div',
          { class: 'aviso-mic' },
          h('span', { title: explicarErroMic(app.voz.motivoSemMic), text: '👂 Só ouvindo — sem microfone' }),
          h('button', { class: 'btn', text: 'Tentar de novo', onclick: tentarMicrofone }),
        ),
      h(
        'div',
        { class: 'botoes-voz' },
        h('button', {
          class: 'btn-voz' + (app.voz.camera ? ' ligado' : ''),
          title: app.voz.camera ? 'Desligar câmera' : 'Ligar câmera',
          text: '📷 Câmera',
          onclick: () => usarMidia(() => app.voz.alternarCamera(), 'câmera'),
        }),
        h('button', {
          class: 'btn-voz' + (app.voz.tela ? ' ligado' : ''),
          title: app.voz.tela ? 'Parar de compartilhar' : 'Compartilhar tela',
          text: '🖥 Tela',
          onclick: () => usarMidia(() => app.voz.alternarTela(), 'tela'),
        }),
        botaoSupressao(),
      ),
    );
  }

  function botaoSupressao() {
    const v = app.voz;
    // Ligado mas sem conseguir filtrar (navegador sem suporte, falha ao carregar...): avisa e usa a nativa.
    const falhou = v.supressaoAvancada && !v.filtroAtivo && !!v.microfone;
    const titulo = !v.supressaoAvancada
      ? 'Supressão de ruído avançada (IA/RNNoise): desligada — usando a do navegador. Clique para ligar.'
      : falhou
        ? `Supressão avançada indisponível (${v.erroFiltro ?? 'erro'}) — usando a do navegador.`
        : 'Supressão de ruído avançada (IA/RNNoise): ligada. Remove teclado, ventilador e barulho de fundo. Clique para desligar.';
    return h('button', {
      class: 'btn-voz' + (v.supressaoAvancada ? (falhou ? ' alerta' : ' ligado') : ''),
      title: titulo,
      text: falhou ? '⚠ Ruído' : '✨ Ruído',
      onclick: async () => {
        try {
          await v.alternarSupressao();
        } catch (err) {
          alert(`Não foi possível trocar a supressão de ruído: ${err.message}`);
        }
      },
    });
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

  // ---------- palco (vídeos do canal de voz) ----------

  const nosVideo = new Map(); // chave do vídeo -> <video> reaproveitado entre redesenhos

  function videoDe(v) {
    let el = nosVideo.get(v.chave);
    if (!el) {
      // Sempre mudo: o áudio (microfone e som da tela) é tocado pelo módulo de voz.
      el = h('video', { autoplay: true, playsinline: true });
      el.muted = true;
      nosVideo.set(v.chave, el);
    }
    if (el.srcObject !== v.stream) el.srcObject = v.stream;
    el.classList.toggle('espelho', v.peerId === 'eu' && v.tipo === 'camera');
    return el;
  }

  function desenharPalco() {
    const voz = app.voz.atual;
    if (!voz) {
      palco.hidden = true;
      palco.replaceChildren();
      for (const el of nosVideo.values()) el.srcObject = null;
      nosVideo.clear();
      ui.foco = null;
      return;
    }
    const g = app.grupo(voz.grupo);
    const estado = g?.estado;
    const participantes = app.participantesVoz(voz.grupo, voz.canal);
    const videos = app.voz.videos();
    const camera = new Map(videos.filter((v) => v.tipo === 'camera').map((v) => [v.peerId, v]));
    const autorDe = new Map(participantes.map((p) => [p.chave, p.autor]));
    const rotulo = (chave) => (estado ? nome(estado, autorDe.get(chave) ?? '?') : '?');

    // Descarta <video> de quem parou de transmitir.
    const ativos = new Set(videos.map((v) => v.chave));
    for (const [k, el] of nosVideo) if (!ativos.has(k)) (el.srcObject = null), nosVideo.delete(k);
    if (ui.foco && !ativos.has(ui.foco) && !participantes.some((p) => `p:${p.chave}` === ui.foco)) ui.foco = null;

    const quadro = (id, conteudo, texto, falante) =>
      h(
        'div',
        {
          class: 'tile' + (ui.foco === id ? ' foco' : ''),
          'data-falante': falante,
          title: 'Clique para destacar; duplo clique para tela cheia',
          onclick: () => ((ui.foco = ui.foco === id ? null : id), desenharPalco()),
          ondblclick: (ev) => ev.currentTarget.requestFullscreen?.(),
        },
        conteudo,
        h('div', { class: 'rotulo', text: texto }),
      );

    const telas = videos
      .filter((v) => v.tipo === 'tela')
      .map((v) => quadro(v.chave, videoDe(v), `🖥 ${v.peerId === 'eu' ? 'Sua tela' : 'Tela de ' + rotulo(v.peerId)}`, null));
    const pessoas = participantes.map((p) => {
      const cam = camera.get(p.chave);
      const conteudo = cam
        ? videoDe(cam)
        : h('div', { class: 'avatar grande', style: `background:${corDe(p.autor)}`, text: iniciais(rotulo(p.chave)) });
      return quadro(cam ? cam.chave : `p:${p.chave}`, conteudo, rotulo(p.chave), p.chave);
    });

    palco.hidden = false;
    palco.classList.toggle('com-foco', !!ui.foco);
    palco.replaceChildren(...telas, ...pessoas);
    marcarFalantes();
  }

  function explicarErroMic(nome) {
    switch (nome) {
      case 'NotFoundError':
      case 'OverconstrainedError':
        return 'Nenhum microfone encontrado. Conecte um e clique em "Tentar de novo".';
      case 'NotAllowedError':
        return 'Permissão de microfone negada. Libere o microfone nas permissões do site (ícone ao lado do endereço) e tente de novo.';
      case 'NotReadableError':
        return 'O microfone está em uso por outro programa. Feche-o e tente de novo.';
      case 'SecurityError':
        return 'O navegador não permite usar o microfone aqui (o site precisa estar em HTTPS).';
      default:
        return 'Não foi possível usar o microfone.';
    }
  }

  async function tentarMicrofone() {
    try {
      await app.voz.tentarMicrofone();
    } catch (err) {
      alert(explicarErroMic(err.name));
    }
  }

  async function entrarVoz(grupoId, canalId) {
    try {
      await app.voz.entrar(grupoId, canalId);
    } catch (err) {
      // Falta de microfone não chega aqui (entra só ouvindo); só erros inesperados.
      alert(`Não foi possível entrar na voz: ${err.message}`);
    }
  }

  function marcarFalantes() {
    const vozAtual = app.voz.atual;
    for (const el of raiz.querySelectorAll('[data-falante]')) {
      // Só sabemos quem fala no canal em que estamos (é onde recebemos o áudio).
      el.classList.toggle('falando', !!vozAtual && app.voz.falando.has(el.dataset.falante));
    }
  }
  app.voz.addEventListener('falando', marcarFalantes);

  async function copiarConvite(grupoId) {
    const link = `${location.origin}${location.pathname}#convite=${app.convite(grupoId)}`;
    try {
      await navigator.clipboard.writeText(link);
      alert('Convite copiado! Quem tiver este link entra no grupo.');
    } catch {
      await pedirTexto('Copie o convite', { valor: link });
    }
  }

  async function criarCanal(grupoId, tipo) {
    const nome = await pedirTexto(tipo === 'voz' ? 'Nome do canal de voz' : 'Nome do canal de texto', { botao: 'Criar' });
    if (!nome) return;
    const base = nome.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'canal';
    const { estado } = app.grupo(grupoId);
    let id = base;
    for (let i = 2; estado.canais.has(id); i++) id = `${base}-${i}`;
    await app.publicar(grupoId, 'canal.criar', { id, nome, tipo });
    if (tipo === 'texto') selecionar(grupoId, id);
  }


  // ---------- coluna 3: mensagens ----------

  // Nós de anexo são reaproveitados entre redesenhos (mantém imagens carregadas e mídia tocando).
  const nosAnexo = new Map(); // `${msgId}:${hash}` -> elemento
  const urls = new Map(); // hash -> object URL

  function urlDe(hash, blob) {
    if (!urls.has(hash)) urls.set(hash, URL.createObjectURL(blob));
    return urls.get(hash);
  }

  function noAnexo(grupoId, msgId, a) {
    const chave = `${msgId}:${a.hash}`;
    if (nosAnexo.has(chave)) return nosAnexo.get(chave);

    const el = h('div', { class: 'anexo' });
    nosAnexo.set(chave, el);
    const tipo = a.mime.split('/')[0];
    const midia = ['image', 'video', 'audio'].includes(tipo);

    const cartao = (acao) =>
      h(
        'div',
        { class: 'arquivo' },
        h('span', { class: 'icone', text: '📄' }),
        h('div', { class: 'info' }, h('div', { class: 'nome-arq', text: a.nome }), h('small', { text: tamanhoLegivel(a.tamanho) })),
        acao,
      );

    // Nunca abrimos o blob numa aba (target=_blank): um SVG/HTML malicioso rodaria com a origem do app.
    // "Salvar" usa o atributo download, que só baixa.
    const mostrar = (blob) => {
      const url = urlDe(a.hash, blob);
      if (tipo === 'image') el.replaceChildren(h('img', { src: url, alt: a.nome, loading: 'lazy' }));
      else if (tipo === 'video') el.replaceChildren(h('video', { src: url, controls: true, preload: 'metadata' }));
      else if (tipo === 'audio') el.replaceChildren(cartao(null), h('audio', { src: url, controls: true }));
      else el.replaceChildren(cartao(h('a', { class: 'btn', href: url, download: a.nome, text: 'Salvar' })));
    };

    const baixar = () => {
      const progresso = h('small', { class: 'progresso', text: 'Procurando quem tem o arquivo…' });
      el.replaceChildren(cartao(progresso));
      app
        .obterArquivo(grupoId, a, (recebido, total) => {
          progresso.textContent = `Baixando ${total ? Math.floor((recebido / total) * 100) : '?'}%`;
        })
        .then(mostrar)
        .catch((err) =>
          el.replaceChildren(cartao(h('button', { class: 'btn', title: err.message, text: 'Tentar de novo', onclick: baixar }))),
        );
    };

    app.arquivoLocal(a.hash).then((local) => {
      if (local) mostrar(local.blob);
      else if (midia && app.config.get('autoBaixarMidia') && a.tamanho <= app.config.get('limiteAutoBaixarMB') * 1024 * 1024) baixar();
      else el.replaceChildren(cartao(h('button', { class: 'btn', text: 'Baixar', onclick: baixar })));
    });
    return el;
  }

  function desenharMensagens(g, rolarParaFim) {
    const estado = g?.estado;
    const canal = estado?.canais.get(ui.canal);
    cabecalho.replaceChildren(h('span', { text: canal ? '# ' + canal.nome : '' }));
    // Identidade restaurada de backup: só pode publicar depois de sincronizar (ver App.restaurarIdentidade).
    const aguardando = !!g?.precisaSync;
    const ativo = !!canal && !canal.apagado && !aguardando;
    entrada.disabled = !ativo;
    btnAnexo.disabled = !ativo;
    entrada.placeholder = aguardando
      ? 'Aguardando sincronizar com alguém do grupo para poder enviar…'
      : canal
        ? `Conversar em #${canal.nome}`
        : 'Escolha um canal';

    // Só redesenha a lista se algo nela pode ter mudado.
    if (!rolarParaFim && estado === ultimo.estado && ui.canal === ultimo.canal) return;
    ultimo.estado = estado;
    ultimo.canal = ui.canal;

    if (!g) return lista.replaceChildren();
    if (!estado.pronto) {
      return lista.replaceChildren(
        h('div', { class: 'vazio', text: 'Aguardando alguém do grupo ficar online para sincronizar o histórico…' }),
      );
    }

    const estavaNoFim = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 40;
    const msgs = estado.mensagens.get(ui.canal) ?? [];
    let anterior = null;
    lista.replaceChildren(
      ...msgs.map((m) => {
        const agrupar = anterior && anterior.autor === m.autor && Number(m.hlc.slice(0, 13)) - Number(anterior.hlc.slice(0, 13)) < 5 * 60_000;
        anterior = m;
        const minha = m.autor === app.eu;
        const podeApagar = minha || estado.dono === app.eu;
        const citada = m.respondeA && estado.msgPorId.get(m.respondeA);
        // Uma resposta não deve ficar "grudada" na mensagem anterior: mostra a citação com cabeçalho.
        const agruparEsta = agrupar && !citada;
        const mencionaMe = citada && citada.autor === app.eu && !minha;
        return h(
          'div',
          { class: 'msg' + (agruparEsta ? ' agrupada' : '') + (mencionaMe ? ' mencao' : ''), 'data-id': m.id },
          citada && previaCitacao(estado, citada),
          h(
            'div',
            { class: 'msg-linha' },
            !agruparEsta && h('div', { class: 'avatar', style: `background:${corDe(m.autor)}`, text: iniciais(nome(estado, m.autor)) }),
            h(
              'div',
              { class: 'corpo' },
              !agruparEsta && h('div', { class: 'meta' }, h('strong', { text: nome(estado, m.autor) }), h('span', { text: hora(m.hlc) })),
              m.apagado
                ? h('div', { class: 'texto apagada', text: 'mensagem apagada' })
                : m.texto && h('div', { class: 'texto' }, m.texto, m.editado && h('span', { class: 'editado', text: ' (editado)' })),
              m.anexos.length > 0 && h('div', { class: 'anexos' }, ...m.anexos.map((a) => noAnexo(g.id, m.id, a))),
              linhaReacoes(estado, m),
            ),
          ),
          !m.apagado &&
            h(
              'div',
              { class: 'acoes-msg' },
              h('button', { title: 'Reagir', text: '😀', onclick: (ev) => escolherReacao(ev.currentTarget, m) }),
              h('button', { title: 'Responder', text: '↩', onclick: () => responder(m) }),
              minha && m.texto && h('button', { title: 'Editar', text: '✎', onclick: () => editar(m) }),
              podeApagar && h('button', { title: 'Apagar', text: '🗑', onclick: () => apagar(m) }),
            ),
        );
      }),
    );
    if (rolarParaFim || estavaNoFim) lista.scrollTop = lista.scrollHeight;
  }

  function previaCitacao(estado, citada) {
    const resumoTexto = citada.apagado
      ? 'mensagem original apagada'
      : citada.texto || (citada.anexos.length ? `📎 ${citada.anexos[0].nome}` : '');
    return h(
      'div',
      { class: 'citacao', title: 'Ir para a mensagem', onclick: () => irParaMensagem(citada.id) },
      h('div', { class: 'avatar mini-av', style: `background:${corDe(citada.autor)}`, text: iniciais(nome(estado, citada.autor)) }),
      h('strong', { text: nome(estado, citada.autor) }),
      h('span', { class: citada.apagado ? 'apagada' : '', text: resumoTexto }),
    );
  }

  function linhaReacoes(estado, m) {
    if (!m.reacoes.size) return null;
    return h(
      'div',
      { class: 'reacoes' },
      ...[...m.reacoes].map(([emoji, quem]) =>
        h(
          'button',
          {
            class: 'reacao' + (quem.has(app.eu) ? ' minha' : ''),
            title: [...quem].map((p) => nome(estado, p)).join(', '),
            onclick: () => app.alternarReacao(ui.grupo, m.id, emoji),
          },
          h('span', { text: emoji }),
          h('span', { class: 'conta', text: String(quem.size) }),
        ),
      ),
      h('button', { class: 'reacao add', title: 'Adicionar reação', text: '+', onclick: (ev) => escolherReacao(ev.currentTarget, m) }),
    );
  }

  function escolherReacao(ancora, m) {
    abrirSeletorEmoji(ancora, (emoji) => app.alternarReacao(ui.grupo, m.id, emoji).catch((err) => alert(err.message)));
  }

  async function editar(m) {
    const texto = await pedirTexto('Editar mensagem', { valor: m.texto, botao: 'Salvar' });
    if (texto && texto !== m.texto) await app.publicar(ui.grupo, 'msg.editar', { alvo: m.id, texto });
  }

  async function apagar(m) {
    if (confirm('Apagar esta mensagem?')) await app.publicar(ui.grupo, 'msg.apagar', { alvo: m.id });
  }

  // ---------- coluna 4: membros ----------

  function desenharMembros(g) {
    if (!g?.estado.pronto) return colMembros.replaceChildren();
    const { estado, online } = g;
    const membros = [...estado.membros.values()];
    const estaOnline = (pub) => pub === app.eu || online.has(pub);
    const item = (mb) =>
      h(
        'div',
        { class: 'membro' + (estaOnline(mb.pub) ? '' : ' offline') },
        h('div', { class: 'avatar', style: `background:${corDe(mb.pub)}`, text: iniciais(nome(estado, mb.pub)) }),
        h('span', { text: nome(estado, mb.pub) + (mb.pub === estado.dono ? ' 👑' : '') }),
      );
    const on = membros.filter((m) => estaOnline(m.pub));
    const off = membros.filter((m) => !estaOnline(m.pub));
    trocarFilhos(
      colMembros,
      h('div', { class: 'secao', text: `ONLINE — ${on.length}` }),
      ...on.map(item),
      off.length > 0 && h('div', { class: 'secao', text: `OFFLINE — ${off.length}` }),
      ...off.map(item),
    );
  }

  function desenhar(rolarParaFim = false) {
    const g = ui.grupo ? app.grupo(ui.grupo) : null;
    const atual = g?.estado.canais.get(ui.canal);
    if (g && (!atual || atual.apagado || atual.tipo !== 'texto')) {
      ui.canal = canaisVisiveis(g.estado, 'texto')[0]?.id ?? null;
    }
    desenharGrupos();
    desenharCanais(g);
    desenharPalco();
    desenharMensagens(g, rolarParaFim);
    desenharMembros(g);
  }

  app.addEventListener('mudou', () => desenhar());

  const primeiro = app.listaGrupos()[0];
  if (primeiro) selecionar(primeiro.id);
  else desenhar();

  return { selecionar };
}
