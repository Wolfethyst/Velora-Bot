"use client";

import { getEventTypes, testEvent } from "@/lib/api";
import { useEffect, useState } from "react";

interface EventType {
  type: string;
  description: string;
  example: any;
}

export default function EventsPage(): React.ReactElement {
  const [eventTypes, setEventTypes] = useState<EventType[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<string>("");
  const [testEventData, setTestEventData] = useState<string>("");
  const [testResult, setTestResult] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    (async () => {
      const result = await getEventTypes();
      if (result?.events) {
        setEventTypes(result.events);
        if (result.events.length > 0) {
          setSelectedEvent(result.events[0].type);
          setTestEventData(JSON.stringify(result.events[0].example, null, 2));
        }
      }
      setLoading(false);
    })();
  }, []);

  const handleTestEvent = async () => {
    if (!testEventData) return;

    try {
      setTesting(true);
      const eventData = JSON.parse(testEventData);
      const result = await testEvent(eventData);
      setTestResult(result);
    } catch (error) {
      setTestResult({ ok: false, error: "Invalid JSON" });
    } finally {
      setTesting(false);
    }
  };

  const selectedEventType = eventTypes.find((e) => e.type === selectedEvent);

  return (
    <div className="page-shell">
      <section className="card section-scroll">
        <h2>Events</h2>

        <div style={{ marginBottom: "1.5rem" }}>
          <h3>Types</h3>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: "1rem" }}>
            {eventTypes.map((event) => (
              <div
                key={event.type}
                style={{
                  padding: "1rem",
                  backgroundColor: "var(--surface)",
                  borderRadius: "8px",
                  border: `2px solid ${selectedEvent === event.type ? "var(--gold)" : "transparent"}`,
                  cursor: "pointer",
                  transition: "all 0.2s"
                }}
                onClick={() => {
                  setSelectedEvent(event.type);
                  setTestEventData(JSON.stringify(event.example, null, 2));
                  setTestResult(null);
                }}
              >
                <div style={{ fontWeight: "bold", marginBottom: "0.5rem", color: "var(--gold)" }}>{event.type}</div>
                <div style={{ fontSize: "0.9rem", color: "var(--text-secondary)" }}>{event.description}</div>
              </div>
            ))}
          </div>
        </div>

        {selectedEventType && (
          <div style={{ marginTop: "2rem", padding: "1rem", backgroundColor: "var(--surface)", borderRadius: "8px" }}>
            <h3>Test {selectedEventType.type}</h3>

            <div style={{ marginBottom: "1rem" }}>
              <label style={{ display: "block", marginBottom: "0.5rem", fontSize: "0.9rem" }}>Event JSON:</label>
              <textarea
                value={testEventData}
                onChange={(e) => setTestEventData(e.target.value)}
                style={{
                  width: "100%",
                  minHeight: "150px",
                  padding: "0.75rem",
                  backgroundColor: "var(--bg)",
                  border: "1px solid rgba(255, 255, 255, 0.1)",
                  borderRadius: "4px",
                  color: "var(--text)",
                  fontFamily: "monospace",
                  fontSize: "0.85rem",
                  resize: "vertical"
                }}
              />
            </div>

            <button
                onClick={handleTestEvent}
              disabled={testing || !testEventData}
              style={{
                padding: "0.75rem 1.5rem",
                backgroundColor: "var(--blue)",
                color: "var(--bg)",
                border: "none",
                borderRadius: "4px",
                cursor: testing ? "not-allowed" : "pointer",
                opacity: testing || !testEventData ? 0.5 : 1
              }}
            >
                {testing ? "Testing..." : "Test Event"}
            </button>

            {testResult && (
              <div style={{ marginTop: "1rem", padding: "1rem", backgroundColor: testResult.ok ? "rgba(5, 255, 22, 0.1)" : "rgba(255, 0, 0, 0.1)", borderRadius: "4px", border: `1px solid ${testResult.ok ? "var(--green)" : "var(--danger)"}` }}>
                <div style={{ fontWeight: "bold", marginBottom: "0.5rem" }}>
                  {testResult.ok ? "Test Successful" : "Test Failed"}
                </div>
                <div style={{ fontSize: "0.85rem", color: "var(--text-secondary)" }}>
                  <div>Matched: {testResult.matchedTriggers || 0}</div>
                  <div>Total Results: {testResult.totalResults?.length || 0}</div>
                  {testResult.dryRun && <div style={{ color: "var(--gold)", marginTop: "0.5rem" }}>Dry-run</div>}
                </div>
                {testResult.totalResults && testResult.totalResults.length > 0 && (
                  <div style={{ marginTop: "0.75rem", fontSize: "0.8rem" }}>
                    {testResult.totalResults.map((result: any, i: number) => (
                      <div key={i} style={{ padding: "0.5rem", backgroundColor: "var(--bg)", borderRadius: "4px", marginBottom: "0.25rem" }}>
                        <strong>{result.triggerId}</strong> - {result.matched ? "Matched" : "Not matched"} {result.result?.message && `(${result.result.message})`}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
