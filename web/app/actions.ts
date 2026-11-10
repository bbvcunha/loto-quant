"use server";
import { revalidatePath } from "next/cache";
import { rpcAdmin } from "@/lib/admin";

const OBJETIVOS = ["ev", "prob", "jackpot", "equilibrado"];

export async function salvarOrcamento(form: FormData) {
  const v = String(form.get("orcamento") ?? "").replace(/\./g, "").replace(",", ".").replace(/[^\d.]/g, "");
  if (!v || Number(v) <= 0) return;
  const valores: Record<string, string> = { orcamento: String(Number(v)) };
  const m = String(form.get("alerta_minimo") ?? "").replace(",", ".").replace(/[^\d.]/g, "");
  if (m && Number(m) > 0) valores.alerta_minimo = String(Number(m));
  const ob = String(form.get("objetivo") ?? "");
  if (OBJETIVOS.includes(ob)) valores.objetivo = ob;
  const pc = Number(String(form.get("piso") ?? "").replace(",", ".").replace(/[^\d.]/g, ""));
  if (pc >= 50 && pc <= 99) valores.piso = String(pc / 100);
  // Uma só chamada grava tudo e dispara o otimizador uma vez.
  await rpcAdmin("salvar_preferencias", { p_valores: valores });
  await new Promise((r) => setTimeout(r, 5000));
  revalidatePath("/");
}

export async function testarAviso() {
  await rpcAdmin("testar_aviso");
}
