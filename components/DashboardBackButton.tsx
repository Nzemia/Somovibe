import Link from "next/link";

export function DashboardBackButton({
    href,
    label = "Back",
    variant = "admin",
}: {
    href: string;
    label?: string;
    variant?: "admin" | "student" | "teacher";
}) {
    const classes =
        variant === "admin"
            ? "inline-flex items-center gap-1.5 px-4 py-2 border border-border bg-card text-foreground font-medium rounded-lg hover:bg-accent transition-colors text-sm self-start sm:self-auto"
            : "inline-flex items-center gap-1.5 px-4 py-2.5 border border-[#d1e8dc] text-[#008c43] font-semibold rounded-xl hover:bg-[#f0faf5] transition-colors text-sm self-start sm:self-auto";

    return (
        <Link href={href} className={classes}>
            <svg
                className="w-4 h-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
            >
                <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.5}
                    d="M15 19l-7-7 7-7"
                />
            </svg>
            {label}
        </Link>
    );
}
