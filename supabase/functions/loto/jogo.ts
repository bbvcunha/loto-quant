// Regras rápidas de "este bilhete recebe algum prêmio?" (sem consultar o rateio).
// Espelham premios.ts#conferir e são usadas pelo simulador de carteira e pelo teste de popularidade.
import { dimensao, indices, type Bilhete, type Mod } from "./motor.ts";

export type Sorteio = { dezenas: number[]; dezenas_2?: number[] | null; trevos?: number[] | null };

export function marcas(mod: Mod, dezenas: number[]): Uint8Array {
  const m = new Uint8Array(dimensao(mod));
  for (const j of indices(mod, dezenas)) m[j] = 1;
  return m;
}

export function premiavel(slug: string, minPremio: number, h: number, h2: number, ht: number): boolean {
  switch (slug) {
    case "supersete": return h >= 3;
    case "duplasena": return h >= 3 || h2 >= 3;
    case "maismilionaria": return h >= 4 || (h >= 2 && ht >= 1);
    case "lotomania": return h >= 15 || h === 0;
    default: return h >= minPremio;
  }
}

// Acertos de um bilhete (índices já calculados) contra um sorteio (marcas já calculadas)
export function contar(idx: number[], m: Uint8Array): number {
  let h = 0;
  for (const j of idx) h += m[j];
  return h;
}

export function acertosTrevos(b: Bilhete, trevos: number[] | null | undefined): number {
  if (!b.trevos || !trevos) return 0;
  return (b.trevos[0] === trevos[0] || b.trevos[0] === trevos[1] ? 1 : 0) + (b.trevos[1] === trevos[0] || b.trevos[1] === trevos[1] ? 1 : 0);
}
