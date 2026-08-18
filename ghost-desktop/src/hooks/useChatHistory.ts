/**
 * useChatHistory — read chat sessions from localStorage, dispatch load/new events.
 *
 * Used by Sidebar for display. useChat handles the actual saving/loading of messages.
 * Cross-component sync happens via custom window events.
 */

import { useState, useEffect, useCallback } from "react";
import { STORAGE_KEYS, storageGet, storageSet } from "../lib/storage";

export type ChatSession = {
  id: string;
  title: string;
  messages: Array<{ role: "user" | "assistant"; content: string; toolResult?: unknown }>;
  createdAt: number;
  updatedAt: number;
  projectId?: string | null;
};

export type DateGroup = "Today" | "Yesterday" | "Previous 7 days" | "Older";

function getDateGroup(ts: number): DateGroup {
  const now = Date.now();
  const todayStart = new Date(new Date().toDateString()).getTime();
  if (ts >= todayStart) return "Today";
  if (ts >= todayStart - 86400000) return "Yesterday";
  if (ts >= now - 7 * 86400000) return "Previous 7 days";
  return "Older";
}

export function groupChatsByDate(
  chats: ChatSession[],
): Array<{ group: DateGroup; chats: ChatSession[] }> {
  const buckets: Record<DateGroup, ChatSession[]> = {
    Today: [],
    Yesterday: [],
    "Previous 7 days": [],
    Older: [],
  };
  for (const c of chats) buckets[getDateGroup(c.updatedAt)].push(c);
  const order: DateGroup[] = ["Today", "Yesterday", "Previous 7 days", "Older"];
  return order.filter((g) => buckets[g].length > 0).map((g) => ({ group: g, chats: buckets[g] }));
}

function loadChats(): ChatSession[] {
  const raw = storageGet<ChatSession[]>(STORAGE_KEYS.chatHistory, []);
  if (!Array.isArray(raw)) return [];
  // Sort by updatedAt descending — most recently MODIFIED first
  return [...raw].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function useChatHistory() {
  const [chats, setChats] = useState<ChatSession[]>(() => loadChats());
  const [activeChatId, setActiveChatId] = useState<string | null>(
    () => storageGet<string | null>(STORAGE_KEYS.activeChatId, null),
  );

  // Sync when useChat saves or switches chats
  useEffect(() => {
    const sync = () => {
      setChats(loadChats());
      setActiveChatId(storageGet<string | null>(STORAGE_KEYS.activeChatId, null));
    };
    window.addEventListener("ghost:chat-updated", sync);
    return () => window.removeEventListener("ghost:chat-updated", sync);
  }, []);

  /** Load an existing chat into the workspace */
  const selectChat = useCallback((id: string) => {
    window.dispatchEvent(new CustomEvent("ghost:load-chat", { detail: { id } }));
  }, []);

  /** Clear current chat and start fresh */
  const startNewChat = useCallback(() => {
    window.dispatchEvent(new CustomEvent("ghost:new-chat"));
  }, []);

  /** Delete a chat by id. If it was active, starts a new chat. */
  const deleteChat = useCallback((id: string) => {
    const all = storageGet<ChatSession[]>(STORAGE_KEYS.chatHistory, []);
    const updated = Array.isArray(all) ? all.filter((c) => c.id !== id) : [];
    storageSet(STORAGE_KEYS.chatHistory, updated);

    const currentActive = storageGet<string | null>(STORAGE_KEYS.activeChatId, null);
    if (currentActive === id) {
      storageSet(STORAGE_KEYS.activeChatId, null);
      window.dispatchEvent(new CustomEvent("ghost:new-chat"));
    }

    window.dispatchEvent(new CustomEvent("ghost:chat-updated"));
  }, []);

  /** Rename a chat by id. No-op if the title is blank. */
  const renameChat = useCallback((id: string, title: string) => {
    const next = title.trim();
    if (!next) return;
    const all = storageGet<ChatSession[]>(STORAGE_KEYS.chatHistory, []);
    const updated = Array.isArray(all)
      ? all.map((c) => (c.id === id ? { ...c, title: next.slice(0, 80) } : c))
      : [];
    storageSet(STORAGE_KEYS.chatHistory, updated);
    window.dispatchEvent(new CustomEvent("ghost:chat-updated"));
  }, []);

  return { chats, activeChatId, selectChat, startNewChat, deleteChat, renameChat };
}
