/**
 * About Coldwave. The window names Coldwave alone: what it is, the editor's version and
 * the engine's, and where its files are. What the editor is built on (the upstream
 * project's copyright, its licence, the icon set's notice and the third-party licences)
 * is one link away, under Acknowledgements, read from the files this repository ships.
 */
import { useEffect, useState } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { writeClipboardText } from "@/platform/clipboard";
import { currentEngineSettings } from "@/platform/engineSettings";
import { revealInFileManager } from "@/platform/fileManager";
import { t as translate, tx, useT, useTx } from "@/platform/i18n";
import { call, commands, isTauri, type AppInfo, type BuildInfo, type EngineStatus } from "@/platform/ipc";
import { openExternalUrl } from "@/platform/openUrl";
import { guessOs } from "@/platform/platformInfo";
import { Dialog, IconButton, selectableText } from "@/ui";
import logo from "../../../src-tauri/icons/128x128.png";
import { useAbout } from "./AboutDialog";
import styles from "./app.module.css";
import own from "./ColdwaveAbout.module.css";

/** The name beside the app icon: the logo kit's wordmark with a plain O (beside the symbol the
 * O is never cut a second time), outlined, so it needs no font. */
const WORDMARK =
  "M82.5,16.2 A47,51.5 0 1 0 82.5,83.8 L70.2,82.5 A34,44.5 0 1 1 70.2,17.5 Z " +
  "M101.5,50 A48,51.5 0 1 1 197.5,50 A48,51.5 0 1 1 101.5,50 Z M114.5,50 A35,44.5 0 1 0 184.5,50 A35,44.5 0 1 0 114.5,50 Z " +
  "M221.5,0 L234.5,0 L234.5,92 L270.5,92 L273.5,100 L221.5,100 Z " +
  "M290.5,0 L320.5,0 A50,50 0 0 1 320.5,100 L290.5,100 Z M303.5,8 L320.5,8 A37,42 0 0 1 320.5,92 L303.5,92 Z " +
  "M386.5,0 L399,0 L423.5,73.1 L448.5,-1.5 L473.5,73.1 L498,0 L504.5,0 L470.5,101.5 L445.5,26.9 L420.5,101.5 Z " +
  "M541.5,-1.5 L575.5,100 L563,100 L538.5,26.9 L514,100 L507.5,100 Z " +
  "M578.5,0 L591,0 L615.5,73.1 L640,0 L646.5,0 L612.5,101.5 Z " +
  "M661.5,0 L712.5,0 L715.5,8 L674.5,8 L674.5,46 L704.5,46 L706.5,54 L674.5,54 L674.5,92 L712.5,92 L715.5,100 L661.5,100 Z";

/** Where a person reports a problem with Coldwave. */
const ISSUES = "https://github.com/Coldwave-Engine/coldwave-editor/issues/new/choose";

/** What the engine tool said when asked for its version. */
export type EngineSays =
  | { state: "checking" }
  /** As `frost --version` prints it, without the tool's name. */
  | { state: "version"; text: string }
  /** No tool: none set in Settings and none on PATH. */
  | { state: "none" }
  /** There is a tool and it did not say. */
  | { state: "silent" };

/** The files the acknowledgements are read from, as they are in the repository. */
interface Notices {
  notice: string;
  thirdParty: string;
  license: string;
  /** Every crate and package built into the app, with its licence texts: only in a release build. */
  packages: string | null;
}

function osName(os: string): string {
  const key = `os.${os}`;
  const name = translate(key);
  return name === key ? os : name;
}

function engineText(engine: EngineSays): string {
  if (engine.state === "version") return engine.text;
  if (engine.state === "checking") return tx("Checking…");
  return engine.state === "none" ? tx("no engine found") : tx("the engine tool did not answer");
}

/** The lines of About under the name: each a label and what it says. Copy Info copies these. */
export function aboutFacts(
  build: BuildInfo | null,
  engine: EngineSays,
  configDir: string | null,
): Array<[string, string]> {
  const facts: Array<[string, string]> = [];
  if (build) facts.push([tx("Editor"), tx`${build.version}, build ${build.build} (${build.profile})`]);
  facts.push([tx("Engine"), engineText(engine)]);
  facts.push([translate("app.about.platform"), build ? `${osName(build.os)} ${build.arch}` : osName(guessOs())]);
  if (build) facts.push([translate("app.about.runtime"), `Tauri ${build.tauri}`]);
  if (configDir) facts.push([translate("app.about.configDir"), configDir]);
  return facts;
}

/** The engine's status with what the tool says its version is: a field newer than some bindings. */
type StatusWithVersion = EngineStatus & { frostVersion?: string | null };

/** What the status of the engine tool in use says of its version. */
export function engineSays(status: StatusWithVersion | null): EngineSays {
  if (!status?.frost) return { state: "none" };
  return status.frostVersion ? { state: "version", text: status.frostVersion } : { state: "silent" };
}

/** The version of the engine tool the editor uses: the one the engine's status names. */
async function askEngine(): Promise<EngineSays> {
  if (!isTauri()) return { state: "none" };
  const status = await call(commands.engineStatus(currentEngineSettings().frostPath || null)).catch(() => null);
  return engineSays(status);
}

// Written by `pnpm release:build` (scripts/release-notices.ts) before it builds the frontend; a
// build from a checkout has none.
const builtIn = import.meta.glob<string>("../../../target/bundled-notices/PACKAGES.md", {
  query: "?raw",
  import: "default",
});

async function readNotices(): Promise<Notices> {
  const [notice, thirdParty, license, packages] = await Promise.all([
    import("../../../NOTICE?raw"),
    import("../../../THIRD_PARTY_LICENSES.md?raw"),
    import("../../../LICENSE?raw"),
    Object.values(builtIn)[0]?.() ?? null,
  ]);
  return { notice: notice.default, thirdParty: thirdParty.default, license: license.default, packages };
}

/** The About overlay the app registers (src/features/app/index.ts) in place of upstream's. */
export function AboutOverlay() {
  const open = useAbout((s) => s.open);
  if (!open) return null;
  return <ColdwaveAbout onClose={() => useAbout.setState({ open: false })} />;
}

export function ColdwaveAbout({ onClose }: { onClose: () => void }) {
  const t = useT();
  const say = useTx();
  const [build, setBuild] = useState<BuildInfo | null>(null);
  const [app, setApp] = useState<AppInfo | null>(null);
  const [engine, setEngine] = useState<EngineSays>({ state: "checking" });
  const [copied, setCopied] = useState(false);
  const [acknowledgements, setAcknowledgements] = useState(false);
  useEffect(() => {
    let live = true;
    void askEngine().then((e) => live && setEngine(e));
    if (isTauri()) {
      void commands
        .appBuildInfo()
        .then((b) => live && setBuild(b))
        .catch(() => {});
      void commands
        .appInfo()
        .then((a) => live && setApp(a))
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, []);
  if (acknowledgements) return <Acknowledgements onBack={() => setAcknowledgements(false)} onClose={onClose} />;
  const facts = aboutFacts(build, engine, app?.configDir ?? null);
  const copy = () => {
    const text = ["Coldwave", ...facts.map(([label, value]) => `${label}: ${value}`)].join("\n");
    void writeClipboardText(text).then(() => setCopied(true));
  };
  const run = (id: string) => {
    onClose();
    void executeAction(id);
  };
  return (
    <Dialog
      open
      onClose={onClose}
      aria-label={t("app.about.title")}
      width={560}
      footerStart={
        <IconButton
          icon={copied ? "check" : "copy"}
          title={copied ? t("common.copied") : t("app.about.copyInfo")}
          onClick={copy}
        />
      }
      buttons={[{ label: t("common.close"), role: "default", onClick: onClose, autoFocus: true }]}
    >
      <div className={styles.about} data-testid="about">
        <img className={styles.logo} src={logo} alt="" width={64} height={64} />
        <div className={styles.aboutBody}>
          <svg className={own.wordmark} viewBox="0 -2 716 104" role="img" aria-label="Coldwave">
            <path fillRule="evenodd" d={WORDMARK} />
          </svg>
          <div className={clsx(styles.tagline, selectableText)}>
            {say("A game engine and its editor. Games are text, scripted in Luau, and test themselves.")}
          </div>
          <dl className={styles.facts}>
            {facts.map(([label, value]) => (
              <div key={label} className={styles.fact}>
                <dt>{label}:</dt>
                <dd title={value}>{value}</dd>
              </div>
            ))}
          </dl>
          <div className={styles.links}>
            <button type="button" className={styles.link} onClick={() => run("help.keymapReference")}>
              {t("app.action.keymapReference")}
            </button>
            <button type="button" className={styles.link} onClick={() => run("help.showLog")}>
              {t("app.action.showLog", { os: build?.os ?? guessOs() })}
            </button>
            {app && (
              <button
                type="button"
                className={styles.link}
                onClick={() => void revealInFileManager(app.configDir, null)}
              >
                {t("app.about.showConfig")}
              </button>
            )}
            <button type="button" className={styles.link} onClick={() => void openExternalUrl(ISSUES).catch(() => {})}>
              {t("app.about.reportIssue")}
            </button>
            <button type="button" className={styles.link} onClick={() => setAcknowledgements(true)}>
              {say("Acknowledgements")}
            </button>
          </div>
          <div className={clsx(styles.license, selectableText)}>
            {say(
              "Coldwave is source available. The editor is licensed under Apache-2.0, the engine under the Coldwave License.",
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/** What Coldwave's editor is built on, and under which terms: the notices as the repository carries them. */
function Acknowledgements({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  const t = useT();
  const say = useTx();
  const [notices, setNotices] = useState<Notices | null>(null);
  useEffect(() => {
    let live = true;
    void readNotices().then((read) => live && setNotices(read));
    return () => {
      live = false;
    };
  }, []);
  return (
    <Dialog
      open
      onClose={onClose}
      aria-label={say("Acknowledgements")}
      width={640}
      buttons={[
        { label: "Back", onClick: onBack },
        { label: t("common.close"), role: "default", onClick: onClose, autoFocus: true },
      ]}
    >
      <div className={own.notices} data-testid="acknowledgements">
        <div className={clsx(own.heading, selectableText)}>{say("Acknowledgements")}</div>
        <div className={selectableText}>
          {say("Coldwave's editor is built on the work of the OpenIDEA contributors.")}
        </div>
        <div className={clsx(own.credit, selectableText)}>
          {t("app.about.copyright")}
          <br />
          {t("app.about.license")}
          <br />
          {t("app.about.thirdParty")} {t("app.about.disclaimer")}
        </div>
        <div className={own.texts} tabIndex={0}>
          {notices &&
            (
              [
                [say("Notices"), notices.notice],
                [say("Third-party licenses"), notices.thirdParty],
                [say("Packages built into the app"), notices.packages],
                [say("Apache License 2.0"), notices.license],
              ] as const
            )
              .filter((section): section is readonly [string, string] => section[1] !== null)
              .map(([title, text]) => (
                <section key={title} aria-label={title}>
                  <div className={own.title}>{title}</div>
                  <pre className={clsx(own.text, selectableText)}>{text}</pre>
                </section>
              ))}
        </div>
      </div>
    </Dialog>
  );
}
