// Backup da identidade: a chave privada + os grupos (id e senha), para restaurar em outro aparelho.
// Também os contatos e as conversas diretas (sem histórico: ele volta pela conexão com cada contato).
//
// Formato (JSON, depois base64url num "código" de texto):
//   { tipo: 'faladai-backup', v: 1, pub, priv, nome, grupos: [{ id, secret, dm? }], contato?, contatos?, perfil? }
//   contato: meu segredo de contato (o cartão); contatos: [{ pub, nome, segredo, status, dm }].
//   perfil: { foto?, fundo?, descricao? }: a descrição e só os metadados das imagens (o código é texto);
//   as imagens voltam dos grupos, de quem as tiver, depois de restaurar.
//   Os campos com "?" vieram depois: versões antigas os ignoram (e veem as conversas como grupos comuns).
// Com senha, o conteúdo vai cifrado (PBKDF2-SHA256 600k iterações + AES-GCM):
//   { tipo: 'faladai-backup', v: 1, cifrado: true, sal, iv, dados }

import { b64url, fromB64url, utf8 } from './bytes.js';
import { fotoValida, fundoValido, descricaoValida } from './estado.js';

const TIPO = 'faladai-backup';
const ID_RE = /^[A-Za-z0-9_-]{43}$/;
const STATUS_CONTATO = ['enviado', 'recebido', 'aceito', 'recusado'];

/** Grupo como vai no backup: id, senha e, numa conversa direta, a chave do contato. */
export const grupoParaBackup = ({ id, secret, dm }) => ({ id, secret, ...(ID_RE.test(dm ?? '') && { dm }) });

/** Foto, fundo (metadados) e descrição válidos do meu perfil; o que não confere fica de fora. */
export function limparPerfil(p) {
  const foto = fotoValida(p?.foto) || null;
  const fundo = fundoValido(p?.fundo);
  const descricao = descricaoValida(p?.descricao);
  return { ...(foto && { foto }), ...(fundo && { fundo }), ...(descricao && { descricao }) };
}

/** Contatos válidos de um backup (o que não confere é descartado), no formato da tabela `contatos`. */
export function limparContatos(lista) {
  if (!Array.isArray(lista)) return [];
  return lista
    .filter((c) => ID_RE.test(c?.pub ?? '') && STATUS_CONTATO.includes(c.status))
    .map((c) => ({
      pub: c.pub,
      nome: typeof c.nome === 'string' && c.nome.trim() ? c.nome.trim().slice(0, 32) : null,
      segredo: ID_RE.test(c.segredo ?? '') ? c.segredo : null,
      status: c.status,
      dm: ID_RE.test(c.dm ?? '') ? c.dm : null,
      desde: Number.isFinite(c.desde) ? c.desde : Date.now(),
    }));
}
export const ITERACOES = 600_000;
const dec = new TextDecoder();

/** Chave AES-GCM derivada da senha (também usada pelo backup completo). */
export async function chaveDaSenha(senha, sal, iteracoes) {
  const base = await crypto.subtle.importKey('raw', utf8(senha), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iteracoes },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Gera o código de backup (texto). Sem senha, qualquer um com o código vira você. */
export async function exportarBackup({ pub, priv, nome, grupos, contato, contatos = [], perfil = null }, senha = '', { iteracoes = ITERACOES } = {}) {
  const meuPerfil = limparPerfil(perfil);
  const conteudo = {
    tipo: TIPO, v: 1, pub, priv, nome: nome ?? null, grupos: grupos.map(grupoParaBackup),
    ...(ID_RE.test(contato ?? '') && { contato }),
    ...(contatos.length && { contatos: limparContatos(contatos) }),
    ...(Object.keys(meuPerfil).length && { perfil: meuPerfil }),
  };
  let pacote = conteudo;
  if (senha) {
    const sal = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const chave = await chaveDaSenha(senha, sal, iteracoes);
    const dados = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, utf8(JSON.stringify(conteudo))));
    pacote = { tipo: TIPO, v: 1, cifrado: true, it: iteracoes, sal: b64url(sal), iv: b64url(iv), dados: b64url(dados) };
  }
  return b64url(utf8(JSON.stringify(pacote)));
}

/** Lê o código sem decifrar: diz se precisa de senha. Lança se não for um backup válido. */
export function inspecionarBackup(codigo) {
  let pacote;
  try {
    pacote = JSON.parse(dec.decode(fromB64url(codigo.trim())));
  } catch {
    throw new Error('Código de backup inválido');
  }
  if (pacote?.tipo !== TIPO || pacote.v !== 1) throw new Error('Isto não é um backup do faladai');
  return { pacote, precisaSenha: !!pacote.cifrado };
}

/** Decifra (se preciso) e valida. Devolve { pub, priv, nome, grupos, contato, contatos, perfil }. */
export async function importarBackup(codigo, senha = '') {
  let { pacote } = inspecionarBackup(codigo);
  if (pacote.cifrado) {
    if (!senha) throw new Error('Este backup tem senha');
    try {
      const chave = await chaveDaSenha(senha, fromB64url(pacote.sal), pacote.it ?? ITERACOES);
      const claro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(pacote.iv) }, chave, fromB64url(pacote.dados));
      pacote = JSON.parse(dec.decode(claro));
    } catch {
      throw new Error('Senha incorreta');
    }
  }
  const { pub, priv, nome, grupos } = pacote;
  if (typeof pub !== 'string' || typeof priv !== 'string') throw new Error('Backup incompleto');
  if (!Array.isArray(grupos) || !grupos.every((g) => ID_RE.test(g?.id ?? '') && ID_RE.test(g?.secret ?? ''))) {
    throw new Error('Lista de grupos inválida no backup');
  }
  return {
    pub, priv, nome: typeof nome === 'string' ? nome : null,
    grupos: grupos.map(grupoParaBackup),
    contato: ID_RE.test(pacote.contato ?? '') ? pacote.contato : null,
    contatos: limparContatos(pacote.contatos),
    perfil: limparPerfil(pacote.perfil),
  };
}
