/* Versões vigentes dos documentos legais exibidos no site.
 *
 * Ao alterar a Política de Privacidade ou a Política de Cookies,
 * atualize a versão e a data abaixo e acrescente um item em
 * LEGAL_CHANGELOG (mais recente primeiro). O cadastro envia as
 * versões que a pessoa aceitou e o servidor só aceita as versões
 * vigentes daqui — assim o registro no banco prova exatamente qual
 * texto foi apresentado. Este arquivo é puro (sem dependências)
 * para poder ser importado tanto pelo servidor quanto pela página. */

export const PRIVACY_POLICY_VERSION = "1.3";
export const COOKIES_POLICY_VERSION = "1.1";
export const LEGAL_EFFECTIVE_DATE = "21 de dezembro de 2026";

export type LegalChange = {
  date: string;
  privacyVersion: string;
  cookiesVersion: string;
  summary: string[];
};

/* Resumo público das alterações ("O que mudou"), mais recente
   primeiro. Cada revisão diária que mudar o tratamento de dados
   deve ganhar uma entrada aqui, mesmo que pequena. */
export const LEGAL_CHANGELOG: LegalChange[] = [
  {
    date: LEGAL_EFFECTIVE_DATE,
    privacyVersion: PRIVACY_POLICY_VERSION,
    cookiesVersion: COOKIES_POLICY_VERSION,
    summary: [
      "O backup criptografado no OneDrive do administrador passou a ser completo: além das finanças dele, o arquivo (que só abre com a senha de backup) guarda todas as contas e o conteúdo do site — dados financeiros de todas as contas, tickets, avisos, banners, imagens, planos/licenças e registros de segurança, incluindo hash de senha e segredo de 2FA ativo, para uma restauração recuperar o site inteiro. Sessões ativas, desafios temporários, tentativas de login e o token do OneDrive continuam fora do arquivo, e esse token agora fica criptografado também no banco de dados.",
      "A Política de Cookies não mudou (segue na versão 1.1): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: LEGAL_EFFECTIVE_DATE,
    privacyVersion: "1.2",
    cookiesVersion: "1.1",
    summary: [
      "Nova verificação manual de atualização do aplicativo Android (Mais ações → Conta → Verificar atualização do app): ao tocar nela, seu aparelho consulta a versão mais recente publicada no GitHub, sem enviar dado nenhum da sua conta; o GitHub pode registrar dados técnicos dessa requisição (como endereço IP e navegador), e o mesmo vale se você baixar o APK por lá, conforme a política do GitHub.",
      "A Política de Cookies não mudou (segue na versão 1.1): nenhum cookie ou armazenamento novo no seu aparelho.",
    ],
  },
  {
    date: LEGAL_EFFECTIVE_DATE,
    privacyVersion: "1.1",
    cookiesVersion: "1.1",
    summary: [
      "O site mudou de nome e de identidade visual: Painel Financeiro agora é Meryw (logo nova no site e no aplicativo).",
      "Nenhum dado novo passou a ser coletado e nenhum cookie novo foi criado com a mudança de nome; os textos foram apenas atualizados para o novo nome.",
    ],
  },
  {
    date: LEGAL_EFFECTIVE_DATE,
    privacyVersion: "1.0",
    cookiesVersion: "1.0",
    summary: [
      "Publicação inicial da Política de Privacidade e da Política de Cookies.",
      "O cadastro passou a pedir aceite explícito dos dois documentos, com data e versões registradas na conta.",
      "Os links para os dois documentos ficaram visíveis no rodapé do site, com ou sem login.",
    ],
  },
];
