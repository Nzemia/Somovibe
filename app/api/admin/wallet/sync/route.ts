import { prisma } from "@/lib/prisma";
import { requireRole, handleAuthError } from "@/lib/apiAuth";
import { expireStaleWithdrawals } from "@/lib/wallet";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
    try {
        const admin = await requireRole("ADMIN");
        const body = await req.json();
        const actualBalance = Number(body?.actualBalance);

        if (!Number.isInteger(actualBalance) || actualBalance < 0) {
            return NextResponse.json(
                { error: "Please enter a valid whole number amount (KES 0 or greater)" },
                { status: 400 }
            );
        }

        await expireStaleWithdrawals(admin.id);

        const result = await prisma.$transaction(async (tx) => {
            const pendingWithdrawal = await tx.withdrawalRequest.findFirst({
                where: {
                    userId: admin.id,
                    status: { in: ["PENDING", "PROCESSING"] },
                },
            });

            if (pendingWithdrawal) {
                throw new Error("PENDING_WITHDRAWAL");
            }

            const existingWallet = await tx.wallet.findUnique({
                where: { userId: admin.id },
                select: { balance: true },
            });

            const previousBalance = existingWallet?.balance ?? 0;

            await tx.wallet.upsert({
                where: { userId: admin.id },
                update: { balance: actualBalance },
                create: { userId: admin.id, balance: actualBalance },
            });

            return { previousBalance, newBalance: actualBalance };
        });

        return NextResponse.json({
            message: `Platform wallet synced from KES ${result.previousBalance.toLocaleString()} to KES ${result.newBalance.toLocaleString()}`,
            ...result,
        });
    } catch (error: unknown) {
        if (error instanceof Error && error.message === "PENDING_WITHDRAWAL") {
            return NextResponse.json(
                { error: "Cannot reset balance while a withdrawal is still processing. Wait for it to finish first." },
                { status: 400 }
            );
        }
        return handleAuthError(error);
    }
}
