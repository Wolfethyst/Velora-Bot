import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import type { ActionItem, AuthStatus, MediaFileEntry, RedeemItem, SubActionItem, TriggerMap } from "../lib/types";

type EditableSubAction = {
  id?: string;
  type: string;
  enabled: boolean;
  config: Record<string, unknown>;
};

type EditableAction = {
  id?: string;
  name: string;
  groupName: string;
  description: string;
  enabled: boolean;
  cooldownSec: number;
  subActions: EditableSubAction[];
};

const EVENT_OPTIONS = [
  { value: "chat.message", label: "Chat Message" },
  { value: "chat.first_words", label: "First Chat Message" },
  { value: "voice.command", label: "Voice Command" },
  { value: "channel.follow", label: "Channel Follow" },
  { value: "channel.subscribe", label: "Channel Subscribe" },
  { value: "channel.redeem", label: "Reward Redeem" }
] as const;

const SUB_ACTION_OPTIONS = [
  { value: "chat.send", label: "Send Chat Message" },
  { value: "sound.play", label: "Play Sound" },
  { value: "webhook.post", label: "Send Webhook" },
  { value: "obs.control", label: "Control OBS" },
  { value: "clip.create", label: "Create Clip" },
  { value: "variable.set", label: "Set Variable" },
  { value: "variable.increment", label: "Increase Variable" },
  { value: "ai.reply", label: "AI Reply" },
  { value: "chat.moderate", label: "Moderate Chat" },
  { value: "stream.update", label: "Update Stream Info" },
  { value: "overlay.alert", label: "Overlay Alert" },
  { value: "overlay.image", label: "Show Overlay Image" },
  { value: "overlay.video", label: "Show Overlay Video" },
  { value: "broadcaster.jumpscare", label: "Broadcaster Jumpscare" },
  { value: "broadcaster.block", label: "Broadcaster Block" },
  { value: "broadcaster.alert", label: "Broadcaster Alert" },
  { value: "tts.speak", label: "Speak TTS" }
] as const;

const EVENT_LABELS: ReadonlyMap<string, string> = new Map<string, string>(EVENT_OPTIONS.map((item) => [item.value, item.label]));
const SUB_ACTION_LABELS: ReadonlyMap<string, string> = new Map<string, string>(SUB_ACTION_OPTIONS.map((item) => [item.value, item.label]));

const MEDIA_UPLOAD_FILTERS = [{ name: "Media", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg", "mp4", "webm", "mov", "mp3", "wav", "ogg", "m4a", "flac", "aac"] }];
const SOUND_UPLOAD_FILTERS = [{ name: "Audio", extensions: ["mp3", "wav", "ogg", "m4a", "flac", "aac"] }];

const OPERATORS = [
  "contains",
  "equals",
  "not_equals",
  "starts_with",
  "ends_with",
  "regex",
  "gt",
  "gte",
  "lt",
  "lte",
  "exists"
] as const;

function operatorLabel(operator: string): string {
  switch (operator) {
    case "equals":
      return "is";
    case "not_equals":
      return "is not";
    case "starts_with":
      return "starts with";
    case "ends_with":
      return "ends with";
    case "contains":
      return "contains";
    case "regex":
      return "matches";
    case "gt":
      return ">";
    case "gte":
      return ">=";
    case "lt":
      return "<";
    case "lte":
      return "<=";
    case "exists":
      return "exists";
    default:
      return operator;
  }
}

const EMPTY_ACTION: EditableAction = {
  name: "",
  groupName: "",
  description: "",
  enabled: true,
  cooldownSec: 0,
  subActions: [{ type: "chat.send", enabled: true, config: { message: "Hello from Velora" } }]
};

function toEditableSubAction(subAction: SubActionItem): EditableSubAction {
  return {
    ...(subAction.id ? { id: subAction.id } : {}),
    type: subAction.type,
    enabled: subAction.enabled ?? true,
    config: subAction.config || {}
  };
}

function toEditableAction(action: ActionItem): EditableAction {
  return {
    id: action.id,
    name: action.name,
    groupName: action.groupName || "",
    description: action.description || "",
    enabled: action.enabled ?? true,
    cooldownSec: action.cooldownSec ?? 0,
    subActions: (action.subActions || []).map(toEditableSubAction)
  };
}

function defaultSubActionConfig(type: string): Record<string, unknown> {
  switch (type) {
    case "chat.send":
      return { message: "Hey chat!" };
    case "sound.play":
      return { path: "" };
    case "webhook.post":
      return { url: "https://example.com/webhook", method: "POST" };
    case "overlay.alert":
    case "broadcaster.alert":
      return { message: "Alert fired", durationMs: 4000 };
    case "overlay.image":
    case "overlay.video":
      return { src: "", durationMs: 5000 };
    case "broadcaster.jumpscare":
      return { path: "", soundPath: "", durationMs: 3000, audioOnly: false };
    case "broadcaster.block":
      return { text: "BLOCKED", durationMs: 5000, imagePath: "" };
    case "tts.speak":
      return { text: "Hello from TTS" };
    default:
      return {};
  }
}

function defaultConditionForEvent(eventType: string): { field: string; operator: string; value: string } {
  if (eventType === "channel.redeem") {
    return { field: "reward", operator: "equals", value: "" };
  }
  if (eventType === "chat.first_words") {
    return { field: "", operator: "equals", value: "per_stream" };
  }
  if (eventType === "voice.command") {
    return { field: "message", operator: "contains", value: "" };
  }
  if (eventType === "channel.follow" || eventType === "channel.subscribe") {
    return { field: "", operator: "equals", value: "" };
  }
  return { field: "message", operator: "starts_with", value: "!hello" };
}

function conditionSummary(map: TriggerMap): string {
  const eventType = typeof map.eventType === "string" ? map.eventType : "";
  const condition = map.condition || {};
  const field = typeof condition.field === "string" ? condition.field : "";
  const operator = typeof condition.operator === "string" ? condition.operator : "";
  const value = typeof condition.value === "string" ? condition.value : "";

  if (eventType === "chat.first_words") {
    const scopeLabel = value === "all_time" ? "All Time" : "Per Stream";
    const userPart = field ? ` (${field})` : " (any user)";
    return `${scopeLabel}${userPart}`;
  }

  if (!field && !operator && !value) {
    return "No extra condition";
  }

  return `${field || "field"} ${operatorLabel(operator || "matches")} ${value || "(empty)"}`;
}

function redeemConditionLabel(map: TriggerMap, redeems: RedeemItem[]): string {
  const rawValue = typeof map.condition?.value === "string" ? map.condition.value : "";
  if (!rawValue) {
    return "No reward selected";
  }
  const match = redeems.find((redeem) => redeem.id === rawValue || redeem.name === rawValue);
  return match?.name || rawValue;
}

function readString(config: Record<string, unknown>, key: string): string {
  const value = config[key];
  return typeof value === "string" ? value : "";
}

function readNumber(config: Record<string, unknown>, key: string, fallback: number): number {
  const value = config[key];
  return typeof value === "number" ? value : fallback;
}

function readBoolean(config: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = config[key];
  return typeof value === "boolean" ? value : fallback;
}

type AutomationPageProps = {
  auth: AuthStatus | null;
};

export function AutomationPage({ auth }: AutomationPageProps) {
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [redeems, setRedeems] = useState<RedeemItem[]>([]);
  const [triggerMaps, setTriggerMaps] = useState<TriggerMap[]>([]);
  const [selectedActionId, setSelectedActionId] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditableAction>(EMPTY_ACTION);
  const [showActionEditor, setShowActionEditor] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string>("Ready");

  const initialCondition = defaultConditionForEvent("chat.message");
  const [newMapEventType, setNewMapEventType] = useState<string>("chat.message");
  const [newMapField, setNewMapField] = useState<string>(initialCondition.field);
  const [newMapOperator, setNewMapOperator] = useState<string>(initialCondition.operator);
  const [newMapValue, setNewMapValue] = useState<string>(initialCondition.value);
  const [editingTriggerMapId, setEditingTriggerMapId] = useState<string | null>(null);
  const [showTriggerEditor, setShowTriggerEditor] = useState(false);
  const [showSubActionEditor, setShowSubActionEditor] = useState(false);
  const [editingSubActionIndex, setEditingSubActionIndex] = useState<number | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; action: ActionItem } | null>(null);
  const [triggerContextMenu, setTriggerContextMenu] = useState<{ x: number; y: number; map: TriggerMap } | null>(null);
  const [subActionContextMenu, setSubActionContextMenu] = useState<{ x: number; y: number; index: number } | null>(null);
  const [mediaLibraryFiles, setMediaLibraryFiles] = useState<MediaFileEntry[]>([]);
  const [soundLibraryFiles, setSoundLibraryFiles] = useState<MediaFileEntry[]>([]);

  const accessToken = typeof auth?.accessToken === "string" ? auth.accessToken : "";
  const channelId = typeof auth?.channelId === "string" ? auth.channelId : "";

  const loadRedeemsDirect = async (): Promise<RedeemItem[]> => {
    if (!accessToken || !channelId) {
      return [];
    }

    const parseJson = async (response: Response): Promise<Record<string, unknown>> => {
      const text = await response.text();
      if (!text) {
        return {};
      }
      return JSON.parse(text) as Record<string, unknown>;
    };

    const pointsItemsResponse = await fetch(
      `https://api.velora.tv/api/channel-points/${encodeURIComponent(channelId)}/items?includeDisabled=true`,
      {
        headers: {
          accept: "application/json",
          authorization: `Bearer ${accessToken}`
        }
      }
    );

    if (pointsItemsResponse.ok) {
      const payload = await parseJson(pointsItemsResponse);
      const items = Array.isArray(payload.items) ? payload.items : [];
      return items
        .map((item) => {
          if (!item || typeof item !== "object") {
            return null;
          }
          const row = item as Record<string, unknown>;
          if (typeof row.id !== "string" || typeof row.name !== "string") {
            return null;
          }
          return {
            id: row.id,
            name: row.name,
            ...(typeof row.cost === "number" ? { cost: row.cost } : {}),
            ...(typeof row.enabled === "boolean" ? { enabled: row.enabled } : {}),
            ...(typeof row.cooldownSec === "number"
              ? { cooldownSec: row.cooldownSec }
              : typeof row.cooldownSeconds === "number"
                ? { cooldownSec: row.cooldownSeconds }
                : {}),
            ...(typeof row.builtInType === "string" ? { builtInType: row.builtInType } : {}),
            ...(typeof row.description === "string" ? { description: row.description } : {}),
            ...(typeof row.imageUrl === "string"
              ? { imageUrl: row.imageUrl }
              : typeof row.iconUrl === "string"
                ? { imageUrl: row.iconUrl }
                : {})
          } as RedeemItem;
        })
        .filter((item): item is RedeemItem => Boolean(item));
    }

    const monetizationResponse = await fetch(
      `https://api.velora.tv/api/chat/channels/${encodeURIComponent(channelId)}/monetization`,
      {
        headers: {
          accept: "application/json",
          authorization: `Bearer ${accessToken}`
        }
      }
    );

    if (!monetizationResponse.ok) {
      return [];
    }

    const monetizationPayload = await parseJson(monetizationResponse);
    const points = monetizationPayload.points;
    if (!points || typeof points !== "object") {
      return [];
    }
    const items = Array.isArray((points as Record<string, unknown>).items)
      ? ((points as Record<string, unknown>).items as unknown[])
      : [];

    return items
      .map((item) => {
        if (!item || typeof item !== "object") {
          return null;
        }
        const row = item as Record<string, unknown>;
        if (typeof row.id !== "string" || typeof row.name !== "string") {
          return null;
        }
        return {
          id: row.id,
          name: row.name,
          ...(typeof row.cost === "number" ? { cost: row.cost } : {}),
          ...(typeof row.enabled === "boolean" ? { enabled: row.enabled } : {}),
          ...(typeof row.cooldownSec === "number" ? { cooldownSec: row.cooldownSec } : {}),
          ...(typeof row.builtInType === "string" ? { builtInType: row.builtInType } : {}),
          ...(typeof row.description === "string" ? { description: row.description } : {}),
          ...(typeof row.imageUrl === "string" ? { imageUrl: row.imageUrl } : {})
        } as RedeemItem;
      })
      .filter((item): item is RedeemItem => Boolean(item));
  };

  const loadAssetLibrary = async () => {
    const [mediaResult, soundResult] = await Promise.all([api.getMediaList(), api.getSoundList()]);
    setMediaLibraryFiles((mediaResult.files || []).slice().sort((a, b) => a.fileName.localeCompare(b.fileName)));
    setSoundLibraryFiles((soundResult.files || []).slice().sort((a, b) => a.fileName.localeCompare(b.fileName)));
  };

  const load = async () => {
    try {
      const [actionsResult, mapsResult, redeemsResult, mediaResult, soundResult] = await Promise.allSettled([
        api.getActions(),
        api.getTriggerMaps(),
        loadRedeemsDirect(),
        api.getMediaList(),
        api.getSoundList()
      ]);

      if (actionsResult.status !== "fulfilled" || mapsResult.status !== "fulfilled") {
        throw new Error("Failed to load automation data.");
      }

      if (redeemsResult.status === "fulfilled") {
        setRedeems((redeemsResult.value || []).slice().sort((a, b) => a.name.localeCompare(b.name)));
      }
      if (mediaResult.status === "fulfilled") {
        setMediaLibraryFiles((mediaResult.value.files || []).slice().sort((a, b) => a.fileName.localeCompare(b.fileName)));
      }
      if (soundResult.status === "fulfilled") {
        setSoundLibraryFiles((soundResult.value.files || []).slice().sort((a, b) => a.fileName.localeCompare(b.fileName)));
      }

      const loadedActions = actionsResult.value || [];
      const loadedMaps = mapsResult.value || [];
      setActions(loadedActions);
      setTriggerMaps(loadedMaps);
      setStatus(`Loaded ${loadedActions.length} actions`);

      if (selectedActionId) {
        const match = loadedActions.find((item) => item.id === selectedActionId);
        if (match) {
          setDraft(toEditableAction(match));
          return;
        }
      }

      if (loadedActions[0]) {
        setSelectedActionId(loadedActions[0].id);
        setDraft(toEditableAction(loadedActions[0]));
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, [accessToken, channelId]);

  useEffect(() => {
    const closeMenu = () => {
      setContextMenu(null);
      setTriggerContextMenu(null);
      setSubActionContextMenu(null);
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".automation-context-menu")) return;
      closeMenu();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu();
      }
    };

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", closeMenu);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", closeMenu);
    };
  }, []);

  const redeemNameFor = (value: string): string => {
    const match = redeems.find((redeem) => redeem.name === value || redeem.id === value);
    return match?.name || value;
  };

  const filteredActions = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) {
      return actions;
    }
    return actions.filter((action) => {
      return action.name.toLowerCase().includes(term) || (action.description || "").toLowerCase().includes(term);
    });
  }, [actions, search]);

  const mapsForSelected = useMemo(() => {
    if (!draft.id) {
      return [];
    }
    return triggerMaps.filter((map) => map.actionId === draft.id);
  }, [triggerMaps, draft.id]);

  const selectAction = (action: ActionItem) => {
    setContextMenu(null);
    setTriggerContextMenu(null);
    setSubActionContextMenu(null);
    setSelectedActionId(action.id);
    setDraft(toEditableAction(action));
  };

  const createNewAction = () => {
    setSelectedActionId(null);
    setDraft({ ...EMPTY_ACTION, subActions: [...EMPTY_ACTION.subActions] });
    setShowActionEditor(true);
  };

  const openActionEditor = (action?: ActionItem) => {
    if (action) {
      selectAction(action);
    }
    setShowActionEditor(true);
  };

  const duplicateAction = async (action: ActionItem) => {
    try {
      const payload = {
        name: `${action.name} Copy`,
        groupName: action.groupName || "",
        description: action.description || "",
        enabled: action.enabled ?? true,
        cooldownSec: action.cooldownSec ?? 0,
        subActions: (action.subActions || []).map((item) => ({
          type: item.type,
          config: item.config || {}
        }))
      };
      const created = await api.createAction(payload);
      setStatus("Action duplicated.");
      await load();
      if (created.id) {
        const match = actions.find((item) => item.id === created.id);
        if (match) {
          selectAction(match);
        }
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const updateSubActionConfig = (index: number, key: string, value: string | number | boolean) => {
    setDraft((current) => {
      const nextSubActions = [...current.subActions];
      const existing = nextSubActions[index];
      if (!existing) {
        return current;
      }

      nextSubActions[index] = {
        ...(existing.id ? { id: existing.id } : {}),
        type: existing.type,
        enabled: existing.enabled,
        config: {
          ...existing.config,
          [key]: value
        }
      };

      return { ...current, subActions: nextSubActions };
    });
  };

  const saveAction = async () => {
    try {
      const payload = {
        name: draft.name.trim(),
        groupName: draft.groupName.trim(),
        description: draft.description.trim(),
        enabled: draft.enabled,
        cooldownSec: draft.cooldownSec,
        subActions: draft.subActions.map((item) => ({
          type: item.type,
          config: item.config
        }))
      };

      if (!payload.name) {
        setStatus("Action name is required.");
        return;
      }

      if (draft.id) {
        await api.updateAction(draft.id, payload);
        setStatus("Action updated.");
      } else {
        const result = await api.createAction(payload);
        setSelectedActionId(result.id);
        setStatus("Action created.");
      }

      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const deleteSelected = async () => {
    if (!draft.id) {
      return;
    }

    try {
      await api.deleteAction(draft.id);
      setStatus("Action deleted.");
      setSelectedActionId(null);
      setDraft({ ...EMPTY_ACTION, subActions: [...EMPTY_ACTION.subActions] });
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const testSelected = async () => {
    if (!draft.id) {
      setStatus("Save action before testing.");
      return;
    }

    try {
      await api.testAction(draft.id, {
        source: "bot-electron",
        timestamp: new Date().toISOString()
      });
      setStatus("Action test executed.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const addSubAction = () => {
    setDraft((current) => ({
      ...current,
      subActions: [
        ...current.subActions,
        {
          type: "chat.send",
          enabled: true,
          config: defaultSubActionConfig("chat.send")
        }
      ]
    }));
  };

  const createOrUpdateTriggerMap = async () => {
    if (!draft.id) {
      setStatus("Save action before adding triggers.");
      return;
    }

    try {
      const simpleEvent = newMapEventType === "channel.follow" || newMapEventType === "channel.subscribe";
      const isRedeemEvent = newMapEventType === "channel.redeem";
      const isFirstWordsEvent = newMapEventType === "chat.first_words";
      const condition = simpleEvent
        ? {}
        : isFirstWordsEvent
          ? {
              ...(newMapField.trim() ? { field: "username" } : {}),
              ...(newMapField.trim() ? { operator: "equals" } : {}),
              ...(newMapField.trim() ? { value: newMapField.trim() } : {}),
              scope: newMapValue === "all_time" ? "ever" : "per_stream"
            }
          : {
              field: isRedeemEvent ? "reward" : newMapField.trim(),
              operator: isRedeemEvent ? "equals" : newMapOperator,
              value: newMapValue
            };

      if (editingTriggerMapId) {
        await api.updateTriggerMap(editingTriggerMapId, {
          eventType: newMapEventType,
          condition
        });
        setStatus("Trigger updated.");
      } else {
        await api.createTriggerMap({
          actionId: draft.id,
          eventType: newMapEventType,
          condition,
          enabled: true
        });
        setStatus("Trigger created.");
      }
      setEditingTriggerMapId(null);
      setShowTriggerEditor(false);
      await load();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const openTriggerEditor = (map?: TriggerMap) => {
    if (map) {
      const condition = map.condition || {};
      setEditingTriggerMapId(map.id);
      setNewMapEventType(map.eventType);
      if (map.eventType === "channel.redeem") {
        setNewMapField("reward");
      } else if (map.eventType === "chat.first_words") {
        // Support both legacy first-words condition shape and the normalized schema.
        const legacyField = typeof condition.field === "string" ? condition.field : "";
        const legacyValue = typeof condition.value === "string" ? condition.value : "";
        const normalizedUsername = legacyField === "username" ? legacyValue : legacyField;
        setNewMapField(normalizedUsername || "");
      } else {
        setNewMapField(typeof condition.field === "string" ? condition.field : "");
      }
      setNewMapOperator(typeof condition.operator === "string" ? condition.operator : "equals");
      const conditionValue = typeof condition.value === "string" ? condition.value : "";
      if (map.eventType === "chat.first_words") {
        const scopeRaw = typeof condition.scope === "string"
          ? condition.scope
          : (conditionValue === "all_time" ? "ever" : conditionValue);
        setNewMapValue(scopeRaw === "ever" ? "all_time" : "per_stream");
      } else {
        setNewMapValue(map.eventType === "channel.redeem" ? redeemNameFor(conditionValue) : conditionValue);
      }
    } else {
      setEditingTriggerMapId(null);
      onEventTypeChange("chat.message");
    }
    setShowTriggerEditor(true);
  };

  const toggleMap = async (map: TriggerMap) => {
    try {
      await api.updateTriggerMap(map.id, { enabled: !(map.enabled ?? true) });
      await load();
      setStatus("Trigger map updated.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const removeMap = async (mapId: string) => {
    try {
      await api.deleteTriggerMap(mapId);
      await load();
      setStatus("Trigger map deleted.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const onEventTypeChange = (eventType: string) => {
    const defaults = defaultConditionForEvent(eventType);
    setNewMapEventType(eventType);
    setNewMapField(defaults.field);
    setNewMapOperator(defaults.operator);
    if (eventType === "channel.redeem") {
      setNewMapValue(redeems[0]?.name || "");
      return;
    }
    setNewMapValue(defaults.value);
  };

  type FileFilter = { name: string; extensions: string[] };
  type LibraryAssetFieldProps = {
    kind: "media" | "sound";
    value: string;
    onChange: (value: string) => void;
    emptyLabel?: string;
    filters?: FileFilter[];
  };

  const uploadAssetToLibrary = async (kind: "media" | "sound", filters?: FileFilter[]) => {
    try {
      if (!window.veloraDesktop?.openFile) return;
      const result = await window.veloraDesktop.openFile(filters);
      if (result.canceled) {
        return "";
      }

      setStatus(`Uploading ${result.fileName}...`);
      const uploadResult = kind === "media"
        ? await api.uploadMedia(result.fileName, result.base64)
        : await api.uploadSound(result.fileName, result.base64);
      if (!uploadResult.ok) {
        throw new Error(uploadResult.error || "Upload failed");
      }
      await loadAssetLibrary();
      setStatus(`${kind === "media" ? "Media" : "Sound"} uploaded successfully.`);
      return typeof uploadResult.fileName === "string" ? uploadResult.fileName : result.fileName;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setStatus(`Upload error: ${errMsg}`);
      return "";
    }
  };

  const LibraryAssetField = ({ kind, value, onChange, emptyLabel, filters }: LibraryAssetFieldProps) => {
    const entries = kind === "media" ? mediaLibraryFiles : soundLibraryFiles;
    const hasCurrentValue = value ? entries.some((entry) => entry.fileName === value) : true;
    return (
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <select
          className="select"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          style={{ flex: 1 }}
        >
          <option value="">{emptyLabel || `Select ${kind} from library`}</option>
          {!hasCurrentValue && value && <option value={value}>{value}</option>}
          {entries.map((entry) => (
            <option key={entry.fileName} value={entry.fileName}>{entry.fileName}</option>
          ))}
        </select>
        <button
          className="btn"
          type="button"
          onClick={async () => {
            const uploaded = await uploadAssetToLibrary(kind, filters);
            if (uploaded) {
              onChange(uploaded);
            }
          }}
          style={{ flexShrink: 0, padding: "4px 10px", fontSize: 12 }}
          title={`Upload ${kind} to library`}
        >
          Upload
        </button>
      </div>
    );
  };

  const renderSubActionEditor = (subAction: EditableSubAction, index: number) => {    const config = subAction.config;
    const type = subAction.type;

    if (type === "tts.speak") {
      return (
        <div className="row" style={{ marginTop: 8 }}>
          <input
            className="input"
            placeholder="Message to speak"
            value={readString(config, "text")}
            onChange={(event) => updateSubActionConfig(index, "text", event.target.value)}
          />
        </div>
      );
    }

    if (type === "chat.send") {
      return (
        <div className="row" style={{ marginTop: 8 }}>
          <input
            className="input"
            placeholder="Message to send"
            value={readString(config, "message")}
            onChange={(event) => updateSubActionConfig(index, "message", event.target.value)}
          />
        </div>
      );
    }

    if (type === "sound.play") {
      return (
        <div className="row" style={{ marginTop: 8 }}>
          <LibraryAssetField
            kind="sound"
            value={readString(config, "path") || readString(config, "soundPath")}
            onChange={(v) => updateSubActionConfig(index, "path", v)}
            emptyLabel="Select sound from library"
            filters={SOUND_UPLOAD_FILTERS}
          />
        </div>
      );
    }

    if (type === "overlay.alert" || type === "broadcaster.alert") {
      return (
        <div className="page-grid" style={{ marginTop: 8 }}>
          <input
            className="input"
            placeholder="Alert message"
            value={readString(config, "message") || readString(config, "text")}
            onChange={(event) => updateSubActionConfig(index, "message", event.target.value)}
          />
          <input
            className="input"
            type="number"
            placeholder="Duration ms"
            value={readNumber(config, "durationMs", 4000)}
            onChange={(event) => updateSubActionConfig(index, "durationMs", Number(event.target.value) || 4000)}
          />
        </div>
      );
    }

    if (type === "overlay.image" || type === "overlay.video") {
      const isVideo = type === "overlay.video";
      return (
        <div className="page-grid" style={{ marginTop: 8 }}>
          <LibraryAssetField
            kind="media"
            value={readString(config, "src") || readString(config, "path")}
            onChange={(v) => updateSubActionConfig(index, "src", v)}
            emptyLabel={isVideo ? "Select video from library" : "Select image from library"}
            filters={MEDIA_UPLOAD_FILTERS}
          />
          <input
            className="input"
            type="number"
            placeholder="Duration ms"
            value={readNumber(config, "durationMs", 5000)}
            onChange={(event) => updateSubActionConfig(index, "durationMs", Number(event.target.value) || 5000)}
          />
        </div>
      );
    }

    if (type === "broadcaster.jumpscare") {
      return (
        <div className="page-grid" style={{ marginTop: 8 }}>
          <LibraryAssetField
            kind="media"
            value={readString(config, "path")}
            onChange={(v) => updateSubActionConfig(index, "path", v)}
            emptyLabel="Select media from library"
            filters={MEDIA_UPLOAD_FILTERS}
          />
          <LibraryAssetField
            kind="sound"
            value={readString(config, "soundPath")}
            onChange={(v) => updateSubActionConfig(index, "soundPath", v)}
            emptyLabel="Select sound from library"
            filters={SOUND_UPLOAD_FILTERS}
          />
          <input
            className="input"
            type="number"
            placeholder="Duration ms"
            value={readNumber(config, "durationMs", 3000)}
            onChange={(event) => updateSubActionConfig(index, "durationMs", Number(event.target.value) || 3000)}
          />
          <label className="row">
            <input
              type="checkbox"
              checked={readBoolean(config, "audioOnly", false)}
              onChange={(event) => updateSubActionConfig(index, "audioOnly", event.target.checked)}
            />
            Audio only
          </label>
        </div>
      );
    }

    if (type === "broadcaster.block") {
      return (
        <div className="page-grid" style={{ marginTop: 8 }}>
          <input
            className="input"
            placeholder="Block text"
            value={readString(config, "text")}
            onChange={(event) => updateSubActionConfig(index, "text", event.target.value)}
          />
          <LibraryAssetField
            kind="media"
            value={readString(config, "imagePath")}
            onChange={(v) => updateSubActionConfig(index, "imagePath", v)}
            emptyLabel="Select background image from library"
            filters={MEDIA_UPLOAD_FILTERS}
          />
          <input
            className="input"
            type="number"
            placeholder="Duration ms"
            value={readNumber(config, "durationMs", 5000)}
            onChange={(event) => updateSubActionConfig(index, "durationMs", Number(event.target.value) || 5000)}
          />
        </div>
      );
    }

    if (type === "webhook.post") {
      return (
        <div className="page-grid" style={{ marginTop: 8 }}>
          <input
            className="input"
            placeholder="Webhook URL"
            value={readString(config, "url")}
            onChange={(event) => updateSubActionConfig(index, "url", event.target.value)}
          />
          <select
            className="select"
            value={readString(config, "method") || "POST"}
            onChange={(event) => updateSubActionConfig(index, "method", event.target.value)}
          >
            <option value="POST">POST</option>
            <option value="PUT">PUT</option>
            <option value="PATCH">PATCH</option>
            <option value="GET">GET</option>
          </select>
        </div>
      );
    }

    return <div className="muted" style={{ marginTop: 8 }}>This sub-action uses advanced options and is kept as-is.</div>;
  };

  const eventOptionLabel = (eventType: string): string => {
    return EVENT_LABELS.get(eventType) || eventType;
  };

  const subActionOptionLabel = (type: string): string => {
    return SUB_ACTION_LABELS.get(type) || "Advanced Action";
  };

  const summarizeSubAction = (subAction: EditableSubAction): string => {
    const config = subAction.config;
    const message = readString(config, "message") || readString(config, "text") || readString(config, "url") || readString(config, "path");
    if (message) {
      return message;
    }
    return "Configured";
  };

  const groupedActions = useMemo(() => {
    const groups = new Map<string, ActionItem[]>();
    filteredActions.forEach((action) => {
      const rawGroup = (action.groupName || "").trim();
      const group = rawGroup || "Ungrouped";
      const existing = groups.get(group);
      if (existing) {
        existing.push(action);
      } else {
        groups.set(group, [action]);
      }
    });
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filteredActions]);

  const toggleGroup = (group: string) => {
    setCollapsedGroups((current) => ({ ...current, [group]: !current[group] }));
  };

  const addSubActionFromList = () => {
    if (!draft.id && !selectedActionId) {
      setStatus("Select or create an action first.");
      return;
    }
    addSubAction();
    setEditingSubActionIndex(draft.subActions.length);
    setShowSubActionEditor(true);
  };

  const openSubActionEditor = (index: number) => {
    setEditingSubActionIndex(index);
    setShowSubActionEditor(true);
  };

  const removeSubActionAt = async (index: number) => {
    const nextSubActions = draft.subActions.filter((_, itemIndex) => itemIndex !== index);
    const nextDraft = {
      ...draft,
      subActions: nextSubActions
    };

    setDraft(nextDraft);

    if (!draft.id) {
      return;
    }

    setStatus("Saving action...");
    try {
      await api.updateAction(draft.id, {
        name: nextDraft.name,
        description: nextDraft.description,
        groupName: nextDraft.groupName,
        enabled: nextDraft.enabled,
        cooldownSec: Number.isFinite(nextDraft.cooldownSec) ? Math.max(0, nextDraft.cooldownSec) : 0,
        subActions: nextDraft.subActions.map((item) => ({
          type: item.type,
          enabled: item.enabled,
          config: item.config
        }))
      });

      await load();
      setStatus("Sub-action removed.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="page-grid grid-two automation-layout">
      <div className="panel automation-panel automation-left">
        <div className="row-wrap" style={{ justifyContent: "space-between" }}>
          <strong>Actions</strong>
          <button className="btn" type="button" onClick={() => void load()}>
            Reload
          </button>
        </div>

        <div className="row" style={{ marginTop: 10 }}>
          <input
            className="input"
            placeholder="Search actions"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <button className="btn primary" type="button" onClick={createNewAction}>
            New
          </button>
        </div>

        <div className="list automation-list" style={{ marginTop: 10 }}>
          {groupedActions.map(([group, groupActions]) => {
            const collapsed = Boolean(collapsedGroups[group]);
            return (
              <div key={group} className="automation-group">
                <button className="automation-group-header" type="button" onClick={() => toggleGroup(group)}>
                  <div className="row-wrap">
                    <strong>{group}</strong>
                    <span className="badge">{groupActions.length}</span>
                  </div>
                  <span className="muted">{collapsed ? "Expand" : "Collapse"}</span>
                </button>

                {!collapsed && (
                  <div className="list" style={{ marginTop: 8 }}>
                    {groupActions.map((action) => (
                      <button
                        key={action.id}
                        className={`list-item automation-action-item ${selectedActionId === action.id ? "active" : ""}`}
                        style={{ textAlign: "left", cursor: "pointer" }}
                        onClick={() => selectAction(action)}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          setContextMenu({ x: event.clientX, y: event.clientY, action });
                        }}
                        type="button"
                      >
                        <div className="row" style={{ justifyContent: "space-between" }}>
                          <strong>{action.name}</strong>
                          <button className="btn" type="button" onClick={(event) => { event.stopPropagation(); openActionEditor(action); }}>
                            Edit
                          </button>
                        </div>
                        <div className="muted" style={{ marginTop: 4 }}>{action.description || "No description"}</div>
                        <div className="row-wrap" style={{ marginTop: 6 }}>
                          <span className="badge">{(action.groupName || "Ungrouped").trim() || "Ungrouped"}</span>
                          <span className="badge">{action.subActions?.length || 0} steps</span>
                          <span className="badge">{action.triggers?.length || 0} triggers</span>
                          <span className="badge">{action.enabled ? "Enabled" : "Disabled"}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="page-grid automation-right-col">
        <div className="panel automation-panel">
          <div className="row-wrap" style={{ justifyContent: "space-between" }}>
            <strong>Trigger List</strong>
            <div className="row-wrap" style={{ gap: 8 }}>
              <span className="muted">{status}</span>
              <button className="btn primary" type="button" onClick={() => openTriggerEditor()} disabled={!draft.id}>
                Add Trigger
              </button>
            </div>
          </div>

          <div className="list automation-list" style={{ marginTop: 10 }}>
            {mapsForSelected.map((map) => (
              <div
                key={map.id}
                className="list-item"
                onContextMenu={(event) => {
                  event.preventDefault();
                  setTriggerContextMenu({ x: event.clientX, y: event.clientY, map });
                }}
              >
                <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                  <strong>{eventOptionLabel(map.eventType)}</strong>
                  <span className="badge">{map.enabled ? "Enabled" : "Disabled"}</span>
                </div>
                <div className="muted" style={{ marginTop: 6 }}>
                  {map.eventType === "channel.redeem"
                    ? redeemConditionLabel(map, redeems)
                    : conditionSummary(map)}
                </div>
                <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>Right-click for options</div>
              </div>
            ))}
            {mapsForSelected.length === 0 && <div className="muted">No triggers for this action.</div>}
          </div>
        </div>

        <div className="panel automation-panel">
          <div className="row-wrap" style={{ justifyContent: "space-between" }}>
            <strong>Sub-Action List</strong>
            <div className="row-wrap" style={{ gap: 8 }}>
              <button className="btn primary" type="button" onClick={addSubActionFromList} disabled={!draft.id && !selectedActionId}>
                Add Sub-Action
              </button>
            </div>
          </div>

          <div className="list automation-list" style={{ marginTop: 10 }}>
            {draft.subActions.map((subAction, index) => (
              <div
                key={`${subAction.id || "new"}-${index}`}
                className="list-item"
                onContextMenu={(event) => {
                  event.preventDefault();
                  setSubActionContextMenu({ x: event.clientX, y: event.clientY, index });
                }}
              >
                <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                  <strong>{subActionOptionLabel(subAction.type)}</strong>
                  <span className="badge">Step {index + 1}</span>
                </div>
                <div className="muted" style={{ marginTop: 6 }}>{summarizeSubAction(subAction)}</div>
                <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>Right-click for options</div>
              </div>
            ))}
            {draft.subActions.length === 0 && <div className="muted">No sub-actions yet.</div>}
          </div>
        </div>
      </div>

      {showActionEditor && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(4, 10, 18, 0.72)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 40
          }}
        >
          <div className="panel" style={{ width: 560, maxWidth: "calc(100vw - 20px)" }}>
            <div className="row-wrap" style={{ justifyContent: "space-between" }}>
              <strong>{draft.id ? "Edit Action" : "Create Action"}</strong>
              <button className="btn" type="button" onClick={() => setShowActionEditor(false)}>
                Close
              </button>
            </div>

            <div className="row" style={{ marginTop: 10 }}>
              <input
                className="input"
                placeholder="Action name"
                value={draft.name}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
              />
            </div>

            <div className="row" style={{ marginTop: 8 }}>
              <input
                className="input"
                placeholder="Group (for organization)"
                value={draft.groupName}
                onChange={(event) => setDraft((current) => ({ ...current, groupName: event.target.value }))}
              />
            </div>

            <div className="row" style={{ marginTop: 8 }}>
              <input
                className="input"
                placeholder="Description"
                value={draft.description}
                onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
              />
            </div>

            <div className="row-wrap" style={{ marginTop: 8 }}>
              <label className="row">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(event) => setDraft((current) => ({ ...current, enabled: event.target.checked }))}
                />
                Enabled
              </label>
              <label className="row">
                Cooldown Sec
                <input
                  className="input"
                  type="number"
                  style={{ width: 120 }}
                  value={draft.cooldownSec}
                  onChange={(event) => {
                    const value = Number.parseInt(event.target.value, 10);
                    setDraft((current) => ({ ...current, cooldownSec: Number.isFinite(value) ? Math.max(0, value) : 0 }));
                  }}
                />
              </label>
            </div>

            <div className="row-wrap" style={{ marginTop: 12 }}>
              <button
                className="btn primary"
                type="button"
                onClick={async () => {
                  await saveAction();
                  setShowActionEditor(false);
                }}
              >
                Save Action
              </button>
              <button className="btn danger" type="button" disabled={!draft.id} onClick={() => void deleteSelected()}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {contextMenu && (
        <div
          className="automation-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            className="automation-context-item"
            type="button"
            onClick={() => {
              selectAction(contextMenu.action);
              openActionEditor(contextMenu.action);
              setContextMenu(null);
            }}
          >
            Edit
          </button>
          <button
            className="automation-context-item"
            type="button"
            onClick={async () => {
              await duplicateAction(contextMenu.action);
              setContextMenu(null);
            }}
          >
            Duplicate
          </button>
          <button
            className="automation-context-item danger"
            type="button"
            onClick={async () => {
              try {
                await api.deleteAction(contextMenu.action.id);
                await load();
                setStatus("Action deleted.");
              } catch (err) {
                setStatus(err instanceof Error ? err.message : String(err));
              }
              setContextMenu(null);
            }}
          >
            Delete
          </button>
        </div>
      )}

      {triggerContextMenu && (
        <div
          className="automation-context-menu"
          style={{ left: triggerContextMenu.x, top: triggerContextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            className="automation-context-item"
            type="button"
            onClick={() => {
              openTriggerEditor(triggerContextMenu.map);
              setTriggerContextMenu(null);
            }}
          >
            Edit
          </button>
          <button
            className="automation-context-item"
            type="button"
            onClick={async () => {
              await toggleMap(triggerContextMenu.map);
              setTriggerContextMenu(null);
            }}
          >
            {triggerContextMenu.map.enabled ? "Disable" : "Enable"}
          </button>
          <button
            className="automation-context-item danger"
            type="button"
            onClick={async () => {
              await removeMap(triggerContextMenu.map.id);
              setTriggerContextMenu(null);
            }}
          >
            Delete
          </button>
        </div>
      )}

      {subActionContextMenu && (
        <div
          className="automation-context-menu"
          style={{ left: subActionContextMenu.x, top: subActionContextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            className="automation-context-item"
            type="button"
            onClick={() => {
              openSubActionEditor(subActionContextMenu.index);
              setSubActionContextMenu(null);
            }}
          >
            Edit
          </button>
          <button
            className="automation-context-item danger"
            type="button"
            onClick={async () => {
              await removeSubActionAt(subActionContextMenu.index);
              setSubActionContextMenu(null);
            }}
          >
            Delete
          </button>
        </div>
      )}

      {showTriggerEditor && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(4, 10, 18, 0.72)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 45
          }}
        >
          <div className="panel" style={{ width: 680, maxWidth: "calc(100vw - 20px)" }}>
            <div className="row-wrap" style={{ justifyContent: "space-between" }}>
              <strong>{editingTriggerMapId ? "Edit Trigger" : "Add Trigger"}</strong>
              <button className="btn" type="button" onClick={() => setShowTriggerEditor(false)}>
                Close
              </button>
            </div>

            <div className="row-wrap" style={{ marginTop: 10 }}>
              <select className="select" style={{ width: 260 }} value={newMapEventType} onChange={(event) => onEventTypeChange(event.target.value)}>
                {EVENT_OPTIONS.map((eventOption) => (
                  <option key={eventOption.value} value={eventOption.value}>
                    {eventOption.label}
                  </option>
                ))}
              </select>
            </div>

            {!(newMapEventType === "channel.follow" || newMapEventType === "channel.subscribe") && (
              <div className="row-wrap" style={{ marginTop: 10 }}>
                {newMapEventType === "channel.redeem" ? (
                  <>
                    <select
                      className="select"
                      style={{ minWidth: 320, flex: 1 }}
                      value={newMapValue}
                      onChange={(event) => setNewMapValue(event.target.value)}
                    >
                      {redeems.length === 0 ? (
                        <option value="">No redeems found for this account</option>
                      ) : (
                        redeems.map((redeem) => (
                          <option key={redeem.id} value={redeem.name}>
                            {redeem.name}
                          </option>
                        ))
                      )}
                    </select>
                  </>
                ) : newMapEventType === "chat.first_words" ? (
                  <>
                    <input
                      className="input"
                      style={{ minWidth: 140, flex: 2 }}
                      placeholder="Username (optional, leave empty for any user)"
                      value={newMapField}
                      onChange={(event) => setNewMapField(event.target.value)}
                    />
                    <select className="select" style={{ minWidth: 150, flex: 2 }} value={newMapValue} onChange={(event) => setNewMapValue(event.target.value)}>
                      <option value="per_stream">Per Stream</option>
                      <option value="all_time">All Time</option>
                    </select>
                  </>
                ) : (
                  <>
                    <input
                      className="input"
                      style={{ minWidth: 140, flex: 2 }}
                      placeholder="Field"
                      value={newMapField}
                      onChange={(event) => setNewMapField(event.target.value)}
                    />
                    <select className="select" style={{ minWidth: 150, flex: 2 }} value={newMapOperator} onChange={(event) => setNewMapOperator(event.target.value)}>
                      {OPERATORS.map((operator) => (
                        <option key={operator} value={operator}>
                          {operatorLabel(operator)}
                        </option>
                      ))}
                    </select>
                    <input
                      className="input"
                      style={{ minWidth: 160, flex: 3 }}
                      placeholder="Value"
                      value={newMapValue}
                      onChange={(event) => setNewMapValue(event.target.value)}
                    />
                  </>
                )}
              </div>
            )}

            <div className="row-wrap" style={{ marginTop: 12 }}>
              <button className="btn primary" type="button" onClick={() => void createOrUpdateTriggerMap()} disabled={!draft.id}>
                {editingTriggerMapId ? "Save Trigger" : "Create Trigger"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showSubActionEditor && editingSubActionIndex !== null && draft.subActions[editingSubActionIndex] && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(4, 10, 18, 0.72)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 46
          }}
        >
          <div className="panel" style={{ width: 680, maxWidth: "calc(100vw - 20px)" }}>
            <div className="row-wrap" style={{ justifyContent: "space-between" }}>
              <strong>Edit Sub-Action</strong>
              <button className="btn" type="button" onClick={() => setShowSubActionEditor(false)}>
                Close
              </button>
            </div>

            <div className="row-wrap" style={{ justifyContent: "space-between", marginTop: 10 }}>
              <select
                className="select"
                style={{ width: 280 }}
                value={draft.subActions[editingSubActionIndex].type}
                onChange={(event) => {
                  const nextType = event.target.value;
                  setDraft((current) => {
                    const nextSubActions = [...current.subActions];
                    const existing = nextSubActions[editingSubActionIndex];
                    if (!existing) {
                      return current;
                    }
                    nextSubActions[editingSubActionIndex] = {
                      ...(existing.id ? { id: existing.id } : {}),
                      type: nextType,
                      enabled: existing.enabled,
                      config: defaultSubActionConfig(nextType)
                    };
                    return { ...current, subActions: nextSubActions };
                  });
                }}
              >
                {SUB_ACTION_OPTIONS.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
              <button
                className="btn danger"
                type="button"
                onClick={async () => {
                  await removeSubActionAt(editingSubActionIndex);
                  setShowSubActionEditor(false);
                }}
              >
                Remove
              </button>
            </div>

            {renderSubActionEditor(draft.subActions[editingSubActionIndex], editingSubActionIndex)}

            <div className="row-wrap" style={{ marginTop: 12 }}>
              <button
                className="btn primary"
                type="button"
                onClick={async () => {
                  await saveAction();
                  setShowSubActionEditor(false);
                }}
              >
                Save Sub-Action
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
