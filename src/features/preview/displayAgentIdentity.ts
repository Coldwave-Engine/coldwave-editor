export function displayAgentIdentity(session: {
  window: { id: number };
  simulator?: "android" | "ios" | null;
  targetId?: string | null;
}) {
  if (session.simulator === "ios") return null;
  if (session.simulator) {
    if (!session.targetId) return null;
    const providerId = "android-emulator";
    return { providerId, targetId: session.targetId };
  }
  return { providerId: "app-window", targetId: String(session.window.id) };
}
