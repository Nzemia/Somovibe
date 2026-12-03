import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { buildWalletHistory, expireStaleWithdrawals, WalletHistoryItem } from "@/lib/wallet";
import WithdrawButton from "./WithdrawButton";
import SyncBalanceButton from "./SyncBalanceButton";
import { DashboardBackButton } from "@/components/DashboardBackButton";

export const dynamic = "force-dynamic";

function renderStatusBadge(item: WalletHistoryItem) {
    switch (item.status) {
        case "COMPLETED":
            return <Badge variant="default">Completed</Badge>;
        case "PENDING":
        case "PROCESSING":
            return (
                <Badge variant="secondary" className="bg-amber-100 text-amber-800 hover:bg-amber-100">
                    Processing
                </Badge>
            );
        case "FAILED":
        case "REFUNDED":
            return <Badge variant="destructive">Failed</Badge>;
    }
}

export default async function AdminWalletPage() {
    const user = await getCurrentUser();

    if (!user || user.role !== "ADMIN") {
        redirect("/admin/unauthorized");
    }

    await expireStaleWithdrawals(user.id);

    // Fetch wallet data, withdrawal requests, and completed withdrawal sum
    const [wallet, withdrawalRequests, completedWithdrawals] = await Promise.all([
        prisma.wallet.findUnique({
            where: { userId: user.id },
            include: {
                walletTransactions: {
                    orderBy: { createdAt: "desc" },
                    take: 50,
                },
            },
        }),
        prisma.withdrawalRequest.findMany({
            where: { userId: user.id },
            orderBy: { createdAt: "desc" },
            take: 50,
        }),
        prisma.withdrawalRequest.aggregate({
            where: { userId: user.id, status: "COMPLETED" },
            _sum: { amount: true },
        }),
    ]);

    // Calculate platform earnings
    const [totalPurchases, teacherVerifications] = await Promise.all([
        prisma.purchase.findMany({
            include: {
                pdf: {
                    select: { price: true },
                },
            },
        }),
        prisma.pendingPayment.count({
            where: {
                type: "TEACHER_VERIFICATION",
                status: "COMPLETED",
            },
        }),
    ]);

    type PurchaseWithPdf = typeof totalPurchases[number];
    const totalRevenue = totalPurchases.reduce(
        (sum: number, purchase: PurchaseWithPdf) => sum + purchase.pdf.price,
        0
    );
    const platformCommission = Math.floor(totalRevenue * 0.25);
    const verificationFees = teacherVerifications * 100;
    const totalPlatformEarnings = platformCommission + verificationFees;

    // Always use the actual DB wallet balance (never fall back to lifetime earnings on 0)
    const balance = wallet?.balance ?? 0;
    const totalWithdrawn = completedWithdrawals._sum.amount ?? 0;
    const historyItems = buildWalletHistory(
        wallet?.walletTransactions ?? [],
        withdrawalRequests,
        20
    );

    return (
        <div className="min-h-screen bg-background">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
                {/* Header */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-8 gap-4">
                    <div>
                        <h1 className="text-3xl font-bold text-foreground mb-2">Platform Wallet</h1>
                        <p className="text-muted-foreground">
                            Manage platform earnings, Safaricom balance sync, and withdrawals
                        </p>
                    </div>
                    <DashboardBackButton href="/admin" variant="admin" />
                </div>

                {/* Balance Card */}
                <Card className="mb-8 bg-linear-to-br from-primary/10 to-primary/5 border-primary/20">
                    <CardHeader>
                        <CardDescription>Available Balance (Synced with M-Pesa)</CardDescription>
                        <CardTitle className="text-5xl font-bold text-primary">
                            KES {balance.toLocaleString()}
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-wrap items-center gap-3">
                        <WithdrawButton balance={balance} phone={user.phone} />
                        <SyncBalanceButton currentBalance={balance} />
                    </CardContent>
                </Card>

                {/* Stats Grid */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
                    <Card>
                        <CardHeader className="pb-3">
                            <CardDescription>Total Platform Earnings</CardDescription>
                        </CardHeader>
                        <CardContent>
                            <p className="text-2xl font-bold text-foreground">
                                KES {totalPlatformEarnings.toLocaleString()}
                            </p>
                            <p className="text-xs text-muted-foreground mt-1">All time</p>
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader className="pb-3">
                            <CardDescription>Sales Commission (25%)</CardDescription>
                        </CardHeader>
                        <CardContent>
                            <p className="text-2xl font-bold text-foreground">
                                KES {platformCommission.toLocaleString()}
                            </p>
                            <p className="text-xs text-muted-foreground mt-1">
                                From {totalPurchases.length} sales
                            </p>
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader className="pb-3">
                            <CardDescription>Verification Fees</CardDescription>
                        </CardHeader>
                        <CardContent>
                            <p className="text-2xl font-bold text-green-600">
                                KES {verificationFees.toLocaleString()}
                            </p>
                            <p className="text-xs text-muted-foreground mt-1">
                                {teacherVerifications} teachers verified
                            </p>
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader className="pb-3">
                            <CardDescription>Total Withdrawn</CardDescription>
                        </CardHeader>
                        <CardContent>
                            <p className="text-2xl font-bold text-orange-600">
                                KES {totalWithdrawn.toLocaleString()}
                            </p>
                            <p className="text-xs text-muted-foreground mt-1">Completed M-Pesa payouts</p>
                        </CardContent>
                    </Card>
                </div>

                {/* Transaction History */}
                <Card>
                    <CardHeader>
                        <CardTitle>Transaction History</CardTitle>
                        <CardDescription>
                            Platform wallet transactions and M-Pesa withdrawal statuses
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        {historyItems.length === 0 ? (
                            <div className="text-center py-12">
                                <svg
                                    className="w-16 h-16 mx-auto text-muted-foreground mb-4"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                >
                                    <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth={2}
                                        d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
                                    />
                                </svg>
                                <h3 className="text-lg font-semibold text-foreground mb-2">
                                    No transactions yet
                                </h3>
                                <p className="text-muted-foreground">
                                    Transaction history will appear here
                                </p>
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>Date</TableHead>
                                            <TableHead>Type</TableHead>
                                            <TableHead>Amount</TableHead>
                                            <TableHead>Phone Number</TableHead>
                                            <TableHead>Status</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {historyItems.map((item) => {
                                            const isCredit = item.kind === "CREDIT";
                                            const isFailed =
                                                item.status === "FAILED" || item.status === "REFUNDED";

                                            return (
                                                <TableRow key={item.id}>
                                                    <TableCell className="text-muted-foreground">
                                                        {new Date(item.createdAt).toLocaleString()}
                                                    </TableCell>
                                                    <TableCell>
                                                        <div className="flex items-center space-x-2">
                                                            {isCredit ? (
                                                                <>
                                                                    <svg
                                                                        className="w-4 h-4 text-green-600"
                                                                        fill="none"
                                                                        viewBox="0 0 24 24"
                                                                        stroke="currentColor"
                                                                    >
                                                                        <path
                                                                            strokeLinecap="round"
                                                                            strokeLinejoin="round"
                                                                            strokeWidth={2}
                                                                            d="M12 4v16m8-8H4"
                                                                        />
                                                                    </svg>
                                                                    <span className="font-medium">Credit</span>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <svg
                                                                        className={`w-4 h-4 ${isFailed ? "text-destructive" : "text-orange-600"}`}
                                                                        fill="none"
                                                                        viewBox="0 0 24 24"
                                                                        stroke="currentColor"
                                                                    >
                                                                        <path
                                                                            strokeLinecap="round"
                                                                            strokeLinejoin="round"
                                                                            strokeWidth={2}
                                                                            d="M20 12H4"
                                                                        />
                                                                    </svg>
                                                                    <div>
                                                                        <span className="font-medium">Withdrawal</span>
                                                                        {isFailed && item.failureReason && (
                                                                            <p className="text-xs text-destructive max-w-xs truncate" title={item.failureReason}>
                                                                                {item.failureReason}
                                                                            </p>
                                                                        )}
                                                                        {item.status === "COMPLETED" && item.mpesaReceiptNumber && (
                                                                            <p className="text-xs text-muted-foreground font-mono">
                                                                                {item.mpesaReceiptNumber}
                                                                            </p>
                                                                        )}
                                                                    </div>
                                                                </>
                                                            )}
                                                        </div>
                                                    </TableCell>
                                                    <TableCell
                                                        className={`font-bold ${
                                                            isCredit
                                                                ? "text-green-600"
                                                                : isFailed
                                                                ? "text-muted-foreground line-through"
                                                                : "text-orange-600"
                                                        }`}
                                                    >
                                                        {isCredit ? "+" : isFailed ? "" : "-"}
                                                        KES {item.amount.toLocaleString()}
                                                    </TableCell>
                                                    <TableCell className="text-muted-foreground">
                                                        {item.phone ? (
                                                            <span className="font-mono text-sm">{item.phone}</span>
                                                        ) : (
                                                            <span className="text-gray-400">—</span>
                                                        )}
                                                    </TableCell>
                                                    <TableCell>{renderStatusBadge(item)}</TableCell>
                                                </TableRow>
                                            );
                                        })}
                                    </TableBody>
                                </Table>
                            </div>
                        )}
                    </CardContent>
                </Card>
            </div>
        </div>
    );
}
