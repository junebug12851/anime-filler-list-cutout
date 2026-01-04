# Anime Filler List Cutout

Anime Filler List Cutout is a lightweight client-side tool that cleans up long anime episode lists. Paste in tab-delimited data (episode number, title, canon/filler) and the app filters, trims, and renumbers the episodes so you can work through arcs in order without hunting through spreadsheets.

## Features
- Paste-ready workflow that accepts any tab-delimited table (AnimeFillerList.com, spreadsheets, etc.).
- Canon/filler detection using a resilient parser that only needs three basic columns.
- Optional controls to pick the starting episode number and cap how many results you want to see.
- Accessible output table with tooltips that preserve original episode numbers after renumbering.
- Save-slot buttons so you can juggle up to three different paste buffers in the same browser.

## Project Structure
```
root/
├── index.html       # UI shell and layout
├── main.css         # Material-inspired dark theme styling
├── main.js          # Parsing, filtering, rendering, persistence
├── README.md
├── CONTRIBUTING.md
├── LICENSE
├── .gitignore
└── .gitattributes
```

## Quick Start
1. **Clone** the repository once it lives on GitHub.
2. **Serve** the folder with any static host (GitHub Pages, VS Code Live Server, nginx, etc.). For local dev you can run `npx http-server .` from the project root—no global installs required.
3. Open the printed local URL in your browser.

> The app does not require a build step; everything runs directly in the browser.

## Development Workflow
- Iterate directly in `index.html`; the page reloads on save with any static server that supports live reload, or refresh manually.
- Keep styling tokens in `:root` within `main.css` so the theme stays cohesive.
- The parser in `main.js` expects the table rows exactly as copied (no header row). Double-check the regex before changing the expected column order.
- When you add new functionality, consider whether state needs to be persisted per save slot and extend `STORAGE_SLOTS` accordingly.

## Accessibility & Performance
- Use semantic HTML and aria labels already in place when expanding the UI.
- Keep contrast ratios high; adhere to the existing color tokens or update them consistently.
- Avoid synchronous operations on very large tables; batch DOM writes if you plan to support thousands of rows.

## License
This project is licensed under the [Apache License 2.0](LICENSE).
