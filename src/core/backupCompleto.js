// Backup completo em arquivo (.faladai): identidade (opcional), grupos com o log inteiro e anexos.
//
// Formato binário, para os anexos não incharem em base64:
//   "FALADAI\x01"                       8 bytes
//   u32 tamanho + JSON do cabeçalho     { tipo: 'faladai-arquivo', v: 1, cifrado, it?, sal? }
//   registros: u32 tamanho + bytes      cifrado: iv (12 bytes) + AES-GCM, com o índice do registro como AAD
//     registro 0   = manifesto JSON { criadoEm, identidade, grupos: [{ id, secret, dm?, entradas }], arquivos: [{ hash, nome, mime, tamanho, origem }],
//                    eu?, contatos? }
//       identidade.contato?: meu segredo de contato; identidade.perfil?: { foto?, fundo?, descricao? } (as imagens
//       vão como arquivos, mesmo sem anexos); eu: chave de quem gerou (os contatos são dela);
//       contatos: [{ pub, nome, segredo, status, dm }]; dm: conversa direta (chave do contato).
//       Os campos com "?" vieram depois: versões antigas os ignoram.
//     registro i>0 = conteúdo de manifesto.arquivos[i - 1]
//
// Cada registro é cifrado à parte (um anexo por vez na memória) e a leitura é preguiçosa
// (Blob.slice), então dá para abrir arquivos grandes sem carregar tudo.
// Ninguém confia no conteúdo: quem importa confere a assinatura de cada entrada e o hash de cada anexo.

import { utf8, b64url, fromB64url } from './bytes.js';
import { chaveDaSenha, ITERACOES, grupoParaBackup, limparContatos, limparPerfil } from './backup.js';

export const EXTENSAO = '.faladai';
const MAGICO = utf8('FALADAI\x01');
const TIPO = 'faladai-arquivo';
const ID_RE = /^[A-Za-z0-9_-]{43}$/;
const dec = new TextDecoder();

const u32 = (n) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
};
const lerU32 = (b) => new DataView(b.buffer, b.byteOffset, 4).getUint32(0);
const fatia = async (blob, ini, fim) => new Uint8Array(await blob.slice(ini, fim).arrayBuffer());
const corrompido = () => new Error('Arquivo de backup corrompido ou incompleto');

/** Maior anexo num backup com senha: cada registro é cifrado (AES-GCM) inteiro na memória. */
export const MAX_REGISTRO_CIFRADO = 100 * 1024 * 1024;

/**
 * Monta o arquivo. `arquivos` = [{ hash, nome, mime, origem, blob }].
 * Devolve um Blob pronto para download.
 */
export async function gerarArquivoBackup({ identidade = null, grupos, arquivos = [], eu = null, contatos = [] }, senha = '', { iteracoes = ITERACOES } = {}) {
  const cab = { tipo: TIPO, v: 1, cifrado: !!senha };
  let chave = null;
  if (senha) {
    const sal = crypto.getRandomValues(new Uint8Array(16));
    cab.it = iteracoes;
    cab.sal = b64url(sal);
    chave = await chaveDaSenha(senha, sal, iteracoes);
  }
  const manifesto = {
    criadoEm: Date.now(),
    identidade: identidade && {
      pub: identidade.pub, priv: identidade.priv, nome: identidade.nome ?? null,
      ...(ID_RE.test(identidade.contato ?? '') && { contato: identidade.contato }),
      // Foto e fundo (metadados; as imagens vão como arquivos) e descrição do perfil.
      ...(Object.keys(limparPerfil(identidade)).length && { perfil: limparPerfil(identidade) }),
    },
    grupos: grupos.map((g) => ({ ...grupoParaBackup(g), entradas: g.entradas })),
    ...(eu && { eu }),
    ...(contatos.length && { contatos: limparContatos(contatos) }),
    arquivos: arquivos.map(({ hash, nome, mime, origem, blob }) => ({ hash, nome, mime, origem, tamanho: blob.size })),
  };

  const cabBytes = utf8(JSON.stringify(cab));
  const partes = [MAGICO, u32(cabBytes.length), cabBytes];
  const registro = async (i, dados) => {
    if (!chave) return partes.push(u32(dados.size ?? dados.length), dados); // sem senha, o Blob entra direto
    if (dados instanceof Blob && dados.size > MAX_REGISTRO_CIFRADO) throw new Error('Anexo grande demais para um backup com senha');
    const bytes = dados instanceof Blob ? new Uint8Array(await dados.arrayBuffer()) : dados;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: u32(i) }, chave, bytes));
    partes.push(u32(iv.length + c.length), iv, c);
  };
  await registro(0, utf8(JSON.stringify(manifesto)));
  for (let i = 0; i < arquivos.length; i++) await registro(i + 1, arquivos[i].blob);
  return new Blob(partes, { type: 'application/octet-stream' });
}

/** true se o Blob começa com a assinatura de um backup .faladai. */
export async function ehArquivoBackup(blob) {
  if (blob.size < 8) return false;
  const m = await fatia(blob, 0, 8);
  return m.every((b, i) => b === MAGICO[i]);
}

/** Lê só o cabeçalho: lança se não for um backup do faladai; diz se precisa de senha. */
export async function inspecionarArquivoBackup(blob) {
  if (blob.size < 12) throw new Error('Isto não é um arquivo de backup do faladai');
  const m = await fatia(blob, 0, 8);
  if (!m.every((b, i) => b === MAGICO[i])) throw new Error('Isto não é um arquivo de backup do faladai');
  const n = lerU32(await fatia(blob, 8, 12));
  if (n > 4096 || 12 + n > blob.size) throw corrompido();
  let cab;
  try {
    cab = JSON.parse(dec.decode(await fatia(blob, 12, 12 + n)));
  } catch {
    throw corrompido();
  }
  if (cab?.tipo !== TIPO || cab.v !== 1) throw new Error('Versão de backup não suportada');
  return { cab, inicio: 12 + n, precisaSenha: !!cab.cifrado };
}

function validarManifesto(m, nRegistros) {
  if (!m || typeof m !== 'object') throw corrompido();
  const { identidade, grupos, arquivos } = m;
  if (identidade != null && (typeof identidade.pub !== 'string' || typeof identidade.priv !== 'string')) throw corrompido();
  if (!Array.isArray(grupos) || !grupos.every((g) => ID_RE.test(g?.id ?? '') && ID_RE.test(g?.secret ?? '') && Array.isArray(g.entradas))) {
    throw corrompido();
  }
  if (!Array.isArray(arquivos) || !arquivos.every((a) => typeof a?.hash === 'string' && Number.isInteger(a.tamanho) && a.tamanho >= 0)) {
    throw corrompido();
  }
  if (arquivos.length + 1 !== nRegistros) throw corrompido();
  for (const g of grupos) if (g.dm !== undefined && !ID_RE.test(g.dm ?? '')) delete g.dm;
  if (identidade && identidade.contato !== undefined && !ID_RE.test(identidade.contato ?? '')) delete identidade.contato;
  if (identidade?.perfil !== undefined) identidade.perfil = limparPerfil(identidade.perfil);
  m.eu = ID_RE.test(m.eu ?? '') ? m.eu : null;
  m.contatos = limparContatos(m.contatos);
  for (const a of arquivos) {
    a.nome = typeof a.nome === 'string' ? a.nome.slice(0, 255) : 'arquivo';
    a.mime = typeof a.mime === 'string' ? a.mime.slice(0, 100) : 'application/octet-stream';
    a.origem = a.origem === 'enviado' ? 'enviado' : 'baixado';
  }
}

/**
 * Abre o arquivo (decifrando o manifesto). Devolve { manifesto, arquivo(i) → Promise<Blob> }:
 * o conteúdo dos anexos só é lido quando pedido.
 */
export async function lerArquivoBackup(blob, senha = '') {
  const { cab, inicio } = await inspecionarArquivoBackup(blob);
  let chave = null;
  if (cab.cifrado) {
    if (!senha) throw new Error('Este backup tem senha');
    if (typeof cab.sal !== 'string') throw corrompido();
    chave = await chaveDaSenha(senha, fromB64url(cab.sal), cab.it ?? ITERACOES);
  }

  // Índice dos registros (só lê os 4 bytes de tamanho de cada um).
  const posicoes = [];
  let p = inicio;
  while (p < blob.size) {
    if (p + 4 > blob.size) throw corrompido();
    const n = lerU32(await fatia(blob, p, p + 4));
    if (p + 4 + n > blob.size) throw corrompido();
    posicoes.push([p + 4, p + 4 + n]);
    p += 4 + n;
  }
  if (!posicoes.length) throw corrompido();

  const registro = async (i) => {
    const [a, b] = posicoes[i];
    if (!chave) return blob.slice(a, b);
    const bruto = await fatia(blob, a, b);
    try {
      const claro = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bruto.subarray(0, 12), additionalData: u32(i) }, chave, bruto.subarray(12));
      return new Blob([claro]);
    } catch {
      throw i === 0 ? new Error('Senha incorreta') : corrompido();
    }
  };

  let manifesto;
  const r0 = await registro(0);
  try {
    manifesto = JSON.parse(await r0.text());
  } catch {
    throw corrompido();
  }
  validarManifesto(manifesto, posicoes.length);

  return {
    manifesto,
    arquivo: async (i) => {
      const a = manifesto.arquivos[i];
      if (!a) throw new Error('Anexo inexistente no backup');
      return new Blob([await registro(i + 1)], { type: a.mime });
    },
  };
}
