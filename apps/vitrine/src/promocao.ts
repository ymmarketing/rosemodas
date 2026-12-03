import type { Produto } from './catalogo';

import { PROMOCAO, ehCategoriaNatal } from '../../../shared/promocao.mjs';

// A promoção vigente fica em shared/promocao.mjs (também usada pelas páginas indexáveis em api/).
export { PROMOCAO, ehCategoriaNatal };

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
