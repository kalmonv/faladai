import { describe, it, expect } from 'vitest';
import { exportarBackup, importarBackup, inspecionarBackup } from '../src/core/backup.js';

const ID = 'A'.repeat(43);
const dados = { pub: 'PUB', priv: 'PRIV', nome: 'Ana', grupos: [{ id: ID, secret: 'B'.repeat(43), entrouEm: 1 }] };
const rapido = { iteracoes: 1000 }; // nos testes; o padrão real é 600 mil

describe('backup da identidade', () => {
  it('sem senha: ida e volta', async () => {
    const codigo = await exportarBackup(dados);
    expect(inspecionarBackup(codigo).precisaSenha).toBe(false);
    expect(await importarBackup(codigo)).toEqual({
      pub: 'PUB', priv: 'PRIV', nome: 'Ana', grupos: [{ id: ID, secret: 'B'.repeat(43) }], contato: null, contatos: [], perfil: {},
    });
  });

  it('leva a descrição e os metadados da foto e do fundo; descarta o que não confere', async () => {
    const H = 'H'.repeat(43);
    const codigo = await exportarBackup({
      ...dados,
      perfil: {
        foto: { hash: H, mime: 'image/webp', tamanho: 1000, blob: 'x' },
        fundo: { hash: H, mime: 'image/svg+xml', tamanho: 10 }, // SVG não
        descricao: '  Oi  ',
      },
    });
    expect((await importarBackup(codigo)).perfil).toEqual({ foto: { hash: H, mime: 'image/webp', tamanho: 1000 }, descricao: 'Oi' });
  });

  it('leva o cartão, os contatos e as conversas diretas; descarta o que não confere', async () => {
    const C = 'C'.repeat(43);
    const D = 'D'.repeat(43);
    const codigo = await exportarBackup({
      ...dados,
      grupos: [...dados.grupos, { id: D, secret: D, dm: C }],
      contato: 'E'.repeat(43),
      contatos: [
        { pub: C, nome: 'Bia', segredo: 'F'.repeat(43), status: 'aceito', dm: D, desde: 5 },
        { pub: 'curta', nome: 'x', segredo: 'y', status: 'aceito' }, // chave inválida
        { pub: 'G'.repeat(43), nome: '', segredo: 'ruim', status: 'inventado' }, // status inválido
      ],
    });
    const r = await importarBackup(codigo);
    expect(r.contato).toBe('E'.repeat(43));
    expect(r.grupos).toEqual([{ id: ID, secret: 'B'.repeat(43) }, { id: D, secret: D, dm: C }]);
    expect(r.contatos).toEqual([{ pub: C, nome: 'Bia', segredo: 'F'.repeat(43), status: 'aceito', dm: D, desde: 5 }]);
  });

  it('com senha: cifrado, e só abre com a senha certa', async () => {
    const codigo = await exportarBackup(dados, 'segredo', rapido);
    expect(inspecionarBackup(codigo).precisaSenha).toBe(true);
    expect(atob(codigo.replace(/-/g, '+').replace(/_/g, '/'))).not.toContain('PRIV');
    await expect(importarBackup(codigo)).rejects.toThrow('tem senha');
    await expect(importarBackup(codigo, 'errada')).rejects.toThrow('Senha incorreta');
    expect((await importarBackup(codigo, 'segredo')).priv).toBe('PRIV');
  });

  it('recusa códigos que não são backup', async () => {
    expect(() => inspecionarBackup('lixo!!')).toThrow();
    const outro = btoa(JSON.stringify({ tipo: 'outra-coisa', v: 1 })).replace(/=+$/, '');
    expect(() => inspecionarBackup(outro)).toThrow('não é um backup');
  });
});
