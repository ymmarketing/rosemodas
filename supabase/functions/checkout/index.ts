import { createClient } from 'npm:@supabase/supabase-js@2.117.2';
import { clienteAsaas, cobrancaAsaas, cotarSacola, ErroIntegracao, gerarEtiqueta as gerar, sha256 } from '../_shared/integracoes.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const serverKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const sb = createClient(url, serverKey, { auth: { persistSession: false, autoRefreshToken: false } });
let publicas: string[] = [];
try { publicas = Object.values(JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}')); } catch { /* valida pelo gateway */ }
const anon = Deno.env.get('SUPABASE_ANON_KEY'); if (anon) publicas.push(anon);

const ORIGENS = new Set(['https://rosemenezesmodas.com.br', 'https://www.rosemenezesmodas.com.br', 'http://127.0.0.1:5173']);
const origemOk = (o: string | null) => !o || ORIGENS.has(o) || /^https:\/\/rosemodas(-git-[a-z0-9-]+)?(-[a-z0-9]+)?-ym-marketing-negocios\.vercel\.app$/.test(o);
const cors = (o: string | null) => ({
  'Access-Control-Allow-Origin': o && origemOk(o) ? o : 'https://rosemenezesmodas.com.br', Vary: 'Origin',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
});

async function rpc(acao: string, dados: unknown = {}) {
  const r = await sb.rpc('checkout_servidor', { p_acao: acao, p_dados: dados });
  if (r.error) { const e = new Error(r.error.message); (e as any).codigo = r.error.code; throw e; }
  return r.data as any;
}
async function chavePublica(req: Request) {
  const k = req.headers.get('apikey'); if (!k) return false;
  if (publicas.includes(k)) return true;
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(k)) return false;
  const r = await fetch(`${url}/rest/v1/configuracoes?select=chave&limit=1`, { method: 'HEAD', headers: { apikey: k }, signal: AbortSignal.timeout(3000) });
  return r.ok;
}
async function admin(req: Request) {
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return false;
  const c = createClient(url, anon ?? publicas[0], { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const r = await c.rpc('pedidos_painel', { p_acao: 'listar', p_dados: {} });
  return !r.error;
}
async function limite(req: Request) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'sem-ip';
  const r = await sb.rpc('frete_servidor', { p_acao: 'limite', p_chave: await sha256(`checkout:${ip}:${serverKey.slice(-12)}`), p_dados: {} });
  return !r.error && r.data?.permitido !== false;
}

async function cotacao(itensEntrada: unknown, cep: string) {
  const prep = await rpc('preparar', { itens: itensEntrada });
  const opcoes = await cotarSacola(String(prep.cep_origem), cep, prep.itens, Number(prep.valor_adicional ?? 0), Number(prep.dias_postagem ?? 0));
  return { prep, opcoes };
}

const gerarEtiqueta = (pedidoId: string) => gerar(rpc, pedidoId);

Deno.serve(async req => {
  const origem = req.headers.get('origin');
  const h = { ...cors(origem), 'Content-Type': 'application/json' };
  const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: h });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origem) });
  if (req.method !== 'POST' || !origemOk(origem)) return json(405, { ok: false });
  let corpo: any; try { corpo = await req.json(); } catch { return json(400, { ok: false, erro: 'Requisição inválida.' }); }
  try {
    if (corpo?.acao === 'etiqueta') {
      if (!(await admin(req))) return json(403, { ok: false });
      return json(200, await gerarEtiqueta(String(corpo.pedido_id)));
    }
    if (!(await chavePublica(req))) return json(401, { ok: false });
    if (!(await limite(req))) return json(429, { ok: false, erro: 'Muitas tentativas. Aguarde um minuto.' });

    if (corpo?.acao === 'cotar') {
      const cep = String(corpo.cep ?? '').replace(/\D/g, '');
      if (!/^\d{8}$/.test(cep)) return json(400, { ok: false, erro: 'Confira o CEP' });
      const { prep, opcoes } = await cotacao(corpo.itens, cep);
      return json(200, { ok: true, itens: prep.itens.map((i: any) => ({ variacao_id: i.variacao_id, codigo: i.codigo, nome: i.nome, preco: i.preco, preco_cheio: i.preco_cheio, quantidade: i.quantidade, total: i.total })),
        subtotal: prep.subtotal, frete_gratis: prep.frete_gratis, frete_gratis_acima: prep.frete_gratis_acima, parcelamento: prep.parcelamento,
        opcoes: opcoes.map(o => ({ ...o, valor_cobrado: prep.frete_gratis ? 0 : o.valor })) });
    }

    if (corpo?.acao === 'criar') {
      const cep = String(corpo.endereco?.cep ?? '').replace(/\D/g, '');
      if (!/^\d{8}$/.test(cep)) return json(400, { ok: false, erro: 'Confira o CEP' });
      // Frete recalculado aqui: o valor do navegador é ignorado.
      const { opcoes } = await cotacao(corpo.itens, cep);
      const escolhido = opcoes.find(o => o.servico === corpo.frete?.servico);
      if (!escolhido) return json(400, { ok: false, erro: 'Frete indisponível para este CEP. Fale com a Rose pelo WhatsApp.' });
      const pedido = await rpc('criar', {
        itens: corpo.itens, cliente: corpo.cliente, endereco: { ...corpo.endereco, cep, uf: String(corpo.endereco?.uf ?? '').toUpperCase() },
        frete: { servico: escolhido.servico, valor: escolhido.valor, prazo_dias: escolhido.prazo_dias, servico_id: escolhido.id },
        pagamento: { forma: corpo.pagamento?.forma, parcelas: Number(corpo.pagamento?.parcelas ?? 1) }, origem: corpo.origem ?? {},
      });
      try {
        const clienteId = await clienteAsaas(pedido.cliente, { cep, numero: String(corpo.endereco?.numero ?? ''), complemento: corpo.endereco?.complemento });
        const cob = await cobrancaAsaas({ cliente: clienteId, forma: corpo.pagamento.forma, parcelas: Number(pedido.parcelas), total: Number(pedido.total), pedidoId: pedido.pedido_id, numero: pedido.numero });
        await rpc('pagamento_registrar', { pagamento_id: pedido.pagamento_id, status: 'pendente', asaas_cliente_id: clienteId, ...cob });
        return json(200, { ok: true, pedido_id: pedido.pedido_id, token: pedido.token, numero: pedido.numero, total: pedido.total, forma: corpo.pagamento.forma,
          link_pagamento: cob.link_pagamento, pix_copia_cola: (cob as any).pix_copia_cola ?? null, pix_qr_base64: (cob as any).pix_qr_base64 ?? null });
      } catch (err) {
        await rpc('pagamento_registrar', { pagamento_id: pedido.pagamento_id, status: 'erro', erro: err instanceof ErroIntegracao ? err.detalhe : String(err) });
        console.error('asaas', err instanceof ErroIntegracao ? `${err.status} ${err.detalhe}` : err);
        return json(502, { ok: false, erro: 'Não conseguimos gerar o pagamento agora. Tente de novo ou fale com a Rose pelo WhatsApp.' });
      }
    }

    if (corpo?.acao === 'status') {
      const s = await rpc('status', { pedido_id: String(corpo.pedido_id ?? ''), token: String(corpo.token ?? '') });
      return s ? json(200, { ok: true, ...s }) : json(404, { ok: false });
    }
    return json(400, { ok: false, erro: 'Ação inválida.' });
  } catch (err) {
    const codigo = (err as any)?.codigo;
    if (codigo === 'P0001') return json(409, { ok: false, erro: 'Uma das peças acabou de ser vendida. Revise a sacola.' });
    if (codigo === '22023') return json(400, { ok: false, erro: (err as Error).message });
    console.error('checkout', err instanceof ErroIntegracao ? `${err.origem} ${err.status} ${err.detalhe}` : err);
    return json(500, { ok: false, erro: 'Não conseguimos concluir agora. Tente de novo ou fale com a Rose pelo WhatsApp.' });
  }
});
