import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "#/utils/utils";

const STORAGE_KEY = "evercode-sidebar-closed-groups";

function readClosedGroups(): string[] {
  try {
    const stored: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    return Array.isArray(stored) ? stored.map(String) : [];
  } catch {
    return [];
  }
}

function writeClosedGroups(ids: string[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // The choice is only for this visit when the browser stores nothing.
  }
}

interface SidebarNavGroupProps {
  id: string;
  label: string;
  /** The icon rail has no room for a heading, so it shows every row. */
  collapsed: boolean;
  children: ReactNode;
}

/** A named group of sidebar rows that can be folded away to make room. */
export function SidebarNavGroup({
  id,
  label,
  collapsed,
  children,
}: SidebarNavGroupProps) {
  const [isOpen, setIsOpen] = useState(() => !readClosedGroups().includes(id));

  if (collapsed) return children;

  const toggle = () => {
    const others = readClosedGroups().filter((closed) => closed !== id);
    writeClosedGroups(isOpen ? [...others, id] : others);
    setIsOpen(!isOpen);
  };

  return (
    <div className="mt-2 flex flex-col gap-0.5">
      <button
        type="button"
        data-testid={`sidebar-group-${id}`}
        aria-expanded={isOpen}
        onClick={toggle}
        className="sidebar-group-label group flex h-6 w-full items-center gap-1 px-2.5 text-text-dim hover:text-contrast"
      >
        <span className="truncate">{label}</span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3 shrink-0 transition-transform motion-reduce:transition-none",
            isOpen
              ? "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
              : "-rotate-90",
          )}
        />
      </button>
      {isOpen ? children : null}
    </div>
  );
}
