import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useProject } from "@/platform/project";
import { Icon, registerExternalIcons } from "@/ui/icons";
import iconStyles from "@/ui/icons.module.css";
import { ToolWindowStripe } from "./ToolWindows";
import { resetToolWindowLayout, useToolWindowLayout } from "./store";

const icon = "ext:stripe-presentation";
let unregister: () => void;

beforeEach(() => {
  resetToolWindowLayout();
  useProject.setState({ settings: null });
  unregister = registerExternalIcons([
    [icon, '<svg viewBox="0 0 16 16" fill="#f2364b"><path d="M2 2h12v12H2z"/></svg>'],
  ]);
});

afterEach(() => {
  unregister();
  useProject.setState({ settings: null });
});

it("opts sidebar glyphs into monochrome without changing ordinary logos or badges", () => {
  render(
    <>
      <Icon name={icon} label="Original logo" />
      <ToolWindowStripe
        side="left"
        visible={useToolWindowLayout.getState().visible}
        windows={[
          {
            id: "presentation",
            title: "Presentation",
            icon,
            anchor: "left",
            stripe: "shown",
            component: () => null,
            useBadge: () => 3,
          },
        ]}
      />
    </>,
  );
  const original = screen.getByRole("img", { name: "Original logo" });
  const button = screen.getByRole("button", { name: "Presentation" });
  const glyph = button.querySelector("svg")!;
  expect(glyph).toHaveClass(iconStyles.monochrome!);
  expect(original).not.toHaveClass(iconStyles.monochrome!);
  expect(original.querySelector("g")).toHaveAttribute("fill", "#f2364b");
  expect(glyph.querySelector("g")).toHaveAttribute("fill", "#f2364b");
  expect(glyph).toHaveAttribute("aria-hidden", "true");
  expect(button).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByText("3").closest("svg")).toBeNull();
  act(() => useProject.setState({ settings: { appearance: { showToolWindowBadges: false } } }));
  expect(button).not.toHaveTextContent("3");
});

it("preserves selection and keyboard navigation for all sidebar contributions", () => {
  const visible = { ...useToolWindowLayout.getState().visible, left: "first" };
  render(
    <ToolWindowStripe
      side="left"
      visible={visible}
      windows={["first", "second"].map((id) => ({
        id,
        title: id,
        icon,
        anchor: "left",
        stripe: "shown",
        component: () => null,
      }))}
    />,
  );
  const first = screen.getByRole("button", { name: "first" });
  const second = screen.getByRole("button", { name: "second" });
  expect(first).toHaveAttribute("aria-pressed", "true");
  expect(second).toHaveAttribute("aria-pressed", "false");
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowDown" });
  expect(second).toHaveFocus();
  fireEvent.keyDown(second, { key: "Home" });
  expect(first).toHaveFocus();
  for (const button of [first, second]) expect(button.querySelector("svg")).toHaveClass(iconStyles.monochrome!);
});
