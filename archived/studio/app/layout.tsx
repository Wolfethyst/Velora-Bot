import type { Metadata } from "next";
import { DesktopShell } from "@/components/desktop-shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "Velora Studio",
  description: "OBS-like production workspace for Velora.tv"
};

export default function RootLayout({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <html lang="en">
      <body>
        <DesktopShell>{children}</DesktopShell>
      </body>
    </html>
  );
}
