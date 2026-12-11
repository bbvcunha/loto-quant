// Saúde da automação: o que está atrasado e quando avisar.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

const TZ = "America/Sao_Paulo";

// Data (AAAA-MM-DD) e hora de Brasília para um instante
export function agoraBRT(t = Date.now()): { data: string; hora: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(t)).map((x) => [x.type, x.value]),
  );
  return { data: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) };
}

export type Proximo = { modalidade: string; proximo_concurso: number; data_proximo: string | null };

// Resultado que já deveria existir: o sorteio foi num dia anterior, ou hoje depois das 21h (sorteio às 20h).
export function devidas(prox: Proximo[], t = Date.now()): Proximo[] {
  const { data, hora } = agoraBRT(t);
  return prox.filter((p) => p.data_proximo && (p.data_proximo < data || (p.data_proximo === data && hora >= 21)));
}

// Atrasada de verdade: o sorteio foi antes de ontem... ou ontem e já passou das 9h de hoje. Dispara o alarme.
export function atrasadas(prox: Proximo[], t = Date.now()): Proximo[] {
  const { data, hora } = agoraBRT(t);
  const ontem = agoraBRT(t - 86400e3).data;
  return prox.filter((p) => p.data_proximo && (p.data_proximo < ontem || (p.data_proximo === ontem && hora >= 9)));
}

// Avisa no máximo uma vez a cada `horas` por tipo de aviso (registro em `execucoes`).
export async function avisarUmaVez(
  sb: SupabaseClient, tipo: string, horas: number, enviar: () => Promise<boolean>,
): Promise<"enviado" | "falhou" | "ja_avisado"> {
  const desde = new Date(Date.now() - horas * 3600e3).toISOString();
  const { data } = await sb.from("execucoes").select("id").eq("acao", `aviso:${tipo}`).eq("ok", true).gte("iniciado_em", desde).limit(1);
  if (data?.length) return "ja_avisado";
  const ok = await enviar();
  await sb.from("execucoes").insert({ acao: `aviso:${tipo}`, ok, resumo: { tipo }, duracao_ms: 0 });
  return ok ? "enviado" : "falhou";
}
