"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import { initials } from "@/lib/format";
import { Button } from "./ui";

const icons: Record<string, ReactNode> = {
  dashboard: (
    <path d="M3.75 3.75h6v6h-6v-6Zm10.5 0h6v6h-6v-6Zm-10.5 10.5h6v6h-6v-6Zm10.5 0h6v6h-6v-6Z" />
  ),
  vendors: <path d="M3 21h18M5 21V7l7-4 7 4v14M9 9h.01M15 9h.01M9 13h.01M15 13h.01M9 17h.01M15 17h.01" />,
  purchase: <path d="M6 2h9l4 4v16H6V2Zm9 0v5h5M9 12h7M9 16h7" />,
  receipt: <path d="M5 3h14v18l-2-1.5L15 21l-2-1.5L11 21l-2-1.5L7 21l-2-1.5V3Zm3 5h8M8 12h8M8 16h5" />,
  approvals: <path d="m9 12 2 2 4-4M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z" />,
  inventory: <path d="m12 3 9 5v8l-9 5-9-5V8l9-5Zm0 9 9-5M12 12v9M12 12 3 7" />,
  sales: <path d="M4 19V5m0 14h16M8 15l3-4 3 2 4-6" />,
  invoices: <path d="M7 3h10a2 2 0 0 1 2 2v16l-3-2-2 2-2-2-2 2-3-2V5a2 2 0 0 1 2-2Zm2 5h6M9 12h6M9 16h4" />,
  payments: <path d="M3 7h18v10H3V7Zm0 4h18M7 15h3" />,
  finance: <path d="M4 4h16v16H4V4Zm4 12V9m4 7V7m4 9v-5" />,
  reports: <path d="M4 20V10m5 10V4m5 16v-7m5 7V8M2 20h20" />,
  audit: <path d="M9 5h6M9 3h6v4H9V3ZM7 5H5v16h14V5h-2M9 12h6M9 16h4" />,
  integrations: <path d="M8 12h8M12 8v8M5 5h4v4H5V5Zm10 0h4v4h-4V5ZM5 15h4v4H5v-4Zm10 0h4v4h-4v-4Z" />,
};

type NavItem = { href: string; label: string; permission: string; icon: string };
type NavGroup = { label: string; items: NavItem[] };

const NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [{ href: "/dashboard", label: "Dashboard", permission: "dashboard:read", icon: "dashboard" }],
  },
  {
    label: "Procure to pay",
    items: [
      { href: "/vendors", label: "Vendors", permission: "vendors:read", icon: "vendors" },
      { href: "/purchase-orders", label: "Purchase orders", permission: "po:read", icon: "purchase" },
      { href: "/goods-receipts", label: "Goods receipts", permission: "gr:read", icon: "receipt" },
      { href: "/approvals", label: "Approvals", permission: "approvals:read", icon: "approvals" },
    ],
  },
  {
    label: "Inventory",
    items: [{ href: "/inventory", label: "Stock & items", permission: "inventory:read", icon: "inventory" }],
  },
  {
    label: "Order to cash",
    items: [
      { href: "/sales-orders", label: "Sales orders", permission: "so:read", icon: "sales" },
      { href: "/invoices", label: "Invoices", permission: "invoice:read", icon: "invoices" },
      { href: "/payments", label: "Payments", permission: "payment:read", icon: "payments" },
    ],
  },
  {
    label: "Finance",
    items: [
      { href: "/finance", label: "General ledger", permission: "finance:read", icon: "finance" },
      { href: "/reports", label: "Reports", permission: "reports:read", icon: "reports" },
    ],
  },
  {
    label: "Governance",
    items: [
      { href: "/audit", label: "Audit trail", permission: "audit:read", icon: "audit" },
      { href: "/integrations", label: "Integrations", permission: "integrations:read", icon: "integrations" },
    ],
  },
];

function Icon({ name }: { name: string }) {
  return (
    <svg
      aria-hidden="true"
      className="h-[18px] w-[18px] shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icons[name] ?? icons.dashboard}
    </svg>
  );
}

function Splash({ message }: { message: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50">
      <div className="flex flex-col items-center gap-3 text-sm text-slate-500">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-600 text-lg font-bold text-white">
          X
        </div>
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-brand-600" />
        {message}
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, loading, has, signOut } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  if (loading) return <Splash message="Restoring your session…" />;
  if (!user) return <Splash message="Redirecting to sign in…" />;

  const visibleGroups = NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => has(item.permission)),
  })).filter((group) => group.items.length > 0);

  const allItems = visibleGroups.flatMap((group) => group.items);
  const current =
    allItems.find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`)) ?? allItems[0];

  return (
    <div className="min-h-screen lg:flex">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-3 border-b border-slate-100 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-sm font-bold text-white">
            X
          </div>
          <div>
            <p className="text-sm font-semibold leading-tight text-slate-900">EnterpriseX</p>
            <p className="text-[11px] text-slate-500">ERP workspace</p>
          </div>
        </div>
        <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
          {visibleGroups.map((group) => (
            <div key={group.label}>
              <p className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={
                          active
                            ? "flex items-center gap-3 rounded-lg bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700"
                            : "flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                        }
                      >
                        <Icon name={item.icon} />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className="border-t border-slate-100 p-3">
          <div className="flex items-center gap-3 rounded-lg bg-slate-50 px-3 py-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">
              {initials(user.name)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-slate-800">{user.name}</p>
              <p className="truncate text-[11px] text-slate-500">{user.role}</p>
            </div>
          </div>
          <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => signOut().then(() => router.replace("/login"))}>
            Sign out
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-xs font-bold text-white lg:hidden">
              X
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">{current?.label ?? "EnterpriseX"}</p>
              <p className="hidden text-[11px] text-slate-500 sm:block">Signed in as {user.email}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 sm:inline">
              API connected
            </span>
            <Button variant="secondary" size="sm" onClick={() => signOut().then(() => router.replace("/login"))}>
              Sign out
            </Button>
          </div>
        </header>

        <div className="border-b border-slate-200 bg-white px-2 py-2 lg:hidden">
          <div className="flex gap-1 overflow-x-auto">
            {allItems.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={
                    active
                      ? "whitespace-nowrap rounded-lg bg-brand-50 px-3 py-1.5 text-xs font-medium text-brand-700"
                      : "whitespace-nowrap rounded-lg px-3 py-1.5 text-xs text-slate-600"
                  }
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        </div>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 lg:px-8 lg:py-8">{children}</main>
        <footer className="border-t border-slate-200 px-4 py-4 text-center text-[11px] text-slate-400 lg:px-8">
          EnterpriseX demo workspace · Synthetic data · All amounts in USD
        </footer>
      </div>
    </div>
  );
}
