// Protocolo da Sala sem WebRTC: chama o tratamento de mensagens direto, com um peerlink de mentira
// que só registra o que seria enviado.

import { describe, it, expect, vi } from 'vitest';
import { Sala, textoProva } from '../src/net/sala.js';
import { gerarChaves, carregarChaves, assinar, verificar } from '../src/core/identidade.js';
import { b64url, utf8 } from '../src/core/bytes.js';

const msg = (data) => ({ data, reply: vi.fn(async () => {}) });

async function chaves() {
  return carregarChaves(await gerarChaves());
}

async function novaSala(o = {}) {
  const eu = await chaves();
  const enviados = [];
  const sala = new Sala({
    grupo: 'g', secret: 's', eu: eu.pub,
    assinar: async (bytes) => b64url(await assinar(eu.privateKey, bytes)),
    obterEntradas: async () => [],
    receber: async () => {},
    ...o,
  });
  sala.pl = { peers: new Map(), send: async (peer, dados) => (enviados.push({ para: peer.id, dados }), []) };
  return { sala, enviados, eu };
}

/** Conecta um peer e faz a prova de identidade dele (sem fingerprints, como num ambiente sem WebRTC). */
async function conectar(sala, enviados, id, quem, { chaveQueAssina = quem } = {}) {
  const p = { id, close: vi.fn() };
  sala.pl.peers.set(id, p);
  sala.aoConectar(p);
  const n = enviados.findLast((m) => m.para === id && m.dados.t === 'desafio').dados.n;
  const sig = b64url(await assinar(chaveQueAssina.privateKey, utf8(textoProva('g', '', '', n, quem.pub))));
  await sala.tratar(p, msg({ t: 'prova', autor: quem.pub, sig }));
  return p;
}

describe('Sala: prova de identidade', () => {
  it('ao conectar manda só um desafio; nada é aceito antes da prova', async () => {
    const { sala, enviados } = await novaSala();
    const p = { id: 'p1', close: vi.fn() };
    sala.pl.peers.set('p1', p);
    sala.aoConectar(p);
    expect(enviados.map((m) => m.dados.t)).toEqual(['desafio']);

    await sala.tratar(p, msg({ t: 'ola', voz: 'sala' }));
    expect(sala.presenca.size).toBe(0);
  });

  it('responde ao desafio com uma assinatura válida da própria chave', async () => {
    const { sala, enviados, eu } = await novaSala();
    await sala.tratar({ id: 'p1' }, msg({ t: 'desafio', n: 'abc' }));
    const prova = enviados.find((m) => m.dados.t === 'prova').dados;
    expect(prova.autor).toBe(eu.pub);
    expect(await verificar(eu.pub, prova.sig, utf8(textoProva('g', '', '', 'abc', eu.pub)))).toBe(true);
  });

  it('prova válida: o autor da presença é a chave provada; inválida: desconecta', async () => {
    const { sala, enviados } = await novaSala();
    const ana = await chaves();
    const bia = await chaves();

    await conectar(sala, enviados, 'p1', ana);
    expect(sala.auth.get('p1').autor).toBe(ana.pub);
    expect(enviados.filter((m) => m.para === 'p1').map((m) => m.dados.t)).toEqual(['desafio', 'ola', 'resumo']);

    // Bia tenta se passar pela Ana (assina com a própria chave dizendo ser a Ana).
    const p2 = await conectar(sala, enviados, 'p2', ana, { chaveQueAssina: bia });
    expect(p2.close).toHaveBeenCalled();
    expect(sala.auth.has('p2')).toBe(false);
  });
});

describe('Sala: presença de voz', () => {
  it('registra canal, câmera e tela de cada peer', async () => {
    const { sala, enviados } = await novaSala();
    const ana = await chaves();
    const bia = await chaves();
    const p1 = await conectar(sala, enviados, 'p1', ana);
    const p2 = await conectar(sala, enviados, 'p2', bia);
    await sala.tratar(p1, msg({ t: 'ola', autor: 'MENTIRA', voz: 'sala', camera: true, tela: false }));
    await sala.tratar(p2, msg({ t: 'ola', voz: null }));
    expect(sala.participantesVoz('sala')).toEqual([{ peerId: 'p1', autor: ana.pub, camera: true, tela: false, semMic: false, mudo: false, surdo: false, ver: [] }]);

    await sala.tratar(p2, msg({ t: 'voz', canal: 'sala', tela: true }));
    await sala.tratar(p1, msg({ t: 'voz', canal: 'sala', camera: false }));
    expect(sala.participantesVoz('sala')).toEqual([
      { peerId: 'p1', autor: ana.pub, camera: false, tela: false, semMic: false, mudo: false, surdo: false, ver: [] },
      { peerId: 'p2', autor: bia.pub, camera: false, tela: true, semMic: false, mudo: false, surdo: false, ver: [] },
    ]);
  });

  it('ignora câmera/tela de quem não está em canal e valores que não são true', async () => {
    const { sala, enviados } = await novaSala();
    const p1 = await conectar(sala, enviados, 'p1', await chaves());
    const p2 = await conectar(sala, enviados, 'p2', await chaves());
    await sala.tratar(p1, msg({ t: 'ola', voz: null, camera: true }));
    await sala.tratar(p2, msg({ t: 'ola', voz: 'sala', camera: 'sim' }));
    expect(sala.presenca.get('p1')).toMatchObject({ voz: null, camera: false, tela: false, semMic: false, mudo: false, surdo: false });
    expect(sala.presenca.get('p2').camera).toBe(false);
  });

  it('mensagem de voz de membro sem "ola" cria a presença e pede o "ola" dele', async () => {
    const { sala, enviados } = await novaSala();
    const ana = await chaves();
    const p = await conectar(sala, enviados, 'p9', ana);
    enviados.length = 0;
    await sala.tratar(p, msg({ t: 'voz', canal: 'sala', camera: true }));
    expect(sala.participantesVoz('sala')).toEqual([{ peerId: 'p9', autor: ana.pub, camera: true, tela: false, semMic: false, mudo: false, surdo: false, ver: [] }]);
    expect(sala.presenca.get('p9').status).toBe('online');
    expect(enviados.map((m) => [m.dados.t, m.dados.pedir])).toEqual([['ola', true]]);

    // Com a presença criada, as próximas mensagens "voz" só atualizam (sem pedir de novo).
    enviados.length = 0;
    await sala.tratar(p, msg({ t: 'voz', canal: 'sala', mudo: true }));
    expect(sala.presenca.get('p9')).toMatchObject({ voz: 'sala', camera: false, mudo: true });
    expect(enviados).toEqual([]);
  });

  it('mensagem de voz de pendente continua ignorada', async () => {
    const { sala, enviados } = await novaSala({ politica: () => ({ completo: false, banido: false, restringir: true }) });
    const p = await conectar(sala, enviados, 'p9', await chaves());
    enviados.length = 0;
    await sala.tratar(p, msg({ t: 'voz', canal: 'sala', camera: true }));
    expect(sala.participantesVoz('sala')).toEqual([]);
    expect(enviados).toEqual([]);
  });

  it('anunciarVoz guarda o próprio estado (zerado ao sair do canal)', async () => {
    const { sala } = await novaSala();
    sala.anunciarVoz('sala', { camera: true, tela: true });
    expect(sala.minhaVoz).toEqual({ canal: 'sala', camera: true, tela: true, semMic: false, mudo: false, surdo: false });
    sala.anunciarVoz(null, { camera: true });
    expect(sala.minhaVoz).toEqual({ canal: null, camera: false, tela: false, semMic: false, mudo: false, surdo: false });
  });

  it('mudo e ensurdecido de cada peer (só true conta; zerados fora de canal)', async () => {
    const { sala, enviados } = await novaSala();
    const ana = await chaves();
    const bia = await chaves();
    const p1 = await conectar(sala, enviados, 'p1', ana);
    const p2 = await conectar(sala, enviados, 'p2', bia);
    await sala.tratar(p1, msg({ t: 'ola', voz: 'sala', mudo: true }));
    await sala.tratar(p2, msg({ t: 'ola', voz: 'sala', mudo: 'sim', surdo: true }));
    expect(sala.participantesVoz('sala')).toMatchObject([
      { peerId: 'p1', mudo: true, surdo: false },
      { peerId: 'p2', mudo: false, surdo: true },
    ]);

    await sala.tratar(p1, msg({ t: 'voz', canal: 'sala' })); // desmutou
    expect(sala.presenca.get('p1')).toMatchObject({ mudo: false });
    await sala.tratar(p2, msg({ t: 'voz', canal: null, surdo: true })); // saiu do canal
    expect(sala.presenca.get('p2')).toMatchObject({ voz: null, surdo: false });

    sala.anunciarVoz('sala', { mudo: true, surdo: true });
    expect(sala.minhaVoz).toMatchObject({ mudo: true, surdo: true });
  });
});

describe('Sala: pedidos de mídia sob demanda (voz-ver)', () => {
  async function comAna() {
    const { sala, enviados } = await novaSala();
    const p = await conectar(sala, enviados, 'p1', await chaves());
    await sala.tratar(p, msg({ t: 'ola', voz: 'sala' }));
    return { sala, enviados, p };
  }

  it('guarda o que o peer pediu de mim, só tipos conhecidos, e só no canal pedido', async () => {
    const { sala, p } = await comAna();
    await sala.tratar(p, msg({ t: 'voz-ver', canal: 'sala', tipos: ['tela', 'hack', 'tela'] }));
    expect(sala.participantesVoz('sala')[0].ver).toEqual(['tela']);

    await sala.tratar(p, msg({ t: 'voz-ver', canal: 'sala', tipos: [] }));
    expect(sala.participantesVoz('sala')[0].ver).toEqual([]);

    await sala.tratar(p, msg({ t: 'voz-ver', canal: 'outra', tipos: ['tela'] }));
    expect(sala.participantesVoz('sala')[0].ver).toEqual([]); // pedido de outro canal não vale aqui
  });

  it('ignora pedidos malformados', async () => {
    const { sala, p } = await comAna();
    await sala.tratar(p, msg({ t: 'voz-ver', canal: 'sala', tipos: 'tela' }));
    await sala.tratar(p, msg({ t: 'voz-ver', canal: 'SALA!', tipos: ['tela'] }));
    await sala.tratar(p, msg({ t: 'voz-ver', canal: 'sala', tipos: ['tela', 'tela', 'tela', 'tela'] }));
    expect(sala.participantesVoz('sala')[0].ver).toEqual([]);
  });

  it('trocar de canal ou sair esquece o pedido', async () => {
    const { sala, p } = await comAna();
    await sala.tratar(p, msg({ t: 'voz-ver', canal: 'sala', tipos: ['tela'] }));
    await sala.tratar(p, msg({ t: 'voz', canal: 'sala', mudo: true })); // mesmo canal: continua
    expect(sala.participantesVoz('sala')[0].ver).toEqual(['tela']);
    await sala.tratar(p, msg({ t: 'voz', canal: null }));
    await sala.tratar(p, msg({ t: 'voz', canal: 'sala' }));
    expect(sala.participantesVoz('sala')[0].ver).toEqual([]);
  });

  it('esquecerPedidos (parei de compartilhar) zera o tipo para todos', async () => {
    const { sala, p } = await comAna();
    await sala.tratar(p, msg({ t: 'voz-ver', canal: 'sala', tipos: ['tela'] }));
    sala.esquecerPedidos('tela');
    expect(sala.participantesVoz('sala')[0].ver).toEqual([]);
  });

  it('pedirMidia manda o estado só para aquele peer', async () => {
    const { sala, enviados } = await comAna();
    enviados.length = 0;
    sala.pedirMidia('p1', 'sala', ['tela']);
    sala.pedirMidia('desconhecido', 'sala', ['tela']);
    expect(enviados).toEqual([{ para: 'p1', dados: { t: 'voz-ver', canal: 'sala', tipos: ['tela'] } }]);
  });
});

describe('Sala: política de acesso', () => {
  it('banido recebe só o próprio banimento e é desconectado logo após a prova', async () => {
    const bia = await chaves();
    const banimento = { autor: 'dono', tipo: 'membro.banir', dados: { chave: bia.pub } };
    const { sala, enviados } = await novaSala({
      politica: () => ({ completo: false, banido: true, restringir: true }),
      obterEntradas: async () => [banimento],
    });
    const p = await conectar(sala, enviados, 'p1', bia);
    expect(sala.auth.has('p1')).toBe(false);
    await vi.waitFor(() => expect(p.close).toHaveBeenCalled(), { timeout: 3000 });
    expect(enviados.filter((m) => m.para === 'p1').map((m) => m.dados.t)).toEqual(['desafio', 'entradas']);
    expect(enviados.at(-1).dados.e).toEqual([banimento]);
  });

  it('pendente: não aparece na voz, não baixa anexos, só vê o que é dele e só publica o próprio pedido', async () => {
    const bia = await chaves();
    const recebidas = [];
    const pedidos = [];
    const { sala, enviados } = await novaSala({
      politica: () => ({ completo: false, banido: false, restringir: true }),
      obterEntradas: async (autor) => (pedidos.push(autor), []),
      receber: async (lista) => recebidas.push(...lista),
      obterArquivo: async () => ({ blob: new Blob(['x']), mime: 'text/plain' }),
    });
    const p = await conectar(sala, enviados, 'p1', bia);
    expect(pedidos).toContain(bia.pub); // o resumo é calculado só sobre o que a Bia pode ver
    expect(enviados.map((m) => m.dados.t)).not.toContain('ola'); // pendente não sabe quem está na voz

    await sala.tratar(p, msg({ t: 'ola', voz: 'sala' }));
    expect(sala.participantesVoz('sala')).toEqual([]);

    const pedido = msg({ t: 'pedir-arquivo', hash: 'A'.repeat(43) });
    await sala.tratar(p, pedido);
    expect(pedido.reply).toHaveBeenCalledWith({ ok: false });

    await sala.tratar(p, msg({ t: 'entradas', e: [
      { autor: bia.pub, tipo: 'membro.pedir' },
      { autor: bia.pub, tipo: 'msg.criar' },
      { autor: 'outro', tipo: 'msg.criar' },
    ] }));
    expect(recebidas.map((e) => `${e.autor === bia.pub ? 'bia' : 'outro'}:${e.tipo}`)).toEqual(['bia:membro.pedir', 'outro:msg.criar']);

    enviados.length = 0;
    sala.difundir([
      { autor: 'x', tipo: 'msg.criar', dados: {} },
      { autor: 'x', tipo: 'membro.aceitar', dados: { chave: bia.pub } },
    ]);
    expect(enviados.map((m) => m.dados.e.map((e) => e.tipo))).toEqual([['membro.aceitar']]);
  });

  it('quem é aceito com a conexão aberta passa a receber tudo (reavaliar manda o resumo)', async () => {
    const bia = await chaves();
    let aceita = false;
    const { sala, enviados } = await novaSala({ politica: () => ({ completo: aceita, banido: false, restringir: !aceita }) });
    await conectar(sala, enviados, 'p1', bia);
    enviados.length = 0;
    aceita = true;
    sala.reavaliar();
    expect(sala.auth.get('p1').completo).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(enviados.map((m) => m.dados.t)).toEqual(['ola', 'resumo']);
    expect(enviados[0].dados.pedir).toBe(true); // o "ola" dela de antes foi descartado: peço de novo
  });

  it('aceito com a conexão aberta aparece na voz (o "ola" descartado quando pendente é reenviado)', async () => {
    // Cenário: eu (admin) estou na voz; a Bia conecta pendente, é aceita e entra na voz.
    const bia = await chaves();
    let aceita = false;
    const { sala, enviados } = await novaSala({ politica: () => ({ completo: aceita, banido: false, restringir: !aceita }) });
    sala.anunciarVoz('sala');
    const p = await conectar(sala, enviados, 'p1', bia);

    // O app dela, ainda pendente, troca tudo com todos e já manda o "ola" na conexão: aqui é descartado.
    await sala.tratar(p, msg({ t: 'ola', voz: null }));
    expect(sala.presenca.has('p1')).toBe(false);

    aceita = true;
    sala.reavaliar();
    await new Promise((r) => setTimeout(r, 0)); // o resumo do reavaliar é assíncrono
    // Do lado dela nada mudou (eu já era "completo" para ela): ela só responde porque o meu "ola" pede.
    enviados.length = 0;
    await sala.tratar(p, msg({ t: 'ola', voz: 'sala', status: 'online' })); // meu "ola" chegou lá; ela entra na voz
    expect(sala.participantesVoz('sala')).toMatchObject([{ peerId: 'p1', autor: bia.pub }]);
    expect(enviados).toEqual([]); // sem "pedir", não responde (não vira pingue-pongue)

    // Ao receber "ola" com pedir, a outra ponta responde com o próprio "ola" (uma vez só).
    await sala.tratar(p, msg({ t: 'ola', voz: 'sala', pedir: true }));
    expect(enviados.map((m) => [m.dados.t, m.dados.voz, m.dados.pedir])).toEqual([['ola', 'sala', undefined]]);
  });
});

describe('Sala: status e "digitando"', () => {
  it('status vem no "ola" e em mensagens "status"; valor desconhecido vira online', async () => {
    const { sala, enviados } = await novaSala({ status: 'ocupado' });
    const ana = await chaves();
    const p1 = await conectar(sala, enviados, 'p1', ana);
    // Meu "ola" leva meu status.
    expect(enviados.findLast((m) => m.para === 'p1' && m.dados.t === 'ola').dados.status).toBe('ocupado');

    await sala.tratar(p1, msg({ t: 'ola', voz: null, status: 'ausente' }));
    expect(sala.statusDe(ana.pub)).toBe('ausente');
    await sala.tratar(p1, msg({ t: 'status', s: 'hackeado' }));
    expect(sala.statusDe(ana.pub)).toBe('online');
    expect(sala.statusDe('ninguem')).toBeNull();

    sala.anunciarStatus('ausente');
    expect(enviados.findLast((m) => m.para === 'p1').dados).toEqual({ t: 'status', s: 'ausente' });
  });

  it('digitando: vale por alguns segundos, some quando a mensagem chega', async () => {
    vi.useFakeTimers();
    try {
      const { sala, enviados } = await novaSala();
      const ana = await chaves();
      const p1 = await conectar(sala, enviados, 'p1', ana);
      await sala.tratar(p1, msg({ t: 'digitando', canal: 'geral' }));
      expect(sala.quemDigita('geral')).toEqual([ana.pub]);
      expect(sala.quemDigita('outro')).toEqual([]);

      vi.advanceTimersByTime(7000);
      expect(sala.quemDigita('geral')).toEqual([]);

      await sala.tratar(p1, msg({ t: 'digitando', canal: 'geral' }));
      await sala.tratar(p1, msg({ t: 'entradas', e: [{ autor: ana.pub, tipo: 'msg.criar' }] }));
      expect(sala.quemDigita('geral')).toEqual([]);

      // Canal com formato inválido é ignorado.
      await sala.tratar(p1, msg({ t: 'digitando', canal: '../x' }));
      expect(sala.digitando.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('quem não é membro aceito não anuncia "digitando" nem status', async () => {
    const { sala, enviados } = await novaSala({ politica: () => ({ completo: false, banido: false, restringir: true }) });
    const ana = await chaves();
    const p1 = await conectar(sala, enviados, 'p1', ana);
    await sala.tratar(p1, msg({ t: 'ola', voz: null, status: 'online' }));
    await sala.tratar(p1, msg({ t: 'digitando', canal: 'geral' }));
    expect(sala.statusDe(ana.pub)).toBeNull();
    expect(sala.quemDigita('geral')).toEqual([]);
  });
});

describe('Sala: tirar alguém da voz', () => {
  it('vale só de quem pode moderar o alvo: some a presença dele e avisa (o app do alvo sai)', async () => {
    const dono = await chaves();
    const ana = await chaves();
    const bia = await chaves();
    const { sala, enviados } = await novaSala({ podeModerar: (ator, alvo) => ator === dono.pub && alvo !== dono.pub });
    const pDono = await conectar(sala, enviados, 'p1', dono);
    const pAna = await conectar(sala, enviados, 'p2', ana);
    const pBia = await conectar(sala, enviados, 'p3', bia);
    for (const p of [pDono, pAna, pBia]) await sala.tratar(p, msg({ t: 'ola', voz: 'sala' }));
    const avisos = [];
    sala.addEventListener('expulsoVoz', (ev) => avisos.push(ev.detail));

    await sala.tratar(pBia, msg({ t: 'voz-expulsar', alvo: ana.pub, canal: 'sala' })); // Bia não é admin
    await sala.tratar(pDono, msg({ t: 'voz-expulsar', alvo: ana.pub, canal: 'outro' })); // Ana não está nesse canal
    expect(sala.participantesVoz('sala').map((p) => p.autor)).toEqual([dono.pub, ana.pub, bia.pub]);

    await sala.tratar(pDono, msg({ t: 'voz-expulsar', alvo: ana.pub, canal: 'sala' }));
    expect(sala.participantesVoz('sala').map((p) => p.autor)).toEqual([dono.pub, bia.pub]);
    expect(avisos.at(-1)).toEqual({ alvo: ana.pub, canal: 'sala', por: dono.pub });

    // Se ela entrar de novo, aparece de novo (tirar da voz não é banir).
    await sala.tratar(pAna, msg({ t: 'voz', canal: 'sala' }));
    expect(sala.participantesVoz('sala').length).toBe(3);
  });

  it('expulsarVoz manda para todos e aplica aqui também', async () => {
    const ana = await chaves();
    const { sala, enviados } = await novaSala();
    const p = await conectar(sala, enviados, 'p1', ana);
    await sala.tratar(p, msg({ t: 'ola', voz: 'sala' }));
    sala.expulsarVoz(ana.pub, 'sala');
    expect(enviados.at(-1)).toEqual({ para: 'p1', dados: { t: 'voz-expulsar', alvo: ana.pub, canal: 'sala' } });
    expect(sala.participantesVoz('sala')).toEqual([]);
  });
});

describe('Sala: efeitos sonoros', () => {
  it('repassa o som de quem está no mesmo canal; ignora de outro canal e mal formado', async () => {
    const { sala, enviados } = await novaSala();
    const ana = await chaves();
    const p1 = await conectar(sala, enviados, 'p1', ana);
    await sala.tratar(p1, msg({ t: 'ola', voz: 'sala' }));
    const sons = [];
    sala.addEventListener('som', (ev) => sons.push(ev.detail));
    const hash = 'h'.repeat(43);

    await sala.tratar(p1, msg({ t: 'som', canal: 'outro', hash }));
    await sala.tratar(p1, msg({ t: 'som', canal: 'sala', hash: 'curto' }));
    expect(sons).toEqual([]);
    await sala.tratar(p1, msg({ t: 'som', canal: 'sala', hash }));
    expect(sons).toEqual([{ peerId: 'p1', autor: ana.pub, canal: 'sala', hash }]);
  });

  it('tocarSom avisa só quem está no canal', async () => {
    const { sala, enviados } = await novaSala();
    const p1 = await conectar(sala, enviados, 'p1', await chaves());
    const p2 = await conectar(sala, enviados, 'p2', await chaves());
    await sala.tratar(p1, msg({ t: 'ola', voz: 'sala' }));
    await sala.tratar(p2, msg({ t: 'ola', voz: null }));
    const hash = 'h'.repeat(43);
    sala.tocarSom('sala', hash);
    expect(enviados.filter((m) => m.dados.t === 'som')).toEqual([{ para: 'p1', dados: { t: 'som', canal: 'sala', hash } }]);
  });
});

describe('Sala: sincronização com índice em cache', () => {
  const e = (autor, seq, t) => ({ autor, seq, id: `${autor}${seq}`, hlc: `170000000000${t}-000000` });

  it('usa obterIndice para o resumo e não percorre o log quando nada falta ao outro', async () => {
    const ana = await chaves();
    const log = [e('x', 1, 1), e('x', 2, 2)];
    const obterEntradas = vi.fn(async () => log);
    const obterIndice = vi.fn(async () => ({ resumo: { x: 2 }, maximos: { x: 2 } }));
    const { sala, enviados } = await novaSala({ obterEntradas, obterIndice });
    const p = await conectar(sala, enviados, 'p1', ana);
    expect(enviados.find((m) => m.dados.t === 'resumo').dados.r).toEqual({ x: 2 });
    expect(obterEntradas).not.toHaveBeenCalled();

    await sala.tratar(p, msg({ t: 'resumo', r: { x: 2 } })); // em dia: nada a mandar
    expect(obterEntradas).not.toHaveBeenCalled();
    expect(enviados.filter((m) => m.dados.t === 'entradas')).toEqual([]);

    await sala.tratar(p, msg({ t: 'resumo', r: { x: 1 } })); // falta a 2
    expect(enviados.filter((m) => m.dados.t === 'entradas').map((m) => m.dados.e.map((x) => x.id))).toEqual([['x2']]);
  });

  it('sem obterIndice, calcula do log (como antes)', async () => {
    const ana = await chaves();
    const { sala, enviados } = await novaSala({ obterEntradas: async () => [e('x', 1, 1), e('x', 3, 3)] });
    await conectar(sala, enviados, 'p1', ana);
    expect(enviados.find((m) => m.dados.t === 'resumo').dados.r).toEqual({ x: 1 });
  });
});
