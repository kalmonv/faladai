// Fotos de perfil: reduzir antes de enviar e obter a URL para exibir.

import { shallowReactive } from 'vue';
import { miniValida } from '../core/perfil.js';

const LADO = 128;

/** Recorta o centro em quadrado e reduz para 128×128 (WebP; JPEG se o navegador não gerar WebP). */
export async function reduzirFoto(arquivo) {
  if (!arquivo.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem');
  let img;
  try {
    img = await createImageBitmap(arquivo);
  } catch {
    throw new Error('Não foi possível abrir esta imagem');
  }
  const lado = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = LADO;
  canvas.getContext('2d').drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, LADO, LADO);
  img.close?.();
  const gerar = (tipo) => new Promise((r) => canvas.toBlob(r, tipo, 0.85));
  const webp = await gerar('image/webp');
  return webp?.type === 'image/webp' ? webp : gerar('image/jpeg');
}

// hash -> object URL (ou null enquanto baixa / se falhou). Reativo: a foto aparece quando chega.
const urls = shallowReactive(new Map());
const tentativas = new Map(); // hash -> quando tentou baixar (para não insistir a cada redesenho)

/**
 * URL da foto (ou null, e começa a buscar). Do banco local, baixada de quem estiver online no grupo
 * (conferida pelo hash como qualquer anexo) ou, sem grupo, pedida ao próprio `pub` pela conexão de contato.
 */
export function urlDaFoto(app, grupoId, foto, pub = null) {
  if (!foto) return null;
  if (urls.get(foto.hash)) return urls.get(foto.hash);
  const ultima = tentativas.get(foto.hash);
  if (ultima && Date.now() - ultima < 30_000) return null;
  tentativas.set(foto.hash, Date.now());
  (async () => {
    const blob = await app.obterImagemPerfil(grupoId, foto, pub);
    if (blob) urls.set(foto.hash, URL.createObjectURL(blob));
  })().catch(() => {});
  return null;
}

/**
 * Miniatura do fundo (rascunho mostrado enquanto a imagem chega): o primeiro quadro reduzido a poucos
 * pixels, em data URL WebP (JPEG se o navegador não gerar WebP). Vai no perfil assinado; null se não der.
 */
export async function gerarMini(arquivo, lado = 16) {
  try {
    const img = await createImageBitmap(arquivo);
    const escala = lado / Math.max(img.width, img.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * escala));
    canvas.height = Math.max(1, Math.round(img.height * escala));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    img.close?.();
    const webp = canvas.toDataURL('image/webp', 0.6);
    const url = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.6);
    return miniValida(url) ? url : null;
  } catch {
    return null;
  }
}
