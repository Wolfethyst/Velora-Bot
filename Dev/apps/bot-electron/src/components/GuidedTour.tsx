import { useEffect, useState } from "react";

export type GuidedTourStep = {
  title: string;
  description: string;
  page?: string;
  overlayTab?: "audience" | "broadcaster" | "chat" | "avatars";
};

const BACKUP_TOUR_STEPS: GuidedTourStep[] = [
  {
    title: "Welcome to Velora Bot Studio",
    description: "This quick tour will walk you through the key areas so you can start streaming with confidence."
  },
  {
    title: "Automation",
    description: "Build triggers and actions for chat, redeems, alerts, and custom workflows.",
    page: "automation"
  },
  {
    title: "Media and Overlays",
    description: "Use Media for your asset library and Overlay to configure on-stream visuals.",
    page: "media"
  },
  {
    title: "Overlay: Audience",
    description: "Audience overlay is what viewers see on stream for alerts and audience-facing visuals.",
    page: "overlay",
    overlayTab: "audience"
  },
  {
    title: "Overlay: Broadcaster",
    description: "Broadcaster overlay is your local control layer for alerts, jumpscares, and screen block actions.",
    page: "overlay",
    overlayTab: "broadcaster"
  },
  {
    title: "Overlay: Chat",
    description: "Chat overlay gives you a dedicated chat window and lets you style chat placement and appearance.",
    page: "overlay",
    overlayTab: "chat"
  },
  {
    title: "Overlay: Avatars",
    description: "Avatars overlay spawns viewer sprites from chat activity with configurable size, speed, and limits.",
    page: "overlay",
    overlayTab: "avatars"
  },
  {
    title: "Bot AI and TTS",
    description: "Fine-tune responses, voice output, and assistant behavior under Bot AI and TTS.",
    page: "bot"
  },
  {
    title: "Settings and Backup",
    description: "In Settings -> Data & Backup, export a full backup before major changes or when moving to a new machine.",
    page: "settings"
  },
  {
    title: "Support Me",
    description: "Also in Settings, open Support Me for links that support my channel directly.",
    page: "settings"
  },
  {
    title: "Support The Developer",
    description: "If Velora Bot Studio helps your stream, please support me by following on Velora, sending Volts, and sharing my channel. You can always find these links under Settings -> Support Me."
  }
];

type GuidedTourProps = {
  isOpen: boolean;
  onClose: () => void;
  tourSteps?: GuidedTourStep[];
  onStepChange?: (step: GuidedTourStep, index: number) => void;
};

export function GuidedTour({ isOpen, onClose, tourSteps = BACKUP_TOUR_STEPS, onStepChange }: GuidedTourProps) {
  const [currentStep, setCurrentStep] = useState(0);

  useEffect(() => {
    if (isOpen) {
      setCurrentStep(0);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const step = tourSteps[currentStep];
    if (step) {
      onStepChange?.(step, currentStep);
    }
  }, [currentStep, isOpen, onStepChange, tourSteps]);

  if (!isOpen) {
    return null;
  }

  const step = tourSteps[currentStep];
  if (!step) {
    return null;
  }

  const isLastStep = currentStep === tourSteps.length - 1;
  const isFirstStep = currentStep === 0;
  const dockTopLeft = currentStep > 0;

  const handleNext = () => {
    if (isLastStep) {
      onClose();
    } else {
      setCurrentStep((prev) => prev + 1);
    }
  };

  const handlePrev = () => {
    if (!isFirstStep) {
      setCurrentStep((prev) => prev - 1);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: isFirstStep ? "rgba(0, 0, 0, 0.45)" : "transparent",
        display: "flex",
        alignItems: dockTopLeft ? "flex-start" : "center",
        justifyContent: dockTopLeft ? "flex-start" : "center",
        zIndex: 9999,
        backdropFilter: isFirstStep ? "blur(2px)" : "none",
        padding: dockTopLeft ? "72px 0 0 18px" : "0",
        pointerEvents: "none"
      }}
    >
      <div
        style={{
          backgroundColor: "var(--bg)",
          border: "1px solid var(--border)",
          borderRadius: 12,
          padding: 24,
          maxWidth: 480,
          boxShadow: "0 20px 60px rgba(0, 0, 0, 0.3)",
          pointerEvents: "auto"
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: "var(--text)" }}>{step.title}</h2>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              color: "var(--muted)",
              cursor: "pointer",
              fontSize: 24,
              padding: 0,
              width: 24,
              height: 24,
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            ✕
          </button>
        </div>

        <p style={{ color: "var(--text)", lineHeight: 1.5, marginBottom: 24, fontSize: 14 }}>{step.description}</p>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            marginTop: 24
          }}
        >
          <div style={{ display: "flex", gap: 6 }}>
            {tourSteps.map((_, index) => (
              <div
                key={index}
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  backgroundColor: index === currentStep ? "var(--accent)" : "var(--border)",
                  opacity: index <= currentStep ? 1 : 0.5
                }}
              />
            ))}
          </div>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>
            {currentStep + 1} / {tourSteps.length}
          </span>
        </div>

        <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
          {!isFirstStep && (
            <button
              type="button"
              onClick={handlePrev}
              style={{
                padding: "8px 16px",
                border: "1px solid var(--border)",
                borderRadius: 6,
                background: "rgba(255, 255, 255, 0.05)",
                color: "var(--text)",
                cursor: "pointer",
                fontSize: 13,
                fontWeight: 500
              }}
            >
              Previous
            </button>
          )}
          <button
            type="button"
            onClick={handleNext}
            style={{
              padding: "8px 16px",
              border: "none",
              borderRadius: 6,
              background: "var(--accent)",
              color: "white",
              cursor: "pointer",
              fontSize: 13,
              fontWeight: 500,
              marginLeft: "auto"
            }}
          >
            {isLastStep ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
