# Banco de dados da central

A central guarda, por tempo limitado, o último estado conhecido de perfis e grupos, para quem abre o app
quando nenhum peer está online. Ela é **opcional e não confiável**: o app confere tudo o que vem dela com as
mesmas funções que usa para dados de peers.

- Motor: **SQLite** via `node:sqlite`, que vem embutido no Node. Não precisa de pacote.
- Arquivo: `servidor/dados/central.db` (pasta fora do git).
- Versão do esquema: `PRAGMA user_version`. Não existe tabela de configuração.

## O certificado fica no PC do usuário

O **certificado** é o par de chaves Ed25519 que o app gera na primeira vez que é aberto
(`src/core/identidade.js`). A parte privada fica no aparelho (IndexedDB, opcionalmente cifrada com a senha
do aparelho, `src/core/cofre.js`) e só sai dele num backup feito pela própria pessoa.

Com ele o usuário:
- assina o próprio perfil;
- assina as entradas do log: mensagens, pedido de entrada, aceitar membros, cargos;
- prova quem é ao conectar a um peer (desafio + fingerprints DTLS, `src/net/sala.js`);
- assina pedidos à central que mexem nos dados dele (publicar e apagar o perfil).

**A central não guarda chave nenhuma**: nem privada, nem pública, nem certificado. Quando um pedido chega
assinado, ela confere a assinatura com a chave pública que veio junto e a descarta. O que fica no banco é
só a **digital**, `sha256(chave pública)`, para achar a linha depois. A partir da digital não se chega à
chave.

Consequências:
- Perdeu o certificado (e não tinha backup), perdeu a identidade. A central não tem como recuperar.
- Para buscar o perfil de alguém, é preciso já conhecer a chave pública dessa pessoa (de um grupo ou
  contato em comum). A central não lista nem procura usuários.
- Certificado de aparelho (multi-device), se um dia existir, também fica nos aparelhos. A central só aceita
  documentos assinados pela identidade.

## Princípios

1. **Cada fato fica num lugar só.** Referências de imagem são guardadas uma vez e apontadas por `INTEGER`.
2. **Binário fica em binário.** Digital, hash e assinatura (32, 32 e 64 bytes) e dados cifrados vão em
   `BLOB`, não em base64 (que ocupa 33% a mais).
3. **O que pode ser calculado não é guardado.** Vencimento é `momento + prazo`. O `id` (hash) de um documento
   sai do conteúdo. Prefixos de domínio (`faladai-perfil-v1|`) são constantes do código. A chave pública o
   próprio cliente já tem.
4. **Documento assinado vira colunas.** O servidor guarda os campos e a assinatura, e na leitura o JSON é
   remontado com o mesmo `canonical()` do app (`src/core/bytes.js`). Na gravação, o documento passa por
   `validarPerfil`, que já reconstrói o corpo a partir dos campos. Por isso, o que foi aceito sempre se
   remonta igual.
5. **O servidor não assina nada.** Cada documento vem assinado pelo autor e se verifica sozinho. O TLS
   (`servidor/certs`) protege o transporte.
6. **A única redundância é intencional.** `grupos.bytes` é mantido por gatilho para conferir o limite sem
   somar o grupo a cada envio.

## O que cada assinatura prova

| Documento | Quem assina | Quem confere |
|---|---|---|
| Perfil | certificado do usuário | servidor na gravação; app na leitura |
| Pedido para apagar o perfil | certificado do usuário | servidor |
| Entrada do log de grupo | certificado do autor (dentro do conteúdo cifrado) | **só o app**: o servidor não consegue ler |

## Esquema

```sql
-- Aplicar na abertura (auto_vacuum só tem efeito antes da primeira tabela)
PRAGMA auto_vacuum = INCREMENTAL;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

-- ── Perfis ──────────────────────────────────────────────────────────────

-- Referência a uma imagem: { hash, mime, tamanho }. Só a referência; o arquivo vem dos peers.
-- Única pelo trio, e não só pelo hash: assim ninguém "reserva" o hash de outro com um mime falso.
CREATE TABLE midias (
  id      INTEGER PRIMARY KEY,
  hash    BLOB    NOT NULL CHECK (length(hash) = 32),
  mime    TEXT    NOT NULL,
  tamanho INTEGER NOT NULL CHECK (tamanho > 0),
  UNIQUE (hash, mime, tamanho)
) STRICT;

-- Perfil assinado (src/core/perfil.js), um por certificado: vale o maior (versao, id).
CREATE TABLE perfis (
  digital    BLOB    PRIMARY KEY CHECK (length(digital) = 32),  -- sha256(chave pública); a chave não é guardada
  v          INTEGER NOT NULL,
  versao     INTEGER NOT NULL,                -- ms, do autor (campo do documento)
  nome       TEXT    NOT NULL,
  descricao  TEXT,
  foto       INTEGER REFERENCES midias(id),
  fundo      INTEGER REFERENCES midias(id),
  fundo_mini TEXT,                            -- miniatura do fundo (data URL), parte do documento
  sig        BLOB    NOT NULL CHECK (length(sig) = 64),
  publicado  INTEGER NOT NULL,                -- s, último envio aceito (vence 7 dias depois)
  CHECK (fundo_mini IS NULL OR fundo IS NOT NULL)
) STRICT, WITHOUT ROWID;
CREATE INDEX perfis_publicado ON perfis(publicado);
CREATE INDEX perfis_foto      ON perfis(foto)  WHERE foto  IS NOT NULL;
CREATE INDEX perfis_fundo     ON perfis(fundo) WHERE fundo IS NOT NULL;

-- ── Grupos (o servidor não lê nada) ───────────────────────────────────

-- Um grupo (ou DM, que no app também é um grupo) visto de fora: um nome opaco e uma chave de escrita.
CREATE TABLE grupos (
  id        INTEGER PRIMARY KEY,
  h         BLOB    NOT NULL UNIQUE CHECK (length(h) = 32),      -- HKDF(segredo, "nome")
  escrita   BLOB    NOT NULL CHECK (length(escrita) = 32),       -- sha256(HKDF(segredo, "escrita"))
  bytes     INTEGER NOT NULL DEFAULT 0,                          -- mantido pelo gatilho abaixo
  atividade INTEGER NOT NULL                                     -- s, último envio (vence 30 dias depois)
) STRICT;
CREATE INDEX grupos_atividade ON grupos(atividade);

-- Uma linha por entrada do log, cifrada uma a uma.
-- AUTOINCREMENT: o id é o cursor de leitura e nunca é reaproveitado, nem depois que um grupo vence.
CREATE TABLE entradas (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  grupo INTEGER NOT NULL REFERENCES grupos(id) ON DELETE CASCADE,
  tag   BLOB    NOT NULL CHECK (length(tag) = 16),               -- HMAC(chave_tag, id da entrada)[0..16]
  dados BLOB    NOT NULL,                                        -- nonce (12) || AES-GCM(entrada)
  UNIQUE (grupo, tag)
) STRICT;
CREATE INDEX entradas_grupo ON entradas(grupo);                  -- ordena por (grupo, id): leitura incremental

CREATE TRIGGER entradas_bytes AFTER INSERT ON entradas BEGIN
  UPDATE grupos SET bytes = bytes + length(NEW.dados) WHERE id = NEW.grupo;
END;

PRAGMA user_version = 1;
```

## Pedidos assinados

Publicar o perfil não precisa de nada extra: o próprio perfil já vem assinado pelo certificado.

Pedidos que não carregam um documento assinado (por enquanto, só **apagar o meu perfil**) levam um
cabeçalho:

```
Assinatura: <chave pública>.<momento em ms>.<sig>
sig = Ed25519( "faladai-central-v1|" + MÉTODO + "|" + caminho + "|" + momento + "|" + sha256(corpo) )
```

O servidor:
1. recusa se `momento` estiver a mais de 5 minutos do relógio dele;
2. recusa se a mesma `sig` já foi vista nesses 5 minutos (memória, não banco);
3. confere a assinatura, calcula a digital e **descarta a chave**.

Os **grupos não usam o certificado** na central, de propósito: se usassem, o servidor saberia quem
participa de cada grupo. Ali vale o segredo do convite (ver abaixo). O certificado continua valendo dentro
do grupo, já que cada entrada cifrada é assinada por quem a escreveu, e o app confere.

## Grupos: por que entrada a entrada, e não em lotes

Lotes cifrados enviados por membros diferentes trariam as mesmas entradas repetidas, e o servidor, sem
conseguir ler, guardaria tudo dobrado.

Cifrando **cada entrada** com uma **tag** determinística, quem tem o segredo calcula a mesma tag para a
mesma entrada:

- `UNIQUE (grupo, tag)` + `INSERT OR IGNORE` faz o servidor recusar repetidas sem ler nada;
- não existe compactação, porque o log no servidor nunca tem duplicatas;
- o custo é de 28 bytes por entrada (nonce + autenticação do AES-GCM), pequeno perto dos até 64 KB da
  entrada.

Chaves, todas derivadas do segredo do convite com HKDF-SHA256 (rótulos com prefixo `faladai-central-v1|`).
Elas são calculadas no aparelho e nenhuma é guardada na central:

| Rótulo | Uso |
|---|---|
| `nome` | `grupos.h`: identifica o grupo sem revelar o id dele |
| `escrita` | prova que quem envia tem o convite (o servidor guarda só o `sha256`) |
| `tag` | HMAC do `id` da entrada (deduplicação) |
| `cifra` | AES-GCM da entrada; dados associados = `h || tag` (uma entrada não pode ser movida para outro grupo nem trocada de tag) |

**Revogar o convite** gera um segredo novo, logo outro `h`. O admin que revoga envia o log inteiro para o
grupo novo. O antigo para de receber envios e vence sozinho em 30 dias. Quem foi removido não consegue
derivar as chaves novas.

O que o servidor ainda vê: quantas entradas cada grupo tem, o tamanho delas, quando chegaram e o IP de quem
enviou ou leu. Não vê autor, tipo nem conteúdo.

## Operações

Todas as gravações rodam numa transação (`BEGIN IMMEDIATE`).

**Publicar perfil** (`POST /perfil`, corpo = perfil assinado)
1. `validarPerfil` (do app). A chave pública vem no campo `autor` do próprio perfil.
2. `digital = sha256(autor)`. A partir daqui, a chave não é mais usada.
3. `INSERT OR IGNORE` em `midias` e busca os `id`.
4. Só grava se `(versao, id)` for maior que o guardado. Se for igual, só renova `publicado`.

**Ler perfil** (`GET /perfil/<digital>`)
- O cliente pede pela digital, não pela chave: a chave nem passa pelo servidor na leitura.
- A resposta traz os campos e a `sig`. O cliente coloca o `autor` (que ele já conhece), remonta o
  documento e roda `validarPerfil`.

**Apagar perfil** (`DELETE /perfil`, com cabeçalho `Assinatura`)
```sql
DELETE FROM perfis WHERE digital = ?;
```

**Enviar entradas** (`POST /grupo/<h>`, cabeçalho com a chave de escrita)
```sql
-- 1. confere a chave de escrita (comparação em tempo constante, no código)
SELECT id, escrita, bytes FROM grupos WHERE h = ?;
-- 2. confere o limite de bytes do grupo no código; depois:
INSERT OR IGNORE INTO entradas (grupo, tag, dados) VALUES (?, ?, ?);   -- para cada entrada
UPDATE grupos SET atividade = ? WHERE id = ?;
```
Se o grupo não existe, o primeiro envio o cria e fixa `escrita`.

**Ler entradas** (`GET /grupo/<h>?desde=<id>`, em páginas)
```sql
SELECT id, dados FROM entradas WHERE grupo = ? AND id > ? ORDER BY id LIMIT 500;
```
O app guarda o último `id` por grupo. Se o grupo responder 404, o cursor volta a zero.

## Limpeza (a cada hora)

```sql
DELETE FROM grupos WHERE atividade < :agora_s - 30 * 86400;   -- leva as entradas (CASCADE)
DELETE FROM perfis WHERE publicado < :agora_s - 7 * 86400;
DELETE FROM midias AS m WHERE NOT EXISTS (SELECT 1 FROM perfis WHERE foto = m.id)
                          AND NOT EXISTS (SELECT 1 FROM perfis WHERE fundo = m.id);
PRAGMA incremental_vacuum;
PRAGMA optimize;
```

## Fora do banco

- **Limite de requisições por IP** e **assinaturas já vistas**: em memória, porque são passageiros.
- **Anexos e imagens**: só as referências (`midias`). O conteúdo continua vindo dos peers.
- **Limites** (configuráveis no `.env`): 5 MB por grupo, 64 KB por entrada (`TAMANHO_MAX` do app),
  6 KB por perfil (`PERFIL_MAX_BYTES`).
- **Registro de acesso (logs do servidor)**: não gravar chave pública, digital nem `h` em log de texto. Se
  gravasse, o log viraria um cadastro paralelo.

## Pendências

- **Emblemas**: falta decidir o que são. Se a própria pessoa escolhe, viram um campo assinado do perfil
  (sobe `VERSAO_PERFIL` e ganha uma coluna aqui). Se outra pessoa concede, viram uma entrada do log do
  grupo, assinada por quem concede. Nenhum dos dois casos exige guardar chaves.
