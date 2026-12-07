"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge, Button, Card, DataTable, EmptyState, Field, Input, LoadingBlock, Notice, PageHeader, Select, TextArea } from "@/components/ui";
import { ApiError, apiRequest } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, isoDate, money, titleCase } from "@/lib/format";
import type { Paginated } from "@/lib/types";

type Account = { id: string; code: string; name: string; type: string; isActive: boolean };
type JournalLine = { id: string; debit: string; credit: string; description: string | null; account: { code: string; name: string } };
type JournalEntry = {
  id: string;
  number: string;
  date: string;
  memo: string;
  sourceType: string | null;
  status: string;
  totalDebit: number;
  totalCredit: number;
  lines: JournalLine[];
  createdBy?: { name: string } | null;
};

export default function FinancePage() {
  const { has } = useAuth();
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [form, setForm] = useState({
    date: isoDate(),
    memo: "",
    debitAccount: "",
    creditAccount: "",
    amount: "",
    description: "",
  });

  const accountsQuery = useQuery({
    queryKey: ["accounts"],
    queryFn: () => apiRequest<{ data: Account[] }>("/finance/accounts"),
  });
  const journalQuery = useQuery({
    queryKey: ["journal-entries"],
    queryFn: () => apiRequest<Paginated<JournalEntry>>("/finance/journal-entries?pageSize=50"),
  });

  const accounts = accountsQuery.data?.data ?? [];

  const post = useMutation({
    mutationFn: () =>
      apiRequest("/finance/journal-entries", {
        method: "POST",
        body: {
          date: form.date,
          memo: form.memo,
          lines: [
            { accountCode: form.debitAccount, debit: Number(form.amount), description: form.description || form.memo },
            { accountCode: form.creditAccount, credit: Number(form.amount), description: form.description || form.memo },
          ],
        },
      }),
    onSuccess: () => {
      setNotice({ tone: "success", text: "Journal entry posted." });
      setForm({ date: isoDate(), memo: "", debitAccount: "", creditAccount: "", amount: "", description: "" });
      queryClient.invalidateQueries({ queryKey: ["journal-entries"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (cause) =>
      setNotice({ tone: "error", text: cause instanceof ApiError ? cause.message : "Unable to post journal" }),
  });

  const debitAccount = accounts.find((account) => account.code === form.debitAccount);
  const creditAccount = accounts.find((account) => account.code === form.creditAccount);
  const invalid =
    !form.memo.trim() ||
    !form.debitAccount ||
    !form.creditAccount ||
    form.debitAccount === form.creditAccount ||
    Number(form.amount) <= 0;

  return (
    <>
      <PageHeader
        title="General ledger"
        description="Balanced double-entry journal. Operational documents post here automatically."
      />

      {notice ? (
        <div className="mb-4">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card
            title="Journal entries"
            description={journalQuery.data ? `${journalQuery.data.meta.total} entries` : undefined}
            padded={false}
          >
            {journalQuery.isLoading ? (
              <div className="p-5">
                <LoadingBlock label="Loading journal…" />
              </div>
            ) : journalQuery.error ? (
              <div className="p-5">
                <Notice>Unable to load journal entries.</Notice>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {(journalQuery.data?.data ?? []).map((entry) => {
                  const open = expanded === entry.id;
                  return (
                    <div key={entry.id}>
                      <button
                        type="button"
                        onClick={() => setExpanded(open ? null : entry.id)}
                        className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-3 text-left hover:bg-slate-50"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-800">
                            {entry.number} <span className="ml-1 text-xs font-normal text-slate-400">{entry.memo}</span>
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {date(entry.date)} · {titleCase(entry.sourceType ?? "manual")} · {entry.createdBy?.name ?? "System"}
                          </p>
                        </div>
                        <div className="flex items-center gap-4">
                          <span className="text-xs tabular-nums text-slate-500">{money(entry.totalDebit)}</span>
                          <Badge value={entry.status} />
                          <span className="text-xs text-slate-400">{open ? "−" : "+"}</span>
                        </div>
                      </button>
                      {open ? (
                        <div className="bg-slate-50/60 px-5 pb-4">
                          <table className="min-w-full text-xs">
                            <thead>
                              <tr className="text-left uppercase tracking-wide text-slate-400">
                                <th className="py-1 font-medium">Account</th>
                                <th className="py-1 text-right font-medium">Debit</th>
                                <th className="py-1 text-right font-medium">Credit</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {entry.lines.map((line) => (
                                <tr key={line.id}>
                                  <td className="py-1.5">
                                    <span className="font-mono text-slate-500">{line.account.code}</span>{" "}
                                    <span className="text-slate-700">{line.account.name}</span>
                                    {line.description ? <span className="block text-[10px] text-slate-400">{line.description}</span> : null}
                                  </td>
                                  <td className="py-1.5 text-right tabular-nums">{Number(line.debit) ? money(line.debit) : ""}</td>
                                  <td className="py-1.5 text-right tabular-nums">{Number(line.credit) ? money(line.credit) : ""}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {!journalQuery.data?.data.length ? (
                  <div className="p-5">
                    <EmptyState title="No journal entries" />
                  </div>
                ) : null}
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          {has("finance:write") ? (
            <Card title="Manual journal" description="Posts a balanced two-line entry.">
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (invalid) return;
                  post.mutate();
                }}
              >
                <Field label="Date">
                  <Input type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} />
                </Field>
                <Field label="Memo">
                  <Input value={form.memo} onChange={(event) => setForm({ ...form, memo: event.target.value })} placeholder="Month-end accrual" />
                </Field>
                <Field label="Debit account">
                  <Select value={form.debitAccount} onChange={(event) => setForm({ ...form, debitAccount: event.target.value })}>
                    <option value="">Select account…</option>
                    {accounts.map((account) => (
                      <option key={account.id} value={account.code}>
                        {account.code} · {account.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Credit account">
                  <Select value={form.creditAccount} onChange={(event) => setForm({ ...form, creditAccount: event.target.value })}>
                    <option value="">Select account…</option>
                    {accounts.map((account) => (
                      <option key={account.id} value={account.code}>
                        {account.code} · {account.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Amount">
                  <Input type="number" min="0.01" step="0.01" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} />
                </Field>
                <Field label="Line description">
                  <TextArea rows={2} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
                </Field>
                {form.debitAccount && form.debitAccount === form.creditAccount ? (
                  <Notice>Debit and credit accounts must differ.</Notice>
                ) : null}
                <Button type="submit" className="w-full" disabled={invalid} loading={post.isPending}>
                  Post journal
                </Button>
                <p className="text-[11px] text-slate-400">
                  {debitAccount ? `Dr ${debitAccount.name}` : "Select a debit account"} ·{" "}
                  {creditAccount ? `Cr ${creditAccount.name}` : "Select a credit account"}
                </p>
              </form>
            </Card>
          ) : null}

          <Card title="Chart of accounts" padded={false}>
            {accountsQuery.isLoading ? (
              <div className="p-5">
                <LoadingBlock />
              </div>
            ) : (
              <div className="max-h-[28rem] overflow-y-auto">
                <DataTable
                  rows={accounts}
                  keyOf={(row) => row.id}
                  columns={[
                    { header: "Code", cell: (row) => <span className="font-mono text-xs text-slate-500">{row.code}</span> },
                    { header: "Account", cell: (row) => <span className="text-xs">{row.name}</span> },
                    { header: "Type", cell: (row) => <span className="text-[10px] uppercase text-slate-400">{row.type}</span> },
                  ]}
                />
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
