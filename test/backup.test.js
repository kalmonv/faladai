import { describe, it, expect } from 'vitest';
import { exportarBackup, importarBackup, inspecionarBackup } from '../src/core/backup.js';

const ID = 'A'.repeat(43);
const dados = { pub: 'PUB', priv: 'PRIV', nome: 'Ana', grupos: [{ id: ID, secret: 'B'.repeat(43), entrouEm: 1 }] };
const rapido = { iteracoes: 1000 }; // nos testes; o padrão real é 600 mil

describe('backup da identidade', () => {
  it('sem senha: ida e volta', async () => {
    const codigo = await exportarBackup(dados);
    expect(inspecionarBackup(codigo).precisaSenha).toBe(false);
    expect(await importarBackup(codigo)).toEqual({ pub: 'PUB', priv: 'PRIV', nome: 'Ana', grupos: [{ id: ID, secret: 'B'.repeat(43) }] });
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
