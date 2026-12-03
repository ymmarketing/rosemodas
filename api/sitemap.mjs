// /sitemap.xml: início, seleções, categorias com peças e todas as peças publicadas (com fotos).
import { carregarCatalogo, producao } from './_catalogo.mjs';
import { SITE, SELECOES, caminhoPeca, caminhoCategoria, escapar } from '../shared/seo.mjs';

export async function GET() {
  if (!producao) return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"/>',
    { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'X-Robots-Tag': 'noindex' } });
  const { produtos, categorias } = await carregarCatalogo();
  const url = (caminho, prioridade, imagens = []) => `<url><loc>${escapar(`${SITE}${caminho}`)}</loc><priority>${prioridade}</priority>${
    imagens.slice(0, 5).map(i => `<image:image><image:loc>${escapar(i)}</image:loc></image:image>`).join('')}</url>`;
  const comPecas = categorias.filter(c => produtos.some(p => p.categoria_id === c.id));
  const linhas = [
    url('/', '1.0'),
    ...Object.keys(SELECOES).map(s => url(`/${s}`, '0.9')),
    ...comPecas.map(c => url(caminhoCategoria(c), '0.8')),
    ...[...produtos].sort((a, b) => Number(b.disponivel) - Number(a.disponivel)).map(p => url(caminhoPeca(p), p.disponivel ? '0.7' : '0.4', p.imagens)),
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${linhas.join('\n')}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=1800, stale-while-revalidate=86400' } });
}
