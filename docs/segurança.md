# Segurança

O faladai não tem contas nem servidor central. A confiança vem de criptografia no próprio aparelho e de
regras aplicadas por todos os peers sobre o log do grupo.

## Identidade

- Par de chaves **Ed25519** gerado no aparelho; a chave pública **é** o usuário — `src/core/identidade.js`.
- Toda entrada do log é assinada pelo autor e validada por quem a recebe (`validarEntrada` em
  `src/core/entrada.js`).

## Convite e entrada no grupo

- Convite = `<id do grupo>.<segredo>`. O id é o hash da entrada de criação; o segredo autentica a sala no peerlink.
- **Prova de identidade na conexão**: cada peer assina um desafio junto com as fingerprints DTLS daquela conexão,
  então cada lado sabe qual membro está do outro lado e ninguém reaproveita a prova de outro — `src/net/sala.js`.
- **Aprovação de membros** (padrão): quem entra publica `membro.pedir` e fica pendente, recebendo só o mínimo,
  até um admin publicar `membro.aceitar` — `src/core/acesso.js`.

## Cargos e moderação

- O **dono** nomeia admins (`membro.cargo`); admins aceitam, banem, fixam mensagens e moderam a voz.
- **Banir** derruba a conexão e descarta tudo o que o banido publicar depois (inclusive com data falsa).
- **Revogar convite** gera um segredo novo, entregue só a membros aceitos. O antigo fica aberto 30 dias apenas
  para membros (`soMembros`).

## Dados no aparelho

- **Senha do aparelho** (opcional): a chave privada fica cifrada (PBKDF2 + AES-GCM) — `src/core/cofre.js`.
  As conversas guardadas **não** são cifradas.
- Backups completos são cifrados com senha.
- Anexos são conferidos pelo SHA-256 antes de salvar.
- Formatação de mensagens vira uma árvore de nós desenhada pelo Vue, nunca HTML (sem injeção) —
  `src/ui/formatacao.js`.

## Rede

- O tráfego WebRTC é cifrado (DTLS/SRTP).
- **Esconder meu IP**: força uso só de TURN (`iceTransportPolicy: 'relay'`) — `src/net/rede.js`.
- Credenciais TURN num app web são públicas: trate-as como "do grupo", não como segredo forte.

## Limitações

- Quem foi banido mantém o que já baixou e, até alguém revogar o convite, ainda vê no tracker os IPs da sala.
- Silenciar/tirar da voz dependem de apps honestos para não transmitir (os outros, porém, ignoram o áudio).
- A mesma identidade em dois aparelhos ao mesmo tempo pode repetir `seq`.
