import type { Dashboard, ModuleContext } from "../../core/registry";
import { t } from "../../core/i18n";
import { Finance } from "./finance";

export function register({ plugin, dashboardPath }: ModuleContext): Dashboard {
  const finance = new Finance(plugin, dashboardPath);
  finance.register();
  return {
    openDashboard: () => finance.openDashboard(),
    settingsHint: t($ => $.settings.financeDetail),
  };
}
