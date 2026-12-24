import React from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  Blocks,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Factory,
  GitBranch,
  KeyRound,
  Layers,
  LogOut,
  Plug,
  Plus,
  Radio,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  FolderKanban,
} from "lucide-react";
import { OpenHandsLogoButton } from "#/components/shared/buttons/openhands-logo-button";
import { NavigationLink } from "#/components/shared/navigation-link";
import { getLockedCloudHost } from "#/api/agent-server-config";
import {
  automationListPath,
  getInterfaceCopy,
  hasAutomationInterface,
} from "#/manifests/automation-interface";
import { usePinnedHomeRoute } from "#/hooks/use-pinned-home-route";
import { SidebarCollapsedIconSlot } from "./sidebar-collapsed-icon-slot";
import { SidebarNavGroup } from "./sidebar-nav-group";
import { SidebarNavLink } from "./sidebar-nav-link";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { StyledTooltip } from "#/components/shared/buttons/styled-tooltip";
import { BackendSelector } from "#/components/features/backends/backend-selector";
import { BackendStatusDot } from "#/components/features/backends/backend-status-dot";
import { CommandMenuTrigger } from "#/components/features/command-menu/command-menu-trigger";
import { AgentCanvasVersionTile } from "#/components/features/settings/agent-canvas-version-tile";
import { SidebarConversationList } from "./sidebar-conversation-list";
import { SidebarOnboardingChecklist } from "./sidebar-onboarding-checklist";
import AutomationsIcon from "#/icons/automations.svg?react";
import {
  SIDEBAR_COLLAPSE_TOGGLE_OVERLAY_CLASS,
  SIDEBAR_COLLAPSED_LOGO_WRAPPER_CLASS,
  SIDEBAR_ICON_BUTTON_CLASS,
  SIDEBAR_ICON_SLOT_CLASS,
  SIDEBAR_ROW_INTERACTIVE_CLASS,
  sidebarHeaderRowClassName,
  sidebarNavLabelClassName,
  sidebarNavListClassName,
  sidebarNavRowClassName,
} from "./sidebar-layout";
import { useCanvasExtensionsRuntime } from "#/components/features/canvas-extensions/canvas-extensions-runtime";
import { useFactoriesSupported } from "#/hooks/query/use-factories";
import { ALWAYS_ON_PATH } from "#/constants/always-on";
import { FACTORIES_PATH } from "#/constants/factories";
import { useStandingLoops } from "#/hooks/use-standing-loops";
import { useFactoryContext } from "#/hooks/use-factory-context";
import { CanvasExtensionIcon } from "#/components/features/canvas-extensions/canvas-extension-icon";
import type { Backend } from "#/api/backend-registry/types";
import { useProjectsEnabled } from "#/hooks/query/use-projects";
import { useAutomationHealth } from "#/hooks/query/use-automation-health";
import { signOut } from "#/utils/local-vault";
import { logoutAccount } from "#/utils/control-plane";
import { useProjectView } from "#/hooks/query/use-conversation-project";
import { NEW_PROJECT_PATH, PROJECTS_PATH } from "#/utils/project-paths";
import { useNavigation } from "#/context/navigation-context";

const ICON_SIZE = 18;
const SIDEBAR_LOGO_WIDTH = 34;
const SIDEBAR_LOGO_HEIGHT = Math.round((SIDEBAR_LOGO_WIDTH * 30) / 46);

export interface SidebarRailBodyProps {
  collapsed: boolean;
  showCollapseToggle: boolean;
  showMobileCloseButton?: boolean;
  onCloseMobile?: () => void;
  collapseToggleLabel: string;
  onCollapse: () => void;
  onExpand: () => void;
  showCollapsedExpandButton: boolean;
  isExtensionsActive: boolean;
  currentPath: string;
  activeBackend: Backend;
  activeOrgId: string | null;
  activeBackendHealth: { isConnected: boolean | null } | undefined;
  collapsedBackendPopoverOpen: boolean;
  setCollapsedBackendPopoverOpen: (open: boolean) => void;
  collapsedBackendPopoverRef: React.RefObject<HTMLDivElement | null>;
  collapsedBackendCloseTimer: React.MutableRefObject<ReturnType<
    typeof setTimeout
  > | null>;
  onOpenAddBackend: () => void;
  onOpenManageBackends: () => void;
}

export function SidebarRailBody({
  collapsed,
  showCollapseToggle,
  showMobileCloseButton = false,
  onCloseMobile,
  collapseToggleLabel,
  onCollapse,
  onExpand,
  showCollapsedExpandButton,
  isExtensionsActive,
  currentPath,
  activeBackend,
  activeOrgId,
  activeBackendHealth,
  collapsedBackendPopoverOpen,
  setCollapsedBackendPopoverOpen,
  collapsedBackendPopoverRef,
  collapsedBackendCloseTimer,
  onOpenAddBackend,
  onOpenManageBackends,
}: SidebarRailBodyProps) {
  const { t } = useTranslation("openhands");
  const projectsEnabled = useProjectsEnabled();
  const inProject = useProjectView() !== undefined;
  const { navigate } = useNavigation();
  const { pages: canvasExtensionPages } = useCanvasExtensionsRuntime();
  const backendCloseTimerRef = collapsedBackendCloseTimer;
  const { isPinnedRoute, togglePinnedRoute } = usePinnedHomeRoute();
  const [backendMenuOpen, setBackendMenuOpen] = React.useState(false);
  const { isSupported: isFactoriesSupported } = useFactoriesSupported();
  // Automations stay hidden until the automation service answers a health check.
  const automationHealth = useAutomationHealth();
  const automationReady =
    hasAutomationInterface() && automationHealth.data?.status === "ok";
  const { loops } = useStandingLoops();
  // Setup and detail pages opened from a factory keep Factories selected.
  const inFactoryFlow = useFactoryContext() !== null && isFactoriesSupported;

  const buildPinAction = (path: string, testId: string) => {
    const pinned = isPinnedRoute(path);
    return {
      pinned,
      onToggle: () => togglePinnedRoute(path),
      label: pinned
        ? t(I18nKey.SIDEBAR$UNPIN_AS_HOME)
        : t(I18nKey.SIDEBAR$PIN_AS_HOME),
      testId,
    };
  };

  const isCloudBackend = activeBackend.kind === "cloud";
  // `org` is consumed by the cloud settings loader so the page opens on the
  // org that is active here instead of the cloud's last-used org.
  const cloudSettingsOrgQuery = activeOrgId
    ? `?org=${encodeURIComponent(activeOrgId)}`
    : "";
  const cloudSettingsUrl = isCloudBackend
    ? `${activeBackend.host.replace(/\/+$/, "")}/settings${cloudSettingsOrgQuery}`
    : null;
  // Locked-to-Cloud (SaaS / self-hosted OHE) serves the canvas at /canvas on
  // the cloud host itself, so cloud settings open in this tab and Back
  // returns here (OHE-3242). Standalone / Electron keep the new tab.
  const isLockedToCloud = getLockedCloudHost() !== null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={sidebarHeaderRowClassName(collapsed)}>
        <div
          className={cn(
            collapsed && showCollapseToggle
              ? SIDEBAR_COLLAPSED_LOGO_WRAPPER_CLASS
              : "flex min-w-0 shrink-0 items-center",
          )}
        >
          <div
            className={cn(
              !collapsed && "flex min-w-0 items-center",
              collapsed &&
                showCollapseToggle &&
                "flex h-full w-full items-center justify-start pl-2.5 transition-opacity duration-150",
              collapsed && showCollapsedExpandButton && "opacity-0",
            )}
          >
            <OpenHandsLogoButton
              logoWidth={SIDEBAR_LOGO_WIDTH}
              logoHeight={SIDEBAR_LOGO_HEIGHT}
              logoClassName="max-w-none"
              className={cn(SIDEBAR_ICON_SLOT_CLASS, "overflow-visible")}
            />
            {!collapsed ? (
              <span className="ml-2 shrink-0 text-xs-plus font-semibold tracking-tight text-contrast">
                smartoai.agents
              </span>
            ) : null}
          </div>
          {collapsed && showCollapseToggle ? (
            <button
              type="button"
              data-testid="sidebar-collapse-toggle"
              aria-pressed={collapsed}
              aria-label={collapseToggleLabel}
              onClick={onExpand}
              className={cn(
                SIDEBAR_COLLAPSE_TOGGLE_OVERLAY_CLASS,
                showCollapsedExpandButton
                  ? "opacity-100 pointer-events-auto"
                  : "opacity-0 pointer-events-none",
              )}
            >
              <ChevronRight width={14} height={14} />
            </button>
          ) : null}
        </div>
        {!collapsed && showCollapseToggle ? (
          <button
            type="button"
            data-testid="sidebar-collapse-toggle"
            aria-pressed={collapsed}
            aria-label={collapseToggleLabel}
            onClick={onCollapse}
            className={cn(
              "hidden md:inline-flex ml-auto",
              SIDEBAR_ICON_BUTTON_CLASS,
              "text-muted hover:text-contrast hover:bg-surface-raised",
            )}
          >
            <ChevronLeft width={14} height={14} />
          </button>
        ) : null}
        {!collapsed && showMobileCloseButton ? (
          <button
            type="button"
            data-testid="sidebar-mobile-drawer-close"
            onClick={onCloseMobile}
            aria-label={t(I18nKey.SIDEBAR$CLOSE_MENU)}
            className={cn(
              "inline-flex ml-auto",
              SIDEBAR_ICON_BUTTON_CLASS,
              "text-muted hover:text-contrast hover:bg-surface-raised",
            )}
          >
            <ChevronLeft width={14} height={14} />
          </button>
        ) : null}
      </div>

      {/* The rows scroll on a short window, so chats always keep their space. */}
      <nav
        className={cn(
          sidebarNavListClassName(collapsed),
          "min-h-0 shrink overflow-y-auto",
          collapsed ? "scrollbar-hide" : "sidebar-nav-fade custom-scrollbar",
        )}
      >
        {inProject ? (
          // A project has the sidebar to itself: the app's navigation gives
          // way to one row that leads back out to all projects.
          <SidebarNavLink
            to={PROJECTS_PATH}
            end
            label={t(I18nKey.PROJECTS$ALL_PROJECTS)}
            testId="sidebar-projects-link"
            collapsed={collapsed}
            icon={<ChevronLeft width={ICON_SIZE} height={ICON_SIZE} />}
          />
        ) : (
          <>
            <CommandMenuTrigger collapsed={collapsed} />
            <SidebarNavLink
              to="/conversations"
              end
              label={t(I18nKey.SIDEBAR$NEW_CHAT)}
              testId="sidebar-conversations-link"
              collapsed={collapsed}
              icon={<Plus width={ICON_SIZE} height={ICON_SIZE} />}
            />
            <SidebarNavGroup
              id="agents"
              label={t(I18nKey.SIDEBAR$GROUP_AGENTS)}
              collapsed={collapsed}
            >
              <SidebarNavLink
                to={ALWAYS_ON_PATH}
                label={t(I18nKey.SIDEBAR$ALWAYS_ON_AGENT)}
                testId="sidebar-always-on-link"
                collapsed={collapsed}
                icon={<Radio width={ICON_SIZE} height={ICON_SIZE} />}
                badge={
                  loops.length > 0 ? (
                    <span
                      data-testid="sidebar-always-on-live"
                      className="home-live-dot"
                    />
                  ) : null
                }
              />
              <SidebarNavLink
                to="/agents"
                label="Agent swarm"
                testId="sidebar-agents-link"
                collapsed={collapsed}
                forceInactive={currentPath === ALWAYS_ON_PATH}
                icon={<Layers width={ICON_SIZE} height={ICON_SIZE} />}
              />
              {/* The interface manifest owns this entry's label, so an absent
                manifest leaves the rail without it rather than with host copy. */}
              {automationReady && (
                <SidebarNavLink
                  to={automationListPath()}
                  label={getInterfaceCopy().sidebarLabel}
                  testId="sidebar-automations-link"
                  collapsed={collapsed}
                  forceInactive={inFactoryFlow}
                  icon={
                    <AutomationsIcon width={ICON_SIZE} height={ICON_SIZE} />
                  }
                  pinAction={buildPinAction(
                    automationListPath(),
                    "sidebar-pin-home-toggle-automations",
                  )}
                />
              )}
              {automationReady && isFactoriesSupported && (
                <SidebarNavLink
                  to={FACTORIES_PATH}
                  label={t(I18nKey.FACTORIES$NAV_LABEL)}
                  testId="sidebar-factories-link"
                  collapsed={collapsed}
                  forceActive={inFactoryFlow}
                  icon={<Factory width={ICON_SIZE} height={ICON_SIZE} />}
                />
              )}
              {projectsEnabled && (
                <SidebarNavLink
                  to={PROJECTS_PATH}
                  label={t(I18nKey.PROJECTS$TITLE)}
                  testId="sidebar-projects-link"
                  collapsed={collapsed}
                  icon={<FolderKanban width={ICON_SIZE} height={ICON_SIZE} />}
                  addAction={{
                    label: t(I18nKey.PROJECTS$NEW),
                    testId: "sidebar-new-project",
                    onClick: () => navigate(NEW_PROJECT_PATH),
                  }}
                />
              )}
            </SidebarNavGroup>
            <SidebarNavGroup
              id="tools"
              label={t(I18nKey.SIDEBAR$GROUP_TOOLS)}
              collapsed={collapsed}
            >
              <SidebarNavLink
                to="/import"
                label="Import repo"
                testId="sidebar-import-link"
                collapsed={collapsed}
                icon={<GitBranch width={ICON_SIZE} height={ICON_SIZE} />}
              />
              <SidebarNavLink
                to="/integrations"
                label="Integrations"
                testId="sidebar-integrations-link"
                collapsed={collapsed}
                icon={<Boxes width={ICON_SIZE} height={ICON_SIZE} />}
              />
              {/* One page for MCP connectors, plugins and skills, each in its own section. */}
              <SidebarNavLink
                to="/library"
                label="MCP & Skills"
                testId="sidebar-library-link"
                collapsed={collapsed}
                forceActive={isExtensionsActive}
                icon={<Blocks width={ICON_SIZE} height={ICON_SIZE} />}
              />
              <SidebarNavLink
                to="/skills"
                label={t(I18nKey.HOME$COMMAND_SKILLS_TITLE)}
                testId="sidebar-skills-link"
                collapsed={collapsed}
                icon={<Sparkles width={ICON_SIZE} height={ICON_SIZE} />}
              />
              <SidebarNavLink
                to="/mcp"
                label={t(I18nKey.HOME$COMMAND_CONNECTORS_TITLE)}
                testId="sidebar-connectors-link"
                collapsed={collapsed}
                icon={<Plug width={ICON_SIZE} height={ICON_SIZE} />}
              />
            </SidebarNavGroup>
            <SidebarNavGroup
              id="setup"
              label={t(I18nKey.SIDEBAR$GROUP_SETUP)}
              collapsed={collapsed}
            >
              <SidebarNavLink
                to="/providers"
                label="Providers"
                testId="sidebar-providers-link"
                collapsed={collapsed}
                icon={<KeyRound width={ICON_SIZE} height={ICON_SIZE} />}
              />
              <SidebarNavLink
                to="/security"
                label="Security scan"
                testId="sidebar-security-link"
                collapsed={collapsed}
                icon={<ShieldCheck width={ICON_SIZE} height={ICON_SIZE} />}
              />
              <SidebarNavLink
                to="/system-check"
                label="System check"
                testId="sidebar-health-link"
                collapsed={collapsed}
                icon={<Activity width={ICON_SIZE} height={ICON_SIZE} />}
              />
              {/* A cloud backend has its settings on its own site, behind the
                gear below; the icon rail has that gear for every backend. */}
              {!collapsed && !isCloudBackend ? (
                <SidebarNavLink
                  to="/settings"
                  label={t(I18nKey.SIDEBAR$SETTINGS)}
                  testId="sidebar-settings-link"
                  icon={<Settings width={ICON_SIZE} height={ICON_SIZE} />}
                />
              ) : null}
            </SidebarNavGroup>
            {canvasExtensionPages.map((page) => (
              <SidebarNavLink
                key={`${page.extension.name}:${page.contribution.id}`}
                to={page.href}
                label={page.contribution.nav_label || page.contribution.title}
                testId={`sidebar-canvas-extension-${page.extension.name}-${page.contribution.id}`}
                collapsed={collapsed}
                icon={
                  <CanvasExtensionIcon
                    extension={page.extension}
                    size={ICON_SIZE}
                  />
                }
              />
            ))}
          </>
        )}
      </nav>

      <SidebarConversationList collapsed={collapsed} />

      {collapsed && showCollapseToggle ? (
        <nav
          className={cn(
            sidebarNavListClassName(collapsed),
            "mt-auto pb-2 cursor-pointer",
          )}
        >
          <StyledTooltip
            content={t(I18nKey.SIDEBAR$SETTINGS)}
            placement="right"
          >
            {isCloudBackend && cloudSettingsUrl ? (
              <a
                href={cloudSettingsUrl}
                target={isLockedToCloud ? undefined : "_blank"}
                rel={isLockedToCloud ? undefined : "noopener noreferrer"}
                data-testid="collapsed-settings-link"
                aria-label={t(I18nKey.SIDEBAR$SETTINGS)}
                className={sidebarNavRowClassName({ collapsed: true })}
              >
                <SidebarCollapsedIconSlot active={false}>
                  <Settings width={ICON_SIZE} height={ICON_SIZE} />
                </SidebarCollapsedIconSlot>
                <span className={sidebarNavLabelClassName(true)}>
                  {t(I18nKey.SIDEBAR$SETTINGS)}
                </span>
              </a>
            ) : (
              <NavigationLink
                to="/settings"
                data-testid="collapsed-settings-link"
                aria-label={t(I18nKey.SIDEBAR$SETTINGS)}
                className={sidebarNavRowClassName({ collapsed: true })}
              >
                <SidebarCollapsedIconSlot
                  active={currentPath.startsWith("/settings")}
                >
                  <Settings width={ICON_SIZE} height={ICON_SIZE} />
                </SidebarCollapsedIconSlot>
                <span className={sidebarNavLabelClassName(true)}>
                  {t(I18nKey.SIDEBAR$SETTINGS)}
                </span>
              </NavigationLink>
            )}
          </StyledTooltip>
          <div
            className="relative"
            ref={collapsedBackendPopoverRef}
            onMouseEnter={() => {
              if (backendCloseTimerRef.current) {
                clearTimeout(backendCloseTimerRef.current);
                backendCloseTimerRef.current = null;
              }
              setCollapsedBackendPopoverOpen(true);
            }}
            onMouseLeave={() => {
              backendCloseTimerRef.current = setTimeout(
                () => setCollapsedBackendPopoverOpen(false),
                150,
              );
            }}
          >
            <button
              type="button"
              data-testid="collapsed-backend-selector-link"
              aria-label={t(I18nKey.BACKEND$MANAGE)}
              aria-expanded={collapsedBackendPopoverOpen}
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onMouseUp={(event) => event.stopPropagation()}
              className={cn(
                sidebarNavRowClassName({ collapsed: true }),
                "relative",
              )}
            >
              <SidebarCollapsedIconSlot active={collapsedBackendPopoverOpen}>
                <span className="relative inline-flex size-4.5 shrink-0 items-center justify-center">
                  <BackendStatusDot
                    isConnected={activeBackendHealth?.isConnected ?? null}
                    className="absolute -left-0.5 -top-0.5 z-1 pointer-events-none"
                  />
                  <Server width={ICON_SIZE} height={ICON_SIZE} />
                </span>
              </SidebarCollapsedIconSlot>
              <span className={sidebarNavLabelClassName(true)}>
                {t(I18nKey.BACKEND$MANAGE)}
              </span>
            </button>
            {collapsedBackendPopoverOpen ? (
              <div
                className="absolute sidebar-backend-popover-offset left-full pl-2.5 z-40 w-68"
                onClick={(event) => event.stopPropagation()}
              >
                <BackendSelector
                  sidebarCollapsed={collapsed}
                  hideTrigger
                  defaultOpen
                  openUpward
                  onSelectOption={() => setCollapsedBackendPopoverOpen(false)}
                  onOpenAddBackend={onOpenAddBackend}
                  onOpenManageBackends={onOpenManageBackends}
                />
              </div>
            ) : null}
          </div>
        </nav>
      ) : null}

      {!collapsed ? (
        <>
          {/* Keep the card's space while the backend menu covers it, so the
              list above doesn't jump when the menu opens on hover. */}
          <div
            className={cn(
              "mb-2 shrink-0 pr-2.5",
              backendMenuOpen && "invisible",
            )}
          >
            <SidebarOnboardingChecklist collapsed={collapsed} />
          </div>
          <div
            className={cn(
              "flex flex-col items-stretch max-w-none box-border shrink-0 gap-2",
              "-ml-2.5 sidebar-section-bleed-width border-t border-border pt-2 px-2.5",
            )}
          >
            <AgentCanvasVersionTile hideWhenUpToDate />
            <button
              type="button"
              data-testid="sidebar-sign-out"
              className={cn(
                sidebarNavRowClassName(),
                SIDEBAR_ROW_INTERACTIVE_CLASS.idle,
              )}
              onClick={() => {
                void logoutAccount().catch(() => undefined);
                signOut();
                navigate("/login", { replace: true });
              }}
            >
              <span className={SIDEBAR_ICON_SLOT_CLASS}>
                <LogOut width={ICON_SIZE} height={ICON_SIZE} />
              </span>
              <span className={sidebarNavLabelClassName(false)}>
                {t(I18nKey.BACKEND$DIGITALOCEAN_SIGN_OUT)}
              </span>
            </button>
            <BackendSelector
              sidebarCollapsed={collapsed}
              openUpward
              onMenuOpenChange={setBackendMenuOpen}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}
