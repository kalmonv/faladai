// Anexos grandes (até 1 GB): hash em partes, download conferido pelo peerlink (expectedHash), gravação
// no armazém de parciais com retomada, e o armazém em disco do nó.

import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Sala, textoProva } from '../src/net/sala.js';
import { MAX_NA_MEMORIA } from '../src/net/parciais.js';
import { criarParciaisDisco } from '../src/no/parciais.js';
import { hashDe } from '../src/core/hashArquivo.js';
import { gerarChaves, carregarChaves, assinar } from '../src/core/identidade.js';
import { b64url, sha256, utf8 } from '../src/core/bytes.js';

describe('hashDe', () => {
  it('em partes dá o mesmo resultado que de uma vez', async () => {
    const bytes = new Uint8Array(300_000).map((_, i) => (i * 31) % 251);
    const blob = new Blob([bytes.subarray(0, 1000), bytes.subarray(1000)]);
    const direto = b64url(await sha256(bytes));
    expect(await hashDe(blob)).toBe(direto);
    expect(await hashDe(blob, { limiteDireto: 0 })).toBe(direto);
    expect(await hashDe(new Blob([]), { limiteDireto: -1 })).toBe(b64url(await sha256(new Uint8Array())));
  });
});

const HASH = b64url(new Uint8Array(32).fill(7));
const HEX = '07'.repeat(32);
const msg = (data) => ({ data, reply: vi.fn(async () => {}) });

async function salaComPeer(o = {}) {
  const eu = await carregarChaves(await gerarChaves());
  const ana = await carregarChaves(await gerarChaves());
  const sala = new Sala({
    grupo: 'g', secret: 's', eu: eu.pub,
    assinar: async (bytes) => b64url(await assinar(eu.privateKey, bytes)),
    obterEntradas: async () => [],
    receber: async () => {},
    ...o,
  });
  const enviados = [];
  sala.pl = {
    peers: new Map(),
    send: async (peer, dados, opcoes) => (enviados.push({ para: peer.id, dados }), opcoes?.awaitReply ? [null, { ok: true }] : []),
    sendFile: vi.fn(() => ({ promise: Promise.resolve() })),
  };
  const p = { id: 'p1', close: vi.fn(), once: vi.fn() };
  sala.pl.peers.set('p1', p);
  sala.aoConectar(p);
  const n = enviados.findLast((m) => m.dados.t === 'desafio').dados.n;
  const sig = b64url(await assinar(ana.privateKey, utf8(textoProva('g', '', '', n, ana.pub))));
  await sala.tratar(p, msg({ t: 'prova', autor: ana.pub, sig }));
  return { sala, p };
}

function oferta(o = {}, entradaExtra = {}) {
  const entrada = { on: vi.fn(), blob: vi.fn(async () => new Blob(['ok'])), saveTo: vi.fn(async () => {}), ...entradaExtra };
  return { name: HASH, size: 2, mime: 'text/plain', sha256: HEX, resumable: false, reject: vi.fn(), accept: vi.fn(async () => entrada), entrada, ...o };
}

const tique = () => new Promise((r) => setTimeout(r, 0));

describe('Sala: download de anexos', () => {
  it('sem armazém: aceita com o hash esperado e recebe na memória', async () => {
    const { sala } = await salaComPeer();
    const baixando = sala.baixarArquivo(HASH, { tamanho: 2 });
    await tique();
    const of = oferta();
    await sala.tratarArquivo(of);
    expect(of.accept).toHaveBeenCalledWith({ expectedHash: HEX });
    expect(await (await baixando).text()).toBe('ok');
    expect(sala.confereHash).toBe(true);
  });

  it('sem armazém, recusa antes de pedir um anexo maior que o limite da memória', async () => {
    const { sala } = await salaComPeer();
    await expect(sala.baixarArquivo(HASH, { tamanho: MAX_NA_MEMORIA + 1 })).rejects.toThrow('só baixa');
  });

  it('oferta com outro sha256 é recusada sem aceitar nada', async () => {
    const { sala } = await salaComPeer();
    const baixando = sala.baixarArquivo(HASH, { tamanho: 2 });
    await tique();
    const of = oferta({ sha256: 'ff'.repeat(32) });
    await sala.tratarArquivo(of);
    expect(of.reject).toHaveBeenCalled();
    expect(of.accept).not.toHaveBeenCalled();
    await expect(baixando).rejects.toThrow('Nenhum peer');
  });

  it('com armazém: retoma do que já está no disco e grava direto nele', async () => {
    const parciais = {
      abrir: vi.fn(async () => ({ destino: 'DESTINO', offset: 1, prefixo: 'PREFIXO' })),
      arquivo: vi.fn(async () => new Blob(['ok'])),
      apagar: vi.fn(async () => {}),
    };
    const { sala } = await salaComPeer({ parciais });
    const baixando = sala.baixarArquivo(HASH, { tamanho: 2 });
    await tique();
    const of = oferta({ resumable: true });
    await sala.tratarArquivo(of);
    expect(of.accept).toHaveBeenCalledWith({ expectedHash: HEX, offset: 1, prefix: 'PREFIXO' });
    expect(of.entrada.saveTo).toHaveBeenCalledWith('DESTINO', { keepPartial: true });
    expect(of.entrada.blob).not.toHaveBeenCalled();
    expect(await (await baixando).text()).toBe('ok');
    expect(parciais.apagar).not.toHaveBeenCalled(); // quem guarda no banco apaga depois
  });

  it('com armazém e remetente sem retomada: baixa do zero', async () => {
    const parciais = { abrir: async () => ({ destino: 'D', offset: 1, prefixo: 'P' }), arquivo: async () => new Blob(['ok']), apagar: vi.fn() };
    const { sala } = await salaComPeer({ parciais });
    const baixando = sala.baixarArquivo(HASH, { tamanho: 2 });
    await tique();
    const of = oferta({ resumable: false });
    await sala.tratarArquivo(of);
    expect(of.accept).toHaveBeenCalledWith({ expectedHash: HEX });
    await baixando;
  });

  it('hash errado: apaga o parcial inteiro (o início pode ser o culpado) e avisa que não confere', async () => {
    const parciais = { abrir: async () => ({ destino: 'D', offset: 1, prefixo: 'P' }), arquivo: async () => new Blob(['ok']), apagar: vi.fn(async () => {}) };
    const { sala } = await salaComPeer({ parciais });
    const baixando = sala.baixarArquivo(HASH, { tamanho: 2 });
    await tique();
    const erro = Object.assign(new Error('hash'), { code: 'HASH_MISMATCH' });
    await sala.tratarArquivo(oferta({ resumable: true }, { saveTo: vi.fn(async () => Promise.reject(erro)) }));
    await expect(baixando).rejects.toThrow('não confere');
    expect(parciais.apagar).toHaveBeenCalledWith(HASH);
  });

  it('ao servir, declara o sha256 (hex) e mantém o hash como nome', async () => {
    const { sala, p } = await salaComPeer({ obterArquivo: async () => ({ blob: new Blob(['ok']), mime: 'text/plain' }) });
    await sala.tratar(p, msg({ t: 'pedir-arquivo', hash: HASH }));
    expect(sala.pl.sendFile).toHaveBeenCalledWith(p, expect.any(Blob), { name: HASH, mime: 'text/plain', size: 2, sha256: HEX });
  });
});

describe('Parciais em disco (nó)', () => {
  it('abre, devolve o arquivo, apaga depois de esperar e limpa', async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'faladai-parciais-'));
    const esperar = vi.fn(async () => {});
    const parciais = criarParciaisDisco(pasta, { esperar });
    try {
      expect(await parciais.abrir(HASH)).toEqual({ destino: path.join(pasta, `${HASH}.part`), offset: 0, prefixo: path.join(pasta, `${HASH}.part`) });
      fs.writeFileSync(path.join(pasta, `${HASH}.part`), 'abc');
      expect((await parciais.abrir(HASH)).offset).toBe(3);
      const blob = await parciais.arquivo(HASH, 'text/plain');
      // Como o app faz: embrulha o Blob apoiado no arquivo com o tipo certo.
      expect(await new Blob([blob], { type: 'text/plain' }).text()).toBe('abc');
      await parciais.apagar(HASH);
      expect(esperar).toHaveBeenCalled();
      expect(fs.existsSync(path.join(pasta, `${HASH}.part`))).toBe(false);

      const outro = 'B'.repeat(43);
      fs.writeFileSync(path.join(pasta, `${HASH}.part`), 'x');
      fs.writeFileSync(path.join(pasta, `${outro}.part`), 'y');
      await parciais.limpar(new Set([outro]));
      expect(fs.readdirSync(pasta)).toEqual([`${outro}.part`]);
      await expect(parciais.abrir('../fora')).rejects.toThrow('inválido');
    } finally {
      fs.rmSync(pasta, { recursive: true, force: true });
    }
  });
});
