/* Versões vigentes dos documentos legais exibidos no site.
 *
 * Ao alterar a Política de Privacidade ou a Política de Cookies,
 * atualize a versão e a data abaixo e acrescente um item em
 * LEGAL_CHANGELOG (mais recente primeiro). O cadastro envia as
 * versões que a pessoa aceitou e o servidor só aceita as versões
 * vigentes daqui — assim o registro no banco prova exatamente qual
 * texto foi apresentado. Este arquivo é puro (sem dependências)
 * para poder ser importado tanto pelo servidor quanto pela página. */

export const PRIVACY_POLICY_VERSION = "1.1";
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
