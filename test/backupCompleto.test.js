import { describe, it, expect } from 'vitest';
import { gerarArquivoBackup, lerArquivoBackup, inspecionarArquivoBackup, ehArquivoBackup } from '../src/core/backupCompleto.js';

const ID = 'A'.repeat(43);
const SEGREDO = 'B'.repeat(43);
const rapido = { iteracoes: 1000 };

const conteudo = () => ({
  identidade: { pub: 'pub', priv: 'priv', nome: 'Ana' },
  grupos: [{ id: ID, secret: SEGREDO, entradas: [{ id: 'x', tipo: 'msg.criar' }] }],
  arquivos: [
    { hash: 'h1', nome: 'a.txt', mime: 'text/plain', origem: 'enviado', blob: new Blob(['olá mundo']) },
    { hash: 'h2', nome: 'b.bin', mime: 'application/octet-stream', origem: 'baixado', blob: new Blob([new Uint8Array([0, 1, 2, 255])]) },
  ],
});

async function bytes(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

describe('backup completo (.faladai)', () => {
  it('ida e volta sem senha', async () => {
    const blob = await gerarArquivoBackup(conteudo(), '');
    expect(await ehArquivoBackup(blob)).toBe(true);
    expect((await inspecionarArquivoBackup(blob)).precisaSenha).toBe(false);

    const { manifesto, arquivo } = await lerArquivoBackup(blob);
    expect(manifesto.identidade).toEqual({ pub: 'pub', priv: 'priv', nome: 'Ana' });
    expect(manifesto.grupos[0]).toEqual({ id: ID, secret: SEGREDO, entradas: [{ id: 'x', tipo: 'msg.criar' }] });
    expect(manifesto.arquivos.map((a) => [a.hash, a.tamanho, a.origem])).toEqual([['h1', 10, 'enviado'], ['h2', 4, 'baixado']]);
    expect(await (await arquivo(0)).text()).toBe('olá mundo');
    expect([...(await bytes(await arquivo(1)))]).toEqual([0, 1, 2, 255]);
    expect((await arquivo(1)).type).toBe('application/octet-stream');
  });

  it('contatos, cartão e conversas diretas vão no manifesto; o que não confere é descartado', async () => {
    const C = 'C'.repeat(43);
    const blob = await gerarArquivoBackup({
      ...conteudo(),
      identidade: { pub: 'pub', priv: 'priv', nome: 'Ana', contato: 'E'.repeat(43) },
      grupos: [{ id: ID, secret: ID, dm: C, entradas: [] }],
      eu: 'P'.repeat(43),
      contatos: [{ pub: C, nome: 'Bia', segredo: 'F'.repeat(43), status: 'aceito', dm: ID, desde: 1 }, { pub: 'ruim', status: 'aceito' }],
    });
    const { manifesto } = await lerArquivoBackup(blob);
    expect(manifesto.identidade.contato).toBe('E'.repeat(43));
    expect(manifesto.grupos[0]).toEqual({ id: ID, secret: ID, dm: C, entradas: [] });
    expect(manifesto.eu).toBe('P'.repeat(43));
    expect(manifesto.contatos).toEqual([{ pub: C, nome: 'Bia', segredo: 'F'.repeat(43), status: 'aceito', dm: ID, desde: 1 }]);
  });

  it('backup antigo (sem contatos): manifesto com lista vazia', async () => {
    const { manifesto } = await lerArquivoBackup(await gerarArquivoBackup(conteudo(), ''));
    expect(manifesto.contatos).toEqual([]);
    expect(manifesto.eu).toBeNull();
  });

  it('com senha: conteúdo ilegível sem ela', async () => {
    const blob = await gerarArquivoBackup(conteudo(), 'segredo', rapido);
    expect((await inspecionarArquivoBackup(blob)).precisaSenha).toBe(true);
    const texto = new TextDecoder().decode(await bytes(blob));
    expect(texto).not.toContain('priv');
    expect(texto).not.toContain('olá mundo');

    await expect(lerArquivoBackup(blob)).rejects.toThrow('tem senha');
    await expect(lerArquivoBackup(blob, 'errada')).rejects.toThrow('Senha incorreta');
    const { manifesto, arquivo } = await lerArquivoBackup(blob, 'segredo');
    expect(manifesto.identidade.priv).toBe('priv');
    expect(await (await arquivo(0)).text()).toBe('olá mundo');
  });

  it('byte alterado num anexo cifrado é detectado', async () => {
    const original = await bytes(await gerarArquivoBackup(conteudo(), 'segredo', rapido));
    original[original.length - 1] ^= 1; // último byte = último anexo
    const { arquivo } = await lerArquivoBackup(new Blob([original]), 'segredo');
    expect(await (await arquivo(0)).text()).toBe('olá mundo');
    await expect(arquivo(1)).rejects.toThrow('corrompido');
  });

  it('arquivo cortado ou que não é backup é recusado', async () => {
    const original = await bytes(await gerarArquivoBackup(conteudo(), ''));
    await expect(lerArquivoBackup(new Blob([original.slice(0, original.length - 2)]))).rejects.toThrow('corrompido');
    expect(await ehArquivoBackup(new Blob(['qualquer coisa']))).toBe(false);
    await expect(inspecionarArquivoBackup(new Blob(['qualquer coisa'])))
      .rejects.toThrow('não é um arquivo de backup');
  });
});
