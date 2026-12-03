import type { Produto } from './catalogo';

// Especial de Natal: 20% de desconto em todas as peças da vitrine e frete grátis acima de R$ 500.
// Vale desde 03/12 e desliga sozinha ao fim de 25/12 (horário de Brasília).
// Histórico: Promoção 11/11 (40%, 06/11 a 30/11/2026).
export const PROMOCAO = {
  nome: 'Especial de Natal',
  chamada: 'Especial de Natal',
  tema: 'natal',
  percentual: 20,
  inicio: Date.parse('2026-12-03T00:00:00-03:00'),
  fim: Date.parse('2026-12-26T00:00:00-03:00'),
  fimTexto: '25/12',
  freteGratisAcima: 500,
} as const;

export const textoFreteGratis = () => `Frete grátis acima de R$ ${PROMOCAO.freteGratisAcima}`;

// Só a prévia de um branch (rosemodas-git-<branch>-…vercel.app, exceto main) mostra a
// promoção antes da data, para conferência. Domínio oficial, *-psi.vercel.app, main e
// links de deploy de produção seguem só a data.
export function ehPrevia(host?: string) {
  if (host === undefined) { try { host = window.location.hostname ?? ''; } catch { host = ''; } }
  return host.endsWith('.vercel.app') && host.startsWith('rosemodas-git-') && !host.startsWith('rosemodas-git-main-');
}

export function promocaoAtiva(agora = Date.now(), host?: string) {
  return (agora >= PROMOCAO.inicio && agora < PROMOCAO.fim) || ehPrevia(host);
}

const centavos = (v: number) => Math.round(v * 100) / 100;

/** Categoria da coleção nova de Natal: vendida pelo preço cheio, fora do desconto. */
export const ehCategoriaNatal = (c: { nome: string; slug?: string }) =>
  c.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes('colecao de natal') || c.slug === 'colecao-de-natal';
export const idsCategoriaNatal = (categorias: { id: string; nome: string; slug?: string }[]) => new Set(categorias.filter(ehCategoriaNatal).map(c => c.id));

/** Aplica o desconto sobre o preço cheio; se a peça já tiver oferta menor, mantém a menor. Peças da coleção nova ficam de fora. */
export function aplicarPromocao<T extends Pick<Produto, 'preco' | 'preco_promocional'> & { categoria_id?: string }>(produtos: T[], ativa: boolean, semDesconto: Set<string> = new Set()): T[] {
  if (!ativa) return produtos;
  return produtos.map(p => {
    if (!(p.preco > 0) || (p.categoria_id && semDesconto.has(p.categoria_id))) return p;
    const comDesconto = centavos(p.preco * (1 - PROMOCAO.percentual / 100));
    const oferta = p.preco_promocional !== null && p.preco_promocional < comDesconto ? p.preco_promocional : comDesconto;
    return { ...p, preco_promocional: oferta };
  });
}

// Peças mais vistas no site desde 09/10 (Vercel Web Analytics, páginas de peça).
// O carrossel usa esta ordem; peças que saírem da vitrine são puladas.
export const MAIS_VISTAS = ['peca-rm-0001', 'peca-rm-0036', 'peca-rm-0038', 'peca-rm-0002', 'peca-rm-0018', 'peca-rm-0026'];
