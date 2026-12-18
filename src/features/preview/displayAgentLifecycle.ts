import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { displayAgentControl } from "@/workbench/displayAgentControl";
import { useDisplay } from "./displayStore";
import { usePreview } from "./store";
import { displayAgentIdentity } from "./displayAgentIdentity";

export function startDisplayAgentLifecycle() {
  const sync = () => {
    const { project, opening } = useProject.getState();
    const { session, frame } = useDisplay.getState();
    const scopeEpoch = usePreview.getState().scopeGeneration;
    const identity = session ? displayAgentIdentity(session) : null;
    displayAgentControl.bind(
      identity &&
        !opening &&
        !useRemote.getState().session &&
        project?.sessionId &&
        session?.interactive &&
        frame?.sessionId === session.id
        ? {
            providerId: identity.providerId,
            targetId: identity.targetId,
            projectSessionId: project.sessionId,
            scopeEpoch,
            sessionId: session.id,
            controlEpoch: session.controlEpoch,
            geometryRevision: frame.geometryRevision,
            frameSequence: frame.sequence,
            width: frame.width,
            height: frame.height,
          }
        : null,
    );
  };
  const off = [
    useDisplay.subscribe(sync),
    useProject.subscribe(sync),
    useRemote.subscribe(sync),
    usePreview.subscribe(sync),
  ];
  sync();
  return () => {
    off.forEach((dispose) => dispose());
    displayAgentControl.reset();
  };
}
