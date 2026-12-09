# Mensagens diretas (DM)

> **Status: planejado, ainda não implementado.** Este documento registra a estratégia combinada e as mudanças
> previstas. Atualize-o conforme a implementação avançar.

Conversa privada entre duas pessoas, sem precisar de um grupo em comum. Mantém o modelo do projeto: P2P puro,
sem servidor e sem conta, e a chave pública como identidade.

## Visão geral

- **Uma DM é um grupo de dois membros fixos.** Ela usa a mesma `Sala`, o mesmo log assinado, o mesmo
  `core/estado.js` e o mesmo `core/sync.js` dos grupos. Sincronização, mensagens, anexos, reações, digitando,
  status, fotografia de estado e backup funcionam sem código novo.
- **Identificador da pessoa = chave pública** (base64url, ~43 caracteres). A forma curta (`curta()`, 6
  caracteres) serve só para conferência visual, nunca para endereçar.
- **Caixa de entrada:** cada usuário mantém uma sala própria sempre aberta para receber pedidos de DM.
- **Clicar num membro do grupo** é só um atalho: preenche a chave pública e usa o mesmo fluxo da caixa de
  entrada. Não existe um segundo caminho pela sala do grupo.

## Fluxo

```
A (quer falar com B)                          B
──────────────────                            ─
gera id da DM + segredo aleatório
entra em faladai:caixa:<hash(chave de B)> ──► prova de identidade (igual à Sala)
                                              filtro "quem pode me chamar" (configuração)
envia { t: 'dm-pedido', id, secret,      ──► guarda o pedido (local, fora de log)
        entradas } (com a 1ª mensagem)        mostra em "Pedidos": prévia + Aceitar / Recusar
desconecta
                                              Aceitar → salva a DM em db.grupos e abre a sala
ambos em faladai:<id da DM> ◄──────────────── sincronização normal do log
```

- O segredo da DM é **aleatório** e vai dentro da conexão já autenticada da caixa de entrada (DTLS + prova
  Ed25519). Não há derivação X25519 a partir das chaves Ed25519, que o WebCrypto não oferece.
- **Todo pedido passa por Aceitar / Recusar**, inclusive de quem está num grupo em comum.
- **O pedido leva a primeira mensagem** (ver [Primeira mensagem](#primeira-mensagem)).
- Se B estiver offline, o pedido fica numa **fila local de A**, que tenta de novo periodicamente. A interface
  mostra "aguardando B ficar online".

## Mudanças previstas

### Núcleo (`src/core/`)

- **`estado.js`**
  - `grupo.criar` aceita `dados: { tipo: 'dm', membros: [A, B] }`. Os dois começam com `status: 'aceito'` e
    `aprovacao: false`.
  - Na criação, o autor publica `canal.criar` para `geral` (texto) e `voz` (voz). Depois disso, numa DM, são
    **recusadas** as entradas `canal.*`, `membro.*`, `grupo.convite`, `grupo.aprovacao`, `grupo.sons` e
    `voz.silenciar`. Ninguém é admin de ninguém.
  - Nova entrada `chamada.registro` com `{ resultado: 'atendida' | 'perdida' | 'recusada', duracao? }`, só em
    DM, publicada por quem ligou.
  - Subir `VERSAO_ESTADO`, porque as regras mudam e as fotografias antigas precisam ser invalidadas.
- **`acesso.js`**: numa DM, `politica()` derruba qualquer chave fora de `membros`, mesmo que ela tenha o segredo.

### Rede (`src/net/sala.js`)

- Sala de caixa de entrada `faladai:caixa:<hash da chave>`, com o segredo derivado da chave. Quem conhece o ID
  consegue bater, e a prova de identidade diz quem bateu.
- Mensagens novas, todas efêmeras e fora do log:
  - na caixa de entrada: `{ t: 'dm-pedido', id, secret, entradas }` e a resposta `{ t: 'dm-recusado', id }`;
  - na sala da DM: `{ t: 'chamar' }`, `{ t: 'chamar-recusar' }` e `{ t: 'chamar-cancelar' }`.
- Limites contra spam: tamanho máximo do pedido, pedidos pendentes por chave e total de pedidos pendentes.

### App (`src/app/`)

- `app.pedirDm(chave)`: cria ou reaproveita a DM com aquela chave e põe o pedido na fila de envio.
- `app.aceitarDm(id)` e `app.recusarDm(id)`.
- Abre a caixa de entrada ao iniciar, a menos que o nível de privacidade seja **Alto**.
- Chamada: `ligar(dm)` entra em `voz.entrar(dm, 'voz')` e manda `chamar`. Se ninguém atender em ~30 s, sai e
  registra a chamada como perdida.

### Banco (`src/db/banco.js`)

- `db.grupos` ganha o campo `tipo: 'dm'` (com o par de chaves).
- Tabela nova `pedidosDm`: pedidos recebidos, pendentes ou recusados (as chaves recusadas ficam guardadas).
- Tabela ou campo para a fila de pedidos enviados ainda não entregues.
- Os backups já exportam `{ id, secret }` de `db.grupos`, então a DM entra neles. Basta incluir o `tipo`.

### Interface (`src/ui/`)

- Seção **Mensagens diretas** na coluna de grupos (`icon-[lucide--message-circle]`), com nome e avatar do outro
  membro.
- Subseção **Pedidos**: apelido (se houver), chave curta, grupos em comum, prévia da primeira mensagem,
  **Aceitar** e **Recusar**. Pedido novo gera aviso (notificação e contador).
- Ação **Mensagem direta** no cartão do membro, na coluna de membros e no nome da mensagem.
- Configurações → Perfil: **Meu ID** (copiar chave e link `#dm=<chave>`).
- Configuração **Mensagens diretas** com três níveis: Normal / Médio / Alto (ver
  [Níveis de privacidade](#níveis-de-privacidade)).
- Na DM, o canal de voz **não aparece**: só o botão **Ligar** (`icon-[lucide--phone]`) no cabeçalho.
- Tela de chamada recebida (Atender / Recusar) com toque (`src/app/sons.js`).
- `chamada.registro` aparece no histórico como linha de sistema (ex.: "Chamada perdida", "Chamada · 4 min").

## Caixa de entrada × sala da DM

São duas salas com papéis diferentes:

| | Caixa de entrada | Sala da DM |
|---|---|---|
| Quantas | 1 por usuário | 1 por conversa |
| Segredo | Derivado da chave pública (qualquer um com o ID entra) | Aleatório, só os dois conhecem |
| Conteúdo | Só pedidos e respostas a pedidos | Igual a um grupo: log, mensagens, anexos, online, chamadas |
| Conexão | Curta: entrega e desconecta | Fica aberta enquanto o app está aberto |

Conversar dentro da caixa de entrada não economizaria conexões (A teria que entrar na de B e B na de A) e
misturaria conversas numa sala que qualquer pessoa com o ID pode abrir.

## Recusa

Ao recusar, A:

1. manda `{ t: 'dm-recusado', id }` para B, e B mostra "pedido recusado";
2. guarda a chave de B como bloqueada: pedidos novos dela são descartados na caixa de entrada.

Se B já tiver desconectado, o aviso fica numa fila local de A até os dois estarem online ao mesmo tempo. Quando B
voltar a bater na caixa de A (reenvio da fila de B), A responde com o aviso. O bloqueio pode ser desfeito em
Configurações.

## Primeira mensagem

O pedido já leva a primeira mensagem, para quem recebe saber quem é e do que se trata antes de aceitar.

- Quem pede monta e **assina** as entradas iniciais da DM: `grupo.criar` (`tipo: 'dm'`), os `canal.criar` e um
  `msg.criar` com o texto. Elas vão no campo `entradas` do `dm-pedido`.
- Quem recebe confere as assinaturas e mostra a prévia em **Pedidos**. Nada entra em `db.entradas` antes de
  aceitar.
- **Aceitar:** as entradas são gravadas como o começo do log da DM, e a mensagem aparece no histórico como a
  primeira da conversa.
- **Recusar:** as entradas são descartadas.
- Limites: só texto (sem anexos) e tamanho máximo menor que o de uma mensagem comum.

## Níveis de privacidade

Configuração **Mensagens diretas**, com três níveis:

| Nível | Quem pode pedir DM | Caixa de entrada |
|---|---|---|
| **Normal** (padrão) | Todos. O pedido aparece com aviso. | Aberta |
| **Médio** | Só conhecidos dos grupos | Aberta, com filtro |
| **Alto** | Ninguém | Fechada |

- "Conhecido" é um membro aceito de algum dos meus grupos ou alguém com quem já tenho DM.
- O filtro roda logo após a prova de identidade na caixa de entrada: quem não passa é desconectado antes de enviar
  qualquer coisa.
- Em todos os níveis, quem passa pelo filtro **ainda precisa ser aceito** (Aceitar / Recusar), e chaves
  bloqueadas são sempre descartadas.
- O nível não afeta DMs já aceitas: elas continuam funcionando.
- No nível **Alto**, a caixa de entrada nem é aberta. Você ainda pode **enviar** pedidos para outras pessoas.

## Chamadas

- Só toca se o outro estiver online com a sala da DM aberta. Sem servidor de push, não há como acordar um app
  fechado. Se o outro estiver offline, a interface avisa.
- Voz, câmera e tela usam o mesmo motor dos grupos (`src/app/voz.js`, ver [audio.md](audio.md) e
  [video.md](video.md)).

## Custo de rede

Um canal é só uma entrada no log (`canal.criar`), não uma conexão. Cada **grupo** abre uma sala (duas durante os
30 dias após revogar o convite). Com DMs:

- cada DM abre **1 sala**;
- a caixa de entrada abre **mais 1**.

O peerlink compartilha o WebSocket de cada tracker entre as salas, mas cada sala anuncia e gera ofertas WebRTC por
conta própria. A primeira versão abre **todas as DMs sempre**, como os grupos. Se isso pesar, a evolução é manter
abertas só as DMs recentes e "acordar" as outras por uma mensagem `{ t: 'acordar', dm }` na caixa de entrada.

## Riscos e limitações

- **Os dois precisam estar online ao mesmo tempo** para o pedido chegar e, depois, para as mensagens
  sincronizarem: a DM só tem dois membros, então não há um terceiro peer guardando o histórico.
- **Metadado:** quem sabe o seu ID consegue ver, pelo tracker, quando a sua caixa de entrada está online. O nível
  **Alto** elimina isso.
- O nó sempre ligado (`src/no/`) **não** serve de caixa postal. Ele é membro de grupos, não de caixas de entrada.

## Estrutura de canais: decisão

A estrutura atual de canais (todos no mesmo log do grupo, uma sala por grupo) foi mantida. O `seq` único por
autor no grupo inteiro sustenta o banimento (`ateSeq`) e as janelas de membro. Separar a sincronização por canal
quebraria isso. Ficaram anotadas como possibilidades futuras, sem previsão:

| Ideia | Custo | Observação |
|---|---|---|
| Histórico sob demanda | 8/10 | Exige `seq` por canal ou resumo em dois níveis. Só com problema medido. |
| Canal privado como subgrupo | 5/10 | Mesma ideia da DM com N membros fixos. Não entra no desenho agora: a DM é só entre duas pessoas. |
| Priorizar o canal aberto no sync | 3/10 | Entrada fora de ordem força reprocessar o log; o ganho é incerto. |

## Ordem de implementação

| Etapa | Dificuldade (0–10) |
|---|---|
| 1. Base: DM como grupo de 2 (regras em `estado.js` e `acesso.js`) | 5 |
| 2. Caixa de entrada e pedido por ID | 7 |
| 3. Aceitar / recusar | 3 |
| 4. Atalho "Mensagem direta" no membro | 1 |
| 5. Níveis de privacidade (Normal / Médio / Alto) | 2 |
| 6. Chamada com toque e registro | 4 |
| **Total** | **~6** |

## Decisões

Tomadas:

- O atalho no membro usa o mesmo fluxo da caixa de entrada.
- Na DM, só o botão **Ligar**; o canal de voz fica oculto.
- Chamadas (atendidas, perdidas, recusadas) ficam registradas no histórico.
- A DM é sempre entre exatamente duas pessoas.
- **Recusar avisa quem pediu e bloqueia** a chave dele (ver [Recusa](#recusa)).
- A caixa de entrada só recebe pedidos: a conversa acontece sempre na sala da DM.

- **Todo pedido passa por Aceitar / Recusar**, inclusive de quem está num grupo em comum.
- **Níveis de privacidade** Normal (padrão) / Médio / Alto (ver [Níveis de privacidade](#níveis-de-privacidade)).
- **O pedido leva a primeira mensagem**, assinada e mostrada como prévia (ver
  [Primeira mensagem](#primeira-mensagem)).

Nenhuma decisão em aberto no momento.
