import { ShellBrand } from "@/components/shell-brand";
import { loadShellApps } from "@/server/account-shell/apps";

/** The brand with the apps core lists for the person, once they are read; the layout streams it in. */
export async function ShellLauncher() {
  return <ShellBrand apps={await loadShellApps()} />;
}
