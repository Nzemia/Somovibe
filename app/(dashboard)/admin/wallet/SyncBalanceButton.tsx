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

export default function SyncBalanceButton({
    currentBalance,
}: {
    currentBalance: number;
}) {
    const router = useRouter();
    const [showDialog, setShowDialog] = useState(false);
    const [actualBalance, setActualBalance] = useState(currentBalance.toString());
    const [isLoading, setIsLoading] = useState(false);

    const parsedBalance = Number(actualBalance);
    const isValidBalance =
        actualBalance.trim() !== "" &&
        Number.isInteger(parsedBalance) &&
        parsedBalance >= 0;

    const handleSync = async () => {
        if (!isValidBalance) {
            toast.error("Please enter a valid whole number (KES 0 or greater)");
            return;
        }

        setIsLoading(true);
        try {
            const res = await fetch("/api/admin/wallet/sync", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ actualBalance: parsedBalance }),
            });

            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.error || "Failed to sync balance");
            }

            toast.success(data.message || "Platform wallet synced with Safaricom balance");
            setShowDialog(false);
            router.refresh();
        } catch (error: unknown) {
            const msg = error instanceof Error ? error.message : "Failed to sync platform wallet";
            toast.error(msg);
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <>
            <Button
                variant="outline"
                size="lg"
                onClick={() => {
                    setActualBalance(currentBalance.toString());
                    setShowDialog(true);
                }}
            >
                <svg
                    className="w-4 h-4 mr-2"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                >
                    <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                    />
                </svg>
                Reset / Sync Balance
            </Button>

            <Dialog open={showDialog} onOpenChange={(open) => !isLoading && setShowDialog(open)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Sync Platform Wallet with Safaricom</DialogTitle>
                        <DialogDescription>
                            Reset the dashboard platform wallet balance to match the actual
                            available balance on your Safaricom M-Pesa dashboard.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-4 py-4">
                        <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-4 py-3">
                            <span className="text-sm text-muted-foreground">Current Dashboard Balance</span>
                            <span className="text-lg font-bold text-foreground">
                                KES {currentBalance.toLocaleString()}
                            </span>
                        </div>

                        <div>
                            <label className="text-sm font-medium text-foreground mb-2 block">
                                Actual Safaricom Balance (KES)
                            </label>
                            <Input
                                type="number"
                                min="0"
                                step="1"
                                value={actualBalance}
                                onChange={(e) => setActualBalance(e.target.value)}
                                placeholder="e.g. 45"
                                disabled={isLoading}
                            />
                            <p className="text-xs text-muted-foreground mt-1">
                                Withdrawals above this amount will be blocked before reaching M-Pesa.
                            </p>
                        </div>

                        {isValidBalance && parsedBalance !== currentBalance && (
                            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                                Balance will update from{" "}
                                <strong>KES {currentBalance.toLocaleString()}</strong> to{" "}
                                <strong>KES {parsedBalance.toLocaleString()}</strong>.
                            </div>
                        )}
                    </div>

                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => setShowDialog(false)}
                            disabled={isLoading}
                        >
                            Cancel
                        </Button>
                        <Button onClick={handleSync} disabled={isLoading || !isValidBalance}>
                            {isLoading ? "Syncing..." : "Update Balance"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}
