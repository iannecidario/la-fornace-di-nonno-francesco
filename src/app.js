const STORAGE = {
  theme: "fornace-theme",
  prefs: "fornace-prefs",
  bookmark: "fornace-bookmark",
  askedResume: "fornace-resume-asked",
  pendingSearch: "fornace-pending-search",
};

const main = document.querySelector("#main");
const progressBar = document.querySelector("#progressBar");
const themeToggle = document.querySelector("#themeToggle");
const resumePrompt = document.querySelector("#resumePrompt");
const resumeDetail = document.querySelector("#resumeDetail");
const resumeYes = document.querySelector("#resumeYes");
const resumeNo = document.querySelector("#resumeNo");

let book;
let toc = [];
let searchIndex = null;
const chapterCache = new Map();
let currentChapter = 0;
let activeRoute = "home";
let saveTimer = 0;

const defaultPrefs = { fontSize: "1.18", lineHeight: "1.78", measure: "68" };
let prefs = readJson(STORAGE.prefs, defaultPrefs);

function readJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

async function fetchJson(url) {
  const embedded = window.__FORNACE_DATA__;
  if (embedded) {
    if (url === "data/book.json") return embedded.book;
    if (url === "data/toc.json") return embedded.toc;
    if (url === "data/search-index.json") return embedded.searchIndex;
    const chapterMatch = url.match(/^data\/(chapter-\d+)\.json$/);
    if (chapterMatch) return embedded.chapters[chapterMatch[1]];
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Impossibile caricare ${url}`);
  return response.json();
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(STORAGE.theme, theme);
  themeToggle.textContent = theme === "dark" ? "Chiaro" : "Scuro";
  themeToggle.setAttribute("aria-label", theme === "dark" ? "Attiva modalità chiara" : "Attiva modalità scura");
}

function applyPrefs() {
  document.documentElement.style.setProperty("--font-size", `${prefs.fontSize}rem`);
  document.documentElement.style.setProperty("--line-height", prefs.lineHeight);
  document.documentElement.style.setProperty("--measure", `${prefs.measure}ch`);
  writeJson(STORAGE.prefs, prefs);
}

function navigate(route, options = {}) {
  activeRoute = route;
  if (route === "home") renderHome();
  if (route === "toc") renderToc();
  if (route === "info") renderInfo();
  if (route === "read") renderReader(options.index ?? currentChapter, options.position ?? 0);
  history.replaceState(null, "", `#${route}`);
  main.focus({ preventScroll: true });
}

function coverMarkup() {
  return `<img class="cover" src="${book.cover}" alt="Copertina del libro ${book.title}" />`;
}

function renderHome() {
  document.title = `${book.title} - ${book.author}`;
  progressBar.style.width = "0%";
  main.innerHTML = `
    <section class="hero" aria-labelledby="homeTitle">
      ${coverMarkup()}
      <div>
        <h1 id="homeTitle">${book.title}</h1>
        <p class="lede">${book.author}</p>
        <div class="hero-actions">
          <button class="primary" type="button" data-read-start>Leggi</button>
          <button type="button" data-route="toc">Indice</button>
        </div>
      </div>
    </section>
  `;
}

function renderToc() {
  document.title = `Indice - ${book.title}`;
  progressBar.style.width = `${currentPercent()}%`;
  main.innerHTML = `
    <section class="section" aria-labelledby="tocTitle">
      <h1 class="page-title" id="tocTitle">Indice</h1>
      <p class="lede">${toc.length} capitoli estratti dall’ePub.</p>
      <div class="search-row" role="search">
        <label class="sr-only" for="searchInput">Cerca nel libro</label>
        <input id="searchInput" type="search" autocomplete="off" placeholder="Cerca una parola o una frase" />
      </div>
      <div class="results" id="searchResults" aria-live="polite"></div>
      <div class="toc-grid">
        ${toc.map(item => `
          <button class="toc-item" type="button" data-open-chapter="${item.index}">
            <strong>${item.number}</strong>
            <span>${item.title}</span>
          </button>
        `).join("")}
      </div>
    </section>
  `;
}

async function renderReader(index, position = 0) {
  currentChapter = Math.max(0, Math.min(index, toc.length - 1));
  const chapter = await loadChapter(currentChapter);
  document.title = `${chapter.number}: ${chapter.title} - ${book.title}`;
  main.innerHTML = `
    <article class="reader" aria-label="Pagina di lettura">
      <div class="reader-toolbar">
        <button class="tools-toggle" type="button" data-tools-toggle aria-expanded="false" aria-controls="readerTools">☰ Strumenti</button>
        <div class="reader-tools" id="readerTools">
          <div class="reader-actions">
            <button type="button" data-prev ${currentChapter === 0 ? "disabled" : ""}>Precedente</button>
            <button type="button" data-next ${currentChapter === toc.length - 1 ? "disabled" : ""}>Successivo</button>
            <button type="button" data-route="toc">Indice</button>
            <button type="button" data-route="home">Copertina</button>
          </div>
          <div class="settings" aria-label="Preferenze di lettura">
            <label>Testo
              <select data-pref="fontSize">
                <option value="1.05">Piccolo</option>
                <option value="1.18">Medio</option>
                <option value="1.32">Grande</option>
                <option value="1.48">Molto grande</option>
              </select>
            </label>
            <label>Interlinea
              <select data-pref="lineHeight">
                <option value="1.55">Compatta</option>
                <option value="1.78">Comoda</option>
                <option value="2">Ampia</option>
              </select>
            </label>
            <label class="measure-setting">Colonna
              <select data-pref="measure">
                <option value="58">Stretta</option>
                <option value="68">Media</option>
                <option value="78">Larga</option>
              </select>
            </label>
          </div>
        </div>
      </div>
      <div class="book-content" id="readerContent">
        ${chapter.html}
      </div>
    </article>
  `;
  document.querySelectorAll("[data-pref]").forEach(select => {
    select.value = prefs[select.dataset.pref];
  });
  requestAnimationFrame(() => {
    const pending = sessionStorage.getItem(STORAGE.pendingSearch);
    sessionStorage.removeItem(STORAGE.pendingSearch);
    if (pending) {
      scrollToFirstMatch(pending);
    } else {
      window.scrollTo({ top: position || 0, behavior: "auto" });
    }
    updateProgress();
  });
  saveBookmark();
}

function toggleReaderTools(force) {
  const toolbar = document.querySelector(".reader-toolbar");
  const button = document.querySelector("[data-tools-toggle]");
  if (!toolbar || !button) return;
  const shouldOpen = force ?? !toolbar.classList.contains("is-open");
  toolbar.classList.toggle("is-open", shouldOpen);
  button.setAttribute("aria-expanded", String(shouldOpen));
}

function closeReaderToolsOnMobile() {
  if (window.matchMedia("(max-width: 760px)").matches) {
    toggleReaderTools(false);
  }
}

function renderInfo() {
  document.title = `Informazioni - ${book.title}`;
  main.innerHTML = `
    <section class="section" aria-labelledby="infoTitle">
      <h1 class="page-title" id="infoTitle">Informazioni sul libro</h1>
      <p class="lede">${book.description}</p>
      <dl class="info-list">
        <dt>Titolo</dt><dd>${book.title}</dd>
        <dt>Autore</dt><dd>${book.author}</dd>
        <dt>Anno</dt><dd>${book.year}</dd>
        <dt>Lingua</dt><dd>${book.language}</dd>
        <dt>Categoria</dt><dd>${book.subject}</dd>
        <dt>Capitoli</dt><dd>${book.chapterCount}</dd>
      </dl>
    </section>
  `;
}

async function loadChapter(index) {
  const id = toc[index].id;
  if (!chapterCache.has(id)) {
    chapterCache.set(id, await fetchJson(`data/${id}.json`));
  }
  return chapterCache.get(id);
}

function currentPercent() {
  if (!toc[currentChapter]) return 0;
  return toc[currentChapter].startPercent || 0;
}

function updateProgress() {
  if (activeRoute !== "read" || !toc[currentChapter]) return;
  const doc = document.documentElement;
  const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
  const pagePart = Math.min(1, Math.max(0, window.scrollY / maxScroll));
  const start = toc[currentChapter].startPercent;
  const end = toc[currentChapter].endPercent;
  const percent = start + (end - start) * pagePart;
  progressBar.style.width = `${Math.min(100, percent).toFixed(2)}%`;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveBookmark, 200);
}

function saveBookmark() {
  if (activeRoute !== "read") return;
  writeJson(STORAGE.bookmark, {
    chapter: currentChapter,
    position: Math.round(window.scrollY),
    updatedAt: Date.now(),
  });
}

function showResumeIfNeeded() {
  const bookmark = readJson(STORAGE.bookmark, null);
  if (!bookmark || sessionStorage.getItem(STORAGE.askedResume)) return;
  sessionStorage.setItem(STORAGE.askedResume, "1");
  const chapter = toc[bookmark.chapter];
  if (!chapter) return;
  resumeDetail.textContent = `${chapter.number}: ${chapter.title}`;
  resumePrompt.classList.remove("hidden");
}

async function runSearch(query) {
  const target = document.querySelector("#searchResults");
  if (!target) return;
  const normalized = query.trim().toLocaleLowerCase("it");
  if (normalized.length < 2) {
    target.innerHTML = "";
    return;
  }
  if (!searchIndex) searchIndex = await fetchJson("data/search-index.json");
  const results = [];
  for (const item of searchIndex) {
    const haystack = item.text.toLocaleLowerCase("it");
    const hit = haystack.indexOf(normalized);
    if (hit === -1) continue;
    const start = Math.max(0, hit - 70);
    const end = Math.min(item.text.length, hit + normalized.length + 90);
    const context = item.text.slice(start, end).replace(/\s+/g, " ").trim();
    results.push({ ...item, context });
    if (results.length >= 12) break;
  }
  target.innerHTML = results.length
    ? results.map(result => `
        <button class="result-item" type="button" data-open-chapter="${result.index}" data-search-query="${query}">
          <strong>${result.number}: ${result.title}</strong>
          <span>${result.context}</span>
        </button>
      `).join("")
    : `<p class="meta">Nessun risultato trovato.</p>`;
}

function scrollToFirstMatch(query) {
  const normalized = query.trim().toLocaleLowerCase("it");
  const blocks = document.querySelectorAll(".book-content p, .book-content h2, .book-content h3");
  for (const block of blocks) {
    if (block.textContent.toLocaleLowerCase("it").includes(normalized)) {
      block.scrollIntoView({ block: "center", behavior: "auto" });
      block.setAttribute("tabindex", "-1");
      block.focus({ preventScroll: true });
      return;
    }
  }
  window.scrollTo({ top: 0, behavior: "auto" });
}

function nextChapter(step) {
  const next = currentChapter + step;
  if (next >= 0 && next < toc.length) navigate("read", { index: next });
}

function setupSwipe() {
  let startX = 0;
  let startY = 0;
  window.addEventListener("touchstart", event => {
    const touch = event.changedTouches[0];
    startX = touch.clientX;
    startY = touch.clientY;
  }, { passive: true });
  window.addEventListener("touchend", event => {
    if (activeRoute !== "read") return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (Math.abs(dx) > 72 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      nextChapter(dx < 0 ? 1 : -1);
    }
  }, { passive: true });
}

document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.toolsToggle !== undefined) {
    toggleReaderTools();
    return;
  }
  if (button.dataset.route) navigate(button.dataset.route);
  if (button.dataset.readStart !== undefined) navigate("read", { index: currentChapter });
  if (button.dataset.searchQuery) sessionStorage.setItem(STORAGE.pendingSearch, button.dataset.searchQuery);
  if (button.dataset.openChapter !== undefined) navigate("read", { index: Number(button.dataset.openChapter) });
  if (button.dataset.prev !== undefined) nextChapter(-1);
  if (button.dataset.next !== undefined) nextChapter(1);
});

document.addEventListener("input", event => {
  if (event.target.id === "searchInput") runSearch(event.target.value);
  if (event.target.dataset.pref) {
    prefs[event.target.dataset.pref] = event.target.value;
    applyPrefs();
    closeReaderToolsOnMobile();
  }
});

document.addEventListener("change", event => {
  if (event.target.dataset.pref) {
    prefs[event.target.dataset.pref] = event.target.value;
    applyPrefs();
    closeReaderToolsOnMobile();
  }
});

window.addEventListener("scroll", updateProgress, { passive: true });

window.addEventListener("keydown", event => {
  if (activeRoute !== "read") return;
  if (event.key === "ArrowLeft") nextChapter(-1);
  if (event.key === "ArrowRight") nextChapter(1);
});

themeToggle.addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

resumeYes.addEventListener("click", () => {
  const bookmark = readJson(STORAGE.bookmark, null);
  resumePrompt.classList.add("hidden");
  if (bookmark) navigate("read", { index: bookmark.chapter, position: bookmark.position });
});

resumeNo.addEventListener("click", () => resumePrompt.classList.add("hidden"));

async function init() {
  [book, toc] = await Promise.all([fetchJson("data/book.json"), fetchJson("data/toc.json")]);
  document.querySelector("#footerYear").textContent = book.year;
  setTheme(localStorage.getItem(STORAGE.theme) || "light");
  applyPrefs();
  setupSwipe();
  navigate(location.hash.replace("#", "") || "home");
  showResumeIfNeeded();
  if (location.protocol.startsWith("http") && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("service-worker.js", { scope: "./" });
  }
}

init().catch(error => {
  main.innerHTML = `<section class="section"><h1 class="page-title">Errore</h1><p>${error.message}</p></section>`;
});
