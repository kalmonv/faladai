#!/usr/bin/env node
// Nó sempre ligado do faladai, para rodar num PC velho, Raspberry Pi ou VPS (Node 20+).
//
//   npm run no -- entrar "<link ou código do convite>"   entra num grupo (um admin precisa aceitar o nó)
//   npm run no                                            só fica online com os grupos que já tem
//
// Opções:
//   --dados <pasta>          onde guardar tudo (padrão: ./dados-no)
//   --nome <apelido>         nome do nó na lista de membros (só na primeira vez; padrão: "Nó")
//   --limite-anexo-mb <n>    anexos maiores não são guardados (padrão: 100; 0 = nenhum)
//
// Precisa do @roamhq/wrtc (WebRTC para Node): `npm install` já tenta instalá-lo. Há binários para
// Linux (x64 e arm64, ex.: Raspberry Pi OS 64 bits), macOS e Windows x64.

import 'fake-indexeddb/auto';
import path from 'node:path';
import { App } from '../app/app.js';
import { espelharBanco } from './persistencia.js';
import { criarParciaisDisco } from './parciais.js';
import { No } from './no.js';

const SITUACAO_MS = 5 * 60_000;

function lerArgumentos(argv) {
  const o = { dados: './dados-no', nome: 'Nó', limite: 100, convites: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dados') o.dados = argv[++i];
    else if (a === '--nome') o.nome = argv[++i];
    else if (a === '--limite-anexo-mb') o.limite = Number(argv[++i]);
    else if (a === 'entrar') o.convites.push(argv[++i]);
    else if (a === '--ajuda' || a === '-h') o.ajuda = true;
    else throw new Error(`Opção desconhecida: ${a}`);
  }
  if (!o.dados || !Number.isFinite(o.limite) || o.limite < 0 || o.convites.some((c) => !c)) throw new Error('Argumentos inválidos');
  return o;
}

const hora = () => new Date().toLocaleTimeString('pt-BR');
const log = (msg) => console.log(`[${hora()}] ${msg}`);

async function principal() {
  let o;
  try {
    o = lerArgumentos(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    o = { ajuda: true };
  }
  if (o.ajuda) {
    console.log('Uso: npm run no -- [--dados pasta] [--nome apelido] [--limite-anexo-mb n] [entrar "<convite>"]...');
    return;
  }

  try {
    await import('@roamhq/wrtc');
  } catch {
    console.error(
      'O WebRTC para Node (@roamhq/wrtc) não está instalado ou não tem binário para esta plataforma ' +
        `(${process.platform}-${process.arch}). Rode "npm install" num Linux, macOS ou Windows x64.`,
    );
    process.exitCode = 1;
    return;
  }

  const dados = path.resolve(o.dados);
  const app = new App({ perfil: 'no', ehNo: true });
  const banco = await espelharBanco(app.db, dados);
  // Downloads em andamento vão direto para o disco (e retomam de onde pararam se o peer cair).
  app.parciais = criarParciaisDisco(path.join(dados, 'parciais'), { esperar: () => banco.ocioso() });
  await app.iniciar();
  if (!app.temIdentidade) {
    await app.criarIdentidade(o.nome);
    log(`identidade criada: "${app.nome}" (${app.eu})`);
  }
  for (const c of o.convites) {
    const id = await app.entrarPorConvite(c);
    log(`entrando no grupo ${id.slice(0, 8)}… um admin precisa aceitar "${app.nome}" na coluna de membros (PEDIDOS).`);
  }
  if (!app.grupos.size) log('nenhum grupo ainda: rode de novo com  entrar "<convite>"');

  const no = new No(app, { limiteAnexoMB: o.limite, log });
  no.iniciar();
  log(`nó "${app.nome}" online; dados em ${dados}`);

  // Mostra a situação quando algo importante muda (status, nº de peers) e de tempos em tempos.
  let ultima = '';
  const mostrar = (sempre = false) => {
    const s = no.situacao();
    const chave = JSON.stringify(s.map(({ entradas, ...r }) => r));
    if (!sempre && chave === ultima) return;
    ultima = chave;
    for (const g of s) log(`${g.grupo}: ${g.status}, ${g.peers} peer(s), ${g.entradas} entradas`);
  };
  app.addEventListener('mudou', () => mostrar());
  setInterval(() => mostrar(true), SITUACAO_MS);

  const encerrar = async () => {
    log('encerrando…');
    no.parar();
    for (const g of app.grupos.values()) g.sala?.destruir();
    await app.ocioso();
    await banco.ocioso();
    process.exit(0);
  };
  process.on('SIGINT', encerrar);
  process.on('SIGTERM', encerrar);
}

principal().catch((err) => {
  console.error(err);
  process.exit(1);
});
