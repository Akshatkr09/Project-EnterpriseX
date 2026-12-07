import { Prisma } from "@prisma/client";
import { conflict, badRequest, notFound } from "../core/errors.js";
import { money, num, round2 } from "../core/money.js";
import { nextNumber } from "../core/sequence.js";

type Tx = Prisma.TransactionClient;

export interface JournalLineInput {
  accountCode: string;
  debit?: number;
  credit?: number;
  description?: string;
}

export interface PostJournalInput {
  organizationId: string;
  branchId?: string | null;
  date?: Date;
  memo: string;
  sourceType?: string;
  sourceId?: string;
  createdById: string;
  lines: JournalLineInput[];
}

export function validateJournalLines(lines: JournalLineInput[]) {
  if (lines.length < 2) throw badRequest("A journal entry needs at least two lines");
  let totalDebit = 0;
  let totalCredit = 0;
  for (const [index, line] of lines.entries()) {
    const debit = Number(line.debit ?? 0);
    const credit = Number(line.credit ?? 0);
    if (!line.accountCode) throw badRequest(`Line ${index + 1}: accountCode is required`);
    if (debit < 0 || credit < 0) throw badRequest(`Line ${index + 1}: amounts cannot be negative`);
    if (debit > 0 && credit > 0) {
      throw badRequest(`Line ${index + 1}: use either debit or credit, not both`);
    }
    if (debit === 0 && credit === 0) {
      throw badRequest(`Line ${index + 1}: debit or credit is required`);
    }
    totalDebit += debit;
    totalCredit += credit;
  }
  if (round2(totalDebit) !== round2(totalCredit)) {
    throw badRequest("Journal entry is not balanced", {
      totalDebit: round2(totalDebit),
      totalCredit: round2(totalCredit),
    });
  }
  if (round2(totalDebit) <= 0) throw badRequest("Journal entry total must be greater than zero");
  return { totalDebit: round2(totalDebit), totalCredit: round2(totalCredit) };
}

/**
 * Posts a balanced journal entry inside the caller's transaction. The caller
 * is responsible for the business transaction; if any later step fails the
 * journal is rolled back with it.
 */
export async function postJournal(tx: Tx, input: PostJournalInput) {
  const date = input.date ?? new Date();
  validateJournalLines(input.lines);

  const period = await tx.fiscalPeriod.findUnique({
    where: {
      organizationId_year_month: {
        organizationId: input.organizationId,
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
      },
    },
  });
  if (period?.status === "CLOSED") {
    throw conflict("The fiscal period is closed; this posting cannot be made");
  }
  if (!period) {
    await tx.fiscalPeriod.create({
      data: {
        organizationId: input.organizationId,
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
      },
    });
  }

  const codes = [...new Set(input.lines.map((line) => line.accountCode))];
  const accounts = await tx.account.findMany({
    where: { organizationId: input.organizationId, code: { in: codes } },
  });
  const byCode = new Map(accounts.map((account) => [account.code, account]));
  for (const code of codes) {
    if (!byCode.has(code)) throw notFound(`Account ${code} does not exist in this organization`);
    if (!byCode.get(code)!.isActive) throw conflict(`Account ${code} is inactive`);
  }

  const number = await nextNumber(tx, input.organizationId, "JOURNAL", "JE", date);
  return tx.journalEntry.create({
    data: {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      number,
      date,
      memo: input.memo,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      createdById: input.createdById,
      lines: {
        create: input.lines.map((line) => ({
          accountId: byCode.get(line.accountCode)!.id,
          description: line.description,
          debit: money(line.debit ?? 0),
          credit: money(line.credit ?? 0),
        })),
      },
    },
    include: { lines: { include: { account: true } } },
  });
}

export function journalTotals(entry: {
  lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>;
}) {
  return entry.lines.reduce(
    (acc, line) => ({
      debit: acc.debit + num(line.debit),
      credit: acc.credit + num(line.credit),
    }),
    { debit: 0, credit: 0 },
  );
}
