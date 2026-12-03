import { createClient } from 'npm:@supabase/supabase-js@2.117.2';

// Régua de carrinho abandonado: e-mail de 1 h ("sua peça ainda está aqui") e de 24 h ("combina com…").
// Chamada pelo agendamento do banco (pg_cron) com a chave do Vault. Também recebe o "não quero mais receber"
// (POST ?sair=…, inclusive o clique único dos provedores de e-mail).
// Desligada enquanto RESEND_API_KEY e REGUA_REMETENTE não estiverem nos Secrets: nada é marcado como enviado.
const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
const RESEND = Deno.env.get('RESEND_API_KEY') ?? '';
const REMETENTE = Deno.env.get('REGUA_REMETENTE') ?? ''; // ex.: Rose Menezes Modas <contato@rosemenezesmodas.com.br>
const RESPONDER = Deno.env.get('REGUA_RESPONDER_PARA') ?? '';
const SITE = 'https://rosemenezesmodas.com.br';
const WHATS = 'https://wa.me/5531975417483';
const FOTOS = `${Deno.env.get('SUPABASE_URL')}/storage/v1/object/public/produtos-publico/`;
const FUNCAO = `${Deno.env.get('SUPABASE_URL')}/functions/v1/regua-carrinho`;

async function rpc(acao: string, dados: unknown = {}) {
  const r = await sb.rpc('regua_servidor', { p_acao: acao, p_dados: dados });
  if (r.error) throw new Error(`${r.error.code} ${r.error.message}`);
  return r.data as any;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const slug = (s: string) => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const linkPeca = (p: { nome: string; codigo: string }, etapa: string) =>
  `${SITE}/peca/${slug(p.nome)}-${slug(p.codigo)}?utm_source=email&utm_medium=regua&utm_campaign=carrinho_${etapa}`;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const moeda = (v: number) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const foto = (c?: string | null) => (c && !c.includes('..') ? FOTOS + c.split('/').map(encodeURIComponent).join('/') : '');

type Peca = { codigo: string; nome: string; foto?: string | null; disponivel?: boolean; preco?: number };
type Lembrete = { lembrete_id: string; etapa: 'email_1h' | 'email_24h'; email: string; primeiro_nome: string; sair: string; itens: Peca[]; sugestoes: Peca[] };

function cartao(p: Peca, etapa: string) {
  const img = foto(p.foto);
  return `<td style="width:50%;padding:6px;vertical-align:top"><a href="${esc(linkPeca(p, etapa))}" style="color:#7A2E3B;text-decoration:none">
    ${img ? `<img src="${esc(img)}" alt="${esc(p.nome)}" width="260" style="width:100%;max-width:260px;border-radius:10px;display:block">` : ''}
    <div style="font:14px Arial,sans-serif;color:#3B2A26;margin-top:6px">${esc(p.nome)}</div>
    ${p.preco ? `<div style="font:bold 14px Arial,sans-serif;color:#7A2E3B">${moeda(p.preco)}</div>` : ''}</a></td>`;
}
const grade = (pecas: Peca[], etapa: string) => pecas.length ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>${
  pecas.map((p, i) => cartao(p, etapa) + (i % 2 === 1 && i < pecas.length - 1 ? '</tr><tr>' : '')).join('')}</tr></table>` : '';

function montar(l: Lembrete) {
  const disponiveis = l.itens.filter(i => i.disponivel);
  const principal = disponiveis[0] ?? l.itens[0];
  const nome = esc(l.primeiro_nome || 'oi');
  const sair = `${SITE}/#/loja/lembretes?sair=${encodeURIComponent(l.sair)}`;
  const botao = (texto: string, href: string) => `<a href="${esc(href)}" style="display:inline-block;background:#7A2E3B;color:#fff;font:bold 15px Arial,sans-serif;padding:13px 22px;border-radius:999px;text-decoration:none">${texto}</a>`;
  const assunto = l.etapa === 'email_1h'
    ? `${l.primeiro_nome ? `${l.primeiro_nome}, s` : 'S'}ua peça ainda está aqui`
    : `Separamos algo que combina com a sua escolha`;
  const miolo = l.etapa === 'email_1h'
    ? `<p>Oi, ${nome}! Vimos que o pagamento do seu pedido não foi concluído.</p>
       <p>${disponiveis.length > 1 ? 'As peças que você escolheu ainda estão disponíveis' : `<strong>${esc(principal.nome)}</strong> ainda está disponível`}. Mas cada peça é única: quando alguém leva, acabou.</p>
       ${grade(disponiveis.slice(0, 2), l.etapa)}
       <p style="margin:22px 0">${botao('Voltar para a peça', linkPeca(principal, l.etapa))}</p>`
    : `<p>Oi, ${nome}! <strong>${esc(principal.nome)}</strong> continua na loja, por enquanto.</p>
       ${l.sugestoes.length ? `<p>E separamos peças que combinam com ela:</p>${grade(l.sugestoes, l.etapa)}` : ''}
       <p>Não perca: as peças são únicas e podem esgotar.</p>
       <p style="margin:22px 0">${botao('Ver minha escolha', linkPeca(principal, l.etapa))}</p>`;
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#FBF6F2">
  <div style="max-width:560px;margin:0 auto;padding:24px;font:15px/1.55 Arial,sans-serif;color:#3B2A26">
    <div style="font:22px Georgia,serif;color:#7A2E3B;margin-bottom:12px">Rose Menezes Modas</div>
    ${miolo}
    <p>Ficou alguma dúvida sobre tamanho ou pagamento? <a href="${WHATS}" style="color:#7A2E3B">Fale com a Rose no WhatsApp</a>.</p>
    <hr style="border:0;border-top:1px solid #E6DCD6;margin:24px 0">
    <p style="font-size:12px;color:#8A7A75">Você recebeu este e-mail porque começou uma compra em rosemenezesmodas.com.br.
      <a href="${esc(sair)}" style="color:#8A7A75">Não quero mais receber lembretes</a>.</p>
  </div></body></html>`;
  const texto = `Oi, ${l.primeiro_nome}! ${l.etapa === 'email_1h' ? `${principal.nome} ainda está disponível, mas é peça única.` : `${principal.nome} continua na loja. Não perca: pode esgotar.`}\n${linkPeca(principal, l.etapa)}\n\nDúvidas: ${WHATS}\nNão quero mais receber: ${sair}`;
  return { assunto, html, texto };
}

async function enviar(l: Lembrete) {
  const m = montar(l);
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json', 'Idempotency-Key': `regua-${l.lembrete_id}` },
    body: JSON.stringify({
      from: REMETENTE, to: [l.email], subject: m.assunto, html: m.html, text: m.texto,
      ...(RESPONDER ? { reply_to: RESPONDER } : {}),
      headers: { 'List-Unsubscribe': `<${FUNCAO}?sair=${encodeURIComponent(l.sair)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      tags: [{ name: 'regua', value: l.etapa }],
    }),
  });
  if (!r.ok) throw new Error(`resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Content-Type': 'application/json' };

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return new Response('ok', { status: 200 });
  const url = new URL(req.url);
  const sair = url.searchParams.get('sair');
  if (sair) {
    if (sair.length > 120) return new Response('{"ok":false}', { status: 400, headers: cors });
    try { const r = await rpc('sair', { codigo: sair }); return new Response(JSON.stringify({ ok: !!r?.ok }), { headers: cors }); }
    catch { return new Response('{"ok":false}', { status: 500, headers: cors }); }
  }
  const chave = req.headers.get('x-regua-chave') ?? '';
  if (chave.length < 32 || !(await rpc('validar', { chave }).catch(() => null))?.ok) return new Response('unauthorized', { status: 401 });
  if (!RESEND || !REMETENTE) return new Response(JSON.stringify({ desligada: true }), { headers: { 'Content-Type': 'application/json' } });
  const pendentes: Lembrete[] = await rpc('pendentes');
  let enviados = 0, erros = 0;
  for (const l of pendentes) {
    try { await enviar(l); await rpc('registrar', { lembrete_id: l.lembrete_id, ok: true }); enviados++; }
    catch (e) { erros++; await rpc('registrar', { lembrete_id: l.lembrete_id, ok: false, erro: String((e as Error)?.message ?? e) }).catch(() => {}); }
  }
  return new Response(JSON.stringify({ enviados, erros }), { headers: { 'Content-Type': 'application/json' } });
});
