import { prisma } from "@/lib/prisma";
import { requireAuth, handleAuthError } from "@/lib/apiAuth";
import { NextResponse } from "next/server";
import { reserveWalletFundsTx, releaseReservedFundsTx, expireStaleWithdrawals } from "@/lib/wallet";
import { initiateB2CPayment } from "@/lib/mpesa";

const MIN_WITHDRAWAL = 10; // Minimum KES 10
const MAX_WITHDRAWAL = 150000; // Maximum KES 150,000

function extractB2CErrorMessage(error: unknown): string {
    if (!error) return "B2C initiation failed";
    if (typeof error === "string") return error;
    if (typeof error === "object") {
        const errObj = error as Record<string, unknown>;
        if (typeof errObj.errorMessage === "string" && errObj.errorMessage.trim()) {
            return errObj.errorMessage;
        }
        if (typeof errObj.ResponseDescription === "string" && errObj.ResponseDescription.trim()) {
            return errObj.ResponseDescription;
        }
        if (typeof errObj.message === "string" && errObj.message.trim()) {
            return errObj.message;
        }
        return JSON.stringify(error);
    }
    return String(error);
}

export async function POST(req: Request) {
    try {
        const user = await requireAuth();
        const { amount: rawAmount, phone: rawPhone } = await req.json();

        const amount = Number(rawAmount);

        // Validate integer amount
        if (!Number.isInteger(amount) || amount < MIN_WITHDRAWAL) {
            return NextResponse.json(
                { error: `Minimum withdrawal amount is KES ${MIN_WITHDRAWAL}` },
                { status: 400 }
            );
        }

        if (amount > MAX_WITHDRAWAL) {
            return NextResponse.json(
                { error: `Maximum withdrawal amount is KES ${MAX_WITHDRAWAL.toLocaleString()}` },
                { status: 400 }
            );
        }

        // Normalize phone: convert 07xx → 254xx, +254xx → 254xx
        let phone = typeof rawPhone === "string" ? rawPhone.replace(/\s+/g, "") : "";
        if (phone.startsWith("+")) phone = phone.slice(1);
        if (phone.startsWith("0")) phone = "254" + phone.slice(1);

        // Validate phone
        if (!phone || !/^254\d{9}$/.test(phone)) {
            return NextResponse.json(
                { error: "Please enter a valid phone number (e.g., 0712345678 or 254712345678)" },
                { status: 400 }
            );
        }

        // Expire any stale stuck withdrawals before checking for active pending ones
        await expireStaleWithdrawals(user.id);

        // Atomically check pending withdrawals, reserve balance, and create WithdrawalRequest
        let withdrawal;
        try {
            withdrawal = await prisma.$transaction(
                async (tx) => {
                    const pendingWithdrawal = await tx.withdrawalRequest.findFirst({
                        where: {
                            userId: user.id,
                            status: { in: ["PENDING", "PROCESSING"] },
                        },
                    });

                    if (pendingWithdrawal) {
                        throw new Error("PENDING_WITHDRAWAL");
                    }

                    await reserveWalletFundsTx(tx, user.id, amount);

                    return tx.withdrawalRequest.create({
                        data: {
                            userId: user.id,
                            amount,
                            phone,
                            status: "PROCESSING",
                        },
                    });
                },
                {
                    maxWait: 10000,
                    timeout: 20000,
                }
            );
        } catch (txError: unknown) {
            const txMsg = txError instanceof Error ? txError.message : "";
            if (txMsg === "PENDING_WITHDRAWAL") {
                return NextResponse.json(
                    { error: "You have a pending withdrawal. Please wait for it to complete before requesting another" },
                    { status: 400 }
                );
            }
            if (txMsg === "Insufficient balance") {
                return NextResponse.json(
                    { error: "You don't have enough funds in your wallet" },
                    { status: 400 }
                );
            }
            console.error("Reserve wallet error:", txMsg);
            return NextResponse.json(
                { error: "Unable to process withdrawal. Please try again" },
                { status: 500 }
            );
        }

        // Initiate M-Pesa B2C payment
        try {
            const b2cResult = await initiateB2CPayment(
                phone,
                amount,
                `Withdrawal - ${user.email}`
            );

            if (!b2cResult.success) {
                const failureReason = extractB2CErrorMessage(b2cResult.error);

                await prisma.$transaction(async (tx) => {
                    await releaseReservedFundsTx(tx, user.id, amount);
                    await tx.withdrawalRequest.update({
                        where: { id: withdrawal.id },
                        data: {
                            status: "FAILED",
                            failureReason,
                        },
                    });
                });

                console.error("B2C withdrawal failed:", JSON.stringify(b2cResult.error, null, 2));

                return NextResponse.json(
                    {
                        error: `Withdrawal failed (${failureReason}). Your balance was not deducted.`,
                    },
                    { status: 502 }
                );
            }

            // Update withdrawal with M-Pesa conversation ID
            const conversationId =
                b2cResult.data.ConversationID ||
                b2cResult.data.OriginatorConversationID ||
                null;

            const updatedWithdrawal = await prisma.withdrawalRequest.update({
                where: { id: withdrawal.id },
                data: {
                    mpesaConversationId: conversationId,
                },
            });

            return NextResponse.json({
                message: "Withdrawal request submitted. Waiting for M-Pesa confirmation...",
                withdrawal: updatedWithdrawal,
            });
        } catch (b2cError: unknown) {
            const axiosData =
                typeof b2cError === "object" && b2cError !== null && "response" in b2cError
                    ? (b2cError as { response?: { data?: unknown } }).response?.data
                    : undefined;
            const errMessage = b2cError instanceof Error ? b2cError.message : "B2C exception";
            console.error("B2C exception:", errMessage, axiosData);
            const failureReason = extractB2CErrorMessage(axiosData || errMessage);

            await prisma.$transaction(async (tx) => {
                await releaseReservedFundsTx(tx, user.id, amount);
                await tx.withdrawalRequest.update({
                    where: { id: withdrawal.id },
                    data: {
                        status: "FAILED",
                        failureReason,
                    },
                });
            });

            return NextResponse.json(
                {
                    error: "Withdrawal failed while contacting M-Pesa. Your balance was not deducted.",
                },
                { status: 502 }
            );
        }
    } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : error;
        console.error("Withdrawal error:", msg);
        return handleAuthError(error);
    }
}
