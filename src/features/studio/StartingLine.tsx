/**
 * While the game starts, what is happening and for how long, never a bare spinner: the engine
 * reads the game, compiles its C# scripts when it has them (the first time, the .NET SDK
 * builds them: a large 3D game's take some ten seconds) and cooks its models and pictures (the first
 * time only; then from its cache). The engine says nothing until it is ready, so the line says
 * what it is doing in words and the seconds gone, not a count it does not give.
 */
import { useEffect, useState } from "react";
import { useTx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { useStudio } from "./store";
import { useWarm } from "./warm";
import styles from "./Surface.module.css";

/** Whether the project file names a C# script (`scripts = [..., "Game.cs"]`). */
export function namesCsharp(text: string): boolean {
  const scripts = /^\s*scripts\s*=\s*\[([^\]]*)\]/m.exec(text)?.[1] ?? "";
  return /\.cs"/.test(scripts);
}

export function StartingLine() {
  const tx = useTx();
  const project = useStudio((s) => s.project);
  const [csharp, setCsharp] = useState(false);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!project) return;
    let live = true;
    void call(commands.fsReadText(project))
      .then((text) => live && setCsharp(namesCsharp(text)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [project]);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  const doing = csharp
    ? tx("Compiling its C# scripts and cooking its models and pictures; the first time takes longest")
    : tx("Loading its scenes and scripts and cooking its models and pictures");
  return (
    <p className={styles.idleText} data-testid="studio-starting" role="status">
      {seconds >= 2 ? tx`${doing} · ${seconds} s` : doing}
    </p>
  );
}

/**
 * A started game whose first picture has not come: the engine is making it and answers
 * nothing else meanwhile. It builds the shaders and what draws the game's models before the
 * first picture, every start (seconds in a city, more on a busy machine): so the view says
 * what it is doing and the seconds gone, from the second on, and how many of the pipelines
 * are built where the engine says it (`warm.ts`; an engine before `game.warm` does not).
 */
export function FirstPictureLine() {
  const tx = useTx();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  const warm = useWarm((s) => s.warm);
  if (seconds < 1) return null;
  // How far the pipelines are, where the engine says it (`game.warm`).
  const doing =
    warm && warm.of > 0
      ? tx`Building this game's pipelines: ${warm.ready} of ${warm.of}`
      : tx("The engine is building this game's shaders and models");
  return (
    <div className={styles.idle} data-testid="studio-first-picture" role="status">
      <p className={styles.idleTitle}>{tx("Drawing the first picture")}</p>
      <p className={styles.idleText}>{seconds >= 2 ? tx`${doing} · ${seconds} s` : doing}</p>
    </div>
  );
}
