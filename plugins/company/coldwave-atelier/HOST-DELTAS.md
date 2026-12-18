# Atelier host requirements

This package requires plugin API 1.10 with `packaged-document-lifecycle-v1`, `document-view-requests-v1` and `custom-editor-title-suffixes-v1`.

The bound document bridge owns generation/version checks, isolated undo transactions, pending renderer edits, save/close drains, sibling-frame delivery, checkpoint notifications, recovery acknowledgement and cancellable direct document-tool requests. The plugin does not require the unrelated NativeView/native-workspace, Data IDE, or startup lazy-loading work.

Per-plugin storage uses the existing SDK API. The plugin declares no network or secret capability. No CSP relaxation, `allow-same-origin`, `allow-forms`, general filesystem access, shell invocation or renderer networking is required.
