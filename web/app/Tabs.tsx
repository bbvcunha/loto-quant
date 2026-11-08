import Link from "next/link";
export function Tabs({ items, current, base, param, extra }: {
  items: { k: string; label: string }[]; current: string; base: string; param: string; extra?: Record<string, string>;
}) {
  return (
    <div className="tabs">
      {items.map((it) => {
        const sp = new URLSearchParams({ ...(extra ?? {}), [param]: it.k });
        return <Link key={it.k} href={`${base}?${sp}`} className={it.k === current ? "on" : ""}>{it.label}</Link>;
      })}
    </div>
  );
}
