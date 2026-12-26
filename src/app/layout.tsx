import type { Metadata, Viewport } from "next";
import { Space_Grotesk, Space_Mono } from "next/font/google";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { ThemeScript } from "@skylab-kulubu/skylcn-ui";
import { documentTitleOf } from "@/config/account-routes";
import { EMBEDDED_APP_COOKIE, SESSION_COOKIE } from "@/server/auth/http";
import "./globals.css";
import "./account.css";

// skylcn-ui's tokens read the faces from these two variables.
const spaceGrotesk = Space_Grotesk({
  subsets: ["latin", "latin-ext"],
  variable: "--skylcn-font-sans",
  display: "swap",
});

// Only the TOTP secret and technical details are set in mono, so it is not preloaded on every page.
const spaceMono = Space_Mono({
  subsets: ["latin", "latin-ext"],
  weight: "400",
  variable: "--skylcn-font-mono",
  display: "swap",
  preload: false,
});

export const viewport: Viewport = {
  colorScheme: "dark light",
  // The page surface: skylcn-ui's dark --background, and on a phone its darker --sidebar (account.css)
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fdfcfa" },
    { media: "(prefers-color-scheme: dark) and (max-width: 768px)", color: "#0a0a0a" },
    { media: "(prefers-color-scheme: dark)", color: "#171717" },
  ],
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://my.yildizskylab.com"),
  title: {
    default: "Hesap Merkezi | SKY LAB",
    template: documentTitleOf("%s"),
  },
  description: "SKY LAB hesabını, giriş yöntemlerini ve oturumlarını yönet.",
  robots: { index: false, follow: false },
};

// SkyApp supplies the resolved colour at document start. Keep skylcn's motion setting
// and fallback theme. The embedded shell has no account menu to reapply a web preference.
const skyAppThemeScript = `(function () {
  if (window !== window.top) return;
  function sync() {
    const theme = window.__SKYAPP_THEME__;
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  }
  sync();
  window.addEventListener("skyapp:themechange", sync);
  window.addEventListener("pageshow", sync);
  document.addEventListener("visibilitychange", sync);
})();`;

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  // The reader's light/dark/system choice (skylcn-ui, as in the panel and İletişim), set before paint.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const jar = await cookies();
  const embedded = jar.get(EMBEDDED_APP_COOKIE)?.value === "skyapp" && jar.has(SESSION_COOKIE);

  return (
    <html lang="tr" className={`${spaceGrotesk.variable} ${spaceMono.variable}`} suppressHydrationWarning>
      <head>
        <ThemeScript nonce={nonce} />
        {embedded && <script nonce={nonce} dangerouslySetInnerHTML={{ __html: skyAppThemeScript }} />}
      </head>
      <body>{children}</body>
    </html>
  );
}
