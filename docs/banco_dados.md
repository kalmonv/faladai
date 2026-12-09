# Banco de dados

Não há servidor nem conta: tudo fica no aparelho, em **IndexedDB** (via Dexie) — `src/db/banco.js`.
Cada perfil (`?perfil=`) tem um banco próprio (`faladai-<perfil>`).

## Tabelas

| Tabela | Conteúdo |
| --- | --- |
| `identidade` | Par de chaves Ed25519 e apelido (a chave privada pode estar cifrada) |
| `grupos` | Grupos em que o usuário entrou e o segredo do convite |
| `entradas` | O log de ações de cada grupo |
| `arquivos` | Conteúdo dos anexos, endereçado pelo SHA-256 |
| `config` | Preferências do perfil |
| `fotos` | "Fotografia" do estado de grupos grandes (pode ser apagada, é refeita) |

## O banco é um log de ações

- Cada grupo é uma lista de **entradas assinadas e imutáveis**: `grupo.criar`, `canal.criar`, `msg.criar`,
  `msg.editar`, `msg.apagar`, `perfil.definir`, `membro.aceitar`... — `src/core/entrada.js`.
- Cada entrada tem autor, `seq` (contador do autor) e `hlc` (relógio lógico híbrido, `src/core/relogio.js`).
- O **estado** (canais, mensagens, membros, cargos) é reconstruído reaplicando o log em ordem e validando
  permissões — `src/core/estado.js`.

## Desempenho

- Entradas novas são aplicadas sobre o estado atual; o log só é reprocessado quando chega algo fora de ordem
  ou que mexe em membros.
- Grupos com 500+ entradas salvam uma fotografia do estado (`fotos`) e abrem aplicando só o que veio depois.
- A lista de mensagens desenha as últimas 80 e carrega mais ao rolar.

## Anexos

A mensagem carrega só `{ hash, nome, tamanho, mime }`. O conteúdo fica em `arquivos` e é pedido a qualquer
peer online que o tenha, sendo conferido pelo hash antes de salvar. Limite: 10 arquivos de 100 MB por mensagem.

Os efeitos sonoros seguem o mesmo modelo: o arquivo fica em `arquivos` e o log guarda `som.add`
(ver [audio.md](audio.md)).

## Backup

- **Backup completo** (`.faladai`): identidade, log dos grupos escolhidos e, opcionalmente, anexos; cifrado
  com PBKDF2 + AES-GCM — `src/core/backupCompleto.js`.
- **Código da identidade**: texto curto com a chave e os convites — `src/core/backup.js`.
- Restaurar só acrescenta: as entradas passam pela mesma validação da sincronização.

## Nó sempre ligado

O nó (`npm run no`) usa o mesmo banco sobre `fake-indexeddb` e espelha cada gravação em disco
(`banco.jsonl` + `arquivos/`) — `src/no/persistencia.js`.
