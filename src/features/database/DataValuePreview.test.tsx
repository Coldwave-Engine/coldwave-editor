import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import userEvent from "@testing-library/user-event";
import { EditorView } from "@codemirror/view";
import { foldedRanges, syntaxTree } from "@codemirror/language";
import { DataValuePreview } from "./DataValuePreview";
import { formatJson } from "./jsonValue";

const viewOf = () => EditorView.findFromDOM(screen.getByLabelText("Item value"))!;

describe("bounded data value preview", () => {
  it("exposes formatting toggles with pressed state and native Tab, Space and Enter behavior", async () => {
    const user = userEvent.setup();
    const text = '{"id":900719925474099312345,"amount":1.2300e+30}';
    render(<DataValuePreview text={text} encoding="json" />);
    const group = screen.getByRole("group", { name: "Value display" });
    const pretty = within(group).getByRole("button", { name: "Pretty", pressed: true });
    const raw = within(group).getByRole("button", { name: "Raw", pressed: false });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    await user.tab();
    expect(pretty).toHaveFocus();
    await user.tab();
    expect(raw).toHaveFocus();
    await user.keyboard(" ");
    expect(raw).toHaveAttribute("aria-pressed", "true");
    expect(pretty).toHaveAttribute("aria-pressed", "false");
    expect(viewOf().state.doc.toString()).toBe(text);
    await user.tab({ shift: true });
    expect(pretty).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(pretty).toHaveAttribute("aria-pressed", "true");
    expect(raw).toHaveAttribute("aria-pressed", "false");
    expect(viewOf().state.doc.toString()).toBe(formatJson(text));
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Collapse JSON" })).toHaveFocus();
  });
  it("highlights and folds pretty JSON without changing large integers, duplicate keys, or raw bytes", async () => {
    const text = '{"id":900719925474099312345,"id":-0,"nested":{"amount":1.2300e+30,"label":"a\\nb"}}';
    render(<DataValuePreview text={text} encoding="json" />);
    const view = viewOf();
    expect(view.state.doc.toString()).toBe(formatJson(text));
    expect(view.state.doc.toString()).toContain("900719925474099312345");
    expect(view.state.readOnly).toBe(true);
    await waitFor(() => expect(syntaxTree(view.state).toString()).toContain("Property"));
    fireEvent.click(screen.getByRole("button", { name: "Collapse JSON" }));
    expect(foldedRanges(view.state).size).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(view.state.doc.toString()).toBe(text);
    fireEvent.click(screen.getByRole("button", { name: "Pretty" }));
    expect(view.state.doc.toString()).toBe(formatJson(text));
  });
  it("virtualizes a large bounded value and reuses its editor across refreshes", () => {
    const text = `[${Array.from({ length: 8000 }, (_, index) => index).join(",")}]`;
    const { container, rerender } = render(<DataValuePreview text={text} encoding="json" />);
    const view = viewOf();
    expect(view.state.doc.lines).toBeGreaterThan(8000);
    expect(container.querySelectorAll(".cm-line").length).toBeLessThan(200);
    expect(view.state.doc.toString().replace(/\s/g, "")).toBe(text);
    rerender(<DataValuePreview text='{"next":90071992547409931}' encoding="json" />);
    expect(viewOf()).toBe(view);
    expect(view.state.doc.toString()).toContain("90071992547409931");
  });
  it("bounds whitespace expansion and leaves incomplete or binary values raw", () => {
    const deep = "[".repeat(120) + Array(4000).fill("0").join(",") + "]".repeat(120);
    expect(formatJson(deep, 262_144)).toBe(deep);
    const { rerender } = render(<DataValuePreview text='{"truncated":' encoding="json" />);
    expect(viewOf().state.doc.toString()).toBe('{"truncated":');
    expect(screen.queryByRole("button", { name: "Pretty" })).toBeNull();
    rerender(<DataValuePreview text="eyJhIjoxfQ==" encoding="base64" />);
    expect(viewOf().state.doc.toString()).toBe("eyJhIjoxfQ==");
    expect(screen.queryByRole("button", { name: "Pretty" })).toBeNull();
  });
});
