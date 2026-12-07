"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, Field, Input, Notice } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const schema = z.object({
  email: z.string().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

type FormValues = z.infer<typeof schema>;

const DEMO_USERS = [
  { email: "admin@enterprisex.dev", role: "Administrator", scope: "Full access" },
  { email: "procurement@enterprisex.dev", role: "Procurement", scope: "Purchase orders & vendors" },
  { email: "warehouse@enterprisex.dev", role: "Warehouse", scope: "Receiving & inventory" },
  { email: "sales@enterprisex.dev", role: "Sales", scope: "Sales orders & invoicing" },
  { email: "finance@enterprisex.dev", role: "Finance", scope: "Invoices, payments, ledger" },
  { email: "manager@enterprisex.dev", role: "Manager", scope: "Approvals & reporting" },
];

export default function LoginPage() {
  const { signIn, user, loading } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: "admin@enterprisex.dev", password: "Password123!" },
  });

  useEffect(() => {
    if (!loading && user) router.replace("/dashboard");
  }, [loading, user, router]);

  async function onSubmit(values: FormValues) {
    setError(null);
    try {
      await signIn(values.email, values.password);
      router.replace("/dashboard");
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Unable to sign in. Is the API running?");
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 lg:grid lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden overflow-hidden p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-32 top-1/3 h-96 w-96 rounded-full bg-brand-600/30 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 bottom-0 h-80 w-80 rounded-full bg-sky-500/20 blur-3xl"
        />
        <div className="relative">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-500 text-base font-bold">
              X
            </div>
            <div>
              <p className="text-sm font-semibold">EnterpriseX</p>
              <p className="text-xs text-slate-400">ERP operations workspace</p>
            </div>
          </div>
          <h1 className="mt-16 max-w-md text-4xl font-semibold leading-tight tracking-tight">
            One system for procurement, inventory, sales and the ledger.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-6 text-slate-300">
            Every transaction is posted through a balanced journal, scoped by branch and warehouse,
            and recorded in an immutable audit trail.
          </p>
        </div>
        <ul className="relative grid gap-3 text-sm text-slate-300">
          {[
            "Three-way match on purchase orders, receipts and invoices",
            "Role-based access with approval limits and segregation of duties",
            "Live inventory valuation and deterministic financial reports",
          ].map((item) => (
            <li key={item} className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-400" />
              {item}
            </li>
          ))}
        </ul>
      </div>

      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-base font-bold text-white">
              X
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">EnterpriseX</p>
              <p className="text-xs text-slate-500">ERP operations workspace</p>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <h2 className="text-xl font-semibold text-slate-900">Sign in</h2>
            <p className="mt-1 text-sm text-slate-500">Use a demo account to explore the workspace.</p>

            <form className="mt-6 space-y-4" onSubmit={handleSubmit(onSubmit)} noValidate>
              {error ? <Notice>{error}</Notice> : null}
              <Field label="Work email" error={errors.email?.message}>
                <Input type="email" autoComplete="username" placeholder="you@company.com" {...register("email")} />
              </Field>
              <Field label="Password" error={errors.password?.message}>
                <Input type="password" autoComplete="current-password" placeholder="••••••••" {...register("password")} />
              </Field>
              <Button type="submit" className="w-full" loading={isSubmitting}>
                Sign in
              </Button>
            </form>

            <div className="mt-6 border-t border-slate-100 pt-5">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Demo accounts</p>
              <div className="mt-2 grid gap-1">
                {DEMO_USERS.map((demo) => (
                  <button
                    key={demo.email}
                    type="button"
                    onClick={() => {
                      setValue("email", demo.email, { shouldValidate: true });
                      setValue("password", "Password123!", { shouldValidate: true });
                      setError(null);
                    }}
                    className="flex items-center justify-between rounded-lg px-2 py-2 text-left text-xs transition hover:bg-slate-50"
                  >
                    <span>
                      <span className="font-medium text-slate-700">{demo.role}</span>
                      <span className="ml-2 text-slate-400">{demo.scope}</span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">use</span>
                  </button>
                ))}
              </div>
              <p className="mt-2 px-2 text-[11px] text-slate-400">Password for every demo user: Password123!</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
