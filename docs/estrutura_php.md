# Servidor PHP: central temporária

## Ideia

Um servidor PHP simples (hospedagem compartilhada comum) que guarda, por pouco tempo, o último estado
conhecido de usuários e canais. Ele serve quando **ninguém do grupo está online**: quem abre o app
consegue ver perfis e receber o log mesmo sem nenhum peer conectado.

É um complemento opcional, como o tracker: o app continua P2P, e o servidor é só mais uma "fonte" de onde
o cliente puxa e para onde empurra dados. Ele **não é confiável**: tudo o que vem dele passa pelas mesmas
validações que os dados vindos de um peer (`validarPerfil`, `validarEntrada`).

> Isso muda a decisão de 2026-12-08 ("P2P puro, sem servidor de histórico"). Ela continua valendo para
> o essencial: o servidor não decide nada, não tem contas e pode sumir sem quebrar o app.

## Estrutura de arquivos

```
php/
  api.php              # único ponto de entrada (roteia por ?r=)
  config.php           # limites, TTLs, origens permitidas (CORS)
  lib/
    armazem.php        # ler/gravar com flock + arquivo temporário + rename (gravação atômica)
    ed25519.php        # sodium_crypto_sign_verify_detached (libsodium, nativo no PHP >= 7.2)
    limpeza.php        # apaga vencidos (cron ou "limpeza preguiçosa" a cada N requisições)
  dados/               # fora da pasta pública, ou com .htaccess "Require all denied"
    usuarios/{h}.json
    canais/{h}.json
    canais/{h}.log     # o log em si, só acrescentado (append)
```

## Usuários: `usuarios/{h}.json` (7 dias)

- `h = sha256(pub)` em hex. O servidor não precisa nem sabe nada além da chave pública.
- O conteúdo é o **perfil assinado que já existe** (`src/core/perfil.js`): `nome`, `descricao`, `foto`,
  `fundo`. Não criar um formato novo.
- **Emblemas** ainda não existem no perfil. Quando existirem, entram como campo assinado do perfil (e
  sobem `VERSAO_PERFIL`), não como campo que o servidor adiciona.
- **Os 7 dias contam a partir da última publicação**, não da criação: o app republica o perfil ao abrir
  (no máximo uma vez por dia), então quem usa o app nunca vence.

### Como o servidor confere (sem reimplementar o JSON canônico em PHP)

Reproduzir o `canonical()` do JS em PHP é frágil (escapes de string diferentes do `json_encode`). Por
isso o cliente envia **os bytes exatos que assinou**:

```json
{ "corpo": "faladai-perfil-v1|{\"autor\":\"…\",\"nome\":\"…\",…}", "sig": "…" }
```

O servidor:
1. confere `sha256(corpo)` e a assinatura Ed25519 com a `autor` lida do próprio corpo;
2. só substitui o arquivo se `(versao, id)` for maior que o guardado (mesma regra de `maisNovo`);
3. recusa acima de `PERFIL_MAX_BYTES` (6 KB).

Sem isso, alguém poderia juntar um `id`/`sig` antigo e válido com um corpo falso de `versao` alta e
apagar o perfil de outra pessoa.

### Imagens

`foto` e `fundo` no perfil são só **hash** (o arquivo vem dos peers). O servidor guarda a miniatura
(`fundo.mini`, que já vai no perfil), mas não a imagem. Guardar as imagens (até 1,5 MB, endereçadas pelo
hash) é uma decisão à parte: multiplica o espaço em disco, e o servidor passa a hospedar arquivos de
terceiros.

## Canais: `canais/{h}` (30 dias)

A proposta original guarda `{nome, background, descricao, usuarios, log}`. Sugiro guardar **só o log**:
nome, fundo, descrição e membros já saem do log quando o cliente reaplica as entradas (é o modelo de
event sourcing do app). Guardar os dois deixaria duas verdades que podem discordar.

### Privacidade: o log vai cifrado

As entradas do log são texto aberto (mensagens, nomes, membros). Num servidor, isso é um vazamento de
todas as conversas para quem tiver acesso ao disco. Então:

- `chave = HKDF(segredo do grupo, "faladai-servidor-cifra")`, AES-GCM no navegador;
- `h = hex(HKDF(segredo do grupo, "faladai-servidor-nome"))`: o servidor não sabe nem o id do grupo;
- cada envio é um **lote cifrado** de entradas, acrescentado ao fim de `canais/{h}.log`.

O servidor vê só blobs opacos, tamanhos e horários.

Quando um admin revoga o convite (`grupo.convite`), o segredo muda e o grupo passa a usar um arquivo
novo no servidor: quem foi removido não lê mais nada a partir dali.

### Quem pode escrever

O servidor não consegue validar assinaturas dentro de um blob cifrado. Para não deixar qualquer um
encher o arquivo, usar uma chave de escrita:

- `escrita = HKDF(segredo, "faladai-servidor-escrita")`;
- o primeiro envio grava `sha256(escrita)` em `canais/{h}.json`;
- os envios seguintes precisam mandar `escrita` (cabeçalho `Authorization`), comparada com `hash_equals`.

Quem tem o convite pode escrever; isso equivale ao que já acontece na rede P2P. O cliente continua
descartando entradas inválidas ou de quem não tem permissão (`validarEntrada` + `acesso.js`).

### Leitura incremental

- `GET ?r=canal&h=…&desde=<byte>` devolve os lotes a partir do deslocamento e o novo tamanho do arquivo;
- o cliente guarda o deslocamento por grupo e só baixa o que é novo;
- antes de enviar, o cliente usa `faltantes()` (`src/core/sync.js`) para mandar só o que o servidor
  ainda não tem.

### Validade e tamanho

- **30 dias contados a partir do último envio**: um grupo ativo nunca vence.
- Não dá para cortar só as entradas antigas: sem a entrada `grupo.criar` e as de membros, o estado não
  se reconstrói. Ou o arquivo vence inteiro, ou fica inteiro.
- Limite por canal (ex.: 5 MB). Ao chegar nele, um membro pode **compactar**: envia o log inteiro de uma
  vez, já sem entradas duplicadas, e o servidor troca o arquivo (com a mesma chave de escrita).

## API

| Método | Rota                         | Corpo / resposta                                  |
|--------|------------------------------|---------------------------------------------------|
| GET    | `?r=usuario&h=…`             | perfil assinado (ou 404)                          |
| POST   | `?r=usuario`                 | `{corpo, sig}`; 204 ou 409 se for mais antigo     |
| GET    | `?r=canal&h=…&desde=N`       | lotes cifrados + `tamanho`                        |
| POST   | `?r=canal&h=…`               | um lote cifrado; exige `Authorization`            |
| PUT    | `?r=canal&h=…`               | compactação (troca o log inteiro); exige `Authorization` |

Também:
- CORS só para as origens do app;
- limite de requisições por IP (contador simples em arquivo ou APCu);
- `h` validado com regex (`^[0-9a-f]{64}$`) antes de virar nome de arquivo (evita path traversal).

## No app

- URL do servidor em `config.js`, opcional e vazia por padrão, como o tracker.
- Perfis: ao abrir, publica o próprio perfil; ao ver uma chave sem perfil conhecido, pede ao servidor.
- Grupos: ao entrar ou abrir o app, lê o log do servidor junto com os peers; quando publica algo,
  envia em segundo plano (`emSegundoPlano`).
- Tudo que vem do servidor passa pelas mesmas validações dos peers.

## Limites que continuam

- Anexos (arquivos, imagens) continuam vindo só dos peers: sem ninguém online, aparece a mensagem, mas
  não o arquivo.
- Conversas diretas (DMs) ficam fora no começo. Dá para usar o mesmo esquema depois, com o segredo do
  contato.
- O servidor sabe quais IPs acessam quais arquivos e quando, mesmo sem ler o conteúdo.
