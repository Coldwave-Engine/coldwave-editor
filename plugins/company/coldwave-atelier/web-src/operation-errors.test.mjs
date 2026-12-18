import assert from "node:assert/strict";
import test from "node:test";
import { createOperationErrors } from "./operation-errors.mjs";

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
function fixture() {
  const shown = [];
  const diagnostics = [];
  const errors = createOperationErrors({
    format: (error) => error.code ?? "generic operation failure",
    onChange: (message) => shown.push(message),
    onFailure: (error) => diagnostics.push(error),
  });
  return { errors, shown, diagnostics };
}
const saveOptions = {
  clears: ["save", "document"],
  canClear: (state) => !state.dirty && !state.pending && !state.conflict,
};
const clean = { dirty: false, pending: false, conflict: null };

test("successful Save retry clears only its prior failure after a clean acknowledgement", async () => {
  const { errors, shown, diagnostics } = fixture();
  const failure = Object.assign(new Error("checkpoint rejected after disk write"), { code: "checkpoint" });
  assert.equal((await errors.run("save", () => Promise.reject(failure), saveOptions)).ok, false);
  assert.equal(errors.snapshot().operation, "save");
  assert.deepEqual(diagnostics, [{ operation: "save", code: "checkpoint", message: failure.message }]);
  assert.equal((await errors.run("save", () => Promise.resolve(clean), saveOptions)).ok, true);
  assert.equal(errors.snapshot(), null);
  assert.deepEqual(shown, ["checkpoint", null]);
});

test("clean Save clears an older document-sync error but not an unresolved dirty state", async () => {
  const { errors } = fixture();
  errors.report(new Error("old pending acknowledgement failed"), "document");
  await errors.run("save", () => Promise.resolve({ ...clean, dirty: true }), saveOptions);
  assert.equal(errors.snapshot().operation, "document");
  await errors.run("save", () => Promise.resolve(clean), saveOptions);
  assert.equal(errors.snapshot(), null);
});

test("Save success preserves unrelated and persistent recovery or conflict errors", async () => {
  const { errors } = fixture();
  errors.report(new Error("export failed"), "export");
  await errors.run("save", () => Promise.resolve(clean), saveOptions);
  assert.equal(errors.snapshot().operation, "export");
  for (const message of ["recovery copy failed", "review the document conflict"]) {
    errors.show(message);
    await errors.run("save", () => Promise.resolve(clean), saveOptions);
    assert.equal(errors.snapshot().message, message);
  }
});

test("a newer document error arriving during Save is not erased by its later success", async () => {
  const { errors } = fixture();
  const held = deferred();
  const saving = errors.run("save", () => held.promise, saveOptions);
  errors.report(new Error("newer pending notification failed"), "document");
  held.resolve(clean);
  await saving;
  assert.equal(errors.snapshot().operation, "document");
});

test("an obsolete failed Save cannot reintroduce a banner after a newer successful Save", async () => {
  const { errors, diagnostics } = fixture();
  const first = deferred();
  const oldSave = errors.run("save", () => first.promise, saveOptions);
  await errors.run("save", () => Promise.resolve(clean), saveOptions);
  first.reject(new Error("late old failure"));
  assert.equal((await oldSave).ok, false);
  assert.equal(errors.snapshot(), null);
  assert.deepEqual(diagnostics, []);
});

test("an older successful Save never clears a newer failed Save", async () => {
  const { errors } = fixture();
  const first = deferred();
  const oldSave = errors.run("save", () => first.promise, saveOptions);
  await errors.run("save", () => Promise.reject(new Error("latest save failed")), saveOptions);
  first.resolve(clean);
  await oldSave;
  assert.equal(errors.snapshot().operation, "save");
});

test("a failed Save does not replace a newer unrelated error", async () => {
  const { errors } = fixture();
  const held = deferred();
  const saving = errors.run("save", () => held.promise, saveOptions);
  errors.report(new Error("newer export failure"), "export");
  held.reject(new Error("older save failure"));
  await saving;
  assert.equal(errors.snapshot().operation, "export");
});
