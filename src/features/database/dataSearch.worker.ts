import { searchAccumulator, type SearchMessage, type SearchReply } from "./dataSearch";

let search: ReturnType<typeof searchAccumulator> | null = null;
self.onmessage = (event: MessageEvent<SearchMessage>) => {
  try {
    const message = event.data;
    if (message.type === "start") {
      search = searchAccumulator(message.query, message.options, message.columnCount, message.filterRows);
      self.postMessage({ type: "next" } satisfies SearchReply);
    } else if (search) {
      search.append(message.chunk);
      if (message.chunk.done) {
        const result = search.finish();
        const transfer = [result.matches.buffer];
        if (result.order) transfer.push(result.order.buffer);
        self.postMessage({ type: "result", result } satisfies SearchReply, { transfer });
        search = null;
      } else self.postMessage({ type: "next" } satisfies SearchReply);
    }
  } catch {
    search = null;
    self.postMessage({ type: "error" } satisfies SearchReply);
  }
};
