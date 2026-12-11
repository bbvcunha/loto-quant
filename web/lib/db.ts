// Leitura do Supabase via REST (chave pública — o banco só permite leitura).
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const headers = { apikey: KEY, Authorization: `Bearer ${KEY}` };

export async function q<T = any>(path: string, revalidate = 60): Promise<T[]> {
  try {
    const r = await fetch(`${URL}/rest/v1/${path}`, { headers, next: { revalidate }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return [];
    return (await r.json()) as T[];
  } catch {
    return [];
  }
}

export async function rpc<T = any>(fn: string, args: Record<string, unknown>, revalidate = 300): Promise<T[]> {
  try {
    const r = await fetch(`${URL}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(args),
      next: { revalidate },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return [];
    return (await r.json()) as T[];
  } catch {
    return [];
  }
}

export type Modalidade = {
  slug: string; nome: string; ordem: number; tipo: string; preco: number; dias_sorteio: string;
  acertos_esperados: number; var_acertos: number; p_premio: number; p_jackpot: number; k_aposta: number;
};

export const NOMES_ESTRATEGIA: Record<string, string> = {
  aleatorio: "Aleatório (controle)",
  quentes_100: "Quentes 100",
  atrasadas: "Atrasadas",
  ciclo: "Ciclo",
  motor_legado: "Motor legado (planilha)",
  anti_divisao: "Anti-divisão",
  adaptativo: "Adaptativo",
};

export const DESCRICOES: Record<string, string> = {
  aleatorio: "Sorteio aleatório puro. É a régua: tudo é medido contra ele.",
  quentes_100: "Mais frequentes nos últimos 100 concursos.",
  atrasadas: "Há mais tempo sem sair.",
  ciclo: "Âncoras do ciclo das dezenas + complemento pelas mais quentes.",
  motor_legado: "Score da planilha V7 (reversão, Ornstein 100j, atraso, momentum 30j, bônus >31).",
  anti_divisao: "Aleatório filtrado contra padrões da multidão. Não acerta mais; divide menos.",
  adaptativo: "Aprende: segue a estratégia com melhor média recente.",
};

export const brl = (v: number | null | undefined, dig = 0) =>
  v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: dig, minimumFractionDigits: dig });
export const num = (v: number | null | undefined, dig = 2) =>
  v == null ? "—" : Number(v).toLocaleString("pt-BR", { maximumFractionDigits: dig, minimumFractionDigits: dig });
export const dataBR = (s: string | null | undefined) => {
  if (!s) return "—";
  const [y, m, d] = s.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};
export const pad = (n: number, slug: string) => (slug === "supersete" ? String(n) : String(n).padStart(2, "0"));

// Data de hoje e de ontem em Brasília (AAAA-MM-DD) e hora local
export function hojeBRT(t = Date.now()) {
  const f = (x: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(x));
  const hora = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", hourCycle: "h23" }).format(new Date(t)));
  return { hoje: f(t), ontem: f(t - 86400e3), hora };
}

// Loterias cujo resultado já deveria estar na base (mesma regra da edge function: saude.ts#atrasadas)
export function atrasadas(prox: { modalidade: string; data_proximo: string | null }[]) {
  const { ontem, hora } = hojeBRT();
  return prox.filter((p) => p.data_proximo && (p.data_proximo < ontem || (p.data_proximo === ontem && hora >= 9)));
}
