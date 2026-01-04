// ==========================================
// Constants and Configuration
// ==========================================

/**
 * Regular expression to parse episode table rows.
 * Expected format:
 *   123\tEpisode Title\n
 *   Canon/Filler details\n
 * 
 * Groups:
 *   1 - Episode number
 *   2 - Episode title
 *   3 - Canon/Filler indicator line
 */
const EPISODE_REGEX = /(\d+)\t(.*?)\n(.*?)\n/gm;
const STORAGE_KEY = "animeFillerFilterState";
const SAVE_THROTTLE_MS = 1500;
const SAVE_DEBOUNCE_MS = 2000;
const ROW_CHECKBOX_CLASS = "episode-checkbox";
const STORAGE_SLOTS = [
  { label: "File 1", key: `${STORAGE_KEY}::slot1` },
  { label: "File 2", key: `${STORAGE_KEY}::slot2` },
  { label: "File 3", key: `${STORAGE_KEY}::slot3` }
];

// ==========================================
// DOM References
// ==========================================

/** @type {HTMLTextAreaElement} Raw table input field */
let rawTableInput;

/** @type {HTMLInputElement} Starting episode number input */
let startEpisodeInput;

/** @type {HTMLInputElement} Maximum episodes input */
let maxEpisodesInput;

/** @type {HTMLElement} Output container for the episode table */
let outputContainer;

/** @type {HTMLElement} Empty state message container */
let emptyState;

/** Auto-save throttling state */
let lastSaveTime = 0;
let throttleTimerId;
let debounceTimerId;
let pendingState;
let internalRowState = new Map();
let saveSlotButtons = [];
let currentSlotIndex = 0;

// ==========================================
// Data Types (JSDoc TypeDefs)
// ==========================================

/**
 * @typedef {Object} RawEpisode
 * @property {number} episode - Original episode number from the source
 * @property {string} title - Episode title
 * @property {boolean} canon - True if episode is manga canon, false if filler
 */

/**
 * @typedef {Object} FilteredEpisode
 * @property {number} originalEpisode - Original episode number before remapping
 * @property {number} episode - Remapped episode number (starting from 1)
 * @property {string} title - Episode title
 * @property {boolean} canon - True if episode is manga canon, false if filler
 */

/**
 * @typedef {Object} TableMetadata
 * @property {string} startEpisode - Starting episode for display
 * @property {string} maxEpisodes - Maximum episodes for display
 */

// ==========================================
// Internal Row State Helpers
// ==========================================

function getEpisodeRowId(episode) {
  return `ep-${episode.originalEpisode}`;
}

function isRowChecked(rowId) {
  return internalRowState.get(rowId) === true;
}

function setRowChecked(rowId, checked) {
  if (!rowId) {
    return;
  }

  if (checked) {
    internalRowState.set(rowId, true);
  } else {
    internalRowState.delete(rowId);
  }
}

function resetRowState() {
  internalRowState.clear();
}

function clearEpisodeSelections() {
  resetRowState();
  handleInputChange();
  scheduleAutoSave();
}

function serializeRowState() {
  return Object.fromEntries(internalRowState.entries());
}

function hydrateRowState(saved) {
  internalRowState.clear();
  if (!saved || typeof saved !== "object") {
    return;
  }

  for (const [rowId, checked] of Object.entries(saved)) {
    if (checked === true) {
      internalRowState.set(rowId, true);
    }
  }
}

// ==========================================
// Form & Save Slot Helpers
// ==========================================

function clearFormFields() {
  if (rawTableInput) {
    rawTableInput.value = "";
  }

  if (startEpisodeInput) {
    const defaultValue = startEpisodeInput.defaultValue || "1";
    startEpisodeInput.value = defaultValue;
  }

  if (maxEpisodesInput) {
    maxEpisodesInput.value = "";
  }
}

function getActiveStorageKey() {
  return STORAGE_SLOTS[currentSlotIndex]?.key ?? STORAGE_SLOTS[0].key;
}

function updateSlotButtonState() {
  if (!saveSlotButtons?.length) {
    return;
  }

  saveSlotButtons.forEach((button, index) => {
    const isActive = index === currentSlotIndex;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
}

function setActiveSlot(index) {
  if (!Number.isInteger(index) || index < 0 || index >= STORAGE_SLOTS.length) {
    return;
  }

  if (index === currentSlotIndex) {
    return;
  }

  flushPendingSave();
  currentSlotIndex = index;
  updateSlotButtonState();
  restoreFormState();
  handleInputChange();
}

function onSaveSlotButtonClick(event) {
  const button = event.currentTarget;
  if (!(button instanceof HTMLButtonElement)) {
    return;
  }

  const slotIndex = Number(button.dataset.slotIndex);
  if (!Number.isInteger(slotIndex)) {
    return;
  }

  setActiveSlot(slotIndex);
}

function initializeSaveSlotButtons() {
  saveSlotButtons = Array.from(document.querySelectorAll("[data-slot-index]"));
  saveSlotButtons.forEach((button) => {
    button.addEventListener("click", onSaveSlotButtonClick);
  });
  updateSlotButtonState();
}

// ==========================================
// Core Parsing Logic
// ==========================================

/**
 * Parses raw pasted text into an array of episode objects.
 * Expects tab-delimited format with episode number, title, and canon/filler status.
 * 
 * @param {string} rawText - The raw pasted text from the filler guide
 * @returns {RawEpisode[]} Array of parsed episodes
 * 
 * @example
 * parseEpisodes("123\tGreat Episode\nCanon\n124\tFiller Ep\nFiller\n")
 * // Returns: [
 * //   { episode: 123, title: "Great Episode", canon: true },
 * //   { episode: 124, title: "Filler Ep", canon: false }
 * // ]
 */
function parseEpisodes(rawText) {
  const episodes = [];
  
  for (const match of rawText.matchAll(EPISODE_REGEX)) {
    const episodeNumber = Number(match[1]);
    const episodeTitle = match[2].trim();
    const statusLine = match[3].trim();
    
    // Check if the status line contains "canon" (case-insensitive)
    const isCanon = /canon/i.test(statusLine);
    
    episodes.push({
      episode: episodeNumber,
      title: episodeTitle,
      canon: isCanon
    });
  }
  
  return episodes;
}

/**
 * Filters and remaps episodes based on user preferences.
 * 
 * 1. Filters out episodes before the starting episode
 * 2. Limits to maximum number of episodes (if specified)
 * 3. Remaps episode numbers starting from 1
 * 
 * @param {RawEpisode[]} episodes - Array of parsed episodes
 * @param {number} startEpisode - First episode to include (1-based)
 * @param {number|undefined} maxEpisodes - Maximum number of episodes to show
 * @returns {FilteredEpisode[]} Filtered and remapped episode array
 * 
 * @example
 * const episodes = [
 *   { episode: 100, title: "Ep 100", canon: true },
 *   { episode: 101, title: "Ep 101", canon: false },
 *   { episode: 102, title: "Ep 102", canon: true }
 * ];
 * buildFilteredList(episodes, 101, 2)
 * // Returns: [
 * //   { originalEpisode: 101, episode: 1, title: "Ep 101", canon: false },
 * //   { originalEpisode: 102, episode: 2, title: "Ep 102", canon: true }
 * // ]
 */
function buildFilteredList(episodes, startEpisode, maxEpisodes) {
  // Step 1: Remove episodes before the starting episode
  let filtered = episodes.filter((ep) => ep.episode >= startEpisode);
  
  // Step 2: Limit to maximum episodes if specified
  if (Number.isFinite(maxEpisodes) && maxEpisodes > 0) {
    filtered = filtered.slice(0, maxEpisodes);
  }
  
  // Step 3: Remap episode numbers starting at 1, preserve original for reference
  return filtered.map((ep, index) => ({
    originalEpisode: ep.episode,
    episode: index + 1,
    title: ep.title,
    canon: ep.canon
  }));
}

// ==========================================
// HTML Rendering
// ==========================================

/**
 * Escapes HTML special characters to prevent XSS attacks.
 * 
 * @param {string} str - String to escape
 * @returns {string} HTML-safe string
 * 
 * @example
 * escapeHtml("<script>alert('xss')</script>")
 * // Returns: "&lt;script&gt;alert(&#039;xss&#039;)&lt;/script&gt;"
 */
function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

/**
 * Generates HTML for a single table row.
 * 
 * @param {FilteredEpisode} episode - Episode data
 * @returns {string} HTML string for the table row
 */
function generateTableRow(episode) {
  const statusText = episode.canon ? "Manga Canon" : "Filler";
  const title = escapeHtml(episode.title);
  const rowId = getEpisodeRowId(episode);
  const isChecked = isRowChecked(rowId);
  const rowClasses = [
    "episode-row",
    episode.canon ? "" : "is-filler",
    isChecked ? "row--checked" : ""
  ]
    .filter(Boolean)
    .join(" ");
  const statusClass = episode.canon ? "is-canon" : "is-filler";
  
  return `
    <tr class="${rowClasses}" data-row-id="${rowId}">
      <td class="checkbox-cell">
        <input
          type="checkbox"
          class="${ROW_CHECKBOX_CLASS}"
          data-row-id="${rowId}"
          aria-label="Toggle ${title}"
          ${isChecked ? "checked" : ""}
        />
      </td>
      <td class="ep" title="Original episode: ${episode.originalEpisode}">${episode.episode}</td>
      <td class="title">${title}</td>
      <td class="status ${statusClass}">${statusText}</td>
    </tr>
  `;
}

/**
 * Renders the complete episode table in the output container.
 * 
 * @param {FilteredEpisode[]} episodes - Array of filtered episodes
 * @param {TableMetadata} metadata - Display metadata (start, max, count)
 */
function renderEpisodeTable(episodes, metadata) {
  // If no episodes, clear output and show empty state
  if (!episodes.length) {
    outputContainer.innerHTML = "";
    emptyState.setAttribute("data-empty", "true");
    return;
  }
  
  // Hide empty state
  emptyState.setAttribute("data-empty", "false");
  
  // Build header note with metadata
  const { startEpisode, maxEpisodes } = metadata;
  const firstOriginalEpisode = episodes[0]?.originalEpisode ?? null;
  const parsedMaxEpisodes = Number(maxEpisodes);
  const hasValidMax = Number.isFinite(parsedMaxEpisodes) && parsedMaxEpisodes > 0;
  const rangeLength = hasValidMax ? parsedMaxEpisodes : episodes.length;
  const lastOriginalEpisode =
    firstOriginalEpisode != null ? firstOriginalEpisode + Math.max(rangeLength - 1, 0) : null;
  const originalRange =
    firstOriginalEpisode != null && lastOriginalEpisode != null
      ? `${firstOriginalEpisode} - ${lastOriginalEpisode}`
      : "—";
  const headerNote = `1 - ${maxEpisodes || "∞"}`;
  
  // Generate all table rows
  const tableRows = episodes.map(generateTableRow).join("");
  
  // Build complete table HTML
  const tableHtml = `
    <div class="table-wrap">
      <div class="table-title">
        <span class="table-title__label">Episodes — ${headerNote}</span>
        <button
          type="button"
          class="save-slot-button table-clear-button"
          data-clear-episodes="true"
          aria-label="Clear episode selections"
        >
          Clear
        </button>
      </div>
      <table class="episode-table">
        <thead>
          <tr>
            <th class="checkbox-header" scope="col">Seen</th>
            <th>Ep</th>
            <th>Title</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${tableRows}
        </tbody>
      </table>
    </div>
  `;
  
  outputContainer.innerHTML = tableHtml;
}

// ==========================================
// Persistence Helpers
// ==========================================

function collectFormState() {
  return {
    rawTable: rawTableInput?.value ?? "",
    startEpisode: startEpisodeInput?.value ?? "",
    maxEpisodes: maxEpisodesInput?.value ?? "",
    rowState: serializeRowState()
  };
}

function persistFormState(state) {
  if (typeof localStorage === "undefined") {
    return;
  }

  try {
    localStorage.setItem(getActiveStorageKey(), JSON.stringify(state));
  } catch (error) {
    console.warn("Anime Filler Filter: Unable to persist form state.", error);
  }
}

function flushPendingSave() {
  if (!pendingState) {
    return;
  }

  persistFormState(pendingState);
  pendingState = null;
  lastSaveTime = Date.now();
}

function scheduleAutoSave() {
  pendingState = collectFormState();
  const now = Date.now();
  const elapsed = now - lastSaveTime;
  const shouldSaveImmediately = elapsed >= SAVE_THROTTLE_MS;

  if (shouldSaveImmediately) {
    if (throttleTimerId) {
      clearTimeout(throttleTimerId);
      throttleTimerId = undefined;
    }
    flushPendingSave();
  } else if (!throttleTimerId) {
    throttleTimerId = window.setTimeout(() => {
      throttleTimerId = undefined;
      flushPendingSave();
    }, Math.max(SAVE_THROTTLE_MS - elapsed, 0));
  }

  if (!pendingState) {
    return;
  }

  if (debounceTimerId) {
    clearTimeout(debounceTimerId);
    debounceTimerId = undefined;
  }

  debounceTimerId = window.setTimeout(() => {
    debounceTimerId = undefined;
    flushPendingSave();
  }, SAVE_DEBOUNCE_MS);
}

function restoreFormState() {

  if (typeof localStorage === "undefined") {
    clearFormFields();
    resetRowState();
    return;
  }

  const storageKey = getActiveStorageKey();

  try {
    const serialized = localStorage.getItem(storageKey);
    if (!serialized) {
      clearFormFields();
      resetRowState();
      return;
    }

    const savedState = JSON.parse(serialized);
    if (savedState && typeof savedState === "object") {
      if (rawTableInput && typeof savedState.rawTable === "string") {
        rawTableInput.value = savedState.rawTable;
      } else if (rawTableInput) {
        rawTableInput.value = "";
      }

      if (startEpisodeInput && typeof savedState.startEpisode === "string") {
        startEpisodeInput.value = savedState.startEpisode;
      } else if (startEpisodeInput) {
        startEpisodeInput.value = startEpisodeInput.defaultValue || "1";
      }

      if (maxEpisodesInput && typeof savedState.maxEpisodes === "string") {
        maxEpisodesInput.value = savedState.maxEpisodes;
      } else if (maxEpisodesInput) {
        maxEpisodesInput.value = "";
      }

      if (
        savedState.rowState &&
        typeof savedState.rowState === "object"
      ) {
        hydrateRowState(savedState.rowState);
      } else {
        internalRowState.clear();
      }
      return;
    }

    clearFormFields();
    resetRowState();
  } catch (error) {
    console.warn("Anime Filler Filter: Unable to restore form state.", error);
    clearFormFields();
    resetRowState();
  }
}

// ==========================================
// Event Handlers
// ==========================================

function onInputChange() {
  handleInputChange();
  scheduleAutoSave();
}

function onEpisodeCheckboxChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return;
  }

  if (target.type !== "checkbox" || !target.classList.contains(ROW_CHECKBOX_CLASS)) {
    return;
  }

  const rowId = target.dataset.rowId;
  if (!rowId) {
    return;
  }

  setRowChecked(rowId, target.checked);

  const row = target.closest("tr");
  if (row) {
    row.classList.toggle("row--checked", target.checked);
  }

  scheduleAutoSave();
}

function onOutputClick(event) {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }

  const clearButton = target.closest("button[data-clear-episodes]");
  if (!clearButton) {
    return;
  }

  clearEpisodeSelections();
}

/**
 * Main refresh function that runs whenever inputs change.
 * Parses, filters, and renders the episode table.
 */
function handleInputChange() {
  const currentRawValue = rawTableInput.value;
  const rawText = currentRawValue.trim();
  
  // If no input text, clear output and show empty state
  if (!rawText) {
    outputContainer.innerHTML = "";
    emptyState.setAttribute("data-empty", "true");
    return;
  }
  
  // Parse the raw input into episodes
  const parsedEpisodes = parseEpisodes(rawText);
  
  // Get user preferences
  const startEpisode = Number(startEpisodeInput?.value || 1);
  const maxEpisodes = maxEpisodesInput?.value ? Number(maxEpisodesInput.value) : undefined;
  
  // Validate and normalize start episode
  const validStartEpisode = Number.isFinite(startEpisode) && startEpisode > 0 
    ? startEpisode 
    : 1;
  
  // Validate and normalize max episodes
  const validMaxEpisodes = Number.isFinite(maxEpisodes) && maxEpisodes > 0 
    ? maxEpisodes 
    : undefined;
  
  // Build filtered episode list
  const filteredEpisodes = buildFilteredList(
    parsedEpisodes,
    validStartEpisode,
    validMaxEpisodes
  );
  
  // Render the table
  renderEpisodeTable(filteredEpisodes, {
    startEpisode: startEpisodeInput?.value || "1",
    maxEpisodes: maxEpisodesInput?.value || ""
  });
}

// ==========================================
// Initialization
// ==========================================

/**
 * Initialize the application when the DOM is ready.
 * Sets up DOM references and event listeners.
 */
function initialize() {
  // Get DOM element references
  rawTableInput = document.querySelector("#raw-table");
  startEpisodeInput = document.querySelector("#episode-step");
  maxEpisodesInput = document.querySelector("#max-episodes");
  outputContainer = document.querySelector("#episode-output");
  emptyState = document.querySelector("[data-empty]");
  
  // Ensure critical elements exist
  if (!rawTableInput || !outputContainer || !emptyState) {
    console.error("Critical DOM elements not found. Check HTML structure.");
    return;
  }
  
  // Attach event listeners to all inputs
  rawTableInput.addEventListener("input", onInputChange);
  
  if (startEpisodeInput) {
    startEpisodeInput.addEventListener("input", onInputChange);
  }
  
  if (maxEpisodesInput) {
    maxEpisodesInput.addEventListener("input", onInputChange);
  }

  outputContainer.addEventListener("change", onEpisodeCheckboxChange);
  outputContainer.addEventListener("click", onOutputClick);
  initializeSaveSlotButtons();
  
  restoreFormState();
  handleInputChange();
  console.info("Anime Filler Filter initialized successfully.");
}

// Start the application when DOM is ready
document.addEventListener("DOMContentLoaded", initialize);
