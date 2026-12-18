import type { ReactNode } from "react";
import styles from "./SetupWizard.module.css";

import rawCrew from "@/ui/openidea/toolwindows/crew.svg?raw";
import rawAtelier from "../../../plugins/company/coldwave-atelier/icon.svg?raw";
import rawBrief from "../../../plugins/company/coldwave-brief/icon-theme.svg?raw";
import rawLedger from "../../../plugins/company/coldwave-ledger/icon.svg?raw";
import rawNotebook from "../../../plugins/company/coldwave-notebook/icon.svg?raw";

export interface PluginVisualSpec {
  id: string;
  accent: string;
  shortName: string;
  category: string;
  rawSvg?: string;
}

export const PLUGIN_VISUALS: Record<string, PluginVisualSpec> = {
  "coldwave.crew": {
    id: "coldwave.crew",
    accent: "var(--accent)",
    shortName: "Crew",
    category: "Agent Members, Issues & Tasks",
    rawSvg: rawCrew,
  },
  "coldwave.atelier": {
    id: "coldwave.atelier",
    accent: "var(--warning)",
    shortName: "Atelier",
    category: "Drawings & Scene Sketches",
    rawSvg: rawAtelier,
  },
  "coldwave.brief": {
    id: "coldwave.brief",
    accent: "var(--success)",
    shortName: "Brief",
    category: "Ticket Drafts for Agents",
    rawSvg: rawBrief,
  },
  "coldwave.ledger": {
    id: "coldwave.ledger",
    accent: "var(--info)",
    shortName: "Ledger",
    category: "Data Workspace",
    rawSvg: rawLedger,
  },
  "coldwave.notebook": {
    id: "coldwave.notebook",
    accent: "var(--link)",
    shortName: "Notebooks",
    category: "Python Notebooks",
    rawSvg: rawNotebook,
  },
  "coldwave.preview": {
    id: "coldwave.preview",
    accent: "var(--warning)",
    shortName: "Device Preview",
    category: "Apps, Simulators & Emulators",
  },
  "coldwave.browser": {
    id: "coldwave.browser",
    accent: "var(--info)",
    shortName: "Browser",
    category: "Websites & Local Web Apps",
  },
};

export function PluginBrandIcon({
  pluginId,
  size = 20,
  className,
}: {
  pluginId: string;
  size?: number;
  className?: string;
}) {
  const spec = PLUGIN_VISUALS[pluginId];
  if (!spec) return null;
  const style = { width: size, height: size, "--plugin-accent": spec.accent } as React.CSSProperties;
  if (spec.rawSvg) {
    // Namespace SVG mask/gradient IDs per plugin so multiple instances never collide in WebKit.
    const suffix = pluginId.replace(/\./g, "-");
    const scoped = spec.rawSvg
      .replace(/id="([^"]+)"/g, `id="$1-${suffix}"`)
      .replace(/url\(#([^)]+)\)/g, `url(#$1-${suffix})`);
    return (
      <span
        className={className ?? styles.pluginGlyph}
        style={style}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: scoped }}
      />
    );
  }
  return (
    <span className={className ?? styles.pluginGlyph} style={style} aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {pluginId === "coldwave.browser" ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18" />
            <path d="M12 3c2.6 2.5 4 5.6 4 9s-1.4 6.5-4 9c-2.6-2.5-4-5.6-4-9s1.4-6.5 4-9z" />
          </>
        ) : (
          <>
            <rect x="3" y="4" width="12" height="16" rx="2.4" />
            <path d="M8 17h2" />
            <rect x="11" y="7" width="10" height="10" rx="2" fill="var(--bg-dialog, #18181b)" />
            <path d="M14 12h4" />
          </>
        )}
      </svg>
    </span>
  );
}

const ORBIT_NODES: ReadonlyArray<{ id: string; x: number; y: number; delay: string }> = [
  { id: "coldwave.crew", x: 130, y: 28, delay: "0s" },
  { id: "coldwave.atelier", x: 204, y: 56, delay: "0.35s" },
  { id: "coldwave.brief", x: 230, y: 122, delay: "0.7s" },
  { id: "coldwave.ledger", x: 204, y: 188, delay: "1.05s" },
  { id: "coldwave.notebook", x: 130, y: 216, delay: "1.4s" },
  { id: "coldwave.browser", x: 56, y: 188, delay: "1.75s" },
  { id: "coldwave.preview", x: 56, y: 56, delay: "2.1s" },
];

export function WizardConstellation({
  selectedPlugins,
  centerLogo,
}: {
  selectedPlugins: Record<string, boolean>;
  centerLogo: ReactNode;
}) {
  return (
    <div className={styles.constellation} aria-hidden="true">
      <svg className={styles.constellationSvg} viewBox="0 0 260 244" fill="none">
        <defs>
          <radialGradient id="tc-wizard-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.14" />
            <stop offset="62%" stopColor="var(--accent)" stopOpacity="0.03" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="tc-wizard-ring" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.34" />
            <stop offset="55%" stopColor="#94a3b8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.22" />
          </linearGradient>
        </defs>

        <circle cx="130" cy="122" r="108" fill="url(#tc-wizard-glow)" />
        <circle
          cx="130"
          cy="122"
          r="94"
          stroke="url(#tc-wizard-ring)"
          strokeWidth="1"
          strokeDasharray="4 6"
          className={styles.orbitRingOuter}
        />
        <circle
          cx="130"
          cy="122"
          r="56"
          stroke="currentColor"
          strokeOpacity="0.09"
          strokeWidth="1"
          strokeDasharray="2 5"
          className={styles.orbitRingInner}
        />

        {ORBIT_NODES.map((node) => {
          const active = Boolean(selectedPlugins[node.id]);
          return (
            <g key={node.id}>
              <line
                x1="130"
                y1="122"
                x2={node.x}
                y2={node.y}
                stroke={active ? "var(--accent)" : "currentColor"}
                strokeOpacity={active ? 0.24 : 0.06}
                strokeWidth={active ? 1.15 : 1}
                strokeDasharray={active ? "3 4" : "2 4"}
                className={active ? styles.spokeActive : undefined}
                style={{ animationDelay: node.delay }}
              />
              {active && (
                <circle
                  r="1.8"
                  fill="var(--accent)"
                  fillOpacity="0.72"
                  className={styles.spokePulse}
                  style={{ animationDelay: node.delay }}
                >
                  <animateMotion
                    dur="4.2s"
                    repeatCount="indefinite"
                    begin={node.delay}
                    path={`M130,122 L${node.x},${node.y}`}
                  />
                </circle>
              )}
            </g>
          );
        })}
      </svg>

      <div className={styles.constellationCore}>{centerLogo}</div>

      {ORBIT_NODES.map((node) => {
        const active = Boolean(selectedPlugins[node.id]);
        const spec = PLUGIN_VISUALS[node.id];
        return (
          <div
            key={node.id}
            className={`${styles.orbitNode} ${active ? styles.orbitNodeActive : styles.orbitNodeIdle}`}
            style={
              {
                left: `${(node.x / 260) * 100}%`,
                top: `${(node.y / 244) * 100}%`,
                "--plugin-accent": spec?.accent ?? "var(--accent)",
                animationDelay: node.delay,
              } as React.CSSProperties
            }
            title={spec?.shortName}
          >
            <PluginBrandIcon pluginId={node.id} size={16} />
          </div>
        );
      })}
    </div>
  );
}
