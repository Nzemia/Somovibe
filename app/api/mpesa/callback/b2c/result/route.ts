import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { recordConfirmedWithdrawalDebitTx, releaseReservedFundsTx } from "@/lib/wallet";

export async function POST(req: Request) {
    try {
        const payload = await req.json();
        const result = payload.Result;

        if (!result) {
            console.error("No Result in B2C callback");
            return NextResponse.json({ ok: false });
        }

        const conversationIds = [
            result.ConversationID,
            result.OriginatorConversationID,
        ].filter((id): id is string => typeof id === "string" && id.length > 0);

        if (conversationIds.length === 0) {
            console.error("No conversation ID in B2C callback");
            return NextResponse.json({ ok: false });
        }

        const resultCode = result.ResultCode;
        const resultDesc = result.ResultDesc || "M-Pesa withdrawal failed";

        // Find withdrawal request
        const withdrawal = await prisma.withdrawalRequest.findFirst({
            where: { mpesaConversationId: { in: conversationIds } },
        });

        if (!withdrawal) {
            console.error("Withdrawal not found for conversation:", conversationIds);
            return NextResponse.json({ ok: false });
        }

        // Idempotency: ignore callbacks for already-finalized withdrawals
        if (withdrawal.status !== "PENDING" && withdrawal.status !== "PROCESSING") {
            if (resultCode === 0 && withdrawal.status === "FAILED") {
                console.error(
                    "Late M-Pesa B2C success callback received for already-failed withdrawal:",
                    withdrawal.id,
                    withdrawal.amount,
                    conversationIds
                );
            }
            return NextResponse.json({ ok: true });
        }

        // Success
        if (resultCode === 0) {
            const resultParameters: Array<{ Key?: string; Value?: unknown }> =
                result.ResultParameters?.ResultParameter || [];
            const receiptNumber = resultParameters.find(
                (p) => p.Key === "TransactionReceipt"
            )?.Value;

            await prisma.$transaction(async (tx) => {
                const updated = await tx.withdrawalRequest.updateMany({
                    where: {
                        id: withdrawal.id,
                        status: { in: ["PENDING", "PROCESSING"] },
                    },
                    data: {
                        status: "COMPLETED",
                        completedAt: new Date(),
                        mpesaReceiptNumber: receiptNumber ? String(receiptNumber) : null,
                        mpesaResponseCode: resultCode.toString(),
                    },
                });

                if (updated.count === 0) return;

                // Funds were already reserved from wallet.balance; now write the confirmed DEBIT entry
                await recordConfirmedWithdrawalDebitTx(tx, withdrawal.userId, withdrawal.amount);
            });
        } else {
            // Failed - restore reserved funds without writing a DEBIT/CREDIT pair
            await prisma.$transaction(async (tx) => {
                const updated = await tx.withdrawalRequest.updateMany({
                    where: {
                        id: withdrawal.id,
                        status: { in: ["PENDING", "PROCESSING"] },
                    },
                    data: {
                        status: "FAILED",
                        failureReason: resultDesc,
                        mpesaResponseCode: resultCode?.toString() ?? null,
                    },
                });

                if (updated.count === 0) return;

                await releaseReservedFundsTx(tx, withdrawal.userId, withdrawal.amount);
            });
        }

        return NextResponse.json({ ok: true });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Unknown error";
        console.error("B2C callback error:", error);
        return NextResponse.json({ ok: false, error: message });
    }
}
