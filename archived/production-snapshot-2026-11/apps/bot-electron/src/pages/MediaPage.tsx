import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { MediaFileEntry } from "../lib/types";

type MediaKind = "media" | "sound";

const FILTERS: Record<MediaKind, Array<{ name: string; extensions: string[] }>> = {
  media: [
    { name: "Media", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "mp4", "webm", "mov", "mp3", "wav", "ogg", "m4a", "flac", "aac"] }
  ],
  sound: [{ name: "Sound", extensions: ["mp3", "wav", "ogg", "m4a", "flac", "aac"] }]
};

function bytesLabel(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

export function MediaPage() {
  const [mediaFiles, setMediaFiles] = useState<MediaFileEntry[]>([]);
  const [soundFiles, setSoundFiles] = useState<MediaFileEntry[]>([]);
  const [status, setStatus] = useState("Ready");
  const [activeTab, setActiveTab] = useState<MediaKind>("media");

  const load = async () => {
    try {
      const [mediaResult, soundResult] = await Promise.all([api.getMediaList(), api.getSoundList()]);
      setMediaFiles(mediaResult.files || []);
      setSoundFiles(soundResult.files || []);
      setStatus("Media library loaded.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const upload = async (kind: MediaKind) => {
    if (!window.veloraDesktop?.openFile) {
      setStatus("File dialog is only available in desktop mode.");
      return;
    }

    try {
      const result = await window.veloraDesktop.openFile(FILTERS[kind]);
      if (result.canceled) {
        return;
      }

      if (kind === "media") {
        await api.uploadMedia(result.fileName, result.base64);
      } else {
        await api.uploadSound(result.fileName, result.base64);
      }

      setStatus(`${kind === "media" ? "Media" : "Sound"} uploaded.`);
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const remove = async (kind: MediaKind, fileName: string) => {
    try {
      if (kind === "media") {
        await api.deleteMedia(fileName);
      } else {
        await api.deleteSound(fileName);
      }
      setStatus("File deleted.");
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const entries = useMemo(() => (activeTab === "media" ? mediaFiles : soundFiles), [activeTab, mediaFiles, soundFiles]);

  return (
    <div className="page-grid">
      <div className="panel">
        <div className="row-wrap" style={{ justifyContent: "space-between" }}>
          <strong>Media Library</strong>
          <span className="muted">{status}</span>
        </div>

        <div className="row-wrap" style={{ marginTop: 10 }}>
          <button className={`btn ${activeTab === "media" ? "primary" : ""}`} type="button" onClick={() => setActiveTab("media")}>
            Media ({mediaFiles.length})
          </button>
          <button className={`btn ${activeTab === "sound" ? "primary" : ""}`} type="button" onClick={() => setActiveTab("sound")}>
            Sounds ({soundFiles.length})
          </button>
          <button className="btn" type="button" onClick={() => void load()}>
            Refresh
          </button>
          <button className="btn primary" type="button" onClick={() => void upload(activeTab)}>
            Upload {activeTab === "media" ? "Media" : "Sound"}
          </button>
        </div>
      </div>

      <div className="panel">
        <div className="list">
          {entries.map((entry) => (
            <div key={entry.fileName} className="list-item">
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <strong>{entry.fileName}</strong>
                <span className="badge">{bytesLabel(entry.bytes)}</span>
              </div>
              <div style={{ marginTop: 8 }}>
                <button className="btn danger" type="button" onClick={() => void remove(activeTab, entry.fileName)}>
                  Delete
                </button>
              </div>
            </div>
          ))}
          {entries.length === 0 && <div className="muted">No files uploaded yet.</div>}
        </div>
      </div>
    </div>
  );
}
