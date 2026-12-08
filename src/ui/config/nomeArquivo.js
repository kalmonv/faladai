/** Nome-base dos arquivos de backup: faladai-<apelido>-<data>. */
export const nomeArquivo = (app) => `faladai-${(app.nome ?? 'backup').replace(/[^\w-]+/g, '_')}-${new Date().toISOString().slice(0, 10)}`;
