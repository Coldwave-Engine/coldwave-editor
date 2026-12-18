# Emitted web dependency notices

`dependency-sources.json` supplements the licenses shipped in each emitted npm package. The web builder inventories actual bundle inputs by `name@version`, copies each package's own notices, verifies supplemental notice hashes, and fails if an emitted package has no notice. All supplemental files are preserved byte for byte. The emitted `web/notices/dependencies.json` is the current inventory; this source directory is not an inventory of every package installed by pnpm.

Older Radix packages omit both their LICENSE file and npm `gitHead`. Their exact package names and versions were checked against official historical release package.json files before copying the root MIT license. The evidence URL and SHA-256 are recorded. Newer Radix releases use the source commit published in npm metadata.

For `react-remove-scroll-bar@2.3.8`, the official author's MIT notice was added at commit `7301c160fda44cb8cf2b9fdfde61efad35736196`. Its bytes and source URL are preserved. The npm-published source commit `b3b1287aad81def2e2ae707274b74531b61ddbaf` is not available from that official repository, whose package.json remains at 2.3.7. This notice preserves the author's attribution; it does not establish an exact source-code match for 2.3.8. The manifest deliberately keeps `sourceCommit` null and records `licenseSourceCommit` separately.

The unsupported Mermaid importer is excluded by the web build. Its `dagre-d3-es` and EPL-2.0 `elkjs` dependencies are not in the resulting bundle. The original broader audit found no original LICENSE/NOTICE/COPYING file for `dagre-d3-es@7.0.10` in its npm package or pinned source tree, so it was not marked resolved. Excluding that path avoids treating its package.json MIT label as a complete attribution notice.

DOMPurify's exact dual Apache-2.0 OR MPL-2.0 notice is retained where emitted. Pako's MIT AND Zlib notice is retained in full. The font inventory and exclusions are documented separately in the package ASSETS.md. This file records notice provenance; it does not assert a completed release audit of the application, Rust dependencies, or all distribution obligations.

`collect-dependency-notices.py` reconstructs supplemental records from the current emitted inventory, installed package files, npm's published version metadata, and pinned official source files. It writes only beneath this notices directory and records unresolved notices explicitly.
