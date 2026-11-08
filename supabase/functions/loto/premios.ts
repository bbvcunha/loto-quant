// Conferência de bilhetes contra o resultado oficial e o rateio da Caixa.
type Faixa = { label: string; winners: number; value: number };
type Res = { dezenas: number[]; dezenas_2: number[] | null; trevos: number[] | null; rateio: Faixa[] | null };
type Bilhete = { dezenas: number[]; trevos: number[] | null };

const cont = (a: number[], b: number[] | null) => (b ? a.filter((x) => b.includes(x)).length : 0);

export function conferir(slug: string, b: Bilhete, r: Res, minPremio: number, kSorteio: number) {
  const rateio = r.rateio ?? [];
  // Dupla Sena: a 1ª metade do rateio é do 1º sorteio, a 2ª metade do 2º sorteio.
  const meio = Math.floor(rateio.length / 2);
  const valor = (re: RegExp, sorteio = 0) => {
    const base = slug === "duplasena" ? (sorteio === 0 ? rateio.slice(0, meio) : rateio.slice(meio)) : rateio;
    const f = base.find((x) => re.test(x.label.toLowerCase()));
    return f ? { faixa: f.label, premio: f.value, ganhadores: f.winners } : null;
  };
  let acertos = 0, acertos_2: number | null = null, acertos_trevos: number | null = null;
  let hits: { faixa: string; premio: number; ganhadores: number }[] = [];
  let jackpot = false;

  if (slug === "supersete") {
    acertos = b.dezenas.reduce((a, d, i) => a + (d === r.dezenas[i] ? 1 : 0), 0);
    if (acertos >= 3) { const v = valor(new RegExp(`^${acertos} acerto`)); if (v) hits.push(v); }
    jackpot = acertos === 7;
  } else if (slug === "maismilionaria") {
    acertos = cont(b.dezenas, r.dezenas);
    acertos_trevos = cont(b.trevos ?? [], r.trevos);
    let re: RegExp | null = null;
    if (acertos >= 4) re = acertos_trevos === 2 ? new RegExp(`^${acertos} acertos \\+ 2 trevos`) : new RegExp(`^${acertos} acertos \\+ 1 ou nenhum`);
    else if (acertos >= 2 && acertos_trevos >= 1) re = new RegExp(`^${acertos} acertos \\+ ${acertos_trevos} trevo`);
    if (re) { const v = valor(re); if (v) hits.push(v); }
    jackpot = acertos === 6 && acertos_trevos === 2;
  } else if (slug === "duplasena") {
    acertos = cont(b.dezenas, r.dezenas);
    acertos_2 = cont(b.dezenas, r.dezenas_2);
    if (acertos >= 3) { const v = valor(new RegExp(`${acertos} acerto`), 0); if (v) hits.push(v); }
    if (acertos_2 >= 3) { const v = valor(new RegExp(`${acertos_2} acerto`), 1); if (v) hits.push(v); }
    jackpot = acertos === 6;
  } else {
    acertos = cont(b.dezenas, r.dezenas);
    const premiado = acertos >= minPremio || (slug === "lotomania" && acertos === 0);
    if (premiado) { const v = valor(new RegExp(`^${acertos} acerto`)); if (v) hits.push(v); }
    jackpot = acertos === kSorteio || (slug === "lotomania" && acertos === 20);
  }
  const premio = hits.reduce((a, h) => a + (h.premio || 0), 0);
  return { acertos, acertos_2, acertos_trevos, faixas: hits.map((h) => h.faixa), premio, jackpot };
}
