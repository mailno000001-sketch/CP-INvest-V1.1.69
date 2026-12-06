import { cn } from "@/lib/utils";

export function BrandLogo({
  className,
  imgClassName,
  alt = "CP INvest logo",
  priority = false,
}: {
  className?: string;
  imgClassName?: string;
  alt?: string;
  priority?: boolean;
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-lg",
        className,
      )}
    >
      <img
        src="/logo.png"
        alt={alt}
        width={64}
        height={64}
        decoding="async"
        fetchPriority={priority ? "high" : "auto"}
        className={cn("h-full w-full object-contain", imgClassName)}
      />
    </span>
  );
}
