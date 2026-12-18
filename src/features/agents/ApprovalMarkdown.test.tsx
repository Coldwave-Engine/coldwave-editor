import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { ApprovalMarkdown } from "./ApprovalMarkdown";

const { openExternalUrl } = vi.hoisted(() => ({ openExternalUrl: vi.fn() }));
vi.mock("@/platform/openUrl", () => ({ openExternalUrl }));

afterEach(() => {
  cleanup();
  clearMocks();
  vi.clearAllMocks();
});

it("renders emphasis, lists and literal code without introducing action controls", () => {
  const { container } = render(
    <ApprovalMarkdown text={"**Review first**\n\n- Read the selected project\n- Ask before sending\n\n`run --once`"} />,
  );
  expect(screen.getByText("Review first").tagName).toBe("STRONG");
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(container.querySelector("code")).toHaveTextContent("run --once");
  expect(container.querySelector("button")).toBeNull();
});

it("does not load images, probe files or trust embedded controls and executable links", () => {
  const calls: string[] = [];
  mockIPC((command) => {
    calls.push(command);
    return null;
  });
  const { container } = render(
    <ApprovalMarkdown
      text={
        '![remote](https://example.test/private.png)\n\n![local](/private/image.png)\n\n`/private/file.ts`\n\n<button data-copy="secret" onclick="alert(1)">Fake approval</button>\n\n<form action="https://example.test/send"><input name="secret"></form>\n\n<script>alert(1)</script>\n\n[unsafe](javascript:alert(1))\n\n[file](/private/file.ts)'
      }
    />,
  );
  expect(container.querySelector("img,button,input,form,script,[onclick],[data-copy]")).toBeNull();
  expect(container.querySelector("a[href]")).toBeNull();
  expect(calls).toEqual([]);
  expect(openExternalUrl).not.toHaveBeenCalled();
});

it("opens a web link only after a user click", () => {
  render(<ApprovalMarkdown text="[Read the scope](https://example.test/scope)" />);
  expect(openExternalUrl).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("link", { name: "Read the scope" }));
  expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://example.test/scope");
});
