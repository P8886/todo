/** Todo 的桌面与手机导航、主题切换和退出登录。 */
import Link, { NavLink } from '@/components/router-link';
import { useRouter } from '@/lib/router';
import { ListTodo, CalendarDays, Settings, Sun, Moon, LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/lib/theme-provider';
import { toast } from '@/components/ui/sonner';
import { RenewletBrandMark } from '@/components/brand/renewlet-brand-mark';
import { getHeaderDesktopNavLinkClass, getHeaderMobileNavLinkClass, headerLayout } from '@/components/header-layout';
import { authClient } from '@/lib/auth-client';
import { useI18n } from '@/i18n/I18nProvider';
import type { MessageKey } from '@/i18n/messages';
import { RouteProgress } from '@/components/route-progress';

type NavIconKey = "tasks" | "calendar" | "settings";

/** 导航项配置：路径 / 文案 / 图标 key。 */
const navItems: Array<{ path: string; labelKey: MessageKey; icon: NavIconKey }> = [
  { path: '/tasks', labelKey: 'nav.tasks', icon: "tasks" },
  { path: '/calendar', labelKey: 'nav.calendar', icon: "calendar" },
  { path: '/settings', labelKey: 'nav.settings', icon: "settings" },
];

function renderNavIcon(icon: NavIconKey, className: string) {
  switch (icon) {
    case "tasks":
      return <ListTodo className={className} />;
    case "calendar":
      return <CalendarDays className={className} />;
    case "settings":
      return <Settings className={className} />;
  }
}

/** 全局待办导航与账号操作。 */
export function Header() {
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const { t } = useI18n();

  /**
   * Header 是全局快捷开关，只写本机偏好；账户级外观草稿必须从 Settings 页外观控件产生。
   */
  const handleToggleTheme = () => {
    const nextTheme = resolvedTheme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
  };

  /** 退出登录：清理本地认证会话并回到 /login。 */
  const handleLogout = async () => {
    try {
      await authClient.signOut();
      toast.success(t("header.logoutSuccessTitle"));
      router.replace('/login');
    } catch {
      toast.error(t("header.logoutFailedTitle"), { description: t("error.generic") });
    }
  };

  return (
    <header className={headerLayout.shell} data-testid="app-header">
      <RouteProgress />
      <div className={headerLayout.inner} data-testid="app-header-inner">
        <div className={headerLayout.primaryCluster}>
          <div className={headerLayout.brandCluster}>
            <RenewletBrandMark size="sm" href="/" data-testid="app-header-brand-mark" />
            <div className={headerLayout.brandTextGroup}>
              <Link
                href="/"
                className={headerLayout.brandTitleLink}
              >
                <h1 className={headerLayout.brandTitle}>Todo</h1>
              </Link>
            </div>
          </div>

          <nav className={headerLayout.desktopNav} data-testid="app-header-desktop-nav">
            {navItems.map((item) => (
              <NavLink
                key={item.path}
                href={item.path}
                end={item.path === "/"}
                title={t(item.labelKey)}
                className={({ isActive }) => getHeaderDesktopNavLinkClass(isActive)}
              >
                {renderNavIcon(item.icon, headerLayout.desktopNavIcon)}
                <span className={headerLayout.desktopNavLabel}>{t(item.labelKey)}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className={headerLayout.actions} data-testid="app-header-actions">
          <Button
            variant="ghost"
            size="icon"
            onClick={handleToggleTheme}
            className="h-9 w-9"
          >
            <Sun className="h-4 w-4 -rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
            <Moon className="absolute h-4 w-4 rotate-0 scale-100 transition-all dark:rotate-90 dark:scale-0" />
            <span className="sr-only">{t("header.toggleTheme")}</span>
          </Button>

          <Button
            variant="ghost"
            size="icon"
            onClick={handleLogout}
            className="h-9 w-9 text-muted-foreground hover:text-destructive"
            title={t("header.logout")}
          >
            <LogOut className="h-4 w-4" />
            <span className="sr-only">{t("header.logout")}</span>
          </Button>
        </div>
      </div>

      {/* 移动端导航 */}
      <nav className={headerLayout.mobileNav} data-testid="app-header-mobile-nav">
        {navItems.map((item) => (
          <NavLink
            key={item.path}
            href={item.path}
            end={item.path === "/"}
            className={({ isActive }) => getHeaderMobileNavLinkClass(isActive)}
          >
            {renderNavIcon(item.icon, headerLayout.mobileNavIcon)}
            {t(item.labelKey)}
          </NavLink>
        ))}
      </nav>
    </header>
  );
}
