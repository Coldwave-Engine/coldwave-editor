import { useMemo } from "react";
import DOMPurify from "dompurify";
import { openExternalUrl } from "@/platform/openUrl";
import { markdownHtml } from "./Markdown";
import styles from "./Session.module.css";

const tags = [
  "p",
  "strong",
  "em",
  "del",
  "code",
  "pre",
  "ul",
  "ol",
  "li",
  "blockquote",
  "br",
  "a",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
];

/** Approval descriptions are text formatting only: no image loading, file probes or embedded controls. */
export function ApprovalMarkdown({ text }: { text: string }) {
  const html = useMemo(
    () =>
      DOMPurify(window).sanitize(markdownHtml(text), {
        ALLOWED_TAGS: tags,
        ALLOWED_ATTR: ["href", "title", "start"],
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false,
        ALLOWED_URI_REGEXP: /^https?:/i,
      }),
    [text],
  );
  return (
    <div
      className={styles.markdown}
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(event) => {
        const anchor = (event.target as HTMLElement).closest("a");
        if (!anchor) return;
        event.preventDefault();
        const href = anchor.getAttribute("href") ?? "";
        if (/^https?:/i.test(href)) void openExternalUrl(href);
      }}
    />
  );
}
