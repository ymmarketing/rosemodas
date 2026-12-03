// Promoção vigente. Única fonte para a vitrine e para as páginas indexáveis (api/).
// Espelho no banco: configuracoes.promocao_vigente (checkout). Mudou aqui, mude lá.
// Especial de Natal: 20% nas peças fora da Coleção de Natal; frete grátis acima de R$ 500.
// Vale desde 03/12 e desliga sozinha ao fim de 25/12 (horário de Brasília).
// Histórico: Promoção 11/11 (40%, 06/11 a 30/11/2026).
export const PROMOCAO = Object.freeze({
  nome: 'Especial de Natal',
  chamada: 'Especial de Natal',
  tema: 'natal',
  percentual: 20,
  inicio: Date.parse('2026-12-03T00:00:00-03:00'),
  fim: Date.parse('2026-12-26T00:00:00-03:00'),
  fimTexto: '25/12',
  freteGratisAcima: 500,
});

/** Categoria da coleção nova de Natal: vendida pelo preço cheio, fora do desconto. */
export const ehCategoriaNatal = (c) =>
  String(c?.nome ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes('colecao de natal') || c?.slug === 'colecao-de-natal';
