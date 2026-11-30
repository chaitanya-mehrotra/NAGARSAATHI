/** The signed-in account, kept on the device so the app opens straight to the right screens. */

import { useSyncExternalStore } from "react";

export type Role = "citizen" | "operator" | "admin" | "nigam" | "reviewer";

export interface User {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  role: Role;
  reputation_points?: number;
  reputation_tier?: "good" | "watch" | "low";
  created_at?: string;
}

interface State {
  token: string;
  user: User | null;
}

const KEY = "nagarsaathi.mobile.session";
const listeners = new Set<() => void>();

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.token && parsed?.user?.id) return parsed;
    }
  } catch {
    // Unreadable session: start signed out.
  }
  return { token: "", user: null };
}

let state: State = load();

function save(next: State) {
  state = next;
  try {
    if (next.token) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Not persisted; the session still works until the app closes.
  }
  listeners.forEach((notify) => notify());
}

export const getToken = () => state.token;
export const getUser = () => state.user;

export function signIn(token: string, user: User) {
  save({ token, user });
}

export function updateUser(user: User) {
  if (state.token) save({ ...state, user });
}

export function signOut() {
  if (state.token || state.user) save({ token: "", user: null });
}

export function useSession(): State {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}

/** Field workers use the worker screens; everyone else gets the citizen app. */
export const isWorker = (user: User | null) => user?.role === "operator";
