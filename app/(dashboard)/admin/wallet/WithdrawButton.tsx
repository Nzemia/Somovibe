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
            buttonLabel="Withdraw Platform Earnings"
            dialogTitle="Withdraw Platform Earnings"
            dialogDescription="Withdraw platform commission and verification fees to M-Pesa."
        />
    );
}
