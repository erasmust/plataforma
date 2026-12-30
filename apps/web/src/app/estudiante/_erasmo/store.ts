"use client";

import { useSyncExternalStore } from "react";
import { accountFetch } from "../../../lib/account-fetch";
import { reportSessionEnded } from "../../../lib/session-ended";
import {
  type Answer,
  type Ask,
  type ErasmoReply,
  type ErasmoRequest,
  type Guide,
  type GuideKey,
  type Hello,
  MAX_QUESTION,
} from "./types";

/**
 * The conversation with Erasmo in this tab. It lives here and in the session
 * storage of the browser, for one account only: some pages draw their own
 * frame, so a component could not keep it, and the server never does.
 */

const KEY = "erasmust-erasmo";
/** The oldest questions go first: this is a help, not an archive. */
const MAX_TURNS = 20;
/** An answer that takes longer is given up, and can be asked again. */
const ANSWER_MS = 15_000;

export type Failure = "offline" | "failed";
export type Turn = {
  id: number;
  question: string;
  request: Pick<ErasmoRequest, "text" | "ask">;
  /** The address it was asked at. */
  page?: string;
  answer?: Answer;
  failure?: Failure;
};
export type Spot = { target: string; tip: string; href: string };

export type ErasmoState = {
  open: boolean;
  turns: Turn[];
  guide: Guide | null;
  /** Downloaded in this tab, which the state of the server does not say. */
  downloaded: boolean;
  hello: Hello | null;
  pending: boolean;
  spot: Spot | null;
  /** The control of a step was not on its page. */
  lost: boolean;
};

const EMPTY: ErasmoState = {
  open: false,
  turns: [],
  guide: null,
  downloaded: false,
  hello: null,
  pending: false,
  spot: null,
  lost: false,
};

let state = EMPTY;
let account: string | null = null;
/** Changes when the conversation starts again: late answers are dropped. */
let round = 0;
let opener: HTMLElement | null = null;
/** Somebody has just opened it; finding it open after loading is not that. */
let called = false;
const listeners = new Set<() => void>();

function set(change: Partial<ErasmoState>) {
  state = { ...state, ...change };
  save();
  for (const listener of listeners) listener();
}

function save() {
  if (!account) return;
  const { open, turns, guide, downloaded } = state;
  try {
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({ account, open, turns, guide, downloaded }),
    );
  } catch {
    // Without storage the conversation lasts as long as the page.
  }
}

/** What an earlier page of this tab left, only if it is of this account. */
export function restored(raw: string | null, of: string): Partial<ErasmoState> {
  try {
    const kept = JSON.parse(raw ?? "null") as
      | (Partial<ErasmoState> & { account?: string })
      | null;
    if (kept?.account !== of || !Array.isArray(kept.turns)) return {};
    return {
      open: kept.open === true,
      // One left without an answer can be asked again.
      turns: kept.turns.map((turn) =>
        turn.answer || turn.failure ? turn : { ...turn, failure: "failed" },
      ),
      guide: kept.guide ?? null,
      downloaded: kept.downloaded === true,
    };
  } catch {
    return {};
  }
}

/** Ties the conversation to who is signed in; anybody else starts empty. */
export function startErasmo(accountId: string, wide: boolean): void {
  if (account === accountId) return;
  // Opened, or even asked, before the page had finished starting.
  const early = account === null ? state : EMPTY;
  account = accountId;
  if (early.turns.length === 0) round++;
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(KEY);
  } catch {
    // Nothing kept, then.
  }
  const kept = restored(raw, accountId);
  // On a phone it covers the page: it never opens on its own.
  set({
    ...EMPTY,
    ...kept,
    ...(early.turns.length > 0
      ? { turns: early.turns, pending: early.pending }
      : {}),
    open: early.open || (wide && kept.open === true),
  });
}

/** Once the session is over, nothing of the conversation stays in the tab. */
export function forgetErasmo(): void {
  account = null;
  round++;
  called = false;
  state = EMPTY;
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // It was not there.
  }
  for (const listener of listeners) listener();
}

export function useErasmo(): ErasmoState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => EMPTY,
  );
}

/** Where the student is, from the address alone. */
export function placeOf(location: { pathname: string; search: string }) {
  const query = new URLSearchParams(location.search);
  const pick = (name: string) => {
    const value = query.get(name);
    return value && value.length <= 100 ? value : undefined;
  };
  const destinationId = pick("destino");
  const courseId = pick("asignatura");
  const block = pick("bloque");
  return {
    path: location.pathname.slice(0, 300),
    ...(destinationId ? { destinationId } : {}),
    ...(courseId ? { courseId } : {}),
    ...(block ? { block } : {}),
  };
}

type Sent = { reply: ErasmoReply } | { failure: Failure };

async function send(request: ErasmoRequest): Promise<Sent> {
  const failure = () => ({
    failure: navigator.onLine ? ("failed" as const) : ("offline" as const),
  });
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), ANSWER_MS);
  try {
    const response = await accountFetch("/api/estudiante/erasmo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...request, at: placeOf(window.location) }),
      signal: late.signal,
    });
    if (reportSessionEnded(response) || !response.ok) return failure();
    return { reply: (await response.json()) as ErasmoReply };
  } catch {
    return failure();
  } finally {
    clearTimeout(timer);
  }
}

/** An analysis or a proposal, which are of one destination. */
const OF_ONE = /^\/estudiante\/(analisis|propuestas)\/./;
const pageNow = () => window.location.pathname + window.location.search;

function lastAsk(before: number): Ask | undefined {
  const last = state.turns
    .filter((turn) => turn.id < before && turn.answer)
    .at(-1);
  if (!last?.answer) return undefined;
  const { intent, subject } = last.answer;
  const seen = placeOf(window.location);
  // Another thing has been opened since: it speaks of that one now.
  const moved =
    last.page !== undefined &&
    last.page !== pageNow() &&
    (seen.destinationId !== undefined || OF_ONE.test(seen.path));
  // What was explained is not of any page.
  const { explanation } = subject ?? {};
  return {
    intent,
    ...(moved ? (explanation ? { explanation } : {}) : subject),
  };
}

async function resolve(turn: Turn) {
  const mine = round;
  const last = lastAsk(turn.id);
  set({ pending: true, lost: false });
  const sent = await send({ ...turn.request, ...(last ? { last } : {}) });
  if (mine !== round) return;
  const outcome =
    "reply" in sent
      ? sent.reply.kind === "answer"
        ? { answer: sent.reply.answer }
        : { failure: "failed" as const }
      : sent;
  set({
    pending: false,
    turns: state.turns.map((other) =>
      other.id === turn.id
        ? {
            id: turn.id,
            question: turn.question,
            request: turn.request,
            page: turn.page,
            ...outcome,
          }
        : other,
    ),
  });
}

/** Opens Erasmo and asks, with the words typed or the button pressed. */
export function askErasmo(question: string, ask?: Ask): void {
  const text = question.trim().slice(0, MAX_QUESTION);
  if (!text) return;
  showErasmo();
  if (state.pending) return;
  const turn: Turn = {
    id: (state.turns.at(-1)?.id ?? 0) + 1,
    question: text,
    request: ask ? { ask } : { text },
    page: pageNow(),
  };
  set({ turns: [...state.turns, turn].slice(-MAX_TURNS) });
  void resolve(turn);
}

export function retryErasmo(turn: Turn): void {
  if (state.pending) return;
  set({
    turns: state.turns.map(({ failure, ...other }) =>
      other.id === turn.id || !failure ? other : { ...other, failure },
    ),
  });
  void resolve(turn);
}

export function showErasmo(): void {
  if (state.open) return;
  // Safari does not focus a button that is clicked: the body is no opener.
  const from = document.activeElement;
  opener = from instanceof HTMLElement && from !== document.body ? from : null;
  called = true;
  set({ open: true });
}

/** Whether it has been opened since the last time, to move the focus once. */
export function takeCall(): boolean {
  const was = called;
  called = false;
  return was;
}

/** Its panel is drawn again on another page while the focus was inside. */
export function keepCall(): void {
  called = state.open;
}

/** `silent`: the focus goes to the next page, not back to the button. */
export function hideErasmo(silent = false): void {
  if (!state.open) return;
  called = false;
  set({ open: false });
  // It has no opener when the page was loaded with it already open.
  const back = opener?.isConnected
    ? opener
    : [...document.querySelectorAll<HTMLElement>("[data-erasmo-opener]")].find(
        (el) => el.getClientRects().length > 0,
      );
  if (!silent) back?.focus();
  opener = null;
}

export function newConversation(): void {
  round++;
  set({
    turns: [],
    guide: null,
    downloaded: false,
    pending: false,
    lost: false,
  });
}

/** Greeting and suggestions for the page in view. */
export async function greet(): Promise<void> {
  const mine = round;
  const sent = await send({ hello: true });
  if (mine === round && "reply" in sent && sent.reply.kind === "hello")
    set({ hello: sent.reply.hello });
}

export async function openGuide(key: GuideKey): Promise<Failure | null> {
  const mine = round;
  const sent = await send({ guide: key });
  if (mine !== round) return null;
  if (!("reply" in sent)) return sent.failure;
  if (sent.reply.kind !== "guide") return "failed";
  const changed = state.guide?.key !== key;
  set({
    guide: sent.reply.guide,
    ...(changed ? { downloaded: false, lost: false } : {}),
  });
  return null;
}

export const closeGuide = () => set({ guide: null, lost: false });

/** After anything that may have changed the state: the steps say it again. */
export function refreshGuide(): void {
  if (state.guide) void openGuide(state.guide.key);
}

export function noteDownload(): void {
  if (state.guide) set({ downloaded: true });
}

export const pointAt = (spot: Spot | null) => set({ spot, lost: false });
export function spotLost(): void {
  if (!state.open) called = true;
  set({ spot: null, lost: true, open: true });
}
