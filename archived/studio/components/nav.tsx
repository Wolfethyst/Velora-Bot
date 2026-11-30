"use client";

import { NavLink, useLocation } from "react-router-dom";

const routes = [
  ["Overview", "/overview"],
  ["Automation", "/actions"],
  ["Commands", "/commands"],
  ["Events", "/events"],
  ["Bot", "/bot"],
  ["Studio", "/studio"],
  ["Logs", "/logs"],
  ["Settings", "/settings"]
] as const;

export function Nav(): React.ReactElement {
  const location = useLocation();
  const pathname = location.pathname;

  return (
    <nav className="top-nav">
      {routes.map(([label, href]) => (
        <NavLink
          key={href}
          to={href}
          className={`top-nav__link${pathname === href ? " top-nav__link--active" : ""}`}
        >
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
