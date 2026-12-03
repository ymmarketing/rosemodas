// Integrações de servidor do checkout: Melhor Envio (frete e etiqueta) e Asaas (cobrança).
// Credenciais só em Secrets do Supabase. Nada aqui roda no navegador.

const ME_BASE = (Deno.env.get('MELHOR_ENVIO_API_URL') ?? 'https://melhorenvio.com.br/api/v2').replace(/\/$/, '');
const ME_TOKEN = Deno.env.get('MELHOR_ENVIO_TOKEN') ?? '';
const ME_UA = Deno.env.get('MELHOR_ENVIO_USER_AGENT') ?? 'Rose Menezes Modas (rosemenezesmodas.com.br)';
const ASAAS_BASE = (Deno.env.get('ASAAS_API_URL') ?? 'https://api.asaas.com/v3').replace(/\/$/, '');
const ASAAS_KEY = Deno.env.get('ASAAS_API_KEY') ?? '';

export class ErroIntegracao extends Error {
  constructor(public origem: 'melhor_envio' | 'asaas', public status: number, public detalhe: string) {
    super(`${origem} ${status}: ${detalhe}`);
  }
}

async function chamar(origem: 'melhor_envio' | 'asaas', url: string, init: RequestInit, timeout = 15000) {
  const r = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(timeout) });
  const texto = await r.text();
  let corpo: unknown = null;
  try { corpo = texto ? JSON.parse(texto) : null; } catch { corpo = texto; }
  if (!r.ok) throw new ErroIntegracao(origem, r.status, typeof corpo === 'string' ? corpo.slice(0, 400) : JSON.stringify(corpo).slice(0, 400));
  return corpo as any;
}

export const me = (caminho: string, corpo?: unknown, metodo = corpo === undefined ? 'GET' : 'POST') => {
  if (!ME_TOKEN) throw new ErroIntegracao('melhor_envio', 0, 'MELHOR_ENVIO_TOKEN ausente');
  return chamar('melhor_envio', `${ME_BASE}${caminho}`, {
    method: metodo,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${ME_TOKEN}`, 'User-Agent': ME_UA },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
};

export const asaas = (caminho: string, corpo?: unknown, metodo = corpo === undefined ? 'GET' : 'POST') => {
  if (!ASAAS_KEY) throw new ErroIntegracao('asaas', 0, 'ASAAS_API_KEY ausente');
  return chamar('asaas', `${ASAAS_BASE}${caminho}`, {
    method: metodo,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', access_token: ASAAS_KEY, 'User-Agent': 'rosemenezesmodas' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
};

export type Item = { codigo: string; nome: string; quantidade: number; preco: number; peso_g: number; largura_cm: number; altura_cm: number; comprimento_cm: number };
export type OpcaoFrete = { id: number; servico: 'pac' | 'sedex'; nome: string; valor: number; prazo_dias: number };

/** Cotação da sacola inteira (o Melhor Envio monta os volumes). Só PAC (1) e SEDEX (2) dos Correios. */
export async function cotarSacola(cepOrigem: string, cepDestino: string, itens: Item[], adicional: number, diasPostagem: number): Promise<OpcaoFrete[]> {
  const r = await me('/me/shipment/calculate', {
    from: { postal_code: cepOrigem }, to: { postal_code: cepDestino },
    products: itens.map(i => ({ id: i.codigo, width: Number(i.largura_cm), height: Number(i.altura_cm), length: Number(i.comprimento_cm),
      weight: Number(i.peso_g) / 1000, insurance_value: Number(i.preco), quantity: i.quantidade })),
    options: { receipt: false, own_hand: false }, services: '1,2',
  });
  const lista = Array.isArray(r) ? r : [];
  return lista.filter((o: any) => !o.error && [1, 2].includes(Number(o.id)) && Number(o.custom_price ?? o.price) > 0)
    .map((o: any) => ({
      id: Number(o.id), servico: Number(o.id) === 1 ? 'pac' as const : 'sedex' as const, nome: Number(o.id) === 1 ? 'PAC' : 'SEDEX',
      valor: Math.round((Number(o.custom_price ?? o.price) + adicional) * 100) / 100,
      prazo_dias: Number(o.custom_delivery_time ?? o.delivery_time ?? 0) + diasPostagem,
    }))
    .sort((a, b) => a.valor - b.valor);
}

const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/** Cliente Asaas pelo CPF; cria se não existir. Notificações do Asaas desligadas (a loja fala com a cliente). */
export async function clienteAsaas(c: { nome: string; email: string; cpf: string; telefone: string }, endereco: { cep: string; numero: string; complemento?: string }) {
  const achado = await asaas(`/customers?cpfCnpj=${encodeURIComponent(c.cpf)}&limit=1`);
  if (achado?.data?.[0]?.id) return achado.data[0].id as string;
  const novo = await asaas('/customers', {
    name: c.nome, email: c.email, cpfCnpj: c.cpf, mobilePhone: c.telefone, postalCode: endereco.cep,
    addressNumber: endereco.numero, complement: endereco.complemento || undefined, notificationDisabled: true,
  });
  return novo.id as string;
}

export async function cobrancaAsaas(p: { cliente: string; forma: 'pix' | 'cartao'; parcelas: number; total: number; pedidoId: string; numero: string }) {
  const base = { customer: p.cliente, dueDate: hojeSP(), description: `Pedido ${p.numero} · Rose Menezes Modas`, externalReference: p.pedidoId };
  if (p.forma === 'pix') {
    const cob = await asaas('/payments', { ...base, billingType: 'PIX', value: p.total });
    const qr = await asaas(`/payments/${cob.id}/pixQrCode`);
    return { asaas_cobranca_id: cob.id, link_pagamento: cob.invoiceUrl, pix_copia_cola: qr.payload, pix_qr_base64: qr.encodedImage, pix_expira_em: qr.expirationDate ?? null };
  }
  const cob = p.parcelas > 1
    ? await asaas('/payments', { ...base, billingType: 'CREDIT_CARD', installmentCount: p.parcelas, totalValue: p.total })
    : await asaas('/payments', { ...base, billingType: 'CREDIT_CARD', value: p.total });
  return { asaas_cobranca_id: cob.id, asaas_parcelamento_id: cob.installment ?? null, link_pagamento: cob.invoiceUrl };
}

/** Compra a etiqueta no Melhor Envio com o saldo da carteira e devolve o link de impressão. */
export async function etiquetaMelhorEnvio(d: any) {
  const rem = d.remetente ?? {}, cli = d.cliente, end = d.endereco, emb = d.embalagem, env = d.envio;
  if (!rem.cep || !rem.rua || !rem.numero || !rem.bairro || !rem.cidade || !rem.uf) throw new ErroIntegracao('melhor_envio', 0, 'Remetente incompleto nas configurações');
  const valorDeclarado = Math.max(1, Number(d.pedido.subtotal));
  const carrinho = await me('/me/cart', {
    service: Number(env.servico_externo_id ?? (env.servico === 'sedex' ? 2 : 1)),
    from: { name: rem.nome, phone: rem.telefone, company_document: rem.documento_empresa, document: rem.documento_pessoa, address: rem.rua,
      complement: rem.complemento || undefined, number: rem.numero, district: rem.bairro, city: rem.cidade, state_abbr: rem.uf, country_id: 'BR', postal_code: rem.cep },
    to: { name: end.nome_destinatario, phone: String(end.telefone ?? '').replace(/\D/g, '').replace(/^55/, ''), email: cli.email, document: cli.cpf,
      address: end.rua, complement: end.complemento || undefined, number: end.numero, district: end.bairro, city: end.cidade, state_abbr: end.uf,
      country_id: 'BR', postal_code: end.cep },
    products: (d.itens ?? []).map((i: any) => ({ name: String(i.nome).slice(0, 60), quantity: i.quantidade, unitary_value: Number(i.preco) })),
    volumes: [{ height: Math.ceil(emb.altura_cm), width: Math.ceil(emb.largura_cm), length: Math.ceil(emb.comprimento_cm), weight: Number(emb.peso_g) / 1000 }],
    options: { insurance_value: valorDeclarado, receipt: false, own_hand: false, reverse: false, non_commercial: true, platform: 'Rose Menezes Modas',
      tags: [{ tag: d.pedido.numero, url: null }] },
  });
  const ordem = carrinho.id as string;
  await me('/me/shipment/checkout', { orders: [ordem] });
  await me('/me/shipment/generate', { orders: [ordem] });
  const impressao = await me('/me/shipment/print', { mode: 'public', orders: [ordem] });
  let rastreio = '';
  try { const o = await me(`/me/orders/${ordem}`); rastreio = o?.tracking ?? o?.self_tracking ?? ''; } catch { /* rastreio chega depois */ }
  return { ordem_id: ordem, etiqueta_url: impressao?.url ?? null, codigo_rastreio: rastreio, valor_pago: carrinho.price ?? null };
}

export async function sha256(texto: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

export function iguais(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

type Rpc = (acao: string, dados?: unknown) => Promise<any>;
/** Gera a etiqueta uma única vez por pedido (trava no banco) e registra sucesso ou erro. */
export async function gerarEtiqueta(rpc: Rpc, pedidoId: string) {
  const trava = await rpc('envio_registrar', { pedido_id: pedidoId, etiqueta_status: 'gerando' });
  if (!trava?.ok) return { ok: false, motivo: 'em andamento ou já gerada' };
  try {
    const dados = await rpc('envio_dados', { pedido_id: pedidoId });
    const e = await etiquetaMelhorEnvio(dados);
    await rpc('envio_registrar', { pedido_id: pedidoId, etiqueta_status: 'gerada', ...e });
    return { ok: true, ...e };
  } catch (err) {
    const msg = err instanceof ErroIntegracao ? err.detalhe : String((err as Error)?.message ?? err);
    await rpc('envio_registrar', { pedido_id: pedidoId, etiqueta_status: 'erro', erro: msg });
    return { ok: false, erro: msg };
  }
}
