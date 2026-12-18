import { create } from "zustand";
import type { IconName } from "@/ui/icons";

export interface AccountService {
  id: string;
  label: string;
  getSnapshot(): { name: string | null; connected: boolean };
  subscribe(listener: () => void): () => void;
  statusText(): string;
  connectionLabel(): string;
  actions(): readonly { id: string; label: string; icon: IconName; disabled?: boolean }[];
  openAction?: () => { id: string; label: string; disabled?: boolean } | null;
  signOutAction?: () => { id: string; label: string; disabled?: boolean } | null;
  webUrl?: () => string | null;
  refresh(): Promise<void>;
}

export const useAccountServices = create<{
  services: ReadonlyMap<string, { service: AccountService; snapshot: ReturnType<AccountService["getSnapshot"]> }>;
}>(() => ({ services: new Map() }));

/** Account owners publish only display identity/status; credentials remain in their own connection. */
export function registerAccountService(service: AccountService) {
  const publish = () =>
    useAccountServices.setState((state) => {
      if (state.services.get(service.id)?.service !== service) return state;
      return { services: new Map(state.services).set(service.id, { service, snapshot: service.getSnapshot() }) };
    });
  useAccountServices.setState((state) => ({
    services: new Map(state.services).set(service.id, { service, snapshot: service.getSnapshot() }),
  }));
  const unsubscribe = service.subscribe(publish);
  return () => {
    unsubscribe();
    useAccountServices.setState((state) => {
      if (state.services.get(service.id)?.service !== service) return state;
      const services = new Map(state.services);
      services.delete(service.id);
      return { services };
    });
  };
}
