import type { ReactNode } from "react";
import { cn } from "#/utils/utils";
import { useTilt } from "./use-tilt";

interface TiltCardProps {
  children: ReactNode;
  className?: string;
  maxDeg?: number;
}

/** A card that leans toward the pointer in 3D. Flat under reduced motion. */
export function TiltCard({ children, className, maxDeg }: TiltCardProps) {
  const { ref, onPointerMove, onPointerLeave } =
    useTilt<HTMLDivElement>(maxDeg);
  return (
    <div
      ref={ref}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      className={cn("ec-tilt", className)}
    >
      {children}
    </div>
  );
}
