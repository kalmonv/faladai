# YouTube Player no FalaDaí

## Proposta técnica — playlists do grupo e sintonias no canal de voz

**Status:** proposta revisada, com as decisões de produto tomadas. Pronta
para implementar.
**Escopo:** playlists de vídeos do YouTube guardadas no grupo e escuta
conjunta ("sintonia") dentro de um canal de voz, com sincronização
aproximada.
**Premissas do FalaDaí (não negociáveis):** P2P puro via peerlink, sem
servidor próprio, sem contas. O YouTube faz a reprodução; o FalaDaí só
guarda as playlists e troca comandos entre os peers.

---

## 1. Resumo

| Parte | Onde vive | O quê |
|---|---|---|
| **Playlists do grupo** | Log do grupo (permanente, assinado) | Criar playlist, adicionar e remover vídeos |
| **Sintonia** | Mensagens efêmeras da `Sala` | Quem ouve junto, a faixa atual, pular, voltar, escolher faixa, trocar de playlist |
| **Pausa, volume e seek** | Só no aparelho | Cada um controla os seus |

- Todos no grupo veem as playlists do grupo.
- No canal de voz, cada pessoa pode **iniciar a própria sintonia** (escolhe
  uma playlist e toca) ou clicar em alguém e escolher **"Escutar também"**,
  entrando na sintonia dessa pessoa.
- Uma sintonia é identificada por um `id` aleatório. Quem entra adota o
  `id` de quem está ouvindo.
- **Pular, voltar, escolher faixa e trocar de playlist** valem para
  todos da mesma sintonia. Nenhum desses comandos vai para o log.
- **Não existe DJ:** todos da sintonia têm os mesmos poderes, com limite
  de frequência por peer.
- No MVP, os vídeos entram por **link colado**, sem YouTube Data API
  (seção 4).

---

## 2. Regras do YouTube (obrigatórias)

1. Usar só o player oficial incorporado (IFrame Player API). Não extrair
   áudio nem montar player próprio com URLs de mídia.
2. O player fica sempre visível e funcional. Não existe modo "só áudio",
   player oculto ou minimizado a 1 px.
3. Não cobrir nem remover controles, anúncios, marca ou elementos do
   player.
4. Não baixar, fazer cache nem disponibilizar offline o conteúdo
   audiovisual. Isso inclui o service worker do PWA (seção 11).
5. Não prometer reprodução em segundo plano.
6. Não cobrar pelo acesso ao conteúdo do YouTube.
7. Respeitar as restrições de incorporação, região, idade e
   disponibilidade.
8. O autoplay pode ser bloqueado. Às vezes o participante precisa clicar.
9. Anúncios e buffering são diferentes para cada pessoa, então a
   sincronização perfeita é impossível.
10. Revisar as políticas vigentes antes de publicar.

O recurso deve ser apresentado como **"assistir vídeos do YouTube juntos"**,
nunca como streaming de áudio do FalaDaí.

Referências:
- IFrame Player API: https://developers.google.com/youtube/iframe_api_reference
- Data API: https://developers.google.com/youtube/v3
- Políticas para desenvolvedores: https://developers.google.com/youtube/terms/developer-policies
- Termos: https://www.youtube.com/t/terms

---

## 3. Arquitetura

```text
             LOG DO GRUPO (permanente)
   playlist.criar / playlist.add / playlist.remover / playlist.apagar
                         │ sincroniza com todos
        ┌────────────────┼────────────────┐
        ▼                ▼                ▼
     Peer A           Peer B           Peer C
  sintonia #7f3a   sintonia #7f3a   sintonia #c219
  (Playlist Rock)  (Playlist Rock)  (Playlist Lo-fi)
        │                ▲
        └─ sintonia-ir ──┘   (efêmero: só para quem está em #7f3a)

  cada peer baixa o vídeo direto do YouTube, no player oficial visível
```

### 3.1 O que vai para o log e o que não vai

**No log:** só a curadoria das playlists. Cresce quando alguém mexe numa
playlist, não a cada música tocada. Ganha de graça sincronização,
persistência, moderação (admins, banimento, janelas de membro) e
compatibilidade com versões antigas: o reducer ignora tipos desconhecidos
(`if (!regra) return;` em [estado.js](../src/core/estado.js)).

**Fora do log:** tudo o que é reprodução. Valor passageiro, alta
frequência e nenhuma utilidade para quem entrar depois.

### 3.2 Autenticidade das mensagens efêmeras

A `Sala` já prova a identidade de cada conexão com Ed25519 amarrado às
fingerprints DTLS (`desafio`/`prova`). Como a malha é completa e não há
repasse, **o autor de uma mensagem efêmera é o peer autenticado que a
enviou**. Não é preciso assinar cada mensagem. Se no futuro houver
repasse entre peers, as mensagens de sintonia vão precisar de assinatura
própria.

### 3.3 Arquivos (seguindo o padrão do repositório)

| Arquivo | Responsabilidade |
|---|---|
| `src/core/estado.js` | Regras `playlist.*` do reducer (seção 5) |
| `src/core/youtube.js` | Extrair e validar `videoId` de URLs, sem parâmetros de rastreio |
| `src/core/sintonia.js` | Lógica pura e testável: ordem da playlist, próximo/anterior, aceitar ou recusar transições, limite de frequência |
| `src/net/sala.js` | Campo `sintonia` em `ola`/`voz`; mensagens `sintonia-pedir` e `sintonia-ir` (seção 6) |
| `src/ui/principal/PlayerYouTube.vue` | Carregar a IFrame API, montar o player, expor estado e eventos |
| `src/ui/principal/PainelMusica.vue` | Playlists do grupo, faixa atual, controles da sintonia, dentro do Palco |
| Menu do usuário no canal de voz | Ação "Escutar também" |
| `test/sintonia.test.js`, `test/playlist.test.js` | Ver seção 13 |

Todos os nomes em português, como no resto do código. Ícones via
`icon-[lucide--*]`.

---

## 4. Como o vídeo entra: link primeiro, busca opcional

### 4.1 Por que não usar a Data API no MVP

Num app sem servidor, uma chave da Data API embutida no bundle é **uma
chave para todos os usuários do mundo**. Ela fica visível e pode ser
copiada. Com a quota padrão (10.000 unidades/dia por projeto) e
`search.list` custando 100 unidades, sobram **cerca de 100 buscas por dia
para o app inteiro**. Restringir por domínio ajuda pouco: o header
`Referer` é falsificável fora do navegador. (Conferir os valores atuais
no Console do Google Cloud; a conclusão vale para qualquer ordem de
grandeza parecida.)

### 4.2 MVP: colar link

- O usuário cola uma URL (`youtube.com/watch?v=`, `youtu.be/`,
  `youtube.com/shorts/`, `music.youtube.com/watch?v=`) ou o próprio ID.
- `youtube.js` extrai o `videoId` e valida contra `/^[A-Za-z0-9_-]{11}$/`.
- **Só o `videoId` vai para o log, nunca o link.** Links compartilhados
  trazem `?si=…`, um parâmetro de rastreio que identifica quem
  compartilhou, e ele ficaria no log para sempre.
- Título: opcional, digitado por quem adiciona. Se ficar vazio, a
  interface mostra o título vindo do player depois de carregar, ou "vídeo
  do YouTube". (`getVideoData()` existe, mas não está documentado; usar
  só como melhoria, nunca como requisito.)

### 4.3 Depois: busca com a chave do usuário

- Em Configurações, campo opcional "Chave da YouTube Data API", guardado
  só no aparelho (nunca no log, nunca enviado a peers, nunca em backup
  compartilhado).
- Sem chave, a busca não aparece. Com chave: `search.list` com
  `type=video`, `videoEmbeddable=true`, `maxResults=10`, disparada só ao
  enviar.
- **Política de armazenamento:** as políticas do YouTube limitam guardar
  por muito tempo os metadados obtidos pela Data API, e o log é eterno.
  Ao adicionar a partir da busca, gravar no log só o `videoId` e,
  opcionalmente, um título que o usuário confirma/edita. Revisar a
  política vigente antes de implementar.

---

## 5. Playlists no log

### 5.1 Entradas

```js
{ tipo: 'playlist.criar',   dados: { id, nome } }
{ tipo: 'playlist.renomear', dados: { id, nome } }
{ tipo: 'playlist.apagar',  dados: { id } }
{ tipo: 'playlist.add',     dados: { playlist, videoId, titulo? } }
{ tipo: 'playlist.remover', dados: { item } }   // item = id da entrada 'playlist.add'
```

- As playlists são **do grupo** (não de um canal) e são referenciadas por
  **id**, não pelo nome. Nome pode ser renomeado ou repetido.
- **O id de um item é o id da entrada `playlist.add`.** Ele é único,
  assinado e já existe.
- **A ordem da playlist é a ordem das entradas `playlist.add` pelo HLC.**
  É determinística e igual em todos os peers. Reordenar fica fora do MVP.

### 5.2 Regras do reducer

| Entrada | Quem pode | Validação |
|---|---|---|
| `playlist.criar` | qualquer membro | `id` novo, nome válido, até `MAX_PLAYLISTS` (ex.: 50) |
| `playlist.renomear` | quem criou ou admin | playlist existe e não foi apagada |
| `playlist.apagar` | quem criou ou admin | playlist existe |
| `playlist.add` | qualquer membro | playlist existe, `videoId` válido, título até 200 caracteres, até `MAX_ITENS_PLAYLIST` (ex.: 500) |
| `playlist.remover` | quem adicionou, quem criou a playlist ou admin | item existe |

Estado derivado: `s.playlists: Map<id, { id, nome, autor, apagada, itens: [{ id, videoId, titulo, autor, hlc }] }>`.
Isso segue o padrão de `som.add`/`som.remover`.

Abuso (adicionar em massa): a interface limita a frequência local. A
moderação existente (apagar, banir) resolve o resto. Não é preciso
limite de frequência no reducer.

---

## 6. Sintonia (efêmera)

### 6.1 Presença

A sintonia é anunciada junto com a presença de voz, nas mensagens `ola` e
`voz` que já existem:

```js
{ t: 'voz', canal, camera, ..., sintonia: { id, playlist } | null }
```

- `id`: 128 bits aleatórios (`aleatorio()` de
  [bytes.js](../src/core/bytes.js)), codificados como texto.
- Sair do canal de voz significa sair da sintonia (`sintonia: null`).
- Versões antigas ignoram o campo: `estadoVoz` só lê os campos conhecidos.
  Versões novas tratam a ausência como `null`.
- A faixa atual **não** vai na presença, porque muda a cada música e
  avança sozinha (6.4). A presença só muda ao entrar ou sair de uma
  sintonia ou ao trocar de playlist.

Com isso, a interface sabe quem está em qual sintonia ("ouvindo: Playlist
Rock"), em quem mostrar "Escutar também" e para quem mandar cada comando.

### 6.2 Mensagens

| Mensagem | Para quem | Conteúdo |
|---|---|---|
| `{ t: 'sintonia-pedir' }` com `awaitReply` | um peer do mesmo canal de voz | Resposta: `{ id, playlist, item, videoId, pos, pausado }` |
| `{ t: 'sintonia-ir', id, hlc, de, para }` | peers cuja presença tem `sintonia.id === id` | Transição (6.3) |

- `de`: `{ playlist, item }`, onde o remetente estava.
- `para`: `{ playlist, item, videoId }` ou `null` (parar).
- `hlc`: carimbo do [relogio.js](../src/core/relogio.js), usado só para
  desempate (6.3).

Uma única mensagem cobre **pular, voltar, escolher faixa, trocar de
playlist e parar**. Muda apenas o `para`.

**Validação no recebimento:**
- o remetente está autenticado (`auth.completo`) e a presença dele tem o
  mesmo `sintonia.id`;
- `videoId` no formato certo;
- a playlist existe no estado local. Se não existir, o log ainda não
  sincronizou: tocar pelo `videoId` mesmo assim e resolver a ordem quando
  a entrada chegar;
- **limite de frequência por peer:** ex.: no máximo 1 `sintonia-ir` a cada
  2 s e 10 por minuto. O excesso é ignorado em silêncio, e a interface do
  remetente aplica o mesmo limite para não mandar o que será descartado.

### 6.3 Aceitar uma transição

Cada peer guarda a faixa atual e a **última transição aplicada**
(`{ de, hlc, em }`). Um `sintonia-ir` é aceito se:

1. **`de` é a faixa atual**: caso normal; ou
2. **`de` é a faixa que viria logo depois da atual**: o remetente já
   chegou ao fim natural e este peer ainda não, por causa de anúncio ou
   buffering. Sem esta regra, quem está atrasado ignoraria o pulo; ou
3. **`de` é igual ao `de` da última transição aplicada, o `hlc` é maior e
   ela foi aplicada há menos de ~5 s**: dois comandos simultâneos a partir
   da mesma faixa. Vence o maior HLC em todos os peers, então todos
   convergem para o mesmo destino.

Fora desses casos, a mensagem é ignorada: é velha ou de outra realidade.
Quem divergir usa "ressincronizar" (6.5).

Ao aceitar, a nova faixa começa **do zero no instante da chegada**. Não
há comparação de relógios entre aparelhos, e a diferença entre ouvintes
fica na latência da rede (~100 ms).

### 6.4 Próximo, anterior e fim natural

`sintonia.js` calcula a ordem a partir do estado do log:

- **próximo:** o primeiro item **não removido** da playlist com HLC maior
  que o do item atual;
- **anterior:** o último item não removido com HLC menor;
- **fim da playlist:** se não há próximo, **para**.

**Fim natural da faixa:** quando o player chega a `ENDED`, cada peer
avança **localmente** para o próximo, **sem enviar mensagem**. Como o
cálculo é determinístico, todos chegam ao mesmo item. Enviar "pular" no
fim natural cortaria o finalzinho de quem está atrasado por anúncio.

**Item removido do log enquanto toca:** a faixa atual termina
normalmente. O próximo é calculado entre os itens restantes, e o HLC do
item removido continua servindo de referência de posição na ordem.

**Playlist apagada enquanto toca:** a faixa atual termina e a sintonia
para.

**Vídeo com erro no player** (códigos `2`, `5`, `100`, `101`, `150`):
o peer avança localmente para o próximo, sem mensagem, como no fim
natural. Assim cada um pula só o que falhou para si (restrição de região,
por exemplo).

### 6.5 Ciclo de vida

**Iniciar uma sintonia.** No canal de voz, o usuário escolhe uma playlist
e uma faixa. O app gera um `id` novo, anuncia `sintonia` na presença e
toca.

**"Escutar também".** Clicar num usuário do mesmo canal de voz que está
numa sintonia:
1. envia `sintonia-pedir` a ele, com `awaitReply`, medindo o tempo de ida
   e volta (RTT);
2. adota o `id` e a playlist da resposta e anuncia na presença;
3. carrega `videoId` em `pos + RTT/2`;
4. se a resposta vier com `pausado: true`, repete o pedido com outro
   membro da mesma sintonia (a presença diz quem). Se não houver outro,
   começa da posição recebida.

**Ressincronizar.** O botão repete o pedido com alguém da sintonia. Ele é
necessário porque a diferença se acumula com pausas locais, anúncios e
buffering, e o modelo não se corrige sozinho.

**Pular / voltar / escolher faixa.** Envia `sintonia-ir` com `para` = item
escolhido e aplica localmente na hora.

**Trocar de playlist.** O usuário escolhe entre:
- **"Trocar para todos"** (padrão): `sintonia-ir` com `para.playlist`
  diferente. Todos mudam e atualizam a presença com a nova playlist;
- **"Ouvir sozinho"**: gera uma nova sintonia (`id` novo) só para si e
  deixa a anterior seguir com os outros.

Quem recebe uma troca vê um aviso: "Fulano trocou para Playlist X" e a
opção "Ficar na anterior", que cria uma sintonia nova dele com a playlist
antiga, a partir da faixa atual.

**Fim da playlist.** Todos param e a sintonia continua existindo, parada.
Qualquer um nela pode escolher uma faixa e recomeçar.

**Sair.** Sair do canal de voz ou clicar em "parar de ouvir" anuncia
`sintonia: null`. Quando o último ouvinte sai, a sintonia deixa de
existir. Nada fica gravado.

### 6.6 Pausa, volume e seek: locais

- **Pausa:** só para quem pausou. Ao despausar, o usuário escolhe entre
  continuar de onde parou ou "acompanhar" (ressincronizar).
- **Seek** (inclusive pelos controles do próprio YouTube, que não podem
  ser removidos): local. A interface mostra "fora do ritmo da sintonia ·
  ressincronizar".
- **Volume:** local, por `player.setVolume()`, guardado no aparelho.
- Os comandos de sintonia continuam valendo para quem pausou: se alguém
  pular, a faixa muda para ele também, já pausada.

---

## 7. Player

- Carregar `https://www.youtube.com/iframe_api` uma vez, **sob demanda**:
  só quando o usuário inicia ou entra numa sintonia. Antes disso, nenhuma
  requisição ao Google.
- Host `youtube-nocookie.com` (privacidade aprimorada), que combina com
  "sem conta".
- `playerVars`: `playsinline: 1`, `origin: location.origin`, `rel: 0`,
  controles do YouTube mantidos.
- O player fica visível no Palco, com tamanho responsivo. No celular pode
  diminuir, mas não sumir.
- Os botões do FalaDaí (anterior, próximo, playlist, sair da sintonia)
  ficam **fora** do iframe.
- Distinguir o **estado da sintonia** (faixa atual) do **estado local**
  (`BUFFERING`, anúncio, pausado, bloqueado por autoplay, erro).
- Para mudar de faixa, usar `loadVideoById(videoId, inicio)`. Para entrar
  numa sintonia com o autoplay bloqueado, usar `cueVideoById` e mostrar o
  botão "tocar".
- Autoplay: o clique em "Escutar também" ou em "tocar" já é interação do
  usuário, o que costuma liberar a reprodução.

---

## 8. Sincronização: resumo

| Situação | Como sincroniza |
|---|---|
| Entrar ("Escutar também") | Posição de quem responde + RTT/2 |
| Pular, voltar, escolher, trocar | A faixa nova começa do zero na chegada da mensagem |
| Fim natural | Cada um avança sozinho; a ordem determinística garante o mesmo item |
| Diferença acumulada (anúncio, pausa, seek) | Botão "ressincronizar" |

Não há ping contínuo, relógio de referência nem correção automática por
seek. Sem DJ, não há referência única para corrigir automaticamente. A
interface deixa claro que **a sincronia é aproximada**.

Possível melhoria, depois do MVP: ao receber um `sintonia-pedir`, o
respondente também pode informar a diferença dele em relação a quem
pediu, e a interface sugere ressincronizar quando passar de ~3 s.

---

## 9. Convivência com a voz (requisito do MVP)

- **Eco:** sem fone, o microfone capta a música das caixas de som e a
  retransmite para todos, com atraso, por cima da música de cada um. O
  supressor de ruído não foi feito para remover música. Mitigações:
  - aviso ao iniciar ou entrar numa sintonia: "use fone de ouvido";
  - o `echoCancellation` do `getUserMedia` ajuda parcialmente, já que o
    áudio do iframe sai pelo mesmo dispositivo. Testar em Chrome,
    Firefox e Safari;
  - (depois) opção de mutar o microfone automaticamente enquanto a música
    toca.
- **Volume da música separado** do volume da voz (6.6).
- **Abaixar a música quando alguém fala (ducking):** opcional e posterior,
  usando o detector de fala existente para reduzir o `setVolume`.
- **Ensurdecido (`surdo`):** a música também fica muda (volume 0), mas a
  sintonia continua.

---

## 10. Interface

**Painel de música no Palco:**
1. **Player** visível.
2. **Sintonia atual:** playlist, faixa, quem está ouvindo junto, botões
   anterior/próximo/parar de ouvir, indicador "fora do ritmo ·
   ressincronizar".
3. **Playlists do grupo:** lista; abrir uma mostra os itens (quem
   adicionou, remover se permitido), campo "colar link do YouTube" e
   título opcional; ações criar/renomear/apagar playlist.

**No canal de voz:**
- ao lado do nome de quem está numa sintonia: ícone de música e o nome da
  playlist;
- no menu do usuário: **"Escutar também"**.

**Estados a cobrir:** carregando o player, vídeo indisponível ou não
incorporável (pulado automaticamente), aguardando clique (autoplay),
buffering, pausado, fora do ritmo, fim da playlist, "Fulano trocou de
playlist" (com "ficar na anterior"), limite de frequência atingido.

---

## 11. Infraestrutura e segurança

- **Service worker do PWA:** o `runtimeCaching` do
  [vite.config.js](../vite.config.js) hoje só cobre os filtros de ruído.
  Garantir que nenhuma regra capture `youtube.com`,
  `youtube-nocookie.com`, `ytimg.com` ou `googlevideo.com`.
- **CSP:** hoje não existe. Se ela for adicionada, liberar `frame-src`
  para `https://www.youtube-nocookie.com` e `https://www.youtube.com`, e
  `script-src` para `https://www.youtube.com`.
- **Privacidade:** a IFrame API só carrega quando o usuário entra numa
  sintonia. A sintonia é anunciada só para o grupo, como a presença de
  voz. Links são reduzidos ao `videoId`, sem parâmetro `si`.
- Chave da API (se houver) só no armazenamento local.
- Títulos sempre como texto (`{{ }}` no Vue, nunca `v-html`).
- Nenhum conteúdo do YouTube em IndexedDB nem no cache do PWA. No log, só
  `videoId` e título digitado.

---

## 12. Plano incremental

**Fase 1 — Player local.**
`youtube.js` (extração de ID e testes), `PlayerYouTube.vue`, colar link e
tocar, erros 2/5/100/101/150, autoplay.
*Conclusão:* colo um link e o vídeo toca no player oficial.

**Fase 2 — Playlists no log.**
Regras `playlist.*` em `estado.js` com testes, painel de playlists.
*Conclusão:* criar uma playlist e adicionar vídeos aparece para todos do
grupo, inclusive para quem entra depois; tocar a playlist sozinho
funciona, avançando no fim natural e parando no fim da lista.

**Fase 3 — Sintonia.**
`sintonia.js` com testes, campo `sintonia` na presença, `sintonia-pedir`
e `sintonia-ir`, "Escutar também", pular/voltar/escolher/trocar com
limite de frequência, ressincronizar.
*Conclusão:* dois aparelhos em redes diferentes ouvem a mesma faixa com
diferença menor que ~1 s ao entrar e após pulos; pulos simultâneos
convergem para a mesma faixa.

**Fase 4 — Voz e acabamento.**
Aviso de fone, `surdo` silenciando a música, volume separado, aviso de
troca de playlist com "ficar na anterior", testes em mobile. Busca com
a chave do usuário, se for desejada.

---

## 13. Testes

**Automatizados (`vitest`):**

`youtube.js`
- extração de ID de todos os formatos de URL, descartando `si` e outros
  parâmetros;
- rejeição de entradas inválidas.

`estado.js` (playlists)
- criar, renomear e apagar com as permissões certas; quem não pode é
  ignorado;
- add/remover: limites, `videoId` inválido, remover por autor, criador
  ou admin;
- ordem dos itens pelo HLC, igual independentemente da ordem de
  chegada das entradas.

`sintonia.js`
- próximo/anterior pulando itens removidos; fim da playlist significa
  parar;
- item atual removido: próximo calculado pela posição do HLC;
- regras de aceitação 6.3: `de` atual, `de` = próximo (peer atrasado),
  simultâneos com o maior HLC vencendo, mensagem velha ignorada;
- limite de frequência por peer.

**Manuais:**
- dois peers na mesma rede e em redes diferentes;
- "Escutar também" no meio de uma faixa, com o outro pausado;
- dois usuários pulam ao mesmo tempo;
- um peer com anúncio, o outro pula logo após o fim natural;
- trocar de playlist "para todos", "ouvir sozinho" e "ficar na anterior";
- remover a faixa que está tocando; apagar a playlist que está tocando;
- vídeo não incorporável ou restrito por região num só dos peers;
- autoplay bloqueado;
- sem fone (verificar eco) e com fone;
- Chrome, Firefox, Safari iOS e Chrome Android.

---

## 14. Decisões

| # | Decisão | Definido |
|---|---|---|
| 1 | Onde ficam as playlists | No log do grupo, visíveis em todos os canais |
| 2 | Onde se ouve | No canal de voz, por sintonia |
| 3 | Como entrar | Iniciar a própria sintonia ou "Escutar também" em alguém |
| 4 | Quem controla | Todos da sintonia, com limite de frequência por peer |
| 5 | Pausa, volume e seek | Locais |
| 6 | Voltar / escolher faixa | Sim, propagam para a sintonia |
| 7 | Trocar de playlist | Leva todos junto; quem troca pode optar por "ouvir sozinho", e quem recebe pode "ficar na anterior" |
| 8 | Fim da playlist | Para |
| 9 | Item removido enquanto toca | Termina a faixa atual; o próximo é calculado entre os restantes |
| 10 | Como o vídeo entra | Link colado (só `videoId` no log); busca só com a chave do usuário |
| 11 | Reordenar playlist | Fora do MVP |
| 12 | Mutar o mic durante a música | Opção futura; no MVP, só o aviso de fone |

---

## 15. Critérios de aceite do MVP

- [ ] Colar um link do YouTube adiciona o vídeo a uma playlist do grupo
      (só o `videoId` no log).
- [ ] As playlists aparecem para todos, inclusive para quem entra depois.
- [ ] Remover e apagar respeitam as permissões (autor, criador, admin).
- [ ] No canal de voz, dá para iniciar uma sintonia ou "Escutar também"
      em alguém.
- [ ] Pular, voltar, escolher faixa e trocar de playlist valem para todos
      da sintonia e para mais ninguém.
- [ ] Pulos simultâneos convergem para a mesma faixa em todos.
- [ ] Fim natural avança localmente sem mensagem; o fim da playlist para.
- [ ] O limite de frequência por peer é aplicado no recebimento.
- [ ] Pausa, volume e seek são locais; "ressincronizar" funciona.
- [ ] O player oficial fica sempre visível; vídeos com erro são pulados.
- [ ] Aviso de fone ao entrar numa sintonia.
- [ ] Nenhuma requisição ao Google antes de entrar numa sintonia; nada do
      YouTube no IndexedDB ou no cache do PWA.

---

## 16. Histórico desta proposta

**v1 (original).** "Music Room" com Data API e chave única do app, DJ
com eleição, eventos `play`/`pause`/`seek` com `revision`.

**v2.** Tudo efêmero, sessão com DJ e admins, ping para medir a diferença
de relógio, correção automática por seek. Corrigiu a quota (link colado),
a estrutura de arquivos, o eco e a privacidade.

**v3 (este documento).**

| v2 | v3 | Motivo |
|---|---|---|
| Fila efêmera da sessão | Playlists do grupo no log | Persistência e moderação de graça, e o log só cresce com curadoria |
| DJ + admins controlam | Todos da sintonia controlam, com limite de frequência | Mais simples, sem "DJ caiu"; quem não gostar sai da sintonia |
| Uma sessão por canal | Várias sintonias por canal, identificadas por `id` | Cada um ouve o que quiser; "Escutar também" é opcional |
| Estado completo enviado pelo DJ | Transições `de → para` + ordem determinística | Sem referência central; pulos duplicados e simultâneos resolvidos |
| Ping/offset de relógio | Posição na resposta do pedido (RTT/2) e faixa nova começando na chegada | Nenhuma comparação de relógio entre aparelhos |
| Correção automática por seek | "Ressincronizar" manual | Sem DJ não há referência única; a pausa local tornaria a correção automática invasiva |
| Fila por índice | Item = id da entrada `playlist.add`, ordem por HLC | O índice quebra quando a playlist muda ou quando os logs estão em pontos diferentes |
