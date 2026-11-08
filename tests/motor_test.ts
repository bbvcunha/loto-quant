import { caminhar, estrategiasDe } from "../supabase/functions/loto/motor.ts";
import { calcularEV } from "../supabase/functions/loto/ev.ts";
function rnd(n:number,k:number,min:number){const a=Array.from({length:n},(_,i)=>i+min);for(let i=0;i<k;i++){const j=i+Math.floor(Math.random()*(n-i));[a[i],a[j]]=[a[j],a[i]];}return a.slice(0,k).sort((x,y)=>x-y);}
const mods:any[]=[
 {slug:"quina",tipo:"padrao",num_min:1,num_max:80,k_sorteio:5,k_aposta:5,n:7160,exp:5*5/80},
 {slug:"megasena",tipo:"padrao",num_min:1,num_max:60,k_sorteio:6,k_aposta:6,n:3080,exp:0.6},
 {slug:"lotomania",tipo:"padrao",num_min:0,num_max:99,k_sorteio:20,k_aposta:50,n:3000,exp:10},
 {slug:"maismilionaria",tipo:"padrao",num_min:1,num_max:50,k_sorteio:6,k_aposta:6,n:405,exp:0.72},
 {slug:"supersete",tipo:"colunas",num_min:0,num_max:9,k_sorteio:7,k_aposta:7,n:919,exp:0.7},
];
for(const m of mods){
  const N=m.num_max-m.num_min+1;
  const draws=Array.from({length:m.n},(_,i)=>({concurso:i+1,dezenas:m.tipo==="colunas"?Array.from({length:7},()=>Math.floor(Math.random()*10)):rnd(N,m.k_sorteio,m.num_min),trevos:m.slug==="maismilionaria"?rnd(6,2,1):null}));
  const t=performance.now();
  const {backtest,aoVivo}=caminhar(m,draws,0,m.n+1);
  const ms=performance.now()-t;
  const real=new Map(draws.map(d=>[d.concurso,d.dezenas]));
  const agg:Record<string,number[]>={};
  for(const p of backtest){const r=real.get(p.concurso_alvo)!;const h=m.tipo==="colunas"?p.dezenas.reduce((a,d,i)=>a+(d===r[i]?1:0),0):p.dezenas.filter(d=>r.includes(d)).length;(agg[p.estrategia]??=[]).push(h);}
  const bad=backtest.find(p=>p.dezenas.length!==(m.tipo==="colunas"?7:m.k_aposta)||new Set(p.dezenas).size!==p.dezenas.length&&m.tipo!=="colunas"||p.dezenas.some(d=>d<m.num_min||d>m.num_max));
  console.log(m.slug,`${ms.toFixed(0)}ms`,`rows=${backtest.length}`,`aoVivo=${aoVivo.length}`,bad?"INVALID "+JSON.stringify(bad):"ok",
    Object.entries(agg).map(([k,v])=>`${k}:${(v.reduce((a,b)=>a+b,0)/v.length).toFixed(3)}`).join(" "),`esperado=${m.exp}`);
  if(m.slug==="maismilionaria") console.log("trevos sample",aoVivo.map(p=>p.trevos).slice(0,3), aoVivo.at(-1)?.detalhes);
}
const ev=calcularEV({slug:"megasena",tipo:"padrao",universo:60,k_sorteio:6,k_aposta:6,preco:6,p_jackpot:1/50063860},230e6,
 [{label:"6 acertos",winners:0,value:0},{label:"5 acertos",winners:203,value:23138.67},{label:"4 acertos",winners:13143,value:510.55}]);
console.log(JSON.stringify(ev,null,1));
