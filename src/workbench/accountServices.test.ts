import { afterEach, expect, it, vi } from "vitest";
import { registerAccountService, useAccountServices, type AccountService } from "./accountServices";

afterEach(() => useAccountServices.setState({ services: new Map() }));
it("keeps a replacement registered when the previous account owner emits or disposes", () => {
  let notify!: () => void;
  const unsubscribe = vi.fn();
  const old: AccountService = {
    id: "test",
    label: "Test",
    getSnapshot: () => ({ name: "old", connected: true }),
    subscribe: (listener) => {
      notify = listener;
      return unsubscribe;
    },
    statusText: () => "Connected",
    connectionLabel: () => "Test connection",
    actions: () => [],
    refresh: async () => {},
  };
  const disposeOld = registerAccountService(old);
  const next = { ...old, getSnapshot: () => ({ name: "new", connected: true }), subscribe: () => () => {} };
  const disposeNext = registerAccountService(next);
  notify();
  disposeOld();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(useAccountServices.getState().services.get("test")?.snapshot.name).toBe("new");
  disposeNext();
  expect(useAccountServices.getState().services.size).toBe(0);
});
