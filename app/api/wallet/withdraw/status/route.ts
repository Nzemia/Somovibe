import { prisma } from "@/lib/prisma";
import { requireAuth, handleAuthError } from "@/lib/apiAuth";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: Request) {
    try {
        const user = await requireAuth();
        const { searchParams } = new URL(req.url);
        const id = searchParams.get("id");

        if (!id) {
            return NextResponse.json({ error: "Withdrawal ID is required" }, { status: 400 });
        }

        const withdrawal = await prisma.withdrawalRequest.findUnique({
            where: { id },
            select: {
                id: true,
                userId: true,
                amount: true,
                phone: true,
                status: true,
                mpesaReceiptNumber: true,
                failureReason: true,
                createdAt: true,
                completedAt: true,
            },
        });

        if (!withdrawal) {
            return NextResponse.json({ error: "Withdrawal not found" }, { status: 404 });
        }

        if (withdrawal.userId !== user.id && user.role !== "ADMIN") {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        return NextResponse.json({
            id: withdrawal.id,
            amount: withdrawal.amount,
            phone: withdrawal.phone,
            status: withdrawal.status,
            mpesaReceiptNumber: withdrawal.mpesaReceiptNumber,
            failureReason: withdrawal.failureReason,
            createdAt: withdrawal.createdAt,
            completedAt: withdrawal.completedAt,
        });
    } catch (error) {
        return handleAuthError(error);
    }
}
