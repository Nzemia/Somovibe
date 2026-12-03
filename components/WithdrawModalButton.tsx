"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 35; // Wait up to ~70s so 60s server timeout resolves cleanly

export default function WithdrawModalButton({
    balance,
    phone,
    buttonLabel,
    dialogTitle,
    dialogDescription,
    buttonClassName,
}: {
    balance: number;
    phone: string | null;
    buttonLabel: string;
    dialogTitle: string;
    dialogDescription: string;
    buttonClassName?: string;
}) {
    const router = useRouter();
    const [showDialog, setShowDialog] = useState(false);
    const [amount, setAmount] = useState("");
    const [phoneNumber, setPhoneNumber] = useState(phone || "");
    const [isLoading, setIsLoading] = useState(false);
    const [statusNote, setStatusNote] = useState<string | null>(null);
    const [errorNote, setErrorNote] = useState<string | null>(null);

    const pollWithdrawalStatus = async (withdrawalId: string) => {
        for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));

            try {
                const statusRes = await fetch(
                    `/api/wallet/withdraw/status?id=${encodeURIComponent(withdrawalId)}`,
                    { cache: "no-store" }
                );
                if (!statusRes.ok) continue;

                const statusData = await statusRes.json();

                if (statusData.status === "COMPLETED") {
                    const receiptMsg = statusData.mpesaReceiptNumber
                        ? ` (Receipt: ${statusData.mpesaReceiptNumber})`
                        : "";
                    toast.success(`Withdrawal completed${receiptMsg}`);
                    setShowDialog(false);
                    setAmount("");
                    setStatusNote(null);
                    router.refresh();
                    return;
                }

                if (statusData.status === "FAILED" || statusData.status === "REFUNDED") {
                    const reason =
                        statusData.failureReason ||
                        "Withdrawal failed on M-Pesa. Your wallet balance has been restored.";
                    toast.error(reason);
                    setStatusNote(null);
                    setErrorNote(reason);
                    router.refresh();
                    return;
                }
            } catch {
                // Transient network error while polling; keep trying
            }
        }

        toast.info("Withdrawal is still processing with M-Pesa. Check transaction history shortly.");
        setShowDialog(false);
        setAmount("");
        setStatusNote(null);
        router.refresh();
    };

    const handleWithdraw = async () => {
        const withdrawAmount = Number(amount);

        if (!Number.isInteger(withdrawAmount) || withdrawAmount < 10) {
            toast.error("Minimum withdrawal amount is KES 10 (whole number)");
            return;
        }

        if (withdrawAmount > balance) {
            toast.error("Insufficient balance");
            return;
        }

        if (!phoneNumber || phoneNumber.replace(/\s/g, "").length < 9) {
            toast.error("Please enter a valid phone number");
            return;
        }

        // Format phone number
        let formattedPhone = phoneNumber.replace(/\s/g, "");
        if (formattedPhone.startsWith("0")) {
            formattedPhone = "254" + formattedPhone.substring(1);
        } else if (formattedPhone.startsWith("+254")) {
            formattedPhone = formattedPhone.substring(1);
        } else if (!formattedPhone.startsWith("254")) {
            formattedPhone = "254" + formattedPhone;
        }

        setIsLoading(true);
        setErrorNote(null);
        setStatusNote("Submitting withdrawal request to M-Pesa...");

        try {
            const res = await fetch("/api/wallet/withdraw", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    amount: withdrawAmount,
                    phone: formattedPhone,
                }),
            });

            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.error || "Withdrawal failed");
            }

            if (data.withdrawal?.id) {
                setStatusNote("Waiting for M-Pesa confirmation (times out after 60s if no response)...");
                router.refresh();
                await pollWithdrawalStatus(data.withdrawal.id);
            } else {
                toast.info(data.message || "Withdrawal submitted. Check transaction history shortly.");
                setShowDialog(false);
                setAmount("");
                setStatusNote(null);
                router.refresh();
            }
        } catch (error: unknown) {
            const msg = error instanceof Error ? error.message : "Failed to process withdrawal";
            setStatusNote(null);
            setErrorNote(msg);
            toast.error(msg);
            router.refresh();
        } finally {
            setIsLoading(false);
        }
    };

    const handleOpenChange = (open: boolean) => {
        if (isLoading) return; // Prevent closing mid-flight while waiting on M-Pesa
        setShowDialog(open);
        if (!open) {
            setErrorNote(null);
            setStatusNote(null);
        }
    };

    return (
        <>
            <Button
                onClick={() => {
                    setErrorNote(null);
                    setStatusNote(null);
                    setShowDialog(true);
                }}
                disabled={balance <= 0}
                className={buttonClassName}
                size="lg"
            >
                <svg
                    className="w-5 h-5 mr-2"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                >
                    <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
                    />
                </svg>
                {buttonLabel}
            </Button>

            <Dialog open={showDialog} onOpenChange={handleOpenChange}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{dialogTitle}</DialogTitle>
                        <DialogDescription>{dialogDescription}</DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4 py-4">
                        <div>
                            <label className="text-sm font-medium text-foreground mb-2 block">
                                Available Balance
                            </label>
                            <div className="text-2xl font-bold text-primary">
                                KES {balance.toLocaleString()}
                            </div>
                        </div>

                        <div>
                            <label className="text-sm font-medium text-foreground mb-2 block">
                                Withdrawal Amount
                            </label>
                            <Input
                                type="number"
                                value={amount}
                                onChange={(e) => setAmount(e.target.value)}
                                placeholder="Enter amount"
                                min="10"
                                step="1"
                                max={balance}
                                disabled={isLoading}
                            />
                            <p className="text-xs text-muted-foreground mt-1">
                                Minimum: KES 10 | Maximum: KES {balance.toLocaleString()}
                            </p>
                        </div>

                        <div>
                            <label className="text-sm font-medium text-foreground mb-2 block">
                                M-Pesa Phone Number
                            </label>
                            <Input
                                type="tel"
                                value={phoneNumber}
                                onChange={(e) => setPhoneNumber(e.target.value)}
                                placeholder="254712345678 or 0712345678"
                                disabled={isLoading}
                            />
                            <p className="text-xs text-muted-foreground mt-1">
                                Format: 254XXXXXXXXX or 07XXXXXXXX
                            </p>
                        </div>

                        {statusNote && (
                            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800">
                                {statusNote}
                            </div>
                        )}

                        {errorNote && (
                            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                                {errorNote}
                            </div>
                        )}
                    </div>

                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => handleOpenChange(false)}
                            disabled={isLoading}
                        >
                            Cancel
                        </Button>
                        <Button onClick={handleWithdraw} disabled={isLoading}>
                            {isLoading ? "Confirming..." : "Withdraw"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}
