import { createClient } from 'npm:@supabase/supabase-js@2.117.2';
import { gerarEtiqueta, iguais } from '../_shared/integracoes.ts';

// Webhook de cobranças do Asaas. Autenticado pelo token configurado no Asaas (header asaas-access-token).
const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
const TOKEN = Deno.env.get('ASAAS_WEBHOOK_TOKEN') ?? '';
async function rpc(acao: string, dados: unknown = {}) {
  const r = await sb.rpc('checkout_servidor', { p_acao: acao, p_dados: dados });
  if (r.error) throw new Error(`${r.error.code} ${r.error.message}`);
  return r.data as any;
}

Deno.serve(async req => {
  if (req.method !== 'POST') return new Response('ok', { status: 200 });
  const recebido = req.headers.get('asaas-access-token') ?? '';
  if (!TOKEN || TOKEN.length < 16 || !iguais(recebido, TOKEN)) return new Response('unauthorized', { status: 401 });
  let ev: any; try { ev = await req.json(); } catch { return new Response('bad request', { status: 400 }); }
  const pagamento = ev?.payment ?? {};
  if (!ev?.id || !ev?.event || !pagamento?.id) return new Response('ignored', { status: 200 });
  try {
    const r = await rpc('pagamento_evento', {
      evento_id: String(ev.id), evento: String(ev.event), cobranca_id: String(pagamento.id),
      parcelamento_id: pagamento.installment ?? null,
      payload: { event: ev.event, payment: { id: pagamento.id, status: pagamento.status, value: pagamento.value, billingType: pagamento.billingType, installment: pagamento.installment ?? null, externalReference: pagamento.externalReference ?? null } },
    });
    if (r?.gerar_etiqueta && r?.pedido_id) {
      // Responde ao Asaas na hora; a etiqueta é comprada em segundo plano.
      const tarefa = gerarEtiqueta(rpc, r.pedido_id).then(x => { if (!x.ok) console.error('etiqueta', r.pedido_id, x); });
      (globalThis as any).EdgeRuntime?.waitUntil?.(tarefa);
    }
    return new Response('ok', { status: 200 });
  } catch (err) {
    console.error('webhook', err);
    return new Response('erro', { status: 500 });
  }
});
