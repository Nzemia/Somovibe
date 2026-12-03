"use client";

import WithdrawModalButton from "@/components/WithdrawModalButton";

export default function WithdrawButton({
    balance,
    phone,
}: {
    balance: number;
    phone: string | null;
}) {
    return (
        <WithdrawModalButton
            balance={balance}
            phone={phone}
            buttonLabel="Withdraw to M-Pesa"
            dialogTitle="Withdraw to M-Pesa"
            dialogDescription="Enter the amount you want to withdraw. Funds will be sent to your M-Pesa account."
            buttonClassName="flex-1 sm:flex-none"
        />
    );
}
