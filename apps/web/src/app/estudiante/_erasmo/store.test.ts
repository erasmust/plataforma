import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Store = typeof import("./store");

const kept = new Map<string, string>();
const send = vi.fn();
let store: Store;

const answered = (text: string, subject = {}) =>
  Response.json({
    kind: "answer",
    answer: { intent: "why", text: [text], subject },
  });
const saved = () => JSON.parse(kept.get("erasmust-erasmo") ?? "null");
const body = (call = -1) => JSON.parse(send.mock.calls.at(call)?.[1].body);

beforeEach(async () => {
  kept.clear();
  send.mockReset();
  vi.stubGlobal("window", {
    location: { pathname: "/estudiante", search: "?destino=bo&asignatura=red" },
    sessionStorage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
      removeItem: (k: string) => kept.delete(k),
    },
  });
  vi.stubGlobal("HTMLElement", class {});
  vi.stubGlobal("document", { activeElement: null });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("fetch", send);
  vi.resetModules();
  store = await import("./store");
  store.startErasmo("ana", true);
});
afterEach(() => vi.unstubAllGlobals());

it("asks with the page in view and what was answered before", async () => {
  send.mockResolvedValueOnce(answered("uno", { courseId: "red" }));
  store.askErasmo("  ¿por qué?  ");
  await vi.waitFor(() => expect(saved().turns[0].answer).toBeTruthy());
  expect(body()).toEqual({
    text: "¿por qué?",
    at: { path: "/estudiante", destinationId: "bo", courseId: "red" },
  });
  send.mockResolvedValueOnce(answered("dos"));
  store.askErasmo("¿y en Brno?");
  await vi.waitFor(() => expect(saved().turns[1].answer).toBeTruthy());
  expect(body().last).toEqual({ intent: "why", courseId: "red" });
});

it("keeps a failed question so it can be asked again", async () => {
  vi.stubGlobal("navigator", { onLine: false });
  send.mockRejectedValueOnce(new TypeError("offline"));
  store.askErasmo("plazos");
  await vi.waitFor(() => expect(saved().turns[0].failure).toBe("offline"));
  send.mockResolvedValueOnce(answered("uno"));
  store.retryErasmo(saved().turns[0]);
  await vi.waitFor(() => expect(saved().turns[0].answer).toBeTruthy());
  expect(saved().turns).toHaveLength(1);
  expect(saved().turns[0].failure).toBeUndefined();
});

it("drops the answer of a conversation that was started again", async () => {
  let finish = (_: Response) => {};
  send.mockReturnValueOnce(
    new Promise<Response>((resolve) => {
      finish = resolve;
    }),
  );
  store.askErasmo("plazos");
  store.newConversation();
  finish(answered("tarde"));
  await new Promise((resolve) => setTimeout(resolve));
  expect(saved().turns).toEqual([]);
});

it("is of one account only, and signing out leaves nothing", async () => {
  send.mockResolvedValueOnce(answered("uno"));
  store.askErasmo("plazos");
  await vi.waitFor(() => expect(saved().turns[0].answer).toBeTruthy());
  const raw = kept.get("erasmust-erasmo") ?? null;
  expect(store.restored(raw, "ana").turns).toHaveLength(1);
  expect(store.restored(raw, "leo")).toEqual({});
  expect(store.restored("{", "ana")).toEqual({});
  store.startErasmo("leo", true);
  expect(saved()).toMatchObject({ account: "leo", turns: [] });
  store.forgetErasmo();
  expect(kept.size).toBe(0);
});

it("keeps what was opened or asked before the page had started", async () => {
  vi.resetModules();
  const early: Store = await import("./store");
  send.mockResolvedValueOnce(answered("uno"));
  early.askErasmo("plazos");
  early.startErasmo("ana", false);
  await vi.waitFor(() => expect(saved().turns[0]?.answer).toBeTruthy());
  expect(saved()).toMatchObject({ account: "ana", open: true });
});

it("starts again when the same account is back", async () => {
  store.forgetErasmo();
  store.startErasmo("ana", true);
  send.mockResolvedValueOnce(answered("dos"));
  store.askErasmo("plazos");
  await vi.waitFor(() => expect(saved().turns[0]?.answer).toBeTruthy());
  expect(saved()).toMatchObject({ account: "ana" });
});
