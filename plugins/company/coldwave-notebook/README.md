# Notebooks

A static plugin exposing the host-native notebook launcher. Install or link this directory through the normal Plugins flow, then use its sidebar to create a notebook, open an existing `.ipynb` file, or browse bounded indexed project matches.

The host provider `notebook.workspace` reuses the existing notebook editor and owned Jupyter kernel service. Select a Python environment with `ipykernel` installed in the editor. The sidebar does not launch Python, install packages or execute cells.

This package needs no WASM build or guest capabilities. It requires a Coldwave host supporting the native provider. It adds a product entry point, not a second notebook engine; the implementation remains under `src/features/notebook`, `crates/ide-notebook` and the host notebook service.
