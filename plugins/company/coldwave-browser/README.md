# Browser Preview for Coldwave

This view-only package declares the host's `browser.workspace` native provider as the **Browser Preview** tool window. The host renders the workspace and owns its actions, targets, history, site data and platform support.

The package contains no WASM, web page, activation code or capability grants. Showing the tool window does not open a page or grant agent control. Preview navigation and session changes remain explicit host actions.

The package requires the `native-workspace-views` host feature and uses the host's `browser-preview` icon. A host without the registered provider shows the normal unavailable state. Validate and package this directory through the standard plugin CLI; there is no component to compile.
