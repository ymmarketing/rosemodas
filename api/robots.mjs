// /robots.txt: produção liberada para buscadores (menos painel e área da cliente); prévias bloqueadas.
import { producao } from './_catalogo.mjs';
import { SITE } from '../shared/seo.mjs';

export function GET() {
  const texto = producao
    ? `User-agent: *\nAllow: /\nDisallow: /painel\nDisallow: /cliente\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`
    : 'User-agent: *\nDisallow: /\n';
  return new Response(texto, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=3600' } });
}
