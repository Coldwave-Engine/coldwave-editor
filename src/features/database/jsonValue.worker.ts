import { formatJson, jsonErrorOf, previewJson } from "./jsonValue";

self.onmessage = (event: MessageEvent<{ type: "preview"; text: string } | { text: string; format: boolean }>) => {
  if ("type" in event.data && event.data.type === "preview") {
    self.postMessage(previewJson(event.data.text));
    return;
  }
  if (!("format" in event.data)) return;
  const { text, format } = event.data;
  self.postMessage({ text: format ? formatJson(text) : text, error: jsonErrorOf(text) });
};
