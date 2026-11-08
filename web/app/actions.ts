"use server";
import { revalidatePath } from "next/cache";
import { rpcAdmin } from "@/lib/admin";

export async function salvarOrcamento(form: FormData) {
  const v = String(form.get("orcamento") ?? "").replace(/\./g, "").replace(",", ".").replace(/[^\d.]/g, "");
  if (!v || Number(v) <= 0) return;
  await rpcAdmin("salvar_preferencia", { p_chave: "orcamento", p_valor: String(Number(v)) });
  const m = String(form.get("alerta_minimo") ?? "").replace(",", ".").replace(/[^\d.]/g, "");
  if (m && Number(m) > 0) await rpcAdmin("salvar_preferencia", { p_chave: "alerta_minimo", p_valor: String(Number(m)) });
  // O otimizador roda na hora; dá alguns segundos para a nova carteira ser gravada.
  await new Promise((r) => setTimeout(r, 4000));
  revalidatePath("/");
}

export async function testarAviso() {
  await rpcAdmin("testar_aviso");
}
