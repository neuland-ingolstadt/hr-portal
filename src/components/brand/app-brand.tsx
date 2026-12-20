import { NeulandLogo } from "#/components/brand/neuland-logo";
import { NeulandPalm } from "#/components/brand/neuland-palm";
import { cn } from "#/lib/utils";

type AppBrandProps = {
	/** Collapsed sidebar: palm only, so the rail stays narrow. */
	collapsed?: boolean;
	/** Hide the product label on the smallest screens (Connect header pattern). */
	hideProductOnMobile?: boolean;
	className?: string;
	logoClassName?: string;
};

/** Wordmark + HR, matching Connect’s logo + product label. */
export function AppBrand({
	collapsed = false,
	hideProductOnMobile = false,
	className,
	logoClassName,
}: AppBrandProps) {
	if (collapsed) {
		return (
			<NeulandPalm
				className={cn("h-7 w-auto shrink-0 text-foreground", className)}
			/>
		);
	}

	return (
		<span className={cn("flex min-w-0 items-center gap-3", className)}>
			<NeulandLogo
				className={cn("h-7 w-auto shrink-0 text-foreground", logoClassName)}
			/>
			<span
				data-sidebar-label
				className={cn(
					"font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-muted-foreground",
					hideProductOnMobile && "hidden sm:inline",
				)}
			>
				HR
			</span>
		</span>
	);
}
