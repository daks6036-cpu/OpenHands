import { NavLink } from "react-router";
import { Bot, Home, KeyRound, PlugZap, Settings } from "lucide-react";

const TABS = [
  { to: "/conversations", label: "Home", icon: Home, end: true },
  { to: "/agents", label: "Agents", icon: Bot },
  { to: "/providers", label: "Keys", icon: KeyRound },
  { to: "/library", label: "MCP", icon: PlugZap },
  { to: "/settings", label: "Settings", icon: Settings },
] as const;

/**
 * Bottom tab bar for phones. Tablets and desktops use the sidebar. The bar
 * gives one thumb-reachable tap to the main sections on a small screen.
 */
export function MobileTabBar() {
  return (
    <nav
      data-testid="mobile-tab-bar"
      aria-label="Main sections"
      className="ec-mobile-tabbar"
    >
      {TABS.map((tab) => {
        const Icon = tab.icon;
        return (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={"end" in tab ? tab.end : undefined}
            data-testid={`mobile-tab-${tab.label.toLowerCase()}`}
            className={({ isActive }) =>
              `ec-mobile-tab ${isActive ? "ec-mobile-tab-active" : ""}`
            }
          >
            <Icon className="size-[18px]" aria-hidden="true" />
            <span>{tab.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}
