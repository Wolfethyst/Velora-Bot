"use client";

import { ChatPanel } from "@/components/chat-panel";
import { StreamInfoPanel } from "@/components/stream-info-panel";
import { NavLink, useLocation } from "react-router-dom";

const studioModeRoutes = [
  ["Automation", "/actions"],
  ["Events", "/events"],
  ["Bot", "/bot"],
  ["Logs", "/logs"],
  ["Studio", "/studio"],
  ["Settings", "/settings"]
] as const;

export function DesktopShell({ children }: { children: React.ReactNode }): React.ReactElement {
  const location = useLocation();
  const pathname = location.pathname;

  if (pathname?.startsWith("/chat")) {
    return <main className="popout-frame">{children}</main>;
  }

  return (
    <main className="app-frame">
      <div className="studio-shell">
        <section className="studio-shell__main">
          <nav className="studio-mode-switch" aria-label="Studio mode switcher">
            {studioModeRoutes.map(([label, href]) => (
              <NavLink
                key={href}
                to={href}
                className={`studio-mode-switch__link${pathname === href ? " studio-mode-switch__link--active" : ""}`}
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <StreamInfoPanel compact />
          <section className="studio-shell__workspace">{children}</section>
        </section>
        <aside className="studio-shell__chat">
          <ChatPanel />
        </aside>
      </div>
    </main>
  );
}