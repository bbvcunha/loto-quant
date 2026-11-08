import "./globals.css";
import type { ReactNode } from "react";
import Link from "next/link";

export const metadata = { title: "Loto Quant", description: "Previsões registradas, auditadas e comparadas com o acaso." };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <header className="top">
          <div className="brand">LOTO<span>·QUANT</span></div>
          <nav>
            <Link href="/">Painel</Link>
            <Link href="/historico">Previsto × Saiu</Link>
            <Link href="/placar">Placar & Aprendizado</Link>
            <Link href="/sistema">Sistema</Link>
          </nav>
        </header>
        <main className="wrap">{children}</main>
      </body>
    </html>
  );
}
