import "server-only";
// Chamadas que exigem o token de administrador (nunca expostas ao navegador).
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const TOKEN = process.env.LOTO_ADMIN_TOKEN ?? "";

export async function rpcAdmin<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T | null> {
  const r = await fetch(`${URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ p_token: TOKEN, ...args }),
    cache: "no-store",
  });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? (JSON.parse(t) as T) : null;
}

export type Preferencias = { orcamento: string; alerta_minimo: string; ntfy_topico: string; objetivo?: string; piso?: string };
export const lerPreferencias = () => rpcAdmin<Preferencias>("ler_preferencias");
