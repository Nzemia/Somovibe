import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { releaseReservedFundsTx } from "@/lib/wallet";

export async function POST(req: Request) {
    try {
        const payload = await req.json();
        const result = payload.Result;

        if (!result) {
            return NextResponse.json({ ok: false });
        }

        const conversationIds = [
            result.ConversationID,
            result.OriginatorConversationID,
        ].filter((id): id is string => typeof id === "string" && id.length > 0);

        if (conversationIds.length === 0) {
            return NextResponse.json({ ok: false });
        }

        // Find withdrawal request
        const withdrawal = await prisma.withdrawalRequest.findFirst({
            where: { mpesaConversationId: { in: conversationIds } },
        });

        if (!withdrawal) {
            console.error("Withdrawal not found for timeout:", conversationIds);
            return NextResponse.json({ ok: false });
        }

        // Idempotency: ignore timeouts for already-finalized withdrawals
        if (withdrawal.status !== "PENDING" && withdrawal.status !== "PROCESSING") {
            return NextResponse.json({ ok: true });
        }

        // Mark as failed and restore reserved funds atomically
        await prisma.$transaction(async (tx) => {
            const updated = await tx.withdrawalRequest.updateMany({
                where: {
                    id: withdrawal.id,
                    status: { in: ["PENDING", "PROCESSING"] },
                },
                data: {
                    status: "FAILED",
                    failureReason: "Request timeout",
                },
            });

            if (updated.count === 0) return;

            await releaseReservedFundsTx(tx, withdrawal.userId, withdrawal.amount);
        });

        return NextResponse.json({ ok: true });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Unknown error";
        console.error("B2C timeout callback error:", error);
        return NextResponse.json({ ok: false, error: message });
    }
}
