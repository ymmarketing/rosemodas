// Regras de SEO compartilhadas entre a vitrine (navegador) e as funções da Vercel (servidor).
// JavaScript puro, sem dependências: roda no Vite, no Node e nos testes.

export const SITE = 'https://rosemenezesmodas.com.br';
export const LOJA = 'Rose Menezes Modas';
export const DESCRICAO_LOJA = 'Moda feminina em Belo Horizonte: vestidos longos, macacões, conjuntos e peças plus size, com envio para todo o Brasil. Pix ou cartão.';

export const normalizar = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const slugTexto = (s) => normalizar(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Endereço público e indexável da peça: nome legível + código (o código não muda). */
export const caminhoPeca = (p) => `/peca/${slugTexto(p.nome)}-${slugTexto(p.codigo)}`;
/** Código da peça no fim do endereço (…-rm-0001 → RM-0001). */
export function codigoDoCaminho(slug) {
  const m = /(?:^|-)([a-z]{2,3})-(\d{3,5})$/i.exec(String(slug ?? ''));
  return m ? `${m[1]}-${m[2]}`.toUpperCase() : null;
}
export const caminhoCategoria = (c) => `/categoria/${slugTexto(c.nome)}`;

/** Peça plus size: o tamanho diz "plus size" ou veste 46 ou mais. */
export function ehPlusSize(tamanhos) {
  return (tamanhos ?? []).some(t => {
    const n = normalizar(t);
    if (n.includes('plus size')) return true;
    return (n.match(/\d{2}/g) ?? []).some(x => Number(x) >= 46 && Number(x) <= 70);
  });
}

/** Tons claros que as clientes procuram para o Réveillon. */
export function ehReveillon(p) {
  // "Marrom com poá branco" não é peça branca: na cor, o poá não conta.
  const cores = normalizar((p.cores ?? []).join(' ')).replace(/(com )?poa branc[oa]s?/g, '');
  const texto = `${normalizar(p.nome)} ${cores}`;
  return /\b(branc[oa]s?|off[- ]?white|cru|laise|perolas?|dourad[oa])\b/.test(texto);
}

export const SELECOES = {
  'looks-reveillon': {
    titulo: 'Vestidos e looks brancos para o Réveillon',
    tituloPagina: 'Vestido branco para o Réveillon e looks off-white',
    descricao: 'Vestidos longos, macacões e conjuntos em branco, off-white e cru para a virada do ano. Tamanhos até o plus size, Pix ou cartão e envio para todo o Brasil.',
    texto: 'Peças em branco, off-white e cru para passar a virada com elegância: vestidos longos, macacões e conjuntos escolhidos pela Rose.',
    filtro: (p) => ehReveillon(p),
  },
  'plus-size': {
    titulo: 'Moda plus size feminina',
    tituloPagina: 'Moda plus size feminina em BH: vestidos e conjuntos',
    descricao: 'Vestidos, macacões e conjuntos plus size que vestem do 46 ao 48, escolhidos pela Rose Menezes em Belo Horizonte. Envio para todo o Brasil.',
    texto: 'Peças com modelagem que abraça o corpo, do 46 ao 48. Confira as medidas de cada peça na página dela.',
    filtro: (p) => ehPlusSize(p.tamanhos),
  },
};

const corta = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…`; };

/** Título da aba e do Google para a peça (até ~60 caracteres antes da marca). */
export function tituloPeca(p) {
  const plus = ehPlusSize(p.tamanhos) && !normalizar(p.nome).includes('plus size') ? ' Plus Size' : '';
  return `${corta(`${p.nome}${plus}`, 58)} | ${LOJA}`;
}

/** Descrição para o Google: texto da peça ou um resumo montado só com dados cadastrados. */
export function descricaoPeca(p) {
  const tam = (p.tamanhos ?? []).filter(Boolean).join(', ');
  const base = p.descricao?.trim() ? p.descricao.trim() : `${p.nome}${tam ? `, tamanho ${tam}` : ''}.`;
  return corta(`${base} ${LOJA}, Belo Horizonte. Pix ou cartão, envio para todo o Brasil.`, 158);
}

/** Preço de venda com a promoção vigente (mesma regra da vitrine e do banco). */
export function precoVenda(p, promocao, agora = Date.now()) {
  const ativa = promocao && agora >= promocao.inicio && agora < promocao.fim && !p.colecaoNova;
  if (!ativa || !(p.preco > 0)) return p.preco_promocional ?? p.preco;
  const desconto = Math.round(p.preco * (1 - promocao.percentual / 100) * 100) / 100;
  return p.preco_promocional !== null && p.preco_promocional !== undefined && p.preco_promocional < desconto ? p.preco_promocional : desconto;
}

export const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** JSON dentro de <script>: impede fechar a tag. */
export const jsonSeguro = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

/** Dados estruturados de produto (Google e Merchant Center). */
export function jsonLdPeca(p, { preco, disponivel, imagens, categoria, validoAte }) {
  return {
    '@context': 'https://schema.org', '@type': 'Product',
    name: p.nome, sku: p.codigo, mpn: p.codigo, description: descricaoPeca(p),
    image: imagens, brand: { '@type': 'Brand', name: LOJA }, category: categoria || undefined,
    color: (p.cores ?? []).filter(Boolean).join(', ') || undefined,
    size: (p.tamanhos ?? []).filter(Boolean).join(', ') || undefined,
    offers: {
      '@type': 'Offer', url: `${SITE}${caminhoPeca(p)}`, priceCurrency: 'BRL', price: Number(preco).toFixed(2),
      priceValidUntil: validoAte || undefined, itemCondition: 'https://schema.org/NewCondition',
      availability: disponivel ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      seller: { '@type': 'Organization', name: LOJA },
      shippingDetails: {
        '@type': 'OfferShippingDetails', shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'BR' },
        deliveryTime: { '@type': 'ShippingDeliveryTime',
          handlingTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 2, unitCode: 'DAY' },
          transitTime: { '@type': 'QuantitativeValue', minValue: 2, maxValue: 12, unitCode: 'DAY' } },
      },
      hasMerchantReturnPolicy: {
        '@type': 'MerchantReturnPolicy', applicableCountry: 'BR',
        returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow', merchantReturnDays: 7,
        returnMethod: 'https://schema.org/ReturnByMail', merchantReturnLink: `${SITE}/#/loja/trocas`,
      },
    },
  };
}

/** Rota interna (hash) da vitrine para um endereço indexável. null se não for um deles. */
export function rotaInternaDoCaminho(pathname, search = '') {
  const partes = String(pathname ?? '').replace(/\/+$/, '').split('/').filter(Boolean);
  if (partes[0] === 'peca' && partes[1]) { const c = codigoDoCaminho(partes[1]); return c ? `/#/loja/produto/${c}` : '/#/loja'; }
  if (partes[0] === 'categoria' && partes[1]) return `/?categoria=${encodeURIComponent(partes[1])}#/loja`;
  if (partes.length === 1 && SELECOES[partes[0]]) return `/#/loja/selecao/${partes[0]}`;
  void search;
  return null;
}
