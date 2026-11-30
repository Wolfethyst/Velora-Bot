"use client";

import {
  createAction,
  createTriggerMap,
  createVariable,
  deleteAction,
  deleteTriggerMap,
  deleteVariable,
  getActions,
  getTriggerMaps,
  getVariables,
  getVeloraRedeems,
  uploadSoundAsset,
  testEvent,
  testAction,
  updateAction,
  updateTriggerMap,
  updateVariable,
  type Action,
  type ActionInput,
  type TriggerCondition,
  type EventType,
  type SubActionType,
  type TriggerMapInput,
  type VariableEntry,
  type VariableScope,
  type VeloraRedeem
} from "@/lib/api";
import { useEffect, useMemo, useRef, useState } from "react";

const SUB_ACTION_TYPES = [
  { value: "chat.send", label: "Chat" },
  { value: "sound.play", label: "Sound" },
  { value: "webhook.post", label: "Webhook" },
  { value: "obs.control", label: "OBS" },
  { value: "clip.create", label: "Create Clip" },
  { value: "csharp.exec", label: "Execute C#" },
  { value: "variable.set", label: "Set Variable" },
  { value: "variable.increment", label: "Increment Variable" },
  { value: "ai.reply", label: "AI Reply" },
  { value: "chat.moderate", label: "Moderate User" },
  { value: "stream.update", label: "Update Stream" }
] as const;

const EVENT_TYPES: Array<{ value: EventType; label: string }> = [
  { value: "chat.message", label: "Chat" },
  { value: "voice.command", label: "Voice Command" },
  { value: "channel.follow", label: "Follow" },
  { value: "channel.subscribe", label: "Subscribe" },
  { value: "channel.redeem", label: "Redeem" }
];

const TRIGGER_OPERATORS: Array<{ value: TriggerCondition["operator"]; label: string }> = [
  { value: "contains", label: "contains" },
  { value: "equals", label: "equals" },
  { value: "not_equals", label: "not equals" },
  { value: "starts_with", label: "starts with" },
  { value: "ends_with", label: "ends with" },
  { value: "regex", label: "regex" },
  { value: "gt", label: ">" },
  { value: "gte", label: ">=" },
  { value: "lt", label: "<" },
  { value: "lte", label: "<=" },
  { value: "exists", label: "exists" }
];

const TOKEN_SUGGESTIONS = ["%event.type%", "%event.user%", "%event.message%", "%event.reward%", "%event.tier%"];

type TriggerMapRow = {
  id: string;
  actionId: string;
  eventType: EventType;
  condition?: TriggerCondition | Record<string, unknown>;
  enabled: boolean;
};

async function convertToWav(blob: Blob): Promise<Blob> {
  const arrayBuffer = await blob.arrayBuffer();
  const OfflineAudioContextClass = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  const audioContext = new OfflineAudioContextClass(1, 1, 16000);
  const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
  const channelData = audioBuffer.getChannelData(0);
  const buffer = new ArrayBuffer(44 + channelData.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, string: string) => {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + channelData.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 16000 * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, channelData.length * 2, true);

  let offset = 44;
  for (let i = 0; i < channelData.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, channelData[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function createEmptyActionForm(): ActionInput {
  return {
    name: "",
    description: "",
    cooldownSec: 0,
    subActions: [],
    enabled: true
  };
}

export default function ActionsPage(): React.ReactElement {
    // Search state
    const [actionSearch, setActionSearch] = useState("");
    const [redeemSearch, setRedeemSearch] = useState("");

    // Context menu state
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number; action: Action | null }>({ x: 0, y: 0, action: null });

    // Action and trigger state
    const [actions, setActions] = useState<Action[]>([]);
    const [triggerMaps, setTriggerMaps] = useState<TriggerMapRow[]>([]);
    const [variables, setVariables] = useState<VariableEntry[]>([]);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [testRunning, setTestRunning] = useState<string | null>(null);
    const [actionToggleBusyId, setActionToggleBusyId] = useState<string | null>(null);
    const [actionFormBusy, setActionFormBusy] = useState(false);
    const [actionDeleteBusyId, setActionDeleteBusyId] = useState<string | null>(null);
    const [subActionBusy, setSubActionBusy] = useState(false);
    const [soundUploadBusy, setSoundUploadBusy] = useState(false);
    const [soundDropActive, setSoundDropActive] = useState(false);
    const [soundUploadNotice, setSoundUploadNotice] = useState<string | null>(null);
    const [subActionDeleteBusyIndex, setSubActionDeleteBusyIndex] = useState<number | null>(null);
    const [commandBusy, setCommandBusy] = useState(false);
    const [triggerBusy, setTriggerBusy] = useState(false);
    const [triggerDeleteBusyId, setTriggerDeleteBusyId] = useState<string | null>(null);

    const [selectedActionId, setSelectedActionId] = useState("");
    const [showActionForm, setShowActionForm] = useState(false);
    const [editingActionId, setEditingActionId] = useState<string | null>(null);
    const [showSubActionModal, setShowSubActionModal] = useState(false);
    const [editingMapId, setEditingMapId] = useState<string | null>(null);
    const [editingCommandMapId, setEditingCommandMapId] = useState<string | null>(null);
    const [showTriggerModal, setShowTriggerModal] = useState(false);
    const [triggerModalKind, setTriggerModalKind] = useState<"trigger" | "command">("trigger");
    const [editingVariableId, setEditingVariableId] = useState<string | null>(null);

    const [redeems, setRedeems] = useState<VeloraRedeem[]>([]);
    const [currencyName, setCurrencyName] = useState("Channel Points");
    const [redeemLinkActionId, setRedeemLinkActionId] = useState<string>("");
    const [linkingRedeemId, setLinkingRedeemId] = useState<string | null>(null);
    const [redeemBusy, setRedeemBusy] = useState(false);

    const [actionForm, setActionForm] = useState<ActionInput>(() => createEmptyActionForm());
    const [subActionDraft, setSubActionDraft] = useState<{ type: SubActionType; config: Record<string, unknown> }>({
      type: "chat.send",
      config: {}
    });
    const [mapForm, setMapForm] = useState<TriggerMapInput>({ actionId: "", eventType: "chat.message", enabled: true });
    const [commandForm, setCommandForm] = useState<{ command: string; enabled: boolean }>({ command: "", enabled: true });
    const [triggerCondition, setTriggerCondition] = useState<TriggerCondition>({
      field: "message",
      operator: "contains",
      value: "",
      caseSensitive: false
    });
    const [voiceTriggerPhrase, setVoiceTriggerPhrase] = useState("");
    const [voiceSampleDataUrl, setVoiceSampleDataUrl] = useState<string | null>(null);
    const [voiceSampleMimeType, setVoiceSampleMimeType] = useState<string>("audio/wav");
    const [voiceSampleCapturedAt, setVoiceSampleCapturedAt] = useState<string | null>(null);
    const [voiceRecording, setVoiceRecording] = useState(false);
    const [voiceRecordBusy, setVoiceRecordBusy] = useState(false);
    const [variableForm, setVariableForm] = useState<{ name: string; value: string; scope: VariableScope }>({
      name: "",
      value: "",
      scope: "global"
    });
    const soundFileInputRef = useRef<HTMLInputElement | null>(null);
    const voiceRecorderRef = useRef<MediaRecorder | null>(null);
    const voiceRecorderChunksRef = useRef<BlobPart[]>([]);
    const voiceRecorderStreamRef = useRef<MediaStream | null>(null);

    // Filtered lists (must be after actions/redeems are declared)
    const filteredActions = useMemo(() =>
      actions.filter(a =>
        a.name.toLowerCase().includes(actionSearch.toLowerCase()) ||
        (a.description || "").toLowerCase().includes(actionSearch.toLowerCase())
      ),
      [actions, actionSearch]
    );
    const filteredRedeems = useMemo(() =>
      redeems.filter(r =>
        r.name.toLowerCase().includes(redeemSearch.toLowerCase())
      ),
      [redeems, redeemSearch]
    );

    const selectedAction = useMemo(
      () => actions.find((action) => action.id === selectedActionId) ?? null,
      [actions, selectedActionId]
    );

    const selectedActionMaps = useMemo(
      () => triggerMaps.filter((map) => map.actionId === selectedActionId),
      [triggerMaps, selectedActionId]
    );

    function asTriggerCondition(value: TriggerMapRow["condition"]): TriggerCondition | null {
      if (!value || typeof value !== "object") {
        return null;
      }

      const raw = value as Record<string, unknown>;
      if (typeof raw.field !== "string" || typeof raw.operator !== "string") {
        return null;
      }

      return {
        field: raw.field,
        operator: raw.operator as TriggerCondition["operator"],
        ...(raw.value !== undefined ? { value: String(raw.value) } : {}),
        ...(raw.caseSensitive !== undefined ? { caseSensitive: Boolean(raw.caseSensitive) } : {})
      };
    }

    const selectedActionCommandMaps = useMemo(
      () =>
        selectedActionMaps.filter((map) => {
          const condition = asTriggerCondition(map.condition);
          if (!condition) {
            return false;
          }

          const field = condition.field.trim().toLowerCase();
          const isMessageField = field === "message" || field === "payload.message" || field === "event.message";
          return map.eventType === "chat.message" && isMessageField && condition.operator === "starts_with";
        }),
      [selectedActionMaps]
    );

    const selectedActionEventMaps = useMemo(
      () => selectedActionMaps.filter((map) => !selectedActionCommandMaps.some((commandMap) => commandMap.id === map.id)),
      [selectedActionMaps, selectedActionCommandMaps]
    );

    useEffect(() => {
      void loadData();
    }, []);

    useEffect(() => {
      setShowSubActionModal(false);
      setSubActionDraft({ type: "chat.send", config: {} });
      setSubActionDeleteBusyIndex(null);
      setEditingCommandMapId(null);
      setCommandForm({ command: "", enabled: true });
      setEditingMapId(null);
      setShowTriggerModal(false);
    }, [selectedActionId]);

    useEffect(() => {
      return () => {
        if (voiceRecorderRef.current && voiceRecorderRef.current.state !== "inactive") {
          voiceRecorderRef.current.stop();
        }
        if (voiceRecorderStreamRef.current) {
          voiceRecorderStreamRef.current.getTracks().forEach((track) => track.stop());
        }
      };
    }, []);

    async function loadData(): Promise<void> {
      setLoading(true);
      try {
        const [actionsData, mapsData, variablesData, redeemsData] = await Promise.all([
          getActions(),
          getTriggerMaps(),
          getVariables(),
          getVeloraRedeems()
        ]);
        const nextActions = actionsData || [];
        setActions(nextActions);
        setVariables(variablesData || []);
        setRedeems(redeemsData.redeems);
        setCurrencyName(redeemsData.currencyName);
        setTriggerMaps(
          (mapsData || []).map((map) => ({
            id: map.id,
            actionId: map.actionId,
            eventType: map.eventType,
            ...(map.condition !== undefined ? { condition: map.condition } : {}),
            enabled: map.enabled
          }))
        );

        if (!selectedActionId && nextActions.length > 0) {
          const firstId = nextActions[0]?.id || "";
          setSelectedActionId(firstId);
          setMapForm((prev) => ({ ...prev, actionId: firstId }));
        }
      } catch (error) {
        console.error("Failed loading automation data", error);
      } finally {
        setLoading(false);
      }
    }

    function startNewAction(): void {
      setShowActionForm(true);
      setEditingActionId(null);
      setActionForm(createEmptyActionForm());
    }

    function startEditAction(action: Action): void {
      setShowActionForm(true);
      setEditingActionId(action.id);
      setActionForm({
        name: action.name,
        description: action.description || "",
        cooldownSec: action.cooldownSec,
        subActions: action.subActions,
        enabled: action.enabled
      });
    }

    function stopActionEdit(): void {
      setShowActionForm(false);
      setEditingActionId(null);
      setActionForm(createEmptyActionForm());
    }

    function openSubActionModalForCreate(): void {
      setSubActionDraft({ type: "chat.send", config: {} });
      setShowSubActionModal(true);
    }

    function closeSubActionModal(): void {
      setShowSubActionModal(false);
      setSubActionDraft({ type: "chat.send", config: {} });
      setSoundUploadBusy(false);
      setSoundDropActive(false);
      setSoundUploadNotice(null);
    }

    function stopMapEdit(): void {
      setEditingMapId(null);
      setMapForm({ actionId: selectedActionId, eventType: "chat.message", enabled: true });
      setTriggerCondition({ field: "message", operator: "contains", value: "", caseSensitive: false });
      setVoiceTriggerPhrase("");
      setVoiceSampleDataUrl(null);
      setVoiceSampleMimeType("audio/wav");
      setVoiceSampleCapturedAt(null);
    }

    function stopCommandEdit(): void {
      setEditingCommandMapId(null);
      setCommandForm({ command: "", enabled: true });
    }

    function closeTriggerModal(): void {
      setShowTriggerModal(false);
      stopMapEdit();
      stopCommandEdit();
    }

    function openTriggerModalForCreate(): void {
      stopMapEdit();
      setMapForm({ actionId: selectedActionId, eventType: "chat.message", enabled: true });
      setTriggerCondition({ field: "message", operator: "contains", value: "", caseSensitive: false });
      setVoiceTriggerPhrase("");
      setVoiceSampleDataUrl(null);
      setVoiceSampleMimeType("audio/wav");
      setVoiceSampleCapturedAt(null);
      setTriggerModalKind("trigger");
      setShowTriggerModal(true);
    }

    function openTriggerModalForEdit(map: TriggerMapRow): void {
      setEditingMapId(map.id);
      setMapForm({ actionId: map.actionId, eventType: map.eventType, enabled: map.enabled });
      const parsedCondition = asTriggerCondition(map.condition);
      if (parsedCondition?.field && parsedCondition?.operator) {
        setTriggerCondition({
          field: parsedCondition.field,
          operator: parsedCondition.operator,
          value: parsedCondition.value || "",
          caseSensitive: Boolean(parsedCondition.caseSensitive)
        });
      } else {
        setTriggerCondition({ field: "message", operator: "contains", value: "", caseSensitive: false });
      }

      const rawCondition = (map.condition && typeof map.condition === "object") ? (map.condition as Record<string, unknown>) : null;
      if (map.eventType === "voice.command") {
        setVoiceTriggerPhrase(parsedCondition?.value || "");
        const sample = typeof rawCondition?.voiceSampleDataUrl === "string" ? rawCondition.voiceSampleDataUrl : null;
        const sampleMime = typeof rawCondition?.voiceSampleMimeType === "string" ? rawCondition.voiceSampleMimeType : "audio/wav";
        const capturedAt = typeof rawCondition?.voiceSampleCapturedAt === "string" ? rawCondition.voiceSampleCapturedAt : null;
        setVoiceSampleDataUrl(sample);
        setVoiceSampleMimeType(sampleMime);
        setVoiceSampleCapturedAt(capturedAt);
      } else {
        setVoiceTriggerPhrase("");
        setVoiceSampleDataUrl(null);
        setVoiceSampleMimeType("audio/wav");
        setVoiceSampleCapturedAt(null);
      }

      setTriggerModalKind("trigger");
      setShowTriggerModal(true);
    }

    async function startVoiceTriggerRecording(): Promise<void> {
      if (voiceRecording) {
        return;
      }

      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        alert("Voice recording is not supported in this browser/environment.");
        return;
      }

      try {
        setVoiceRecordBusy(true);
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream);
        voiceRecorderChunksRef.current = [];
        voiceRecorderStreamRef.current = stream;
        voiceRecorderRef.current = recorder;

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            voiceRecorderChunksRef.current.push(event.data);
          }
        };

        recorder.onstop = () => {
          const chunks = voiceRecorderChunksRef.current;
          const mime = recorder.mimeType || "audio/webm";
          if (chunks.length > 0) {
            const blob = new Blob(chunks, { type: mime });
            convertToWav(blob).then((wavBlob) => {
              const reader = new FileReader();
              reader.onloadend = () => {
                const result = typeof reader.result === "string" ? reader.result : null;
                setVoiceSampleDataUrl(result);
                setVoiceSampleMimeType("audio/wav");
                setVoiceSampleCapturedAt(new Date().toISOString());
              };
              reader.readAsDataURL(wavBlob);
            }).catch(err => {
              console.error("WAV conversion failed", err);
            });
          }

          if (voiceRecorderStreamRef.current) {
            voiceRecorderStreamRef.current.getTracks().forEach((track) => track.stop());
            voiceRecorderStreamRef.current = null;
          }

          voiceRecorderRef.current = null;
          voiceRecorderChunksRef.current = [];
          setVoiceRecording(false);
        };

        recorder.start();
        setVoiceRecording(true);
      } catch (error) {
        alert(error instanceof Error ? error.message : "Failed to start voice recording");
        setVoiceRecording(false);
      } finally {
        setVoiceRecordBusy(false);
      }
    }

    function stopVoiceTriggerRecording(): void {
      const recorder = voiceRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop();
      }
    }

    function openCommandModalForCreate(): void {
      stopCommandEdit();
      setTriggerModalKind("command");
      setShowTriggerModal(true);
    }

    function openCommandModalForEdit(map: TriggerMapRow): void {
      const condition = asTriggerCondition(map.condition);
      setEditingCommandMapId(map.id);
      setCommandForm({
        command: condition?.value || "",
        enabled: map.enabled
      });
      setTriggerModalKind("command");
      setShowTriggerModal(true);
    }

    function updateSubActionDraft(field: string, value: unknown): void {
      setSubActionDraft((prev) => {
        if (field === "type") {
          return { type: value as SubActionType, config: {} };
        }

        return {
          ...prev,
          config: {
            ...prev.config,
            [field]: value
          }
        };
      });
    }

    async function uploadSound(file: File): Promise<void> {
      const name = file.name.toLowerCase();
      const supported = [".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac"];
      if (!supported.some((ext) => name.endsWith(ext))) {
        alert("Unsupported sound format. Use mp3, wav, ogg, m4a, flac, or aac.");
        return;
      }

      setSoundUploadBusy(true);
      setSoundUploadNotice(null);
      try {
        const uploaded = await uploadSoundAsset(file);
        updateSubActionDraft("path", uploaded.path);
        setSoundUploadNotice(`Uploaded ${uploaded.fileName}`);
      } catch (error) {
        alert(error instanceof Error ? error.message : "Sound upload failed");
      } finally {
        setSoundUploadBusy(false);
        setSoundDropActive(false);
      }
    }

    async function saveSubAction(): Promise<void> {
      if (!selectedAction) {
        return;
      }
      const existingSubActions = selectedAction.subActions.map((subAction) => ({
        type: subAction.type,
        config: subAction.config
      }));
      const nextSubActions = [...existingSubActions, subActionDraft];

      setActions((prev) =>
        prev.map((action) =>
          action.id === selectedAction.id
            ? {
                ...action,
                subActions: nextSubActions.map((subAction, index) => ({
                  id: `${action.id}-sa-${index}`,
                  type: subAction.type,
                  config: subAction.config,
                  order: index,
                  enabled: true
                }))
              }
            : action
        )
      );

      try {
        setSubActionBusy(true);
        await updateAction(selectedAction.id, { subActions: nextSubActions });
        closeSubActionModal();
      } catch (error) {
        setActions((prev) => prev.map((action) => (action.id === selectedAction.id ? selectedAction : action)));
        alert(error instanceof Error ? error.message : "Sub-action save failed");
      } finally {
        setSubActionBusy(false);
      }
    }

    async function removeSubAction(index: number): Promise<void> {
      if (!selectedAction) {
        return;
      }

      const previousAction = selectedAction;
      const nextSubActions = selectedAction.subActions.filter((_, itemIndex) => itemIndex !== index);
      setActions((prev) =>
        prev.map((action) =>
          action.id === selectedAction.id
            ? {
                ...action,
                subActions: nextSubActions.map((subAction, itemIndex) => ({
                  ...subAction,
                  order: itemIndex
                }))
              }
            : action
        )
      );

      try {
        setSubActionDeleteBusyIndex(index);
        await updateAction(selectedAction.id, {
          subActions: nextSubActions.map((subAction) => ({ type: subAction.type, config: subAction.config }))
        });
      } catch (error) {
        setActions((prev) => prev.map((action) => (action.id === selectedAction.id ? previousAction : action)));
        alert(error instanceof Error ? error.message : "Delete failed");
      } finally {
        setSubActionDeleteBusyIndex(null);
      }
    }

    async function saveAction(): Promise<void> {
      if (!actionForm.name.trim()) {
        alert("Name is required");
        return;
      }

      try {
        setActionFormBusy(true);
        if (editingActionId) {
          await updateAction(editingActionId, actionForm);
          setActions((prev) =>
            prev.map((action) =>
              action.id === editingActionId
                ? {
                    ...action,
                    name: actionForm.name,
                    ...(actionForm.description ? { description: actionForm.description } : {}),
                    cooldownSec: actionForm.cooldownSec,
                    enabled: actionForm.enabled
                  }
                : action
            )
          );
        } else {
          const created = await createAction(actionForm);
          const now = new Date().toISOString();
          setActions((prev) => [
            ...prev,
            {
              id: created.id,
              name: actionForm.name,
              ...(actionForm.description ? { description: actionForm.description } : {}),
              enabled: actionForm.enabled,
              cooldownSec: actionForm.cooldownSec,
              subActions: actionForm.subActions.map((subAction, index) => ({
                id: `${created.id}-sa-${index}`,
                type: subAction.type,
                config: subAction.config,
                order: index,
                enabled: true
              })),
              triggers: [],
              createdAt: now,
              updatedAt: now
            }
          ]);
          setSelectedActionId(created.id);
        }
        stopActionEdit();
      } catch (error) {
        alert(error instanceof Error ? error.message : "Save failed");
      } finally {
        setActionFormBusy(false);
      }
    }

    async function removeAction(actionId: string): Promise<void> {
      if (!window.confirm("Delete this action?")) {
        return;
      }

      try {
        setActionDeleteBusyId(actionId);
        await deleteAction(actionId);
        setActions((prev) => prev.filter((action) => action.id !== actionId));
        setTriggerMaps((prev) => prev.filter((map) => map.actionId !== actionId));
        if (selectedActionId === actionId) {
          const nextAction = actions.find((action) => action.id !== actionId);
          setSelectedActionId(nextAction?.id ?? "");
        }
      } catch {
        alert("Delete failed");
      } finally {
        setActionDeleteBusyId(null);
      }
    }

    async function toggleActionEnabled(action: Action): Promise<void> {
      const nextEnabled = !action.enabled;

      // Optimistic UI update so the page does not feel like it reloads.
      setActions((prev) => prev.map((item) => (item.id === action.id ? { ...item, enabled: nextEnabled } : item)));
      setActionToggleBusyId(action.id);

      try {
        await updateAction(action.id, { enabled: nextEnabled });
      } catch {
        // Revert only the toggled action on failure.
        setActions((prev) => prev.map((item) => (item.id === action.id ? { ...item, enabled: action.enabled } : item)));
        alert("Toggle failed");
      } finally {
        setActionToggleBusyId(null);
      }
    }

    async function saveTriggerMap(): Promise<void> {
      const resolvedActionId = selectedActionId || mapForm.actionId;
      if (!resolvedActionId) {
        alert("Pick an action");
        return;
      }

      try {
        setTriggerBusy(true);
        const conditionPayload: Record<string, unknown> | null = (() => {
          if (mapForm.eventType === "voice.command") {
            const phrase = voiceTriggerPhrase.trim();
            if (!phrase) {
              return null;
            }

            const payload: Record<string, unknown> = {
              field: "message",
              operator: "equals",
              value: phrase,
              caseSensitive: false
            };

            if (voiceSampleDataUrl) {
              payload.voiceSampleDataUrl = voiceSampleDataUrl;
              payload.voiceSampleMimeType = voiceSampleMimeType;
              payload.voiceSampleCapturedAt = voiceSampleCapturedAt || new Date().toISOString();
            }

            return payload;
          }

          if (!triggerCondition.field.trim()) {
            return null;
          }

          return {
            ...triggerCondition,
            ...(triggerCondition.operator === "exists" ? {} : { value: triggerCondition.value || "" })
          };
        })();

        if (mapForm.eventType === "voice.command" && !conditionPayload) {
          alert("Voice command phrase is required");
          return;
        }

        if (editingMapId) {
          const payload: Partial<TriggerMapInput> = {
            ...mapForm,
            actionId: resolvedActionId,
            ...(conditionPayload ? { condition: conditionPayload } : {})
          };
          await updateTriggerMap(editingMapId, payload);
          setTriggerMaps((prev) =>
            prev.map((map) =>
              map.id === editingMapId
                ? {
                    ...map,
                    actionId: resolvedActionId,
                    eventType: mapForm.eventType,
                    enabled: mapForm.enabled,
                    ...(conditionPayload ? { condition: conditionPayload } : {})
                  }
                : map
            )
          );
        } else {
          const payload: TriggerMapInput = {
            ...mapForm,
            actionId: resolvedActionId,
            ...(conditionPayload ? { condition: conditionPayload } : {})
          };
          const created = await createTriggerMap(payload);
          setTriggerMaps((prev) => [
            ...prev,
            {
              id: created.id,
              actionId: payload.actionId,
              eventType: payload.eventType,
              ...(payload.condition ? { condition: payload.condition } : {}),
              enabled: payload.enabled
            }
          ]);
        }
        stopMapEdit();
        setShowTriggerModal(false);
      } catch {
        alert("Trigger save failed");
      } finally {
        setTriggerBusy(false);
      }
    }

    async function removeTriggerMap(mapId: string): Promise<void> {
      if (!window.confirm("Delete this trigger?")) {
        return;
      }

      try {
        setTriggerDeleteBusyId(mapId);
        await deleteTriggerMap(mapId);
        setTriggerMaps((prev) => prev.filter((map) => map.id !== mapId));
        if (editingCommandMapId === mapId) {
          stopCommandEdit();
        }
      } catch {
        alert("Delete failed");
      } finally {
        setTriggerDeleteBusyId(null);
      }
    }

    async function saveCommandTrigger(): Promise<void> {
      if (!selectedActionId) {
        alert("Pick an action");
        return;
      }

      const trimmed = commandForm.command.trim();
      const normalizedCommand = trimmed.startsWith("!") ? trimmed : `!${trimmed}`;
      if (!trimmed || normalizedCommand === "!") {
        alert("Command is required");
        return;
      }

      const payload: TriggerMapInput = {
        actionId: selectedActionId,
        eventType: "chat.message",
        condition: {
          field: "message",
          operator: "starts_with",
          value: normalizedCommand,
          caseSensitive: false
        },
        enabled: commandForm.enabled
      };

      try {
        setCommandBusy(true);
        if (editingCommandMapId) {
          await updateTriggerMap(editingCommandMapId, payload);
          setTriggerMaps((prev) =>
            prev.map((map) =>
              map.id === editingCommandMapId
                ? {
                    ...map,
                    actionId: payload.actionId,
                    eventType: payload.eventType,
                    ...(payload.condition ? { condition: payload.condition } : {}),
                    enabled: payload.enabled
                  }
                : map
            )
          );
        } else {
          const created = await createTriggerMap(payload);
          setTriggerMaps((prev) => [
            ...prev,
            {
              id: created.id,
              actionId: payload.actionId,
              eventType: payload.eventType,
              ...(payload.condition ? { condition: payload.condition } : {}),
              enabled: payload.enabled
            }
          ]);
        }
        stopCommandEdit();
        setShowTriggerModal(false);
      } catch {
        alert("Command save failed");
      } finally {
        setCommandBusy(false);
      }
    }

    async function runActionTest(actionId: string): Promise<void> {
      setTestRunning(actionId);
      try {
        const commandForAction = triggerMaps
          .filter((map) => map.actionId === actionId)
          .map((map) => asTriggerCondition(map.condition))
          .find((condition) => {
            if (!condition) {
              return false;
            }
            const field = condition.field.trim().toLowerCase();
            const isMessageField = field === "message" || field === "payload.message" || field === "event.message";
            return isMessageField && condition.operator === "starts_with" && typeof condition.value === "string";
          });

        if (commandForAction?.value) {
          const eventResult = await testEvent({
            type: "chat.message",
            payload: {
              message: `${commandForAction.value} test`,
              userId: "local-test-user"
            }
          });

          const matchedActions = Number(eventResult?.matchedActions || 0);
          if (matchedActions > 0) {
            alert(`Command test matched ${matchedActions} action(s).`);
          } else {
            alert("Command test did not match. Check command text and trigger enabled state.");
          }
          return;
        }

        const result = await testAction(actionId, {
          payload: {
            message: "test",
            userId: "local-test-user"
          }
        });
        alert(result.ok ? "Action test passed" : "Action test failed");
      } catch {
        alert("Test failed");
      } finally {
        setTestRunning(null);
      }
    }

    function stopVariableEdit(): void {
      setEditingVariableId(null);
      setVariableForm({ name: "", value: "", scope: "global" });
    }

    async function saveVariable(): Promise<void> {
      if (!variableForm.name.trim()) {
        alert("Variable name is required");
        return;
      }

      try {
        setBusy(true);
        if (editingVariableId) {
          await updateVariable(editingVariableId, variableForm);
          setVariables((prev) =>
            prev.map((variable) =>
              variable.id === editingVariableId
                ? {
                    ...variable,
                    ...(variableForm.name ? { name: variableForm.name } : {}),
                    ...(variableForm.value ? { value: variableForm.value } : {}),
                    ...(variableForm.scope ? { scope: variableForm.scope } : {}),
                    updatedAt: new Date().toISOString()
                  }
                : variable
            )
          );
        } else {
          await createVariable(variableForm);
          const now = new Date().toISOString();
          setVariables((prev) => [
            ...prev,
            {
              id: `local-${now}`,
              name: variableForm.name,
              value: variableForm.value,
              scope: variableForm.scope,
              createdAt: now,
              updatedAt: now
            }
          ]);
        }
        stopVariableEdit();
      } catch (error) {
        alert(error instanceof Error ? error.message : "Variable save failed");
      } finally {
        setBusy(false);
      }
    }

    async function removeVariable(variableId: string): Promise<void> {
      if (!window.confirm("Delete this variable?")) {
        return;
      }

      try {
        setBusy(true);
        await deleteVariable(variableId);
        setVariables((prev) => prev.filter((variable) => variable.id !== variableId));
      } catch (error) {
        alert(error instanceof Error ? error.message : "Variable delete failed");
      } finally {
        setBusy(false);
      }
    }

    // Returns the trigger map id linking a redeem to an action, if any
    function getRedeemLink(redeemId: string): TriggerMapRow | null {
      return (
        triggerMaps.find((map) => {
          if (map.eventType !== "channel.redeem") return false;
          const cond = asTriggerCondition(map.condition);
          return cond?.operator === "equals" && cond?.value === redeemId;
        }) ?? null
      );
    }

    async function linkRedeem(redeemId: string, redeemName: string): Promise<void> {
      if (!redeemLinkActionId) {
        alert("Select an action to link");
        return;
      }
      try {
        setRedeemBusy(true);
        const payload: TriggerMapInput = {
          actionId: redeemLinkActionId,
          eventType: "channel.redeem",
          condition: { field: "rewardId", operator: "equals", value: redeemId, caseSensitive: false },
          enabled: true
        };
        const created = await createTriggerMap(payload);
        setTriggerMaps((prev) => [
          ...prev,
          {
            id: created.id,
            actionId: payload.actionId,
            eventType: payload.eventType,
            ...(payload.condition ? { condition: payload.condition } : {}),
            enabled: payload.enabled
          }
        ]);
        setLinkingRedeemId(null);
      } catch (error) {
        alert(error instanceof Error ? error.message : "Link failed");
      } finally {
        setRedeemBusy(false);
      }
    }

    async function unlinkRedeem(mapId: string): Promise<void> {
      if (!window.confirm("Remove this redeem trigger?")) return;
      try {
        setRedeemBusy(true);
        await deleteTriggerMap(mapId);
        setTriggerMaps((prev) => prev.filter((map) => map.id !== mapId));
      } catch {
        alert("Unlink failed");
      } finally {
        setRedeemBusy(false);
      }
    }

    if (loading) {
      return (
        <div className="page-shell">
          <section className="card section-scroll">
            <h2>Automation</h2>
            <p>Loading...</p>
          </section>
        </div>
      );
    }

    return (
      <div className="page-shell">
        <section
          className="card"
          style={{
            display: "grid",
            gridTemplateRows: "auto auto minmax(0, 1fr)",
            minHeight: 0,
            overflow: "hidden"
          }}
        >
          <div className="section-header">
            <h2 className="section-title">Automation</h2>
            <div className="actions-row">
              <button onClick={startNewAction}>New Action</button>
            </div>
          </div>
          <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 8 }}>
            <input
              type="text"
              value={actionSearch}
              onChange={e => setActionSearch(e.target.value)}
              placeholder="Search actions..."
              style={{ width: 220, fontSize: "0.98rem", padding: "0.3rem 0.7rem", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <span className="helper-text" style={{ fontSize: "0.9rem" }}>
              Left side is your action list. Right side is the selected action workspace.
            </span>
          </div>

          <div
            style={{
              display: "grid",
              gap: "0.75rem",
              gridTemplateRows: "minmax(0, 3fr) minmax(220px, 2fr)",
              minHeight: 0
            }}
          >
          <div className="automation-workspace">
            <div className="panel" style={{ height: "100%", minHeight: 0, minWidth: 0, overflow: "auto", padding: "0.8rem" }}>
              <h3 style={{ marginTop: 0, marginBottom: "0.6rem" }}>Actions</h3>
              {filteredActions.length === 0 ? (
                <div className="empty-state">No actions.</div>
              ) : (
                <div style={{ display: "grid", gap: "0.25rem" }}>
                  {filteredActions.map((action) => {
                    const active = action.id === selectedActionId;
                    const triggerCount = triggerMaps.filter((map) => map.actionId === action.id).length;
                    return (
                      <div
                        key={action.id}
                        style={{
                          border: active ? "1.5px solid var(--gold)" : "1px solid var(--border)",
                          background: active ? "rgba(245, 196, 81, 0.13)" : "rgba(8, 14, 28, 0.8)",
                          borderRadius: "8px",
                          padding: "0.32rem 0.5rem",
                          fontSize: "0.98rem",
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          position: "relative"
                        }}
                        onContextMenu={e => {
                          e.preventDefault();
                          setContextMenu({ x: e.clientX, y: e.clientY, action });
                        }}
                      >
                        <button
                          className="action-select-button"
                          onClick={() => {
                            setSelectedActionId(action.id);
                            setMapForm((prev) => ({ ...prev, actionId: action.id }));
                          }}
                          style={{
                            width: "100%",
                            textAlign: "left",
                            padding: 0,
                            background: "transparent",
                            border: "none",
                            fontWeight: 700,
                            fontSize: "1em"
                          }}
                        >
                          {action.name}
                          <span className="helper-text" style={{ fontSize: "0.78em", marginLeft: 8 }}>
                            {action.subActions.length} sub-actions · {triggerCount} triggers
                          </span>
                          {action.description ? (
                            <span className="helper-text" style={{ fontSize: "0.76em", marginLeft: 8, color: "var(--fg-muted)" }}>
                              {action.description}
                            </span>
                          ) : null}
                        </button>
                        <span className="helper-text" style={{ fontSize: "0.72em", padding: "0.12em 0.45em", border: "1px solid var(--border)", borderRadius: "999px", marginLeft: 8 }}>
                          {action.enabled ? "Enabled" : "Disabled"}
                        </span>
                        <span className="helper-text" style={{ fontSize: "0.72em", padding: "0.12em 0.45em", border: "1px solid var(--border)", borderRadius: "999px", marginLeft: 8 }}>
                          Cooldown {action.cooldownSec}s
                        </span>
                      </div>
                    );
                  })}
                  {contextMenu.action && (
                    <div
                      style={{
                        position: "fixed",
                        top: contextMenu.y,
                        left: contextMenu.x,
                        background: "#181c2a",
                        border: "1.5px solid var(--gold)",
                        borderRadius: 8,
                        zIndex: 9999,
                        minWidth: 140,
                        boxShadow: "0 2px 16px 0 #000a"
                      }}
                      onMouseLeave={() => setContextMenu({ x: 0, y: 0, action: null })}
                    >
                      <button style={{ width: "100%", textAlign: "left", padding: "0.5em 1em", background: "none", border: "none" }} onClick={() => { if (contextMenu.action) { startEditAction(contextMenu.action); setContextMenu({ x: 0, y: 0, action: null }); } }}>Edit</button>
                      <button style={{ width: "100%", textAlign: "left", padding: "0.5em 1em", background: "none", border: "none" }} onClick={() => { if (contextMenu.action) { void runActionTest(contextMenu.action.id); setContextMenu({ x: 0, y: 0, action: null }); } }}>Test</button>
                      <button style={{ width: "100%", textAlign: "left", padding: "0.5em 1em", background: "none", border: "none", color: "var(--danger)" }} disabled={contextMenu.action && actionDeleteBusyId === contextMenu.action.id} onClick={() => { if (contextMenu.action) { void removeAction(contextMenu.action.id); setContextMenu({ x: 0, y: 0, action: null }); } }}>{contextMenu.action && actionDeleteBusyId === contextMenu.action.id ? "Deleting" : "Delete"}</button>
                      <button style={{ width: "100%", textAlign: "left", padding: "0.5em 1em", background: "none", border: "none" }} disabled={contextMenu.action && actionToggleBusyId === contextMenu.action.id} onClick={() => { if (contextMenu.action) { void toggleActionEnabled(contextMenu.action); setContextMenu({ x: 0, y: 0, action: null }); } }}>{contextMenu.action && contextMenu.action.enabled ? "Disable" : "Enable"}</button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div
              className="automation-editor-pane"
              style={{
                display: "grid",
                gap: "0.6rem",
                height: "100%",
                minHeight: 0,
                overflowY: "auto",
                overflowX: "hidden",
                alignContent: "start",
                paddingRight: "0.2rem"
              }}
            >
              {showActionForm ? (
                <div className="panel stack-md" style={{ padding: "0.85rem" }}>
                  <h3 style={{ margin: 0 }}>{editingActionId ? "Edit Action" : "New Action"}</h3>
                  <input
                    value={actionForm.name}
                    onChange={(event) => setActionForm((prev) => ({ ...prev, name: event.target.value }))}
                    placeholder="Name"
                  />
                  <input
                    value={actionForm.description ?? ""}
                    onChange={(event) => setActionForm((prev) => ({ ...prev, description: event.target.value }))}
                    placeholder="Note"
                  />
                  <div className="field-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
                    <label className="field">
                      Cooldown
                      <input
                        type="number"
                        min={0}
                        value={actionForm.cooldownSec}
                        onChange={(event) => setActionForm((prev) => ({ ...prev, cooldownSec: Number(event.target.value) || 0 }))}
                      />
                    </label>
                    <label className="field" style={{ alignContent: "end" }}>
                      <span>Enabled</span>
                      <input
                        type="checkbox"
                        checked={actionForm.enabled}
                        onChange={(event) => setActionForm((prev) => ({ ...prev, enabled: event.target.checked }))}
                      />
                    </label>
                  </div>

                  <div className="actions-row">
                    <button disabled={actionFormBusy} onClick={() => void saveAction()}>
                      {actionFormBusy ? "Saving..." : editingActionId ? "Save" : "Create"}
                    </button>
                    <button className="button-secondary" onClick={stopActionEdit}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : selectedAction ? (
                <>
                  <div className="auto-list-panel" style={{ order: 4 }}>
                    <div className="auto-list-panel__header">
                      <h3 className="auto-list-panel__title">Sub-Actions</h3>
                      <button className="auto-list-panel__add" onClick={openSubActionModalForCreate}>+ Add</button>
                    </div>

                    {selectedAction.subActions.length === 0 ? (
                      <div className="auto-list-panel__empty">No sub-actions.</div>
                    ) : (
                      <div className="auto-list-panel__list">
                        {selectedAction.subActions.map((subAction, index) => (
                          <div key={`${subAction.type}-${index}`} className="auto-list-item">
                            <span className="auto-list-item__label">
                              {SUB_ACTION_TYPES.find((item) => item.value === subAction.type)?.label || subAction.type}
                            </span>
                            <button
                              className="auto-list-item__delete"
                              disabled={subActionDeleteBusyIndex === index}
                              onClick={() => void removeSubAction(index)}
                            >
                              {subActionDeleteBusyIndex === index ? "…" : "×"}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="auto-list-panel" style={{ order: 2 }}>
                    <div className="auto-list-panel__header">
                      <h3 className="auto-list-panel__title">Triggers</h3>
                      <div className="auto-list-panel__actions">
                        <button className="auto-list-panel__add" onClick={openCommandModalForCreate}>+ Command</button>
                        <button className="auto-list-panel__add" onClick={openTriggerModalForCreate}>+ Event</button>
                      </div>
                    </div>

                    {selectedActionMaps.length === 0 ? (
                      <div className="auto-list-panel__empty">No triggers yet.</div>
                    ) : (
                      <div className="auto-list-panel__list">
                        {selectedActionCommandMaps.map((map) => {
                          const condition = asTriggerCondition(map.condition);
                          const commandValue = condition?.value || "";
                          return (
                            <div key={map.id} className="auto-list-item">
                              <span className={`auto-list-item__badge auto-list-item__badge--cmd`}>CMD</span>
                              <span className="auto-list-item__label" style={{ fontFamily: "monospace" }}>{commandValue}</span>
                              <span className={`auto-list-item__dot ${map.enabled ? "auto-list-item__dot--on" : "auto-list-item__dot--off"}`} title={map.enabled ? "Enabled" : "Disabled"} />
                              <button className="auto-list-item__btn" onClick={() => openCommandModalForEdit(map)}>Edit</button>
                              <button className="auto-list-item__delete" disabled={triggerDeleteBusyId === map.id} onClick={() => void removeTriggerMap(map.id)}>×</button>
                            </div>
                          );
                        })}
                        {selectedActionEventMaps.map((map) => {
                          const condition = asTriggerCondition(map.condition);
                          const rawCondition = (map.condition && typeof map.condition === "object") ? (map.condition as Record<string, unknown>) : null;
                          const hasVoiceSample = Boolean(rawCondition?.voiceSampleDataUrl);
                          const voicePhrase = map.eventType === "voice.command" ? (condition?.value || "") : "";
                          return (
                            <div key={map.id} className="auto-list-item">
                              <span className="auto-list-item__badge auto-list-item__badge--evt">EVT</span>
                              <span className="auto-list-item__label">
                                {EVENT_TYPES.find((eventType) => eventType.value === map.eventType)?.label || map.eventType}
                                {voicePhrase ? <span className="auto-list-item__meta"> "{voicePhrase}"</span> : null}
                                {map.eventType === "voice.command" ? (
                                  <span className="auto-list-item__meta" style={{ color: hasVoiceSample ? "var(--green)" : undefined }}>
                                    {hasVoiceSample ? " ✓ sample" : " no sample"}
                                  </span>
                                ) : null}
                              </span>
                              <span className={`auto-list-item__dot ${map.enabled ? "auto-list-item__dot--on" : "auto-list-item__dot--off"}`} title={map.enabled ? "Enabled" : "Disabled"} />
                              <button className="auto-list-item__btn" onClick={() => openTriggerModalForEdit(map)}>Edit</button>
                              <button className="auto-list-item__delete" disabled={triggerDeleteBusyId === map.id} onClick={() => void removeTriggerMap(map.id)}>×</button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {showTriggerModal ? (
                    <div
                      style={{
                        position: "fixed",
                        inset: 0,
                        background: "rgba(2, 6, 14, 0.72)",
                        display: "grid",
                        placeItems: "center",
                        padding: "1rem",
                        zIndex: 1000
                      }}
                    >
                      <div className="panel stack-md" style={{ width: "min(760px, 100%)" }}>
                        <div className="section-header" style={{ marginBottom: 0 }}>
                          <h3 style={{ margin: 0 }}>{triggerModalKind === "command" ? "Command" : "Trigger"}</h3>
                          <button className="button-secondary" onClick={closeTriggerModal}>
                            Close
                          </button>
                        </div>

                        {triggerModalKind === "command" ? (
                          <>
                            <div className="field-grid" style={{ gridTemplateColumns: "minmax(180px, 1fr) 140px" }}>
                              <input
                                value={commandForm.command}
                                onChange={(event) => setCommandForm((prev) => ({ ...prev, command: event.target.value }))}
                                placeholder="!hello"
                              />
                              <label className="field" style={{ alignContent: "center" }}>
                                <span>Enabled</span>
                                <input
                                  type="checkbox"
                                  checked={commandForm.enabled}
                                  onChange={(event) => setCommandForm((prev) => ({ ...prev, enabled: event.target.checked }))}
                                />
                              </label>
                            </div>

                            <div className="actions-row">
                              <button disabled={commandBusy} onClick={() => void saveCommandTrigger()}>
                                {commandBusy ? "Saving..." : editingCommandMapId ? "Save" : "Add"}
                              </button>
                              <button className="button-secondary" onClick={closeTriggerModal}>
                                Cancel
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <div style={{ display: "grid", gap: "0.6rem", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
                              <select
                                value={mapForm.eventType}
                                onChange={(event) => {
                                  const nextType = event.target.value as EventType;
                                  setMapForm((prev) => ({ ...prev, eventType: nextType }));
                                  if (nextType === "voice.command") {
                                    setVoiceTriggerPhrase("");
                                  }
                                }}
                              >
                                {EVENT_TYPES.map((eventType) => (
                                  <option key={eventType.value} value={eventType.value}>
                                    {eventType.label}
                                  </option>
                                ))}
                              </select>

                              <label className="field" style={{ alignContent: "center" }}>
                                <span>Enabled</span>
                                <input
                                  type="checkbox"
                                  checked={mapForm.enabled}
                                  onChange={(event) => setMapForm((prev) => ({ ...prev, enabled: event.target.checked }))}
                                />
                              </label>
                            </div>

                            {mapForm.eventType === "voice.command" ? (
                              <div style={{ display: "grid", gap: "0.75rem" }}>
                                <label className="field">
                                  <span>Command Word / Phrase</span>
                                  <input
                                    value={voiceTriggerPhrase}
                                    onChange={(event) => setVoiceTriggerPhrase(event.target.value)}
                                    placeholder="e.g. switch to BRB"
                                  />
                                </label>

                                <div className="panel stack-sm" style={{ padding: "0.75rem", borderLeft: "3px solid var(--blue)" }}>
                                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                                    <strong style={{ fontSize: "0.9rem" }}>Voice Sample</strong>
                                    <div className="actions-row">
                                      <button
                                        className="button-secondary"
                                        disabled={voiceRecordBusy || voiceRecording}
                                        onClick={() => void startVoiceTriggerRecording()}
                                      >
                                        {voiceRecording ? "Recording..." : "Record"}
                                      </button>
                                      <button
                                        className="button-secondary"
                                        disabled={!voiceRecording}
                                        onClick={stopVoiceTriggerRecording}
                                      >
                                        Stop
                                      </button>
                                      <button
                                        className="button-danger"
                                        disabled={!voiceSampleDataUrl}
                                        onClick={() => {
                                          setVoiceSampleDataUrl(null);
                                          setVoiceSampleCapturedAt(null);
                                        }}
                                      >
                                        Clear
                                      </button>
                                    </div>
                                  </div>

                                  <div className="helper-text">
                                    Record yourself saying the phrase. The sample is saved with this trigger for future voice-matching support.
                                  </div>

                                  {voiceSampleDataUrl ? (
                                    <div style={{ display: "grid", gap: "0.4rem" }}>
                                      <audio controls src={voiceSampleDataUrl} />
                                      <div className="helper-text" style={{ fontSize: "0.75rem" }}>
                                        {voiceSampleCapturedAt ? `Captured: ${new Date(voiceSampleCapturedAt).toLocaleString()}` : "Captured sample"}
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="helper-text" style={{ fontSize: "0.78rem" }}>No sample recorded yet.</div>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div className="field-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
                                <input
                                  value={triggerCondition.field}
                                  onChange={(event) => setTriggerCondition((prev) => ({ ...prev, field: event.target.value }))}
                                  placeholder="Field (e.g. message)"
                                />
                                <select
                                  value={triggerCondition.operator}
                                  onChange={(event) =>
                                    setTriggerCondition((prev) => ({
                                      ...prev,
                                      operator: event.target.value as TriggerCondition["operator"]
                                    }))
                                  }
                                >
                                  {TRIGGER_OPERATORS.map((operator) => (
                                    <option key={operator.value} value={operator.value}>
                                      {operator.label}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  value={triggerCondition.value || ""}
                                  onChange={(event) => setTriggerCondition((prev) => ({ ...prev, value: event.target.value }))}
                                  placeholder="Value"
                                  disabled={triggerCondition.operator === "exists"}
                                />
                                <label className="field" style={{ alignContent: "center" }}>
                                  <span>Case Sensitive</span>
                                  <input
                                    type="checkbox"
                                    checked={Boolean(triggerCondition.caseSensitive)}
                                    onChange={(event) => setTriggerCondition((prev) => ({ ...prev, caseSensitive: event.target.checked }))}
                                  />
                                </label>
                              </div>
                            )}

                            <div className="actions-row">
                              <button disabled={triggerBusy} onClick={() => void saveTriggerMap()}>
                                {triggerBusy ? "Saving..." : editingMapId ? "Save" : "Add"}
                              </button>
                              <button className="button-secondary" onClick={closeTriggerModal}>
                                Cancel
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  ) : null}

                  {showSubActionModal ? (
                    <div
                      style={{
                        position: "fixed",
                        inset: 0,
                        background: "rgba(2, 6, 14, 0.72)",
                        display: "grid",
                        placeItems: "center",
                        padding: "1rem",
                        zIndex: 1000
                      }}
                    >
                      <div className="panel stack-md" style={{ width: "min(760px, 100%)" }}>
                        <div className="section-header" style={{ marginBottom: 0 }}>
                          <h3 style={{ margin: 0 }}>Sub-Action</h3>
                          <button className="button-secondary" onClick={closeSubActionModal}>
                            Close
                          </button>
                        </div>

                        <select value={subActionDraft.type} onChange={(event) => updateSubActionDraft("type", event.target.value)}>
                          {SUB_ACTION_TYPES.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>

                        {subActionDraft.type === "chat.send" ? (
                          <textarea
                            value={String(subActionDraft.config.message ?? "")}
                            onChange={(event) => updateSubActionDraft("message", event.target.value)}
                            placeholder="Message"
                          />
                        ) : null}

                        {subActionDraft.type === "sound.play" ? (
                          <div className="stack-sm">
                            <input
                              value={String(subActionDraft.config.path ?? "")}
                              onChange={(event) => updateSubActionDraft("path", event.target.value)}
                              placeholder="Sound file path"
                            />

                            <div
                              onDragOver={(event) => {
                                event.preventDefault();
                                setSoundDropActive(true);
                              }}
                              onDragLeave={() => setSoundDropActive(false)}
                              onDrop={(event) => {
                                event.preventDefault();
                                const file = event.dataTransfer.files?.[0];
                                if (file) {
                                  void uploadSound(file);
                                }
                              }}
                              style={{
                                border: soundDropActive ? "1px solid var(--gold)" : "1px dashed var(--border)",
                                background: soundDropActive ? "rgba(245, 196, 81, 0.12)" : "rgba(8, 14, 28, 0.55)",
                                borderRadius: 12,
                                padding: "0.85rem",
                                textAlign: "center"
                              }}
                            >
                              <div style={{ fontSize: "0.88rem", fontWeight: 600 }}>Drag and drop a sound file here</div>
                              <div className="helper-text" style={{ marginTop: "0.2rem", fontSize: "0.8rem" }}>
                                or browse to upload into local sound storage
                              </div>
                              <div className="actions-row" style={{ justifyContent: "center", marginTop: "0.6rem" }}>
                                <button
                                  className="button-secondary"
                                  disabled={soundUploadBusy}
                                  onClick={() => soundFileInputRef.current?.click()}
                                >
                                  {soundUploadBusy ? "Uploading..." : "Browse Sound File"}
                                </button>
                              </div>
                              <input
                                ref={soundFileInputRef}
                                type="file"
                                accept=".mp3,.wav,.ogg,.m4a,.flac,.aac,audio/*"
                                style={{ display: "none" }}
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  if (file) {
                                    void uploadSound(file);
                                  }
                                  event.currentTarget.value = "";
                                }}
                              />
                            </div>

                            {soundUploadNotice ? (
                              <div className="helper-text" style={{ color: "var(--green)", fontWeight: 600 }}>
                                {soundUploadNotice}
                              </div>
                            ) : null}
                          </div>
                        ) : null}

                        {subActionDraft.type === "webhook.post" ? (
                          <input
                            value={String(subActionDraft.config.url ?? "")}
                            onChange={(event) => updateSubActionDraft("url", event.target.value)}
                            placeholder="Webhook URL"
                          />
                        ) : null}

                        {subActionDraft.type === "obs.control" ? (
                          <input
                            value={String(subActionDraft.config.command ?? "")}
                            onChange={(event) => updateSubActionDraft("command", event.target.value)}
                            placeholder="OBS command"
                          />
                        ) : null}

                        {subActionDraft.type === "clip.create" ? (
                          <div className="stack-sm">
                            <div className="field-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
                              <label className="field">
                                <span>Duration (seconds)</span>
                                <input
                                  type="number"
                                  min={5}
                                  max={120}
                                  value={String(subActionDraft.config.durationSec ?? 30)}
                                  onChange={(event) => updateSubActionDraft("durationSec", Number(event.target.value) || 30)}
                                />
                              </label>

                              <label className="field">
                                <span>Title (optional)</span>
                                <input
                                  value={String(subActionDraft.config.title ?? "")}
                                  onChange={(event) => updateSubActionDraft("title", event.target.value)}
                                  placeholder="Epic moment"
                                />
                              </label>
                            </div>

                            <label className="field" style={{ alignContent: "center" }}>
                              <span>Send chat notification</span>
                              <input
                                type="checkbox"
                                checked={Boolean(subActionDraft.config.notifyChat ?? false)}
                                onChange={(event) => updateSubActionDraft("notifyChat", event.target.checked)}
                              />
                            </label>

                            <label className="field">
                              <span>Chat message template (optional)</span>
                              <input
                                value={String(subActionDraft.config.chatMessage ?? "")}
                                onChange={(event) => updateSubActionDraft("chatMessage", event.target.value)}
                                placeholder="Clip created: %clip.url%"
                              />
                            </label>

                            <div className="helper-text">
                              Uses your authenticated Velora account to create a clip for the live channel.
                            </div>
                          </div>
                        ) : null}

                        {subActionDraft.type === "csharp.exec" ? (
                          <textarea
                            className="mono"
                            value={String(subActionDraft.config.code ?? "")}
                            onChange={(event) => updateSubActionDraft("code", event.target.value)}
                            placeholder="C# code"
                          />
                        ) : null}

                        {subActionDraft.type === "variable.set" ? (
                          <div className="field-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
                            <input
                              value={String(subActionDraft.config.name ?? "")}
                              onChange={(event) => updateSubActionDraft("name", event.target.value)}
                              placeholder="Variable Name"
                            />
                            <input
                              value={String(subActionDraft.config.value ?? "")}
                              onChange={(event) => updateSubActionDraft("value", event.target.value)}
                              placeholder="Value"
                            />
                            <select
                              value={String(subActionDraft.config.scope ?? "local")}
                              onChange={(event) => updateSubActionDraft("scope", event.target.value)}
                            >
                              <option value="local">local</option>
                              <option value="global">global</option>
                              <option value="session">session</option>
                            </select>
                          </div>
                        ) : null}

                        {subActionDraft.type === "variable.increment" ? (
                          <div className="field-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
                            <input
                              value={String(subActionDraft.config.name ?? "")}
                              onChange={(event) => updateSubActionDraft("name", event.target.value)}
                              placeholder="Variable Name"
                            />
                            <input
                              type="number"
                              value={String(subActionDraft.config.amount ?? "1")}
                              onChange={(event) => updateSubActionDraft("amount", event.target.value)}
                              placeholder="Amount"
                            />
                            <select
                              value={String(subActionDraft.config.scope ?? "local")}
                              onChange={(event) => updateSubActionDraft("scope", event.target.value)}
                            >
                              <option value="local">local</option>
                              <option value="global">global</option>
                              <option value="session">session</option>
                            </select>
                          </div>
                        ) : null}

                        {subActionDraft.type === "ai.reply" ? (
                          <div className="stack-sm">
                            <div className="helper-text">
                              Uses the LLM configured in the Bot tab. Configure AI there first.
                            </div>
                            <div className="stack-sm">
                              <label style={{ fontSize: "0.78rem", color: "var(--fg-muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                                System Prompt Override{" "}
                                <span style={{ fontWeight: 400, textTransform: "none" }}>(optional — overrides Bot tab prompt)</span>
                              </label>
                              <textarea
                                value={String(subActionDraft.config.systemPromptOverride ?? "")}
                                onChange={(event) => updateSubActionDraft("systemPromptOverride", event.target.value)}
                                placeholder="You are a helpful stream assistant…"
                                rows={3}
                              />
                            </div>
                            <div className="stack-sm">
                              <label style={{ fontSize: "0.78rem", color: "var(--fg-muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                                Reply Prefix{" "}
                                <span style={{ fontWeight: 400, textTransform: "none" }}>(optional — e.g. <code>@%event.username%</code>)</span>
                              </label>
                              <input
                                value={String(subActionDraft.config.replyPrefix ?? "")}
                                onChange={(event) => updateSubActionDraft("replyPrefix", event.target.value)}
                                placeholder="@%event.username%"
                              />
                            </div>
                            <div className="field-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                              <div className="stack-sm">
                                <label style={{ fontSize: "0.78rem", color: "var(--fg-muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                                  Context Window (seconds)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={String(subActionDraft.config.contextWindowSec ?? "120")}
                                  onChange={(event) => updateSubActionDraft("contextWindowSec", event.target.value)}
                                  placeholder="120"
                                />
                              </div>
                              <div className="stack-sm">
                                <label style={{ fontSize: "0.78rem", color: "var(--fg-muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>
                                  Max Context Messages
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={50}
                                  value={String(subActionDraft.config.maxContextMessages ?? "10")}
                                  onChange={(event) => updateSubActionDraft("maxContextMessages", event.target.value)}
                                  placeholder="10"
                                />
                              </div>
                            </div>
                          </div>
                        ) : null}

                        {subActionDraft.type === "chat.moderate" ? (
                          <div className="stack-sm">
                            <div className="field-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
                              <label className="field">
                                <span>Action</span>
                                <select
                                  value={String(subActionDraft.config.action ?? "timeout")}
                                  onChange={(event) => updateSubActionDraft("action", event.target.value)}
                                >
                                  <option value="timeout">Timeout</option>
                                  <option value="ban">Ban</option>
                                  <option value="unban">Unban</option>
                                  <option value="delete">Delete Message</option>
                                </select>
                              </label>

                              <label className="field">
                                <span>Username (or <code>%event.username%</code>)</span>
                                <input
                                  value={String(subActionDraft.config.username ?? "")}
                                  onChange={(event) => updateSubActionDraft("username", event.target.value)}
                                  placeholder="%event.username%"
                                />
                              </label>

                              {String(subActionDraft.config.action ?? "timeout") === "timeout" ? (
                                <label className="field">
                                  <span>Duration (seconds)</span>
                                  <input
                                    type="number"
                                    min={1}
                                    value={String(subActionDraft.config.durationSec ?? 300)}
                                    onChange={(event) => updateSubActionDraft("durationSec", Number(event.target.value) || 300)}
                                  />
                                </label>
                              ) : null}
                            </div>

                            <label className="field">
                              <span>Reason (optional)</span>
                              <input
                                value={String(subActionDraft.config.reason ?? "")}
                                onChange={(event) => updateSubActionDraft("reason", event.target.value)}
                                placeholder="Spam"
                              />
                            </label>

                            <div className="helper-text">
                              Requires Velora OAuth authentication. Moderation runs as your authenticated account.
                            </div>
                          </div>
                        ) : null}

                        {subActionDraft.type === "stream.update" ? (
                          <div className="stack-sm">
                            <div className="field-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                              <label className="field">
                                <span>Title (optional)</span>
                                <input
                                  value={String(subActionDraft.config.title ?? "")}
                                  onChange={(event) => updateSubActionDraft("title", event.target.value)}
                                  placeholder="My Stream Title"
                                />
                              </label>

                              <label className="field">
                                <span>Category slug (optional)</span>
                                <input
                                  value={String(subActionDraft.config.category ?? "")}
                                  onChange={(event) => updateSubActionDraft("category", event.target.value)}
                                  placeholder="just-chatting"
                                />
                              </label>
                            </div>

                            <div className="helper-text">
                              Requires Velora OAuth authentication. You can use template variables like <code>%event.message%</code> in the title field.
                            </div>
                          </div>
                        ) : null}

                        <div className="actions-row">
                          <button disabled={subActionBusy} onClick={() => void saveSubAction()}>
                            {subActionBusy ? "Adding..." : "Add"}
                          </button>
                          <button className="button-secondary" onClick={closeSubActionModal}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="empty-state">Create an action to start.</div>
              )}
            </div>
          </div>

          {/* ───────── Channel Point Redeems ───────── */}
          <div className="auto-list-panel" style={{ minHeight: 0, overflow: "auto" }}>
            <div className="auto-list-panel__header">
              <h3 className="auto-list-panel__title">{currencyName} Redeems</h3>
              <input
                type="text"
                value={redeemSearch}
                onChange={e => setRedeemSearch(e.target.value)}
                placeholder="Search redeems..."
                className="auto-list-panel__search"
              />
            </div>

            {filteredRedeems.length === 0 ? (
              <div className="auto-list-panel__empty">
                No redeems found.
              </div>
            ) : (
              <div className="auto-list-panel__list">
                {filteredRedeems.map((redeem) => {
                  const linked = getRedeemLink(redeem.id);
                  const linkedActionName = linked
                    ? actions.find((a) => a.id === linked.actionId)?.name ?? linked.actionId
                    : null;
                  const isLinking = linkingRedeemId === redeem.id;

                  return (
                    <div key={redeem.id} className="auto-list-item" style={{ flexWrap: "wrap" }}>
                      <span className="auto-list-item__badge auto-list-item__badge--pts">{redeem.cost.toLocaleString()} pts</span>
                      <span className="auto-list-item__label">{redeem.name}</span>
                      {linkedActionName ? (
                        <span className="auto-list-item__meta">→ {linkedActionName}</span>
                      ) : null}
                      <span className={`auto-list-item__dot ${linked ? "auto-list-item__dot--on" : "auto-list-item__dot--off"}`} title={linked ? "Linked" : "Not linked"} />
                      {linked ? (
                        <button className="auto-list-item__delete" disabled={redeemBusy} onClick={() => void unlinkRedeem(linked.id)} title="Unlink">×</button>
                      ) : (
                        <button className="auto-list-item__btn" onClick={() => { setLinkingRedeemId(isLinking ? null : redeem.id); setRedeemLinkActionId(actions[0]?.id ?? ""); }}>
                          {isLinking ? "Cancel" : "Link"}
                        </button>
                      )}
                      {isLinking ? (
                        <div className="auto-list-item__link-row">
                          <select
                            value={redeemLinkActionId}
                            onChange={(e) => setRedeemLinkActionId(e.target.value)}
                            style={{ flex: 1, minWidth: 160 }}
                          >
                            <option value="">Select action...</option>
                            {actions.map((a) => (
                              <option key={a.id} value={a.id}>{a.name}</option>
                            ))}
                          </select>
                          <button className="auto-list-item__btn" disabled={redeemBusy || !redeemLinkActionId} onClick={() => void linkRedeem(redeem.id, redeem.name)}>Confirm</button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
