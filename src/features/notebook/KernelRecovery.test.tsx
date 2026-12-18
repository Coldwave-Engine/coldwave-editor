import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { KernelErrorMessage, kernelStartupProblem, PythonPathDialog } from "./KernelRecovery";

describe("kernel startup guidance", () => {
  it.each([
    "No module named ipykernel_launcher",
    "ModuleNotFoundError: No module named 'ipykernel'",
    'No module named "ipykernel_launcher"',
  ])("recognizes the actual missing module: %s", (stderr) => {
    expect(
      kernelStartupProblem(`kernel exited; ${stderr}\n; selected Python: /env/python. Ensure ipykernel is installed`),
    ).toBe("missingKernel");
  });
  it.each(["timed out", "permission denied", "No module named ipykernel_other"])(
    "does not mistake general installation advice for a missing module: %s",
    (stderr) => {
      const error = `${stderr}; selected Python: /env/python. Ensure ipykernel is installed`;
      render(<KernelErrorMessage error={error} disabled={false} onChoose={() => {}} />);
      expect(screen.getByText("Python could not start.")).toBeVisible();
      expect(screen.queryByText("Python could not start because ipykernel is missing.")).toBeNull();
      expect(screen.getByText(error)).not.toBeVisible();
      fireEvent.click(screen.getByText("Kernel error details"));
      expect(screen.getByText(error)).toBeVisible();
    },
  );
  it("does not classify notebook load or cell failures as startup errors", () => {
    expect(kernelStartupProblem("Invalid notebook JSON")).toBeNull();
    expect(kernelStartupProblem("No module named ipykernel")).toBeNull();
  });
  it("passes an explicit host-relative path unchanged without executing anything", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<PythonPathDialog python={null} disabled={false} onSelect={onSelect} onClose={onClose} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Python executable path" }), {
      target: { value: "environments/my project/bin/python" },
    });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("environments/my project/bin/python");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
