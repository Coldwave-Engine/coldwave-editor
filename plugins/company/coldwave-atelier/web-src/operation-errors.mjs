export function createOperationErrors({ format, onChange, onFailure = () => {} }) {
  let serial = 0;
  let current = null;
  const latest = new Map();
  const publish = (value) => {
    current = value;
    onChange(value?.message ?? null);
  };
  const report = (reason, operation = "operation") => {
    const error = {
      operation,
      code: typeof reason?.code === "string" ? reason.code : null,
      message: format(reason),
      serial: ++serial,
    };
    publish(error);
    onFailure({
      operation,
      code: error.code,
      message: typeof reason?.message === "string" ? reason.message : String(reason),
    });
  };
  return {
    show(message) {
      publish(message ? { operation: "persistent", message, serial: ++serial } : null);
    },
    report,
    snapshot: () => (current ? { ...current } : null),
    async run(operation, work, { clears = [operation], canClear = () => true } = {}) {
      const attempt = ++serial;
      latest.set(operation, attempt);
      try {
        const value = await work();
        if (
          latest.get(operation) === attempt &&
          current &&
          current.serial < attempt &&
          clears.includes(current.operation) &&
          canClear(value)
        ) {
          publish(null);
        }
        return { ok: true, value };
      } catch (reason) {
        if (latest.get(operation) === attempt && (!current || current.serial < attempt)) report(reason, operation);
        return { ok: false, error: reason };
      }
    },
  };
}
