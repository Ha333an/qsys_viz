# Changelog

All notable changes to this project are documented in this file.

## [1.2.0] - 2026-05-21

### Added
- New `Vertical (Quartus-Like)` custom layout mode for dense connection-centric inspection.
- Net hover tooltip with `Net`, `Type`, and `Source`.
- Directional port glyphs (triangle with bar) to indicate input/output direction.
- Animated flow overlay on nets to make direction easier to read.
- Sidebar visibility keyboard shortcut (`S`) and persisted sidebar state in VS Code webview.

### Changed
- `Vertical (Quartus-Like)` is now the default layout for new sessions.
- Radial layout tuning for better spacing and routing defaults.
- `Hide Unconnected Modules` now evaluates only currently visible net types.

### Fixed
- Fixed `Hide Unconnected Modules` behavior where modules connected only through synthetic external helper edges were not being hidden as expected.
- Fixed React hook ordering crash (`Minified React error #310`) in the edge/port rendering path.
- Improved Draw.io export stability by escaping XML-sensitive labels and ids.

## [1.1.0] - 2026-03-23

### Added
- Address Map is now rendered as an expanded overlay (full-screen) in map mode.
- Address Map overlay includes full table view with maximum height and scroll.
- Auto-hide left/right panel when Address Map is open.

### Changed
- Address Map table uses higher contrast header and row styling for readability.
- Address Map table scroll height raised to `calc(100vh - 10rem)`.

### Fixed
- Address Map toggle now closes side panels and ensures the sidebars are hidden.

## [1.0.9] - 2026-03-23

### Added
- `Delete` key support to hide a selected module in the graph.
- Sidebar resizing handle on the right inspector panel.
- `Address Map` toggle button relocated to top toolbar and moved into the right-side panel.

### Changed
- Default filtering state hides `clock`, `reset`, `conduit`, and `interrupt` connections.
- Left sidebar no longer auto-hides; toggled via `Show/Hide Sidebar` button.
- Updated marketplace metadata (`categories` and `keywords`) in `package.json`.

### Fixed
- Ensure Address Map panel states are consistent with user controls and selection state.

## [1.0.8] - 2026-03-02

### Added
- `Address Map` floating panel with wider table layout.
- `Export CSV` action for Address Map table.
- Left-edge graphical indicator for hidden sidebar discovery.
- `F` keyboard shortcut to fit and center the diagram viewport.

### Changed
- Default layout direction kept as left-to-right (`RIGHT`).
- Left sidebar made compact and auto-hidden shortly after startup.
- Right inspector panel made compact and auto-dismiss behavior set to 5 seconds.
- Main canvas container updated to a flatter visual style.
- README updated with latest usage and feature guidance.

### Improved
- Address metadata extraction from Qsys connections now includes:
  - base address
  - inferred end address (when available)
  - computed range text for table/export
- Extension manifest cleanup for release readiness (removed redundant activation event declaration).

## [1.0.7] - 2026-03-02

### Added
- Initial compact UI and inspector improvements.
- Basic README usage/shortcut documentation.
