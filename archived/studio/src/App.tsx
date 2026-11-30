import { AuthGate } from "@/components/auth-gate";
import { DesktopShell } from "@/components/desktop-shell";
import ActionsPage from "@/app/actions/page";
import BotPage from "@/app/bot/page";
import ChatPopoutPage from "@/app/chat/page";
import CommandsPage from "@/app/commands/page";
import EventsPage from "@/app/events/page";
import LogsPage from "@/app/logs/page";
import OverviewPage from "@/app/overview/page";
import SettingsPage from "@/app/settings/page";
import StudioPage from "@/app/studio/page";
import TriggerMapsPage from "@/app/trigger-maps/page";
import TriggersPage from "@/app/triggers/page";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

export function App(): React.ReactElement {
  return (
    <AuthGate>
      <BrowserRouter>
        <DesktopShell>
          <Routes>
            <Route path="/" element={<Navigate to="/actions" replace />} />
            <Route path="/overview" element={<OverviewPage />} />
            <Route path="/actions" element={<ActionsPage />} />
            <Route path="/commands" element={<CommandsPage />} />
            <Route path="/events" element={<EventsPage />} />
            <Route path="/bot" element={<BotPage />} />
            <Route path="/logs" element={<LogsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/triggers" element={<TriggersPage />} />
            <Route path="/trigger-maps" element={<TriggerMapsPage />} />
            <Route path="/studio" element={<StudioPage />} />
            <Route path="/chat" element={<ChatPopoutPage />} />
            <Route path="*" element={<Navigate to="/actions" replace />} />
          </Routes>
        </DesktopShell>
      </BrowserRouter>
    </AuthGate>
  );
}