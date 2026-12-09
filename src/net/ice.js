// Servidores ICE usados pelo WebRTC (via peerlink).
//
// STUN: descobre o IP público do aparelho (suficiente na maioria das redes domésticas).
// TURN: retransmite o tráfego quando a conexão direta é impossível (NAT simétrico, 4G, redes corporativas).
//
// Passar iceServers ao peerlink SUBSTITUI a lista padrão dele, por isso os STUN estão aqui também.
//
// Atenção: credenciais TURN numa aplicação web são sempre públicas (vão no bundle).
// As abaixo são de TESTE (metered.ca); em produção, troque por credenciais temporárias.

export const ICE_SERVERS = [
  // Servidor do grupo (server/)
  {
    urls: ['turn:relay.guarix.com.br:8443'],
    username: 'grupo',
    credential: 'grupo',
  },

  // Google (STUN público)
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },

  // metered.ca (teste)
  { urls: 'stun:stun.relay.metered.ca:80' },
  {
    urls: [
      'turn:standard.relay.metered.ca:80',
      'turn:standard.relay.metered.ca:80?transport=tcp',
      'turn:standard.relay.metered.ca:443',
      'turns:standard.relay.metered.ca:443?transport=tcp',
    ],
    username: '52b28bc12dccae2cb3574a93',
    credential: '0KHzGMSQlDdMkruH',
  },
];

export const RTC_CONFIG = { iceServers: ICE_SERVERS };
