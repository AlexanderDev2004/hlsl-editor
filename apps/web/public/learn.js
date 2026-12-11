import {
  EXAMPLE_LINKS,
  INITIAL_QUEUE,
  QUESTIONS,
  RESOURCES,
  SKILLS,
  UI,
} from "./learn-data.js";

const KEY = "hlsl-editor:learn:v1";

function detectLanguage() {
  if (typeof navigator !== "undefined" && navigator.language.startsWith("id")) {
    return "id";
  }
  return "en";
}

function defaultTrack() {
  return {
    queue: [...INITIAL_QUEUE],
    selected: null,
    revealed: false,
    told: false,
    credited: [],
    wrong: [],
    answered: 0,
  };
}

function defaultState() {
  return {
    version: 1,
    lang: detectLanguage(),
    track: "hlsl",
    tracks: {
      hlsl: defaultTrack(),
      glsl: defaultTrack(),
    },
  };
}

function normalizeTrack(raw) {
  const base = defaultTrack();
  if (typeof raw !== "object" || raw === null) {
    return base;
  }
  const ids = new Set(QUESTIONS.map((question) => question.id));
  const queue = Array.isArray(raw.queue)
    ? raw.queue.filter((id) => typeof id === "string" && ids.has(id))
    : null;
  const credited = Array.isArray(raw.credited)
    ? raw.credited.filter((id) => typeof id === "string" && ids.has(id))
    : [];
  const wrong = Array.isArray(raw.wrong)
    ? raw.wrong.filter((id) => typeof id === "string" && ids.has(id))
    : [];
  const selected =
    typeof raw.selected === "number" &&
    raw.selected >= 0 &&
    raw.selected <= 3
      ? raw.selected
      : null;
  return {
    queue: queue ?? base.queue,
    selected,
    revealed: Boolean(raw.revealed),
    told: Boolean(raw.told),
    credited,
    wrong,
    answered:
      typeof raw.answered === "number" && Number.isFinite(raw.answered)
        ? Math.max(0, Math.floor(raw.answered))
        : 0,
  };
}

function loadState() {
  try {
    if (typeof localStorage === "undefined") {
      return defaultState();
    }
    const raw = JSON.parse(localStorage.getItem(KEY) || "null");
    if (typeof raw !== "object" || raw === null) {
      return defaultState();
    }
    const state = defaultState();
    if (raw.lang === "id" || raw.lang === "en") {
      state.lang = raw.lang;
    }
    if (raw.track === "hlsl" || raw.track === "glsl") {
      state.track = raw.track;
    }
    for (const track of ["hlsl", "glsl"]) {
      state.tracks[track] = normalizeTrack(raw.tracks?.[track]);
    }
    return state;
  } catch {
    return defaultState();
  }
}

function saveState() {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(KEY, JSON.stringify(state));
    }
  } catch {
    // The page still works when storage is blocked.
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const state = loadState();

const copy = (key) => UI[state.lang][key];
const localized = (value) =>
  state.lang === "id" ? value.id : value.en;
const currentTrack = () => state.tracks[state.track];
const currentQuestion = () => {
  const id = currentTrack().queue[0];
  return QUESTIONS.find((question) => question.id === id) ?? null;
};
const questionById = (id) =>
  QUESTIONS.find((question) => question.id === id) ?? null;
const skillFor = (key) => SKILLS.find((skill) => skill.key === key) ?? SKILLS[0];
const exampleFor = (key) =>
  EXAMPLE_LINKS.find((example) => example.skill === key) ?? null;
const skillCredits = (key) =>
  currentTrack().credited.filter(
    (id) => questionById(id)?.skill === key,
  ).length;

const elements = {
  trackSwitch: document.getElementById("track-switch"),
  langSwitch: document.getElementById("lang-switch"),
  heroEyebrow: document.getElementById("hero-eyebrow"),
  heroTitle: document.getElementById("hero-title"),
  heroSub: document.getElementById("hero-sub"),
  trackPill: document.getElementById("track-pill"),
  savedNote: document.getElementById("saved-note"),
  backLink: document.getElementById("back-link"),
  mapEyebrow: document.getElementById("map-eyebrow"),
  mapTitle: document.getElementById("map-title"),
  reset: document.getElementById("reset"),
  overall: document.getElementById("overall"),
  skillList: document.getElementById("skill-list"),
  mapLegend: document.getElementById("map-legend"),
  drillEyebrow: document.getElementById("drill-eyebrow"),
  drillTitle: document.getElementById("drill-title"),
  drillProgress: document.getElementById("drill-progress"),
  showProgress: document.getElementById("show-progress"),
  drillBody: document.getElementById("drill-body"),
  examplesEyebrow: document.getElementById("examples-eyebrow"),
  examplesTitle: document.getElementById("examples-title"),
  examplesSub: document.getElementById("examples-sub"),
  exampleGrid: document.getElementById("example-grid"),
  resourcesEyebrow: document.getElementById("resources-eyebrow"),
  resourcesTitle: document.getElementById("resources-title"),
  resourcesSub: document.getElementById("resources-sub"),
  resourceGroups: document.getElementById("resource-groups"),
  paidNote: document.getElementById("paid-note"),
};

function badgeLabel(badge) {
  if (badge === "paid") return copy("paidBadge");
  if (badge === "free") return copy("freeBadge");
  return copy("officialBadge");
}

function renderStaticCopy() {
  document.documentElement.lang = state.lang;
  document.title = `${copy("learn")} HLSL & GLSL — ${copy("brand")}`;
  elements.trackSwitch.setAttribute("aria-label", copy("trackLabel"));
  elements.langSwitch.setAttribute("aria-label", copy("langLabel"));
  elements.heroEyebrow.textContent = copy("heroEyebrow");
  elements.heroTitle.textContent = copy("heroTitle");
  elements.heroSub.textContent = copy("heroSub");
  elements.savedNote.textContent = copy("saved");
  elements.backLink.textContent = copy("back");
  elements.mapEyebrow.textContent = copy("mapEyebrow");
  elements.mapTitle.textContent = copy("mapTitle");
  elements.reset.textContent = copy("reset");
  elements.mapLegend.textContent = copy("mapLegend");
  elements.drillTitle.textContent = copy("drillTitle");
  elements.showProgress.textContent = copy("showProgress");
  elements.examplesEyebrow.textContent = copy("examplesEyebrow");
  elements.examplesTitle.textContent = copy("examplesTitle");
  elements.examplesSub.textContent = copy("examplesSub");
  elements.resourcesEyebrow.textContent = copy("resourcesEyebrow");
  elements.resourcesTitle.textContent = copy("resourcesTitle");
  elements.resourcesSub.textContent = copy("resourcesSub");
  elements.paidNote.textContent = copy("paidNote");
  elements.trackPill.textContent = state.track.toUpperCase();
  for (const button of elements.trackSwitch.querySelectorAll("[data-track]")) {
    button.setAttribute(
      "aria-pressed",
      button.dataset.track === state.track ? "true" : "false",
    );
  }
  for (const button of elements.langSwitch.querySelectorAll("[data-lang]")) {
    button.setAttribute(
      "aria-pressed",
      button.dataset.lang === state.lang ? "true" : "false",
    );
  }
}

function renderMap() {
  const total = SKILLS.reduce((sum, skill) => sum + skillCredits(skill.key), 0);
  const max = SKILLS.length * 5;
  const percent = Math.round((total / max) * 100);
  const focus = currentQuestion()?.skill ?? null;
  elements.overall.innerHTML = `<strong>${copy("overall")} ${total}/${max}</strong> · ${percent}%<div class="overall-bar"><span style="width:${percent}%"></span></div>`;
  elements.skillList.innerHTML = SKILLS.map((skill) => {
    const level = skillCredits(skill.key);
    const isFocus = skill.key === focus;
    return `<div class="skill-row">
      <div class="skill-top">
        <span class="skill-name">${escapeHtml(localized(skill.name))}${isFocus ? `<span class="skill-focus">${copy("focus")}</span>` : ""}</span>
        <span class="skill-level">${level}/5</span>
      </div>
      <div class="skill-bar" aria-label="${level} / 5"><span style="width:${(level / 5) * 100}%"></span></div>
    </div>`;
  }).join("");
}

function renderFeedback(question) {
  const track = currentTrack();
  const isCorrect = track.selected === question.correct;
  const cls = track.told ? "" : isCorrect ? "good" : "bad";
  const title = track.told
    ? copy("revealed")
    : isCorrect
      ? copy("correct")
      : copy("wrong");
  const answer = localized(question.options[question.correct]);
  const showAnswer = !isCorrect || track.told;
  return `<div class="feedback ${cls}">
    <div class="feedback-title">${escapeHtml(title)}</div>
    ${showAnswer ? `<p class="answer-line">${copy("correctAnswer")}: ${escapeHtml(answer)}</p>` : ""}
    <p><strong>${copy("explanation")}</strong> ${escapeHtml(localized(question.explanation))}</p>
    ${!track.told && !isCorrect ? `<div class="review-note">${copy("wrongQueued")}</div>` : ""}
  </div>`;
}

function exampleHref(example) {
  return `./?example=${encodeURIComponent(example.id)}&amp;target=${state.track}`;
}

function renderPracticeNote(question) {
  const example = exampleFor(question.skill);
  if (example === null) {
    return "";
  }
  return `<div class="practice-note">
    <div>
      <div class="practice-label">${copy("practiceInEditor")}</div>
      <strong class="practice-title">${escapeHtml(localized(example.title))}</strong>
      <p class="practice-hint">${copy("practiceExampleNote")}</p>
    </div>
    <a class="practice-open" href="${exampleHref(example)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(localized(example.title))} — ${copy("opensNewTab")}">${copy("openExample")} <span aria-hidden="true">↗</span></a>
  </div>`;
}

function renderDrill() {
  const question = currentQuestion();
  const track = currentTrack();
  if (question === null) {
    renderComplete();
    return;
  }
  const phase =
    track.answered < SKILLS.length ? copy("diagnostic") : copy("practice");
  const phaseClass = track.answered < SKILLS.length ? "" : "practice";
  const skill = skillFor(question.skill);
  const number = track.revealed
    ? Math.min(track.answered, QUESTIONS.length)
    : Math.min(track.answered + 1, QUESTIONS.length);
  elements.drillEyebrow.textContent = phase;
  elements.drillProgress.textContent = `${number} / ${QUESTIONS.length}`;
  const source =
    question.code === undefined ? "" : question.code[state.track];
  const options = question.options
    .map((option, index) => {
      let cls = "option";
      if (track.revealed) {
        if (index === question.correct) cls += " correct";
        if (!track.told && index === track.selected && index !== question.correct) {
          cls += " wrong";
        }
      }
      return `<button type="button" class="${cls}" data-answer="${index}" ${track.revealed ? "disabled" : ""}>
        <span class="key">${String.fromCharCode(65 + index)}</span>
        <span>${escapeHtml(localized(option))}</span>
      </button>`;
    })
    .join("");
  const actions = track.revealed
    ? `<button type="button" class="primary" data-next>${copy("next")}</button>`
    : `<button type="button" class="secondary" data-tell>${copy("tell")}</button>`;
  elements.drillBody.innerHTML = `<div class="drill-meta">
      <span class="phase ${phaseClass}">${phase}</span>
      <span class="question-skill">${escapeHtml(localized(skill.name))} · ${copy("question")} ${number} ${copy("of")} ${QUESTIONS.length}</span>
    </div>
    <p class="question-prompt">${escapeHtml(localized(question.prompt))}</p>
    ${source ? `<pre class="code-block">${escapeHtml(source)}</pre>` : ""}
    <div class="options">${options}</div>
    ${track.revealed ? renderFeedback(question) : `<div class="drill-actions">${actions}</div>`}
    <div class="drill-actions">${track.revealed ? actions : ""}</div>
    <p class="legend">${copy("creditsNote")} ${track.answered < SKILLS.length ? copy("diagnosticNote") : ""}</p>
    ${renderPracticeNote(question)}`;
}

function renderComplete() {
  const track = currentTrack();
  const levels = SKILLS.map((skill) => ({
    skill,
    level: skillCredits(skill.key),
  }));
  const weakest = [...levels].sort((a, b) => a.level - b.level)[0];
  const mastery = levels.every((entry) => entry.level >= 5);
  elements.drillEyebrow.textContent = copy("practice");
  elements.drillProgress.textContent = `${QUESTIONS.length} / ${QUESTIONS.length}`;
  elements.drillBody.innerHTML = `<div class="complete">
    <div class="eyebrow">${copy("mapEyebrow")}</div>
    <h3>${copy("completeTitle")}</h3>
    <p>${mastery ? copy("mastery") : `${copy("weakest")} ${escapeHtml(localized(weakest.skill.name))}. ${copy("completeSub")}`}</p>
    <div class="summary">${levels
      .map(
        ({ skill, level }) =>
          `<span>${escapeHtml(localized(skill.name))} · ${level}/5</span>`,
      )
      .join("")}</div>
    <div class="drill-actions">
      ${track.wrong.length > 0 ? `<button type="button" class="primary" data-review>${copy("reviewWrong")}</button>` : ""}
      <button type="button" class="secondary" data-restart>${copy("restart")}</button>
    </div>
    <p class="legend">${track.wrong.length > 0 ? copy("wrongQueued") : copy("noWrong")}</p>
  </div>`;
}

function renderResources() {
  const groups = RESOURCES[state.track];
  elements.resourceGroups.innerHTML = groups
    .map(
      (group) => `<section class="resource-group">
        <h3>${group.key === "official" ? copy("official") : group.key === "paid" ? copy("paid") : copy("practiceGroup")}</h3>
        <div class="resource-list">
          ${group.items
            .map(
              (item) => `<a class="resource-card" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(item.title)} — ${copy("opensNewTab")}">
                <div class="resource-top">
                  <span class="resource-title">${escapeHtml(item.title)}</span>
                  <span class="badge ${group.badge}">${escapeHtml(badgeLabel(group.badge))}</span>
                </div>
                <p class="resource-desc">${escapeHtml(localized(item.desc))}</p>
              </a>`,
            )
            .join("")}
        </div>
      </section>`,
    )
    .join("");
}

function renderExamples() {
  const focus = currentQuestion()?.skill ?? null;
  elements.exampleGrid.innerHTML = EXAMPLE_LINKS.map((example) => {
    const title = localized(example.title);
    const skill = skillFor(example.skill);
    return `<a class="example-card${example.skill === focus ? " focus" : ""}" href="${exampleHref(example)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(title)} — ${copy("opensNewTab")}">
      <div class="example-kicker">${copy("exampleKicker")} · ${escapeHtml(localized(skill.name))}</div>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(localized(example.desc))}</p>
      <span class="example-open">${copy("openExample")} <span aria-hidden="true">↗</span></span>
    </a>`;
  }).join("");
}

function render() {
  renderStaticCopy();
  renderMap();
  renderDrill();
  renderExamples();
  renderResources();
}

function answer(index) {
  const question = currentQuestion();
  const track = currentTrack();
  if (question === null || track.revealed) {
    return;
  }
  track.selected = index;
  track.revealed = true;
  track.told = false;
  track.answered += 1;
  const wasWrong = track.wrong.includes(question.id);
  if (index === question.correct) {
    if (!wasWrong && !track.credited.includes(question.id)) {
      track.credited.push(question.id);
    }
    track.wrong = track.wrong.filter((id) => id !== question.id);
  } else {
    if (!wasWrong) {
      track.wrong.push(question.id);
    }
    if (!track.queue.slice(1).includes(question.id)) {
      track.queue.push(question.id);
    }
  }
  saveState();
  render();
}

function tell() {
  const question = currentQuestion();
  const track = currentTrack();
  if (question === null || track.revealed) {
    return;
  }
  track.selected = null;
  track.revealed = true;
  track.told = true;
  track.answered += 1;
  saveState();
  render();
}

function next() {
  const track = currentTrack();
  if (!track.revealed) {
    return;
  }
  track.queue.shift();
  track.selected = null;
  track.revealed = false;
  track.told = false;
  saveState();
  render();
}

function restart() {
  state.tracks[state.track] = defaultTrack();
  saveState();
  render();
}

function reviewWrong() {
  const track = currentTrack();
  if (track.wrong.length === 0) {
    return;
  }
  track.queue = [...track.wrong];
  track.wrong = [];
  track.selected = null;
  track.revealed = false;
  track.told = false;
  track.answered = SKILLS.length;
  saveState();
  render();
}

function resetTrack() {
  if (!window.confirm(copy("resetConfirm"))) {
    return;
  }
  state.tracks[state.track] = defaultTrack();
  saveState();
  render();
}

document.addEventListener("click", (event) => {
  const target = event.target.closest("button, a");
  if (!(target instanceof HTMLElement)) {
    return;
  }
  if (target.dataset.lang !== undefined) {
    state.lang = target.dataset.lang === "en" ? "en" : "id";
    saveState();
    render();
    return;
  }
  if (target.dataset.track !== undefined) {
    state.track = target.dataset.track === "glsl" ? "glsl" : "hlsl";
    saveState();
    render();
    return;
  }
  if (target.dataset.answer !== undefined) {
    answer(Number(target.dataset.answer));
    return;
  }
  if (target.dataset.tell !== undefined) {
    tell();
    return;
  }
  if (target.dataset.next !== undefined) {
    next();
    return;
  }
  if (target.dataset.review !== undefined) {
    reviewWrong();
    return;
  }
  if (target.dataset.restart !== undefined) {
    restart();
    return;
  }
  if (target.id === "reset") {
    resetTrack();
    return;
  }
  if (target.id === "show-progress") {
    document.getElementById("map-card")?.scrollIntoView({ behavior: "smooth" });
  }
});

render();
