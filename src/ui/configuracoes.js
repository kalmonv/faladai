// Tela de configurações (estilo Discord): navegação à esquerda, seção à direita.
// Seções: Perfil e identidade · Voz e vídeo · Conexão · Armazenamento.

import { h, trocarFilhos, tamanhoLegivel } from './dom.js';
import { TRACKERS_PADRAO, trackerValido, normalizarIce, opcoesRede, testarTracker, testarIce, ehTurn } from '../net/rede.js';
import { ICE_SERVERS } from '../net/ice.js';
import { inspecionarBackup } from '../core/backup.js';
import { curta } from '../core/identidade.js';

const SECOES = [
  { id: 'perfil', titulo: 'Perfil e identidade', icone: '👤' },
  { id: 'voz', titulo: 'Voz e vídeo', icone: '🎙' },
  { id: 'conexao', titulo: 'Conexão', icone: '🌐' },
  { id: 'armazenamento', titulo: 'Armazenamento', icone: '💾' },
];

export function abrirConfiguracoes(app, secaoInicial = 'perfil') {
  document.querySelector('.config-tela')?.remove();
  let limpezas = []; // funções que encerram o que a seção atual deixou rodando (teste de mic, timers)
  const limparSecao = () => {
    for (const fn of limpezas) fn();
    limpezas = [];
  };

  const nav = h('nav', { class: 'config-nav' });
  const conteudo = h('div', { class: 'config-conteudo' });
  const fechar = () => {
    limparSecao();
    tela.remove();
    document.removeEventListener('keydown', aoTeclar, true);
  };
  const aoTeclar = (ev) => {
    if (ev.key === 'Escape' && !document.querySelector('.fundo')) fechar();
  };
  document.addEventListener('keydown', aoTeclar, true);

  const tela = h(
    'div',
    { class: 'config-tela', role: 'dialog', 'aria-label': 'Configurações' },
    h('div', { class: 'config-lateral' }, nav),
    h('div', { class: 'config-principal' }, conteudo, h('button', { class: 'config-fechar', title: 'Fechar (Esc)', text: '✕', onclick: fechar })),
  );
  document.body.append(tela);

  function ir(id) {
    limparSecao();
    nav.replaceChildren(
      h('div', { class: 'config-nav-titulo', text: 'CONFIGURAÇÕES' }),
      ...SECOES.map((s) => h('button', { class: 'config-nav-item' + (s.id === id ? ' ativo' : ''), text: `${s.icone} ${s.titulo}`, onclick: () => ir(s.id) })),
    );
    const secao = { perfil: secaoPerfil, voz: secaoVoz, conexao: secaoConexao, armazenamento: secaoArmazenamento }[id];
    conteudo.replaceChildren(h('h1', { text: SECOES.find((s) => s.id === id).titulo }));
    conteudo.scrollTop = 0;
    secao(app, conteudo, (fn) => limpezas.push(fn));
  }

  ir(secaoInicial);
  return { fechar };
}

// ---------- componentes ----------

const bloco = (titulo, ...filhos) => h('section', { class: 'config-bloco' }, h('h2', { text: titulo }), ...filhos);
const ajuda = (texto) => h('p', { class: 'config-ajuda', text: texto });
const aviso = (texto, tipo = 'alerta') => h('p', { class: `config-aviso ${tipo}`, text: texto });

function interruptor(rotulo, ligado, aoMudar, descricao) {
  const input = h('input', { type: 'checkbox' });
  input.checked = !!ligado;
  input.addEventListener('change', async () => {
    input.disabled = true;
    try {
      await aoMudar(input.checked);
    } catch (err) {
      input.checked = !input.checked;
      alert(err.message);
    } finally {
      input.disabled = false;
    }
  });
  return h(
    'label',
    { class: 'config-interruptor' },
    h('div', {}, h('div', { class: 'rotulo', text: rotulo }), descricao && h('div', { class: 'config-ajuda', text: descricao })),
    input,
    h('span', { class: 'trilho' }),
  );
}

async function copiar(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    return false;
  }
}

function baixarTexto(nome, texto) {
  const url = URL.createObjectURL(new Blob([texto], { type: 'text/plain' }));
  const a = h('a', { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- Perfil e identidade ----------

function secaoPerfil(app, raiz) {
  const nome = h('input', { value: app.nome ?? '', maxlength: 32, placeholder: 'Seu apelido' });
  const pub = app.eu;

  raiz.append(
    bloco(
      'Apelido',
      h(
        'form',
        { class: 'config-linha', onsubmit: async (ev) => (ev.preventDefault(), nome.value.trim() && (await app.definirNome(nome.value), alert('Apelido salvo.'))) },
        nome,
        h('button', { class: 'btn', text: 'Salvar' }),
      ),
      ajuda('Aparece para os outros membros dos seus grupos.'),
    ),
    bloco(
      'Sua identidade',
      ajuda('Não existe conta: você é esta chave, gerada neste aparelho. Ela assina tudo o que você publica.'),
      h(
        'div',
        { class: 'config-linha' },
        h('code', { class: 'config-chave', title: pub, text: `${curta(pub)}…${pub.slice(-6)}` }),
        h('button', { class: 'btn sec', text: 'Copiar chave pública', onclick: async () => alert((await copiar(pub)) ? 'Copiada.' : pub) }),
      ),
    ),
    blocoBackup(app),
    blocoRestaurar(app),
    blocoPersistencia(app),
  );
}

function blocoBackup(app) {
  const senha1 = h('input', { type: 'password', placeholder: 'Senha (recomendado)', autocomplete: 'new-password' });
  const senha2 = h('input', { type: 'password', placeholder: 'Repita a senha', autocomplete: 'new-password' });
  const saida = h('div');

  async function gerar(ev) {
    ev.preventDefault();
    if (senha1.value !== senha2.value) return alert('As senhas não conferem.');
    if (!senha1.value && !confirm('Sem senha, QUALQUER pessoa que tiver o código vira você e entra nos seus grupos. Continuar sem senha?')) return;
    const codigo = await app.exportarIdentidade(senha1.value);
    senha1.value = senha2.value = '';
    app.pedirPersistencia().catch(() => {});
    saida.replaceChildren(
      h('textarea', { class: 'config-codigo', readonly: true, rows: 4, text: codigo }),
      h(
        'div',
        { class: 'config-linha' },
        h('button', { type: 'button', class: 'btn', text: 'Baixar arquivo', onclick: () => baixarTexto(`faladai-backup-${(app.nome ?? 'identidade').replace(/[^\w-]+/g, '_')}.txt`, codigo) }),
        h('button', { type: 'button', class: 'btn sec', text: 'Copiar código', onclick: async () => alert((await copiar(codigo)) ? 'Código copiado.' : 'Selecione o texto e copie manualmente.') }),
      ),
      aviso('Guarde em lugar seguro. Este código contém sua chave privada e a senha de cada grupo.'),
    );
  }

  return bloco(
    'Backup da identidade',
    ajuda('Sem conta, perder este aparelho (ou os dados do navegador) é perder sua identidade para sempre — e, se você for dono de um grupo, ninguém mais conseguirá administrá-lo. Gere um backup e guarde.'),
    h('form', { class: 'config-coluna', onsubmit: gerar }, senha1, senha2, h('button', { class: 'btn', text: 'Gerar backup' })),
    saida,
  );
}

function blocoRestaurar(app) {
  const codigo = h('textarea', { class: 'config-codigo', rows: 3, placeholder: 'Cole aqui o código de backup…' });
  const arquivo = h('input', { type: 'file', accept: '.txt,text/plain', hidden: true });
  const senha = h('input', { type: 'password', placeholder: 'Senha do backup', autocomplete: 'current-password', hidden: true });

  const verificarSenha = () => {
    try {
      senha.hidden = !inspecionarBackup(codigo.value).precisaSenha;
    } catch {
      senha.hidden = true;
    }
  };
  codigo.addEventListener('input', verificarSenha);
  arquivo.addEventListener('change', async () => {
    const f = arquivo.files[0];
    if (f) codigo.value = (await f.text()).trim();
    arquivo.value = '';
    verificarSenha();
  });

  async function restaurar(ev) {
    ev.preventDefault();
    try {
      inspecionarBackup(codigo.value);
    } catch (err) {
      return alert(err.message);
    }
    if (!confirm('Isto SUBSTITUI a identidade atual deste aparelho. Se você não tiver backup dela, ela será perdida. Continuar?')) return;
    try {
      const { grupos } = await app.restaurarIdentidade(codigo.value, senha.value);
      alert(`Identidade restaurada (${grupos} grupo(s)). O app vai recarregar.\n\nAté sincronizar com alguém de cada grupo, você não poderá enviar mensagens nele.`);
      location.reload();
    } catch (err) {
      alert(err.message);
    }
  }

  return bloco(
    'Restaurar de um backup',
    ajuda('Use para levar sua identidade para outro aparelho. Evite usar a mesma identidade em dois aparelhos ao mesmo tempo.'),
    h(
      'form',
      { class: 'config-coluna', onsubmit: restaurar },
      codigo,
      h('div', { class: 'config-linha' }, h('button', { type: 'button', class: 'btn sec', text: 'Abrir arquivo…', onclick: () => arquivo.click() }), arquivo),
      senha,
      h('button', { class: 'btn perigo', text: 'Restaurar identidade' }),
    ),
  );
}

function blocoPersistencia(app) {
  const status = h('p', { class: 'config-ajuda', text: 'Verificando…' });
  const botao = h('button', { class: 'btn', text: 'Proteger dados', hidden: true });
  const atualizar = async () => {
    const { persistente } = await app.infoArmazenamento();
    if (persistente === null) status.textContent = 'Este navegador não informa se os dados estão protegidos.';
    else if (persistente) status.textContent = '✅ Protegido: o navegador não apagará os dados do app sozinho.';
    else status.textContent = '⚠ Não protegido: se faltar espaço, o navegador pode apagar os dados do app (inclusive sua identidade).';
    botao.hidden = persistente !== false;
  };
  botao.addEventListener('click', async () => {
    const ok = await app.pedirPersistencia();
    if (!ok) alert('O navegador recusou. Instalar o app (PWA) ou usá-lo com frequência costuma permitir. Faça um backup de qualquer forma.');
    atualizar();
  });
  atualizar();
  return bloco('Proteção dos dados', status, botao);
}

// ---------- Voz e vídeo ----------

function secaoVoz(app, raiz, aoSair) {
  const v = app.voz;
  const statusFiltro = h('p', { class: 'config-ajuda' });
  const atualizarStatus = () => {
    if (!v.supressaoAvancada) statusFiltro.textContent = 'Usando a supressão de ruído do navegador.';
    else if (!v.microfone) statusFiltro.textContent = 'Será aplicada quando você entrar num canal de voz.';
    else if (v.filtroAtivo) statusFiltro.textContent = '✅ RNNoise ativo no seu microfone.';
    else statusFiltro.textContent = `⚠ RNNoise indisponível (${v.erroFiltro ?? 'erro'}) — usando a do navegador.`;
  };
  atualizarStatus();
  const aoMudarVoz = () => atualizarStatus();
  v.addEventListener('mudou', aoMudarVoz);
  aoSair(() => v.removeEventListener('mudou', aoMudarVoz));

  const dispositivos = h('div', { class: 'config-coluna' });
  raiz.append(
    bloco(
      'Supressão de ruído',
      interruptor(
        'Supressão de ruído avançada (RNNoise)',
        v.supressaoAvancada,
        (ligada) => v.definirSupressao(ligada),
        'IA que roda no seu navegador e remove teclado, ventilador e barulho de fundo. Usa um pouco mais de CPU.',
      ),
      statusFiltro,
    ),
    bloco('Dispositivos', dispositivos),
    blocoTesteMic(app, aoSair),
  );
  desenharDispositivos(app, dispositivos);
}

async function desenharDispositivos(app, raiz) {
  const md = navigator.mediaDevices;
  if (!md?.enumerateDevices) return raiz.replaceChildren(aviso('Este navegador não permite listar dispositivos aqui (é preciso HTTPS).'));
  const lista = await md.enumerateDevices();
  const semNomes = lista.some((d) => d.deviceId && !d.label) || lista.every((d) => !d.label);

  const seletor = (tipo, chave, rotulo, definir, desativado) => {
    const opcoes = lista.filter((d) => d.kind === tipo && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
    const atual = app.config.get(chave);
    const sel = h(
      'select',
      { disabled: desativado || !opcoes.length },
      h('option', { value: '', text: 'Padrão do sistema' }),
      ...opcoes.map((d, i) => h('option', { value: d.deviceId, text: d.label || `${rotulo} ${i + 1}` })),
    );
    sel.value = opcoes.some((d) => d.deviceId === atual) ? atual : '';
    sel.addEventListener('change', async () => {
      try {
        await definir(sel.value || null);
      } catch (err) {
        alert(`Não foi possível usar este dispositivo: ${err.message}`);
        sel.value = app.config.get(chave) ?? '';
      }
    });
    return h('label', { class: 'config-campo' }, h('span', { text: rotulo }), sel);
  };

  const temSaida = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
  trocarFilhos(
    raiz,
    seletor('audioinput', 'microfoneId', 'Microfone', (id) => app.voz.definirMicrofone(id)),
    seletor('audiooutput', 'altoFalanteId', 'Alto-falante', (id) => app.voz.definirAltoFalante(id), !temSaida),
    !temSaida && ajuda('Este navegador não permite escolher o alto-falante; usa o padrão do sistema.'),
    seletor('videoinput', 'cameraId', 'Câmera', (id) => app.voz.definirCamera(id)),
    semNomes &&
      h('button', {
        class: 'btn sec',
        text: 'Mostrar nomes dos dispositivos',
        title: 'O navegador só mostra os nomes depois que você permite o acesso',
        onclick: async () => {
          for (const tipo of [{ audio: true }, { video: true }]) {
            try {
              const s = await md.getUserMedia(tipo);
              s.getTracks().forEach((t) => t.stop());
            } catch {}
          }
          desenharDispositivos(app, raiz);
        },
      }),
  );
}

function blocoTesteMic(app, aoSair) {
  const barra = h('div', { class: 'medidor-nivel' });
  const medidor = h('div', { class: 'medidor' }, barra);
  const botao = h('button', { class: 'btn', text: 'Testar microfone' });
  let parar = null;

  async function iniciar() {
    try {
      const id = app.config.get('microfoneId');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: id ? { deviceId: { ideal: id } } : true });
      const ctx = new AudioContext();
      const analisador = ctx.createAnalyser();
      analisador.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analisador);
      const buf = new Float32Array(analisador.fftSize);
      let quadro;
      const medir = () => {
        analisador.getFloatTimeDomainData(buf);
        let soma = 0;
        for (const x of buf) soma += x * x;
        const nivel = Math.min(1, Math.sqrt(soma / buf.length) * 6);
        barra.style.width = `${Math.round(nivel * 100)}%`;
        quadro = requestAnimationFrame(medir);
      };
      medir();
      parar = () => {
        cancelAnimationFrame(quadro);
        stream.getTracks().forEach((t) => t.stop());
        ctx.close().catch(() => {});
        barra.style.width = '0%';
        botao.textContent = 'Testar microfone';
        parar = null;
      };
      botao.textContent = 'Parar teste';
    } catch (err) {
      alert(`Não foi possível abrir o microfone: ${err.message}`);
    }
  }
  botao.addEventListener('click', () => (parar ? parar() : iniciar()));
  aoSair(() => parar?.());

  return bloco('Teste de microfone', ajuda('Fale algo: a barra deve se mexer. (Mede o microfone sem filtro.)'), medidor, botao);
}

// ---------- Conexão ----------

function secaoConexao(app, raiz, aoSair) {
  // Rascunho: alterações de rede só valem ao clicar em "Salvar e reconectar".
  const chaves = ['trackersExtras', 'usarIcePadrao', 'iceExtras', 'apenasRelay'];
  const original = () => Object.fromEntries(chaves.map((k) => [k, structuredClone(app.config.get(k))]));
  let rascunho = original();
  const mudou = () => JSON.stringify(rascunho) !== JSON.stringify(original());

  const corpo = h('div');
  const barraSalvar = h('div', { class: 'config-salvar' });
  raiz.append(corpo, blocoDiagnostico(app, aoSair), barraSalvar);

  function desenhar() {
    const { relaySemTurn } = opcoesRede((k) => rascunho[k]);
    corpo.replaceChildren(
      blocoTrackers(rascunho, desenhar),
      blocoIce(rascunho, desenhar),
      bloco(
        'Privacidade',
        interruptor(
          'Esconder meu IP (só conexões via TURN)',
          rascunho.apenasRelay,
          (v) => ((rascunho.apenasRelay = v), desenhar()),
          'Numa conexão direta, os membros do grupo podem ver seu endereço IP. Com isto ligado, tudo passa pelo servidor TURN: mais privacidade, um pouco mais de atraso e uso da cota do TURN.',
        ),
        relaySemTurn && aviso('Nenhum servidor TURN configurado: com esta opção ligada você não conseguirá se conectar a ninguém.', 'erro'),
      ),
    );
    barraSalvar.replaceChildren(
      ...(mudou()
        ? [
            h('span', { text: 'Alterações de conexão não salvas.' }),
            h('button', { class: 'btn sec', text: 'Descartar', onclick: () => ((rascunho = original()), desenhar()) }),
            h('button', {
              class: 'btn',
              text: 'Salvar e reconectar',
              title: 'Reconecta todos os grupos (e sai do canal de voz, se estiver em um)',
              onclick: async () => {
                if (app.voz.atual && !confirm('Reconectar vai tirar você do canal de voz. Continuar?')) return;
                await app.definirRede(structuredClone(rascunho));
                rascunho = original();
                desenhar();
              },
            }),
          ]
        : []),
    );
  }
  desenhar();
}

function resultadoTeste() {
  return h('span', { class: 'config-resultado' });
}

async function rodarTeste(el, fn) {
  el.className = 'config-resultado';
  el.textContent = 'testando…';
  try {
    const { ok, texto } = await fn();
    el.classList.add(ok ? 'ok' : 'falha');
    el.textContent = texto;
  } catch (err) {
    el.classList.add('falha');
    el.textContent = `✕ ${err.message}`;
  }
}

function blocoTrackers(rascunho, redesenhar) {
  const entrada = h('input', { placeholder: 'wss://tracker.exemplo.com', spellcheck: false });
  const linha = (url, padrao) => {
    const res = resultadoTeste();
    return h(
      'div',
      { class: 'config-item' },
      h('code', { text: url }),
      padrao && h('span', { class: 'selo', text: 'padrão' }),
      res,
      h('button', { class: 'btn sec mini-btn', text: 'Testar', onclick: () => rodarTeste(res, async () => ({ ok: true, texto: `✓ ${await testarTracker(url)} ms` })) }),
      !padrao &&
        h('button', {
          class: 'btn sec mini-btn', title: 'Remover', text: '✕',
          onclick: () => ((rascunho.trackersExtras = rascunho.trackersExtras.filter((u) => u !== url)), redesenhar()),
        }),
    );
  };
  return bloco(
    'Trackers',
    ajuda('Os trackers apresentam os peers uns aos outros. Dois aparelhos só se encontram se tiverem ao menos um tracker em comum — por isso os padrão estão sempre ativos e os seus são somados a eles.'),
    ...TRACKERS_PADRAO.map((u) => linha(u, true)),
    ...rascunho.trackersExtras.map((u) => linha(u, false)),
    h(
      'form',
      {
        class: 'config-linha',
        onsubmit: (ev) => {
          ev.preventDefault();
          const url = entrada.value.trim();
          if (!trackerValido(url)) return alert('Endereço inválido. Use wss://…');
          if (TRACKERS_PADRAO.includes(url) || rascunho.trackersExtras.includes(url)) return alert('Este tracker já está na lista.');
          rascunho.trackersExtras = [...rascunho.trackersExtras, url];
          redesenhar();
        },
      },
      entrada,
      h('button', { class: 'btn', text: 'Adicionar' }),
    ),
  );
}

function descreverIce(s) {
  return [].concat(s.urls).join(', ') + (s.username ? ` (usuário: ${s.username})` : '');
}

async function testeIce(s) {
  const r = await testarIce(s);
  const pedeTurn = [].concat(s.urls).some(ehTurn);
  const partes = [];
  partes.push(r.stun ? `STUN ✓${r.ip ? ` (seu IP: ${r.ip})` : ''}` : 'STUN ✕');
  if (pedeTurn) partes.push(r.turn ? 'TURN ✓' : 'TURN ✕');
  return { ok: pedeTurn ? r.turn : r.stun, texto: partes.join(' · ') };
}

function blocoIce(rascunho, redesenhar) {
  const urls = h('input', { placeholder: 'turn:servidor.com:3478 (várias separadas por espaço)', spellcheck: false });
  const usuario = h('input', { placeholder: 'Usuário (TURN)', autocomplete: 'off' });
  const senha = h('input', { type: 'password', placeholder: 'Senha (TURN)', autocomplete: 'new-password' });

  const linha = (s, i) => {
    const res = resultadoTeste();
    return h(
      'div',
      { class: 'config-item' },
      h('code', { text: descreverIce(s) }),
      i == null && h('span', { class: 'selo', text: 'padrão' }),
      res,
      h('button', { class: 'btn sec mini-btn', text: 'Testar', onclick: () => rodarTeste(res, () => testeIce(s)) }),
      i != null &&
        h('button', {
          class: 'btn sec mini-btn', title: 'Remover', text: '✕',
          onclick: () => ((rascunho.iceExtras = rascunho.iceExtras.filter((_, j) => j !== i)), redesenhar()),
        }),
    );
  };

  return bloco(
    'Servidores ICE (STUN/TURN)',
    ajuda('STUN descobre seu IP público para a conexão direta. TURN retransmite o tráfego quando a conexão direta é impossível (4G, redes de empresa). As senhas ficam só neste aparelho.'),
    interruptor('Usar os servidores padrão do app', rascunho.usarIcePadrao, (v) => ((rascunho.usarIcePadrao = v), redesenhar())),
    ...(rascunho.usarIcePadrao ? ICE_SERVERS.map((s) => linha(s, null)) : []),
    ...rascunho.iceExtras.map((s, i) => linha(s, i)),
    h(
      'form',
      {
        class: 'config-coluna',
        onsubmit: (ev) => {
          ev.preventDefault();
          const s = normalizarIce({ urls: urls.value.split(/[\s,]+/), username: usuario.value.trim(), credential: senha.value });
          if (!s) return alert('Servidor inválido. Use stun:, turn: ou turns: — e TURN precisa de usuário e senha.');
          rascunho.iceExtras = [...rascunho.iceExtras, s];
          redesenhar();
        },
      },
      urls,
      h('div', { class: 'config-linha' }, usuario, senha, h('button', { class: 'btn', text: 'Adicionar' })),
    ),
  );
}

function blocoDiagnostico(app, aoSair) {
  const lista = h('div', { class: 'config-coluna' });
  async function atualizar() {
    const grupos = await app.diagnostico();
    if (!grupos.length) return lista.replaceChildren(ajuda('Você ainda não está em nenhum grupo.'));
    lista.replaceChildren(
      ...grupos.map((g) =>
        h(
          'div',
          { class: 'config-diag' },
          h('strong', { text: g.nome ?? 'Sincronizando…' }),
          h('span', { class: 'config-ajuda', text: ` — trackers ${g.trackersOk}/${g.trackersTotal}, ${g.peers.length} peer(s)` }),
          ...g.peers.map((p) => {
            const grupo = app.grupos.get(g.id)?.estado;
            const nome = (p.autor && grupo?.membros.get(p.autor)?.nome) || (p.autor ? curta(p.autor) : p.peerId.slice(0, 8));
            const conexao = p.conexao === 'relay' ? '🔁 via TURN' : p.conexao === 'direta' ? '⚡ direta' : '? conexão';
            return h('div', { class: 'config-diag-peer', text: `${nome} · ${conexao} · ${p.latencia ? `${Math.round(p.latencia)} ms` : '— ms'}` });
          }),
        ),
      ),
    );
  }
  atualizar();
  const t = setInterval(atualizar, 2000);
  aoSair(() => clearInterval(t));
  return bloco('Diagnóstico', ajuda('Atualiza a cada 2 segundos.'), lista);
}

// ---------- Armazenamento ----------

function secaoArmazenamento(app, raiz) {
  const uso = h('div', { class: 'config-coluna' });
  const arquivos = h('div', { class: 'config-coluna' });

  async function atualizar() {
    const info = await app.infoArmazenamento();
    const pct = info.uso != null && info.cota ? Math.min(100, (info.uso / info.cota) * 100) : null;
    trocarFilhos(
      uso,
      info.uso != null
        ? h('p', { text: `${tamanhoLegivel(info.uso)} usados de ${tamanhoLegivel(info.cota ?? 0)} disponíveis para o app.` })
        : ajuda('Este navegador não informa o espaço usado.'),
      pct != null && h('div', { class: 'medidor' }, h('div', { class: 'medidor-nivel', style: `width:${pct.toFixed(1)}%` })),
    );
    const { total, bytes, baixados, bytesBaixados } = info.arquivos;
    arquivos.replaceChildren(
      h('p', { text: `${total} arquivo(s), ${tamanhoLegivel(bytes)} — dos quais ${baixados} baixado(s) de outros (${tamanhoLegivel(bytesBaixados)}).` }),
      ajuda('Limpar remove só os arquivos que você baixou: dá para baixar de novo de quem estiver online. Os que você enviou ficam, pois podem ser a única cópia.'),
      h('button', {
        class: 'btn perigo',
        text: 'Limpar arquivos baixados',
        disabled: !baixados,
        onclick: async () => {
          if (!confirm(`Apagar ${baixados} arquivo(s) baixado(s) (${tamanhoLegivel(bytesBaixados)})?`)) return;
          await app.limparArquivosBaixados();
          atualizar();
        },
      }),
    );
  }

  const limite = h('input', { type: 'number', min: 1, max: 100, step: 1, value: app.config.get('limiteAutoBaixarMB'), class: 'config-numero' });
  limite.addEventListener('change', () => {
    const v = Math.max(1, Math.min(100, Math.round(Number(limite.value) || 25)));
    limite.value = v;
    app.config.definir({ limiteAutoBaixarMB: v });
  });

  raiz.append(
    bloco('Espaço usado', uso),
    bloco('Arquivos', arquivos),
    bloco(
      'Download automático',
      interruptor(
        'Baixar imagens, áudios e vídeos automaticamente',
        app.config.get('autoBaixarMidia'),
        (v) => app.config.definir({ autoBaixarMidia: v }),
        'Desligado, cada anexo mostra um botão "Baixar". Outros tipos de arquivo nunca baixam sozinhos.',
      ),
      h('label', { class: 'config-campo' }, h('span', { text: 'Limite para baixar sozinho (MB)' }), limite),
    ),
    blocoPersistencia(app),
  );
  atualizar();
}
