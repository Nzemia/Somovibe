import { Prisma, TransactionType, WithdrawalStatus } from "@prisma/client";
import { prisma } from "./prisma";

// Original function for standalone use
export async function creditWallet(userId: string, amount: number) {
    await prisma.$transaction(
        async (tx) => {
            await creditWalletTx(tx, userId, amount);
        },
        {
            maxWait: 10000, // 10s
            timeout: 20000, // 20s
        }
    );
}

// Transaction-aware helper function
export async function creditWalletTx(tx: Prisma.TransactionClient, userId: string, amount: number) {
    const wallet = await tx.wallet.upsert({
        where: { userId },
        update: { balance: { increment: amount } },
        create: { userId, balance: amount },
    });

    await tx.walletTransaction.create({
        data: {
            walletId: wallet.id,
            amount,
            type: "CREDIT",
        },
    });
}

export async function debitWallet(userId: string, amount: number) {
    await prisma.$transaction(
        async (tx) => {
            const wallet = await tx.wallet.findUnique({
                where: { userId },
            });

            if (!wallet || wallet.balance < amount) {
                throw new Error("Insufficient balance");
            }

            await tx.wallet.update({
                where: { userId },
                data: { balance: { decrement: amount } },
            });

            await tx.walletTransaction.create({
                data: {
                    walletId: wallet.id,
                    amount,
                    type: "DEBIT",
                },
            });
        },
        {
            maxWait: 10000, // 10s
            timeout: 20000, // 20s
        }
    );
}

export async function refundWallet(userId: string, amount: number) {
    await creditWallet(userId, amount);
}

// Reserve funds without writing a DEBIT ledger entry until M-Pesa confirms B2C completion.
export async function reserveWalletFundsTx(
    tx: Prisma.TransactionClient,
    userId: string,
    amount: number
) {
    const updated = await tx.wallet.updateMany({
        where: {
            userId,
            balance: { gte: amount },
        },
        data: {
            balance: { decrement: amount },
        },
    });

    if (updated.count === 0) {
        throw new Error("Insufficient balance");
    }
}

// Restore reserved balance when a withdrawal fails or times out without creating a fake CREDIT row.
export async function releaseReservedFundsTx(
    tx: Prisma.TransactionClient,
    userId: string,
    amount: number
) {
    await tx.wallet.upsert({
        where: { userId },
        update: { balance: { increment: amount } },
        create: { userId, balance: amount },
    });
}

// Record the DEBIT ledger entry once M-Pesa confirms the withdrawal succeeded.
export async function recordConfirmedWithdrawalDebitTx(
    tx: Prisma.TransactionClient,
    userId: string,
    amount: number
) {
    const wallet = await tx.wallet.findUnique({
        where: { userId },
        select: { id: true },
    });

    if (!wallet) {
        throw new Error("Wallet not found");
    }

    await tx.walletTransaction.create({
        data: {
            walletId: wallet.id,
            amount,
            type: "DEBIT",
        },
    });
}

export const STALE_WITHDRAWAL_TIMEOUT_MS = 60 * 1000; // 60 seconds

/**
 * Automatically fails PENDING/PROCESSING withdrawals that never received an M-Pesa callback
 * within STALE_WITHDRAWAL_TIMEOUT_MS, restoring the reserved wallet balance atomically.
 */
export async function expireStaleWithdrawals(userId: string): Promise<number> {
    const cutoff = new Date(Date.now() - STALE_WITHDRAWAL_TIMEOUT_MS);

    const staleWithdrawals = await prisma.withdrawalRequest.findMany({
        where: {
            userId,
            status: { in: ["PENDING", "PROCESSING"] },
            createdAt: { lt: cutoff },
        },
        select: { id: true, amount: true },
    });

    if (staleWithdrawals.length === 0) return 0;

    let expiredCount = 0;

    for (const w of staleWithdrawals) {
        await prisma.$transaction(async (tx) => {
            const updated = await tx.withdrawalRequest.updateMany({
                where: {
                    id: w.id,
                    status: { in: ["PENDING", "PROCESSING"] },
                },
                data: {
                    status: "FAILED",
                    failureReason: "Timed out waiting for M-Pesa confirmation",
                },
            });

            if (updated.count === 0) return;

            await releaseReservedFundsTx(tx, userId, w.amount);
            expiredCount++;
        });
    }

    return expiredCount;
}

export interface WalletTxInput {
    id: string;
    amount: number;
    type: TransactionType;
    createdAt: Date;
}

export interface WithdrawalReqInput {
    id: string;
    amount: number;
    phone: string;
    status: WithdrawalStatus;
    mpesaReceiptNumber: string | null;
    failureReason: string | null;
    createdAt: Date;
}

export interface WalletHistoryItem {
    id: string;
    kind: "CREDIT" | "WITHDRAWAL";
    amount: number;
    phone: string | null;
    status: WithdrawalStatus;
    mpesaReceiptNumber: string | null;
    failureReason: string | null;
    createdAt: Date;
}

/**
 * Merges WalletTransaction rows with WithdrawalRequest rows so:
 * - Each withdrawal appears once with its real status (PROCESSING/COMPLETED/FAILED/REFUNDED).
 * - Legacy failed withdrawals that wrote a DEBIT + refund CREDIT pair do not clutter the table.
 */
export function buildWalletHistory(
    walletTransactions: WalletTxInput[],
    withdrawalRequests: WithdrawalReqInput[],
    limit: number = 20
): WalletHistoryItem[] {
    const debitTxs = walletTransactions.filter((tx) => tx.type === "DEBIT");
    const creditTxs = walletTransactions.filter((tx) => tx.type === "CREDIT");

    const consumedDebitIds = new Set<string>();
    const hiddenRefundCreditIds = new Set<string>();

    // Match each withdrawal request (newest first) to at most one legacy DEBIT transaction
    // and, for failed/refunded withdrawals, its matching automatic refund CREDIT transaction.
    for (const w of withdrawalRequests) {
        const wTime = new Date(w.createdAt).getTime();

        let bestDebit: WalletTxInput | null = null;
        let bestDiff = Infinity;

        for (const d of debitTxs) {
            if (consumedDebitIds.has(d.id) || d.amount !== w.amount) continue;
            const dTime = new Date(d.createdAt).getTime();
            const diff = Math.abs(dTime - wTime);
            // Legacy debitWallet ran just before withdrawalRequest.create
            if (diff <= 60_000 && diff < bestDiff) {
                bestDebit = d;
                bestDiff = diff;
            }
        }

        if (bestDebit) {
            consumedDebitIds.add(bestDebit.id);

            if (w.status === "FAILED" || w.status === "REFUNDED") {
                const debitTime = new Date(bestDebit.createdAt).getTime();
                // Look for the automatic refund CREDIT created shortly after the failed debit
                const matchingRefund = creditTxs.find((c) => {
                    if (hiddenRefundCreditIds.has(c.id) || c.amount !== w.amount) return false;
                    const cTime = new Date(c.createdAt).getTime();
                    return cTime >= debitTime && cTime - debitTime <= 15 * 60_000;
                });

                if (matchingRefund) {
                    hiddenRefundCreditIds.add(matchingRefund.id);
                }
            }
        }
    }

    const items: WalletHistoryItem[] = [];

    for (const w of withdrawalRequests) {
        items.push({
            id: `withdrawal-${w.id}`,
            kind: "WITHDRAWAL",
            amount: w.amount,
            phone: w.phone,
            status: w.status,
            mpesaReceiptNumber: w.mpesaReceiptNumber,
            failureReason: w.failureReason,
            createdAt: new Date(w.createdAt),
        });
    }

    for (const tx of creditTxs) {
        if (hiddenRefundCreditIds.has(tx.id)) continue;
        items.push({
            id: tx.id,
            kind: "CREDIT",
            amount: tx.amount,
            phone: null,
            status: "COMPLETED",
            mpesaReceiptNumber: null,
            failureReason: null,
            createdAt: new Date(tx.createdAt),
        });
    }

    for (const tx of debitTxs) {
        if (consumedDebitIds.has(tx.id)) continue;
        items.push({
            id: tx.id,
            kind: "WITHDRAWAL",
            amount: tx.amount,
            phone: null,
            status: "COMPLETED",
            mpesaReceiptNumber: null,
            failureReason: null,
            createdAt: new Date(tx.createdAt),
        });
    }

    items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    return items.slice(0, limit);
}

