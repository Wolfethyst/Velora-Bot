import { useEffect, useMemo, useState } from "react";
import { api, API_BASE } from "../lib/api";
import type { MediaFileEntry } from "../lib/types";

type MediaKind = "media" | "sound";

const FILTERS: Record<MediaKind, Array<{ name: string; extensions: string[] }>> = {
  media: [
    { name: "Media", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "mp4", "webm", "mov", "mp3", "wav", "ogg", "m4a", "flac", "aac"] }
  ],
  sound: [{ name: "Sound", extensions: ["mp3", "wav", "ogg", "m4a", "flac", "aac"] }]
};

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"]);
const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac"]);

function getFileExt(fileName: string): string {
  const idx = fileName.lastIndexOf(".");
  return idx >= 0 ? fileName.slice(idx).toLowerCase() : "";
}

function isImageFile(fileName: string): boolean {
  return IMAGE_EXTS.has(getFileExt(fileName));
}

function isVideoFile(fileName: string): boolean {
  return VIDEO_EXTS.has(getFileExt(fileName));
}

function isAudioFile(fileName: string): boolean {
  return AUDIO_EXTS.has(getFileExt(fileName));
}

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
  const [previewFile, setPreviewFile] = useState<string | null>(null);
  const [renamingFile, setRenamingFile] = useState<string | null>(null);
  const [newFileName, setNewFileName] = useState("");

  const load = async () => {
    try {
      const [mediaResult, soundResult] = await Promise.all([api.getMediaList(), api.getSoundList()]);
      setMediaFiles(mediaResult.files || []);
      setSoundFiles(soundResult.files || []);
      setStatus("Media library loaded.");
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setStatus(`Load error: ${errMsg}`);
      console.error("Media library load error:", err);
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

      setStatus(`Uploading ${result.fileName}...`);
      if (kind === "media") {
        const uploadResult = await api.uploadMedia(result.fileName, result.base64);
        if (!uploadResult.ok) {
          throw new Error(uploadResult.error || "Upload failed");
        }
      } else {
        const uploadResult = await api.uploadSound(result.fileName, result.base64);
        if (!uploadResult.ok) {
          throw new Error(uploadResult.error || "Upload failed");
        }
      }

      setStatus(`${kind === "media" ? "Media" : "Sound"} uploaded successfully.`);
      await load();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setStatus(`Upload error: ${errMsg}`);
      console.error("Upload error:", err);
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
      setPreviewFile(null);
      await load();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setStatus(`Delete error: ${errMsg}`);
      console.error("Delete error:", err);
    }
  };

  const rename = async (kind: MediaKind, oldFileName: string, newName: string) => {
    if (!newName.trim()) {
      setStatus("File name cannot be empty.");
      return;
    }
    try {
      await api.renameMedia(kind, oldFileName, newName);
      setStatus("File renamed successfully.");
      setRenamingFile(null);
      setNewFileName("");
      await load();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setStatus(`Rename error: ${errMsg}`);
      console.error("Rename error:", err);
    }
  };

  const entries = useMemo(() => (activeTab === "media" ? mediaFiles : soundFiles), [activeTab, mediaFiles, soundFiles]);
  const fileUrl = previewFile ? (activeTab === "media" ? `${API_BASE}/assets/media/${encodeURIComponent(previewFile)}` : `${API_BASE}/assets/sounds/${encodeURIComponent(previewFile)}`) : "";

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
              {renamingFile === entry.fileName ? (
                <div style={{ marginBottom: 8 }}>
                  <input
                    className="input"
                    type="text"
                    placeholder="New file name"
                    value={newFileName}
                    onChange={(e) => setNewFileName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        void rename(activeTab, entry.fileName, newFileName);
                      } else if (e.key === "Escape") {
                        setRenamingFile(null);
                        setNewFileName("");
                      }
                    }}
                  />
                  <div className="row-wrap" style={{ marginTop: 8, gap: 4 }}>
                    <button
                      className="btn primary"
                      type="button"
                      onClick={() => void rename(activeTab, entry.fileName, newFileName)}
                    >
                      Save
                    </button>
                    <button
                      className="btn"
                      type="button"
                      onClick={() => {
                        setRenamingFile(null);
                        setNewFileName("");
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                    <strong>{entry.fileName}</strong>
                    <span className="badge">{bytesLabel(entry.bytes)}</span>
                  </div>
                  <div style={{ marginTop: 8 }}>
                    <div className="row-wrap" style={{ gap: 4 }}>
                      {(isImageFile(entry.fileName) || isVideoFile(entry.fileName) || isAudioFile(entry.fileName)) && (
                        <button
                          className="btn"
                          type="button"
                          onClick={() => setPreviewFile(entry.fileName)}
                        >
                          {isImageFile(entry.fileName) ? "View" : isVideoFile(entry.fileName) ? "Play Video" : "Play Audio"}
                        </button>
                      )}
                      <button
                        className="btn"
                        type="button"
                        onClick={() => {
                          setRenamingFile(entry.fileName);
                          setNewFileName(entry.fileName);
                        }}
                      >
                        Rename
                      </button>
                      <button className="btn danger" type="button" onClick={() => void remove(activeTab, entry.fileName)}>
                        Delete
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          ))}
          {entries.length === 0 && <div className="muted">No files uploaded yet.</div>}
        </div>
      </div>

      {previewFile && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(0,0,0,0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 20
          }}
          onClick={() => setPreviewFile(null)}
        >
          <div
            style={{
              backgroundColor: "#1a1a1a",
              borderRadius: 8,
              padding: 20,
              maxWidth: "90vw",
              maxHeight: "90vh",
              overflow: "auto",
              position: "relative"
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              style={{
                position: "absolute",
                top: 10,
                right: 10,
                padding: "4px 8px",
                cursor: "pointer",
                backgroundColor: "#ff4444",
                border: "none",
                color: "white",
                borderRadius: 4,
                fontSize: 14
              }}
              onClick={() => setPreviewFile(null)}
            >
              Close
            </button>

            {isImageFile(previewFile) && (
              <img
                src={fileUrl}
                alt={previewFile}
                style={{ maxWidth: "100%", maxHeight: "80vh", borderRadius: 4 }}
              />
            )}

            {isVideoFile(previewFile) && (
              <video
                src={fileUrl}
                controls
                style={{ maxWidth: "100%", maxHeight: "80vh", borderRadius: 4 }}
                autoPlay
              />
            )}

            {isAudioFile(previewFile) && (
              <audio
                src={fileUrl}
                controls
                style={{ width: "100%", marginTop: 20 }}
                autoPlay
              />
            )}

            <div style={{ marginTop: 20, fontSize: 12, color: "#aaa" }}>
              {previewFile}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
