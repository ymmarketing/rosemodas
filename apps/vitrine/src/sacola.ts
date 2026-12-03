import { validarAmbiente } from './ambiente';

// Sacola fica só neste navegador; preço exibido é referência, o servidor recalcula tudo no checkout.
export type ItemSacola = { variacao_id: string; codigo: string; nome: string; slug: string; tamanho: string; cor: string; preco: number; foto: string | null };
const CHAVE = 'rosemodas:sacola';
const ouvintes = new Set<() => void>();

export function lerSacola(): ItemSacola[] {
  try { const v: unknown = JSON.parse(localStorage.getItem(CHAVE) ?? '[]'); return Array.isArray(v) ? v.filter(i => i && typeof i.variacao_id === 'string') : []; }
  catch { return []; }
}
function gravar(itens: ItemSacola[]) {
  try { localStorage.setItem(CHAVE, JSON.stringify(itens)); } catch { /* navegador sem armazenamento */ }
  ouvintes.forEach(f => f());
}
export function adicionarSacola(item: ItemSacola) {
  const itens = lerSacola().filter(i => i.variacao_id !== item.variacao_id);
  gravar([...itens, item]);
}
export const removerSacola = (variacao: string) => gravar(lerSacola().filter(i => i.variacao_id !== variacao));
export const limparSacola = () => gravar([]);
export function ouvirSacola(f: () => void) { ouvintes.add(f); const s = (e: StorageEvent) => { if (e.key === CHAVE) f(); }; window.addEventListener('storage', s); return () => { ouvintes.delete(f); window.removeEventListener('storage', s); }; }

export type OpcaoFrete = { id: number; servico: 'pac' | 'sedex'; nome: string; valor: number; valor_cobrado: number; prazo_dias: number };
export type Parcelamento = { maximo: number; sem_juros_ate: number; acrescimo_percentual: Record<string, number>; parcela_minima?: number };
export type Cotacao = { ok: true; subtotal: number; frete_gratis: boolean; frete_gratis_acima: number | null; parcelamento: Parcelamento; opcoes: OpcaoFrete[];
  itens: { variacao_id: string; codigo: string; nome: string; preco: number; preco_cheio: number; quantidade: number; total: number }[] };
export type PedidoCriado = { ok: true; pedido_id: string; token: string; numero: string; total: number; forma: 'pix' | 'cartao'; link_pagamento: string | null; pix_copia_cola: string | null; pix_qr_base64: string | null };
export type StatusPedido = { ok: true; numero: string; status_pedido: string; status_pagamento: string; total: number; forma: 'pix' | 'cartao'; parcelas: number;
  link_pagamento: string | null; pix_copia_cola: string | null; pix_qr_base64: string | null; expira_em: string | null; rastreio: string | null };

export async function chamarCheckout<T>(corpo: Record<string, unknown>): Promise<T> {
  const amb = validarAmbiente(import.meta.env, true);
  if (!amb) throw new Error('Checkout indisponível. Fale com a Rose pelo WhatsApp.');
  const r = await fetch(`${amb.url}/functions/v1/checkout`, { method: 'POST', headers: { apikey: amb.chave, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo), signal: AbortSignal.timeout(30000) });
  let d: any = null; try { d = await r.json(); } catch { /* resposta vazia */ }
  if (!r.ok || !d?.ok) throw new Error(d?.erro ?? 'Não conseguimos concluir agora. Tente de novo ou fale com a Rose pelo WhatsApp.');
  return d as T;
}

/** Valor por parcela exibido (o servidor confirma). Até `sem_juros_ate` sem acréscimo; acima, repassa a taxa. */
/** Espelho de configuracoes.checkout_parcelamento (o banco decide o valor final na hora do pedido). */
export const PARCELAMENTO_PADRAO: Parcelamento = { maximo: 10, sem_juros_ate: 3, parcela_minima: 5,
  acrescimo_percentual: { '4': 2.49, '5': 2.49, '6': 2.49, '7': 2.99, '8': 2.99, '9': 2.99, '10': 2.99 } };
export type OpcaoParcela = { n: number; total: number; parcela: number; juros: boolean };
/** Maior parcelamento sem juros e maior parcelamento possível, para mostrar antes da cliente escolher. */
export function resumoParcelas(opcoes: OpcaoParcela[]) {
  const semJuros = [...opcoes].reverse().find(o => !o.juros) ?? opcoes[0];
  const maximo = opcoes[opcoes.length - 1] ?? semJuros;
  return { semJuros, maximo };
}
export function simularParcelas(total: number, p: Parcelamento | undefined = PARCELAMENTO_PADRAO): OpcaoParcela[] {
  p = p ?? PARCELAMENTO_PADRAO;
  const out: { n: number; total: number; parcela: number; juros: boolean }[] = [];
  for (let n = 1; n <= p.maximo; n++) {
    const pct = n > p.sem_juros_ate ? p.acrescimo_percentual[String(n)] : 0;
    if (pct === undefined) continue;
    const t = Math.round((pct ? total / (1 - pct / 100) : total) * 100) / 100;
    if (n > 1 && t / n < (p.parcela_minima ?? 5)) break;
    out.push({ n, total: t, parcela: Math.round((t / n) * 100) / 100, juros: pct > 0 });
  }
  return out;
}

export const soDigitos = (s: string) => s.replace(/\D/g, '');
export function cpfValido(c: string) {
  const d = soDigitos(c); if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const calc = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}
