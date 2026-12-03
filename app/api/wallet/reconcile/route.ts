import { prisma } from "@/lib/prisma";
import { requireAuth, handleAuthError } from "@/lib/apiAuth";
import { NextResponse } from "next/server";
import { creditWallet } from "@/lib/wallet";
import { getPlatformAdminId } from "@/lib/platformAdmin";

export async function POST() {
    try {
        const user = await requireAuth();

        // Only admins and teachers can reconcile
        if (user.role !== "ADMIN" && user.role !== "TEACHER") {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 403 }
            );
        }

        const platformAdminId = await getPlatformAdminId();

        // Get all completed purchases with their PDF prices and teacher IDs
        const purchases = await prisma.purchase.findMany({
            include: {
                pdf: {
                    select: { price: true, teacherId: true },
                },
            },
        });

        // Calculate expected balances per user
        const expectedBalances: Record<string, number> = {};

        for (const purchase of purchases) {
            const teacherShare = Math.floor(purchase.pdf.price * 0.75);

            // Teacher earnings
            expectedBalances[purchase.pdf.teacherId] =
                (expectedBalances[purchase.pdf.teacherId] || 0) + teacherShare;
        }

        // Get all existing wallets
        const wallets = await prisma.wallet.findMany();
        const walletMap: Record<string, { id: string; balance: number }> = {};
        for (const w of wallets) {
            walletMap[w.userId] = { id: w.id, balance: w.balance };
        }

        // Count only completed or in-flight withdrawals so failed withdrawals never understate balance
        const withdrawalRequests = await prisma.withdrawalRequest.findMany({
            where: {
                status: { in: ["COMPLETED", "PROCESSING", "PENDING"] },
            },
            select: {
                userId: true,
                amount: true,
            },
        });

        const totalWithdrawnOrReserved: Record<string, number> = {};
        for (const w of withdrawalRequests) {
            totalWithdrawnOrReserved[w.userId] =
                (totalWithdrawnOrReserved[w.userId] || 0) + w.amount;
        }

        // Reconcile teacher wallets (platform admin wallet tracks real Safaricom balance via manual sync)
        let reconciled = 0;
        const details: Array<{
            userId: string;
            previousBalance: number;
            expectedBalance: number;
            credited: number;
        }> = [];

        for (const [userId, expectedTotal] of Object.entries(expectedBalances)) {
            if (platformAdminId && userId === platformAdminId) {
                continue;
            }
            if (user.role === "TEACHER" && userId !== user.id) {
                continue;
            }

            const currentWallet = walletMap[userId];
            const withdrawn = totalWithdrawnOrReserved[userId] || 0;

            const expectedCurrentBalance = expectedTotal - withdrawn;
            const actualBalance = currentWallet?.balance || 0;

            if (expectedCurrentBalance > actualBalance) {
                const amountToCredit = expectedCurrentBalance - actualBalance;
                await creditWallet(userId, amountToCredit);
                reconciled++;
                details.push({
                    userId,
                    previousBalance: actualBalance,
                    expectedBalance: expectedCurrentBalance,
                    credited: amountToCredit,
                });
            }
        }

        return NextResponse.json({
            message: `Reconciliation complete. ${reconciled} wallet(s) updated.`,
            reconciled,
            details,
        });
    } catch (error: unknown) {
        console.error("Reconciliation error:", error);
        return handleAuthError(error);
    }
}
