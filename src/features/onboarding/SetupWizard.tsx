import { useEffect, useState } from "react";
import clsx from "clsx";
import { tx } from "@/platform/i18n";
import { Dialog, DialogButtons, Icon, type DialogButton } from "@/ui";
import { TitleBar } from "@/workbench/TitleBar";
import { usePlugins } from "@/features/plugins/store";
import logo from "../../../src-tauri/icons/source/coldwave-small.svg";
import {
  applyWizardConfiguration,
  BUNDLED_PLUGINS,
  closeSetupWizard,
  defaultPlugins,
  defaultTools,
  evaluateToolRequirement,
  probeWizardEnvironment,
  toggleWizardPlugin,
  toggleWizardTool,
  TOOL_REQUIREMENTS,
  useSetupWizard,
  type ToolRequirementId,
  type WizardStep,
} from "./store";
import { PLUGIN_VISUALS, PluginBrandIcon, WizardConstellation } from "./WizardArt";
import styles from "./SetupWizard.module.css";

const STEPS: ReadonlyArray<{ id: WizardStep; label: string; caption: string }> = [
  { id: "plugins", label: "Bundled Plugins", caption: "Workspaces & Tools" },
  { id: "tools", label: "CLI & SDKs", caption: "Shell, iOS & Android SDKs" },
];

const STEP_HEADINGS: Record<WizardStep, { eyebrow: string; title: string; subtitle: string }> = {
  plugins: {
    eyebrow: "Step 1 of 2 · Bundled Plugins",
    title: "Choose your bundled plugins",
    subtitle: "Workspaces that ship with Coldwave. You can change this later in Settings › Plugins.",
  },
  tools: {
    eyebrow: "Step 2 of 2 · Local Environment",
    title: "Verify CLI launcher & local SDKs",
    subtitle: "Check the CLI, iOS & Android toolchains you use — uncheck anything your workflow doesn't need.",
  },
};

export function SetupWizardOverlay() {
  const open = useSetupWizard((s) => s.open);
  if (!open) return null;
  return <SetupWizardDialog />;
}

function SetupWizardDialog() {
  const presentation = useSetupWizard((s) => s.presentation);
  const step = useSetupWizard((s) => s.step);
  const selectedPlugins = useSetupWizard((s) => s.selectedPlugins);
  const selectedTools = useSetupWizard((s) => s.selectedTools);
  const applying = useSetupWizard((s) => s.applying);
  const applyMessage = useSetupWizard((s) => s.applyMessage);
  const toolChecks = useSetupWizard((s) => s.toolChecks);
  const installedPlugins = usePlugins((s) => s.plugins);
  const [copiedId, setCopiedId] = useState<ToolRequirementId | null>(null);

  useEffect(() => {
    void probeWizardEnvironment();
  }, []);

  const stepIdx = STEPS.findIndex((s) => s.id === step);
  const isFirst = stepIdx <= 0;
  const isLast = stepIdx >= STEPS.length - 1;

  const setStep = (next: WizardStep) => useSetupWizard.setState({ step: next });

  const copyCommand = (id: ToolRequirementId, cmd: string) => {
    const clean = cmd.replace(/^\$\s*/, "");
    void navigator.clipboard?.writeText(clean);
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1800);
  };

  const buttons: DialogButton[] = [
    {
      label: tx("Skip for now"),
      role: "cancel",
      disabled: applying,
      onClick: () => closeSetupWizard(true),
    },
    ...(!isFirst
      ? [
          {
            label: tx("Back"),
            role: "extra" as const,
            disabled: applying,
            onClick: () => setStep(STEPS[stepIdx - 1]!.id),
          },
        ]
      : []),
    isLast
      ? {
          label: applying ? tx("Applying…") : tx("Finish Setup"),
          role: "default",
          disabled: applying,
          onClick: () => void applyWizardConfiguration(),
        }
      : {
          label: tx("Next"),
          role: "default",
          disabled: applying,
          onClick: () => setStep(STEPS[stepIdx + 1]!.id),
        },
  ];

  const selectedCount = Object.values(selectedPlugins).filter(Boolean).length;
  const heading = STEP_HEADINGS[step];

  const activeToolSpecs = TOOL_REQUIREMENTS.filter((t) => selectedTools[t.id]);
  const readyToolCount = activeToolSpecs.filter((t) => evaluateToolRequirement(t.id, toolChecks).ready).length;

  const statusText = applyMessage
    ? applyMessage
    : step === "tools"
      ? toolChecks.probing && !toolChecks.probed
        ? tx("Checking local CLI & SDK toolchains…")
        : activeToolSpecs.length === 0
          ? tx("No local SDK checks selected")
          : `${readyToolCount} / ${activeToolSpecs.length} ${tx("selected toolchains ready")}`
      : `${selectedCount} / ${BUNDLED_PLUGINS.length} ${tx("bundled plugins selected")}`;

  const footerMeta = (
    <div className={styles.footerMeta}>
      <span className={clsx(styles.footerDot, (applying || toolChecks.probing) && styles.footerDotPulse)} />
      <span className={styles.statusNote}>{statusText}</span>
    </div>
  );

  const wizardContent = (
    <div className={clsx(styles.wizard, presentation === "startup" && styles.wizardFull)}>
      <aside className={styles.rail}>
        <div className={styles.brandBlock}>
          <div className={styles.brandHeader}>
            <img src={logo} alt="" className={styles.logo} width={38} height={38} />
            <div className={styles.brandText}>
              <div className={styles.title}>{tx("Welcome to Coldwave")}</div>
            </div>
          </div>
          <p className={styles.subtitle}>{tx("Choose the bundled plugins and check the local tools you use.")}</p>
        </div>

        <WizardConstellation
          selectedPlugins={selectedPlugins}
          centerLogo={<img src={logo} alt="" className={styles.coreLogo} width={34} height={34} />}
        />

        <div className={styles.steps} role="tablist" aria-label={tx("Setup steps")}>
          {STEPS.map((s, idx) => {
            const active = step === s.id;
            const completed = idx < stepIdx;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={clsx(styles.stepBtn, active && styles.stepActive, completed && styles.stepCompleted)}
                disabled={applying}
                onClick={() => setStep(s.id)}
              >
                <span className={styles.stepBadge}>{completed ? <Icon name="check" size={11} /> : idx + 1}</span>
                <span className={styles.stepCopy}>
                  <span className={styles.stepLabel}>{tx(s.label)}</span>
                  <span className={styles.stepCaption}>{tx(s.caption)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      <section className={styles.stage} key={step}>
        <header className={styles.stageHeader}>
          <div className={styles.stageHeaderTop}>
            <span className={styles.eyebrow}>{tx(heading.eyebrow)}</span>
            {step === "plugins" && (
              <div className={styles.quickToggles}>
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={() => useSetupWizard.setState({ selectedPlugins: defaultPlugins() })}
                  disabled={applying || selectedCount === BUNDLED_PLUGINS.length}
                >
                  {tx("Enable all")}
                </button>
              </div>
            )}
            {step === "tools" && (
              <div className={styles.quickToggles}>
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={() => void probeWizardEnvironment()}
                  disabled={applying || toolChecks.probing}
                >
                  {toolChecks.probing ? tx("Checking…") : tx("Re-check")}
                </button>
                <span className={styles.quickDivider}>·</span>
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={() => useSetupWizard.setState({ selectedTools: defaultTools(), installCliOnFinish: true })}
                  disabled={applying}
                >
                  {tx("Select all")}
                </button>
              </div>
            )}
          </div>
          <h2 className={styles.stageTitle}>{tx(heading.title)}</h2>
          <p className={styles.stageSubtitle}>{tx(heading.subtitle)}</p>
        </header>

        <div className={styles.body}>
          {step === "plugins" && (
            <>
              <div className={styles.pluginGrid}>
                {BUNDLED_PLUGINS.map((spec) => {
                  const checked = Boolean(selectedPlugins[spec.id]);
                  const installed = installedPlugins.find((p) => p.id === spec.id);
                  const visual = PLUGIN_VISUALS[spec.id];
                  return (
                    <label
                      key={spec.id}
                      className={clsx(styles.pluginCard, checked && styles.pluginCardChecked)}
                      style={{ "--plugin-accent": visual?.accent ?? "var(--accent)" } as React.CSSProperties}
                    >
                      <input
                        type="checkbox"
                        className={styles.srCheckbox}
                        checked={checked}
                        onChange={() => toggleWizardPlugin(spec.id)}
                        aria-label={spec.name}
                      />
                      <div className={styles.pluginCardTop}>
                        <div className={styles.pluginIconTile}>
                          <PluginBrandIcon pluginId={spec.id} size={20} />
                        </div>
                        <div className={styles.pluginMetaRight}>
                          {installed && (
                            <span className={clsx(styles.pill, installed.enabled && styles.pillConnected)}>
                              {installed.enabled ? tx("Active") : tx("Disabled")}
                            </span>
                          )}
                          <span className={clsx(styles.checkBoxUi, checked && styles.checkBoxUiChecked)}>
                            {checked && <Icon name="check" size={11} />}
                          </span>
                        </div>
                      </div>
                      <div className={styles.pluginCardText}>
                        <div className={styles.pluginCardTitle}>{spec.name}</div>
                        {visual?.category && <div className={styles.pluginCategory}>{tx(visual.category)}</div>}
                        <div className={styles.pluginSummary}>{spec.summary}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </>
          )}

          {step === "tools" && (
            <div className={styles.toolList}>
              {TOOL_REQUIREMENTS.map((spec) => {
                const checked = Boolean(selectedTools[spec.id]);
                const evaluated = evaluateToolRequirement(spec.id, toolChecks);
                const showFix = checked && evaluated.fixCommand && (spec.id === "coldwave-cli" || !evaluated.ready);
                const canCopy = Boolean(checked && !evaluated.ready && evaluated.fixCommand);
                return (
                  <div
                    key={spec.id}
                    className={clsx(styles.toolCard, checked ? styles.pluginCardChecked : styles.toolCardSkipped)}
                  >
                    <label className={styles.toolRowLabel}>
                      <input
                        type="checkbox"
                        className={styles.srCheckbox}
                        checked={checked}
                        onChange={() => toggleWizardTool(spec.id)}
                        aria-label={spec.title}
                      />
                      <span className={clsx(styles.checkBoxUi, checked && styles.checkBoxUiChecked)}>
                        {checked && <Icon name="check" size={11} />}
                      </span>
                      <div className={styles.pluginIconTile}>
                        {spec.pluginId ? (
                          <PluginBrandIcon pluginId={spec.pluginId} size={19} />
                        ) : (
                          <Icon name={spec.id === "git-hosting" ? "branch" : "terminal"} size={17} />
                        )}
                      </div>
                      <div className={styles.rowText}>
                        <div className={styles.rowTitle}>
                          <span>{tx(spec.title)}</span>
                          {!checked ? (
                            <span className={styles.pill}>{tx("Skipped")}</span>
                          ) : (
                            <span
                              className={clsx(
                                styles.pill,
                                evaluated.tone === "ok" && styles.pillConnected,
                                evaluated.tone === "action" && styles.pillAction,
                              )}
                            >
                              {tx(evaluated.badgeText)}
                            </span>
                          )}
                        </div>
                        <div className={styles.rowSummary}>
                          {checked && evaluated.detail ? evaluated.detail : tx(spec.summary)}
                        </div>
                        {showFix && evaluated.fixCommand && (
                          <code className={styles.codeSample}>{evaluated.fixCommand}</code>
                        )}
                      </div>
                    </label>
                    {canCopy && evaluated.fixCommand && (
                      <div className={styles.inlineActions}>
                        <button
                          type="button"
                          className={styles.miniBtn}
                          onClick={() => copyCommand(spec.id, evaluated.fixCommand!)}
                        >
                          {copiedId === spec.id ? tx("Copied!") : tx("Copy fix")}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );

  if (presentation === "startup") {
    return (
      <div className={clsx(styles.startupScreen, styles.dialogShell)} role="region" aria-label={tx("Setup Coldwave")}>
        <TitleBar minimal title={tx("Coldwave Setup")} />
        <div className={styles.startupViewport}>
          <div className={styles.startupFrame}>
            {wizardContent}
            <footer className={styles.startupFooter}>
              {footerMeta}
              <DialogButtons buttons={buttons} onCancel={() => !applying && closeSetupWizard(true)} />
            </footer>
          </div>
        </div>
      </div>
    );
  }

  return (
    <Dialog
      open
      title={tx("Coldwave Setup")}
      onClose={() => !applying && closeSetupWizard(true)}
      aria-label={tx("Setup Coldwave")}
      width="min(920px, calc(100vw - 40px))"
      maxHeight={680}
      className={styles.dialogShell}
      footerStart={footerMeta}
      buttons={buttons}
    >
      {wizardContent}
    </Dialog>
  );
}
