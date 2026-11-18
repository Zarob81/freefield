const config = window.FREEFIELD_CONFIG || {};
const apiBase = String(config.apiBase || "").replace(/\/$/, "");
const tokenKey = "freefield.session";
const state = { models: [], apps: [], category: "image", filter: "featured", showAllPresets: false, selectedModel: "", preset: null, quote: null, uploading: false, polling: new Set() };
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const modelGrid = $("[data-model-grid]");
const presetGrid = $("[data-preset-grid]");
const libraryGrid = $("[data-library-grid]");
const generatorDialog = $("[data-generator-dialog]");
const authDialog = $("[data-auth-dialog]");
const generatorForm = $("[data-generator-form]");
const generatorError = $(`[data-form-error]`);
const accessToken = () => sessionStorage.getItem(tokenKey) || "";

function api(path, options = {}) {
  if (!apiBase) throw new Error("The studio is not connected yet.");
  const headers = new Headers(options.headers || {});
  headers.set("Accept", "application/json");
  if (accessToken()) headers.set("Authorization", `Bearer ${accessToken()}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(`${apiBase}/api${path}`, { ...options, headers }).then(async (response) => {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || body.message || `Request failed (${response.status}).`);
    return body;
  });
}

function toast(message, kind = "") {
  const host = $("[data-toast-region]");
  const item = document.createElement("div");
  item.className = `toast ${kind}`.trim();
  item.textContent = message;
  host.append(item);
  window.setTimeout(() => item.remove(), 4200);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function getModelCategory(model) {
  const category = String(model.category || "").toLowerCase();
  if (["llm", "text", "embedding"].includes(category)) return "chat";
  return category;
}

function appCategory(app) {
  const section = String(app.section || "").toLowerCase();
  if (["image", "video", "audio"].includes(section)) return section;
  return app.inputs?.some((input) => input.type === "audio") ? "audio" : app.inputs?.some((input) => input.type === "video") ? "video" : "image";
}

function featuredModels(category = state.filter) {
  let list = state.models.filter((model) => ["image", "video", "audio"].includes(getModelCategory(model)));
  if (category !== "featured") list = list.filter((model) => getModelCategory(model) === category);
  if (category === "featured") list = list.filter((model) => model.is_featured || model.featured || model.sort_order < 20);
  return list.slice(0, category === "featured" ? 8 : 16);
}

function money(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? `From $${amount.toFixed(amount < 0.01 ? 4 : 2)}` : "Price shown before generation";
}

function modelArtwork(model, index = 0) {
  const category = getModelCategory(model);
  const defaults = { image: ["create-image", "styles", "product-shot", "moodboard"], video: ["video", "cinema-video", "morph", "effects"], audio: ["music", "sfx", "asmr-whisper", "dub"] };
  const appId = defaults[category]?.[index % (defaults[category]?.length || 1)] || "create-image";
  return `/examples/${appId}/card.jpg`;
}

function renderModels() {
  if (!state.models.length) {
    modelGrid.innerHTML = `<div class="loading-block">The model catalog is unavailable. Reload to try again.</div>`;
    return;
  }
  const list = featuredModels();
  if (!list.length) {
    modelGrid.innerHTML = `<div class="model-empty">No models in this category yet.</div>`;
    return;
  }
  modelGrid.innerHTML = list.map((model, index) => {
    const category = getModelCategory(model);
    const image = modelArtwork(model, index);
    const mode = (model.supported_modes || []).slice(0, 2).join(" · ");
    const price = model.price_per_image ? money(model.price_per_image) : model.price_per_second ? `$${Number(model.price_per_second).toFixed(3)}/sec` : model.price_per_generation ? money(model.price_per_generation) : "Estimate before run";
    return `<article class="model-card model-card-image" style="--card-tint:${index % 2 ? "rgba(209,243,74,.11)" : "rgba(240,23,117,.17)"}">
      <img class="model-card-art" src="${escapeHtml(image)}" alt="" loading="lazy" onerror="this.remove()">
      <div class="model-card-top"><span class="model-kind">${escapeHtml(category)}</span><span class="model-provider">${escapeHtml(model.provider_display || model.provider || "Zekron")}</span></div>
      <h3>${escapeHtml(model.name || model.slug)}</h3><p>${escapeHtml(model.description || mode || "Create from a prompt with this model.")}</p>
      <div class="model-card-bottom"><span class="model-price">${escapeHtml(price)}</span><button class="button button-primary" type="button" data-action="use-model" data-model="${escapeHtml(model.slug || model.id)}">Use model <span aria-hidden="true">↗</span></button></div>
    </article>`;
  }).join("");
}

function renderPresets() {
  const selected = state.showAllPresets ? state.apps : state.apps.slice(0, 12);
  if (!selected.length) {
    presetGrid.innerHTML = `<div class="loading-block">No presets found.</div>`;
    return;
  }
  presetGrid.innerHTML = selected.map((app, index) => {
    const category = appCategory(app);
    const title = app.name || app.id;
    const image = app.cover || `/examples/${encodeURIComponent(app.id)}/card.jpg`;
    return `<article class="preset-card"><img class="preset-image" src="${escapeHtml(image)}" alt="" loading="lazy" onerror="this.style.display='none'"><div class="preset-content"><span class="preset-category">${escapeHtml(category)}</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(app.summary || "A Freefield creative starting point. Add your own direction.")}</p><button class="button button-outline" type="button" data-action="use-preset" data-app="${escapeHtml(app.id)}">Try this direction <span aria-hidden="true">↗</span></button></div></article>`;
  }).join("");
  const more = $("[data-action='show-all-presets']");
  if (more) more.textContent = state.showAllPresets ? "Show less ↑" : "View all ↗";
}

function setCategory(category) {
  state.category = category;
  $$("[data-category]").forEach((button) => {
    const selected = button.dataset.category === category;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function openAuth() {
  authDialog.showModal();
  $("#access-code").focus();
}

function updateAccountLabel() {
  const label = $("[data-account-label]");
  const dot = $(".account-dot");
  const signedIn = Boolean(accessToken());
  label.textContent = signedIn ? "Sign out" : "Sign in";
  dot.style.background = signedIn ? "var(--green)" : "var(--lime)";
}

function openGenerator({ model = "", app = null, prompt = "" } = {}) {
  if (!accessToken()) {
    state.pendingLaunch = { model, app, prompt };
    openAuth();
    return;
  }
  state.preset = app;
  state.quote = null;
  const requested = state.models.find((item) => (item.slug || item.id) === model);
  state.category = app ? appCategory(app) : (requested ? getModelCategory(requested) : state.category);
  state.selectedModel = model || bestModelFor(state.category);
  generatorError.textContent = "";
  $("[data-upload-status]").textContent = "";
  $("[data-quote-panel]").hidden = true;
  $("[data-generator-subtitle]").textContent = app ? `Starting point: ${app.name || app.id}` : "Choose a model and tune the details.";
  $("[name='preset-id']").value = app?.id || "";
  $("#generation-prompt").value = prompt || defaultPrompt(app) || "";
  populateModelSelect();
  renderDynamicFields();
  generatorDialog.showModal();
  $("#generation-prompt").focus();
}

function defaultPrompt(app) {
  if (!app) return "";
  const prompt = (app.inputs || []).find((input) => input.id === "prompt");
  return prompt?.default || app.test?.prompt || "";
}

function bestModelFor(category) {
  const matching = state.models.filter((model) => getModelCategory(model) === category);
  return (matching.find((model) => model.is_featured) || matching[0])?.slug || "";
}

function populateModelSelect() {
  const select = $("[data-model-select]");
  const category = state.preset ? appCategory(state.preset) : state.category;
  const available = state.models.filter((model) => getModelCategory(model) === category);
  const models = available.length ? available : state.models;
  select.innerHTML = `<option value="">Choose a model…</option>${models.map((model) => `<option value="${escapeHtml(model.slug || model.id)}">${escapeHtml(model.name || model.slug)}</option>`).join("")}`;
  select.value = models.some((model) => (model.slug || model.id) === state.selectedModel) ? state.selectedModel : (models[0]?.slug || models[0]?.id || "");
  state.selectedModel = select.value;
  select.onchange = () => { state.selectedModel = select.value; state.quote = null; $("[data-quote-panel]").hidden = true; renderDynamicFields(); };
}

function selectedModel() {
  return state.models.find((model) => (model.slug || model.id) === state.selectedModel);
}

function fieldControl(name, model, required) {
  const label = name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const requiredMark = required ? " *" : "";
  const mediaField = /(?:image|video|audio|frame|reference)/i.test(name) && /(?:url|image|video|audio|frame)/i.test(name);
  if (mediaField && !name.endsWith("_urls")) {
    return `<div class="dynamic-field full"><label class="field-label" for="field-${escapeHtml(name)}">${escapeHtml(label)}${requiredMark}</label><div class="upload-control"><input id="field-${escapeHtml(name)}" type="file" accept="image/*,video/*,audio/*" data-upload-field="${escapeHtml(name)}"><span data-upload-name="${escapeHtml(name)}">Choose a file or keep an existing URL</span></div><input class="field-control" type="url" placeholder="Or paste a public media URL" data-input-field="${escapeHtml(name)}"></div>`;
  }
  if (name.endsWith("_urls")) {
    return `<div class="dynamic-field full"><label class="field-label" for="field-${escapeHtml(name)}">${escapeHtml(label)}${requiredMark}</label><textarea class="field-control" id="field-${escapeHtml(name)}" rows="2" placeholder="One public URL per line" data-input-field="${escapeHtml(name)}" ${required ? "required" : ""}></textarea></div>`;
  }
  if (name === "aspect_ratio") {
    return `<div class="dynamic-field"><label class="field-label" for="field-${escapeHtml(name)}">Aspect ratio${requiredMark}</label><select class="field-control" id="field-${escapeHtml(name)}" data-input-field="${escapeHtml(name)}"><option value="1:1">Square · 1:1</option><option value="16:9">Widescreen · 16:9</option><option value="9:16">Portrait · 9:16</option><option value="4:3">Standard · 4:3</option><option value="3:4">Portrait · 3:4</option><option value="21:9">Ultrawide · 21:9</option></select></div>`;
  }
  if (name === "duration") {
    const audio = getModelCategory(model) === "audio";
    return `<div class="dynamic-field"><label class="field-label" for="field-${escapeHtml(name)}">${audio ? "Length" : "Duration"}${requiredMark}</label><input class="field-control" id="field-${escapeHtml(name)}" type="number" min="1" max="60" step="1" value="5" data-input-field="${escapeHtml(name)}" ${required ? "required" : ""}></div>`;
  }
  if (name === "resolution") {
    return `<div class="dynamic-field"><label class="field-label" for="field-${escapeHtml(name)}">Resolution${requiredMark}</label><select class="field-control" id="field-${escapeHtml(name)}" data-input-field="${escapeHtml(name)}"><option value="720p">720p</option><option value="1080p">1080p</option><option value="1K">1K</option><option value="2K">2K</option></select></div>`;
  }
  if (["generate_audio", "native_audio", "keep_audio", "sound_effects", "prompt_optimization"].includes(name)) {
    return `<label class="dynamic-field field-toggle"><span class="field-label">${escapeHtml(label)}${requiredMark}</span><input type="checkbox" data-input-field="${escapeHtml(name)}"><span class="toggle-visual" aria-hidden="true"></span></label>`;
  }
  if (["text", "lyrics", "dialogue", "negative_prompt", "custom", "gpt_description_prompt"].includes(name)) {
    return `<div class="dynamic-field full"><label class="field-label" for="field-${escapeHtml(name)}">${escapeHtml(label)}${requiredMark}</label><textarea class="field-control" id="field-${escapeHtml(name)}" rows="3" data-input-field="${escapeHtml(name)}" ${required ? "required" : ""}></textarea></div>`;
  }
  const type = name === "seed" ? "number" : "text";
  return `<div class="dynamic-field"><label class="field-label" for="field-${escapeHtml(name)}">${escapeHtml(label)}${requiredMark}</label><input class="field-control" id="field-${escapeHtml(name)}" type="${type}" data-input-field="${escapeHtml(name)}" ${required ? "required" : ""}></div>`;
}

function renderDynamicFields() {
  const model = selectedModel();
  const holder = $("[data-dynamic-fields]");
  const detail = $("[data-model-detail]");
  if (!model) { holder.innerHTML = ""; detail.innerHTML = ""; return; }
  const required = Array.isArray(model.required_fields) ? model.required_fields : [];
  const optional = Array.isArray(model.optional_fields) ? model.optional_fields : [];
  const fields = [...new Set([...required, ...optional])].filter((field) => !["prompt", "user", "metadata"].includes(field));
  holder.innerHTML = fields.map((name) => fieldControl(name, model, required.includes(name))).join("");
  $("#prompt-label").textContent = required.includes("prompt") ? "Prompt *" : "Prompt (optional)";
  detail.innerHTML = `<span>${escapeHtml(model.provider_display || model.provider || "Zekron")}</span>${model.supported_modes?.length ? `<span>${escapeHtml(model.supported_modes.slice(0, 3).join(" · "))}</span>` : ""}`;
  if (!fields.length) detail.innerHTML += "<span>Prompt based</span>";
}

async function uploadFile(file, field) {
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) throw new Error("This file is larger than 25 MB.");
  const data = new FormData();
  data.append("file", file);
  $("[data-upload-status]").textContent = "Uploading media…";
  state.uploading = true;
  try {
    const result = await api("/uploads", { method: "POST", body: data });
    const input = $(`[data-input-field="${CSS.escape(field)}"]`);
    if (input) input.value = result.url || result.data?.url || "";
    const label = $(`[data-upload-name="${CSS.escape(field)}"]`);
    if (label) label.textContent = file.name;
    $("[data-upload-status]").textContent = "Media is ready.";
    state.quote = null;
    $("[data-quote-panel]").hidden = true;
    $("[data-generate-button]").textContent = "Get estimate";
  } finally { state.uploading = false; }
}

function collectInput() {
  const input = {};
  const prompt = $("#generation-prompt").value.trim();
  if (prompt) input.prompt = prompt;
  for (const control of $$('[data-input-field]', generatorForm)) {
    const name = control.dataset.inputField;
    if (control.type === "checkbox") input[name] = control.checked;
    else if (control.value.trim()) {
      input[name] = name.endsWith("_urls") ? control.value.split(/\r?\n/).map((url) => url.trim()).filter(Boolean) : control.type === "number" ? Number(control.value) : control.value.trim();
    }
  }
  for (const required of selectedModel()?.required_fields || []) {
    const value = input[required];
    if (!Object.hasOwn(input, required) || value == null || value === "" || (Array.isArray(value) && !value.length)) {
      throw new Error(`Add the required field: ${required.replace(/_/g, " ")}.`);
    }
  }
  if (!Object.keys(input).length) throw new Error("Add a prompt or another input before continuing.");
  return input;
}

function quoteCost(response) {
  const data = response.data || response;
  const value = data.cost ?? data.estimated_cost_usd ?? data.cost_usd;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

async function requestQuote(event) {
  event.preventDefault();
  generatorError.textContent = "";
  if (state.uploading) { generatorError.textContent = "Wait for the media upload to finish."; return; }
  const button = $("[data-generate-button]");
  try {
    if (state.quote) {
      if (state.quote.cost == null) throw new Error("This model did not return a cost estimate, so this task was not started.");
      await startGeneration();
      return;
    }
    const input = collectInput();
    button.disabled = true;
    button.textContent = "Getting estimate…";
    const result = await api("/quote", { method: "POST", body: JSON.stringify({ model: state.selectedModel, input }) });
    state.quote = { cost: quoteCost(result), input };
    const panel = $("[data-quote-panel]");
    panel.hidden = false;
    panel.innerHTML = state.quote.cost == null ? "Review the model estimate, then start the generation." : `Estimated cost: <strong>$${state.quote.cost.toFixed(4)}</strong>. Your Zekron balance will be charged only after you start.`;
    button.innerHTML = state.quote.cost == null ? "Start generation <span aria-hidden=\"true\">↗</span>" : `Generate · $${state.quote.cost.toFixed(4)}`;
  } catch (error) { generatorError.textContent = error.message; }
  finally { button.disabled = false; }
}

async function startGeneration() {
  const button = $("[data-generate-button]");
  button.disabled = true;
  button.textContent = "Starting…";
  generatorError.textContent = "";
  try {
    const input = state.quote?.input || collectInput();
    const payload = { model: state.selectedModel, input, app_id: $("[name='preset-id']").value };
    if (state.quote?.cost != null) payload.max_cost_usd = state.quote.cost;
    const result = await api("/generations", { method: "POST", body: JSON.stringify(payload) });
    const job = result.data || result;
    generatorDialog.close();
    toast("Generation started. You can follow its progress in Library.");
    await loadLibrary();
    if (job.id) pollGeneration(job.id);
  } catch (error) { generatorError.textContent = error.message; }
  finally { button.disabled = false; button.innerHTML = "Get estimate"; state.quote = null; }
}

function findMedia(value, output = [], mediaField = false) {
  if (!value) return output;
  if (typeof value === "string" && /^https?:\/\//i.test(value) && (mediaField || /\.(?:png|jpe?g|webp|gif|mp4|webm|mp3|wav)(?:\?|$)/i.test(value))) output.push(value);
  else if (Array.isArray(value)) value.forEach((item) => findMedia(item, output, mediaField));
  else if (typeof value === "object") Object.entries(value).forEach(([key, item]) => findMedia(item, output, /url|file|output|image|video|audio/i.test(key)));
  return [...new Set(output)];
}

function historyCard(item) {
  const media = findMedia(item.result || item.result_payload || item.outputs)[0];
  const isVideo = /\.(?:mp4|webm)(?:\?|$)/i.test(media || "");
  const preview = media ? (isVideo ? `<video src="${escapeHtml(media)}" controls preload="metadata"></video>` : `<a href="${escapeHtml(media)}" target="_blank" rel="noreferrer"><img src="${escapeHtml(media)}" alt="Generated result" loading="lazy"></a>`) : `<span class="empty-mark">F</span>`;
  const prompt = item.prompt || item.request?.prompt || item.request_payload?.input?.prompt || "Your generation";
  return `<article class="history-card"><div class="history-media">${preview}</div><div class="history-info"><h3>${escapeHtml(item.model_name || item.model || "Generation")}</h3><p>${escapeHtml(prompt)}</p><div class="history-meta"><span class="status-pill ${escapeHtml(item.status || "processing")}">${escapeHtml(item.status || "processing")}</span><span>${escapeHtml(item.created_at || "")}</span></div></div></article>`;
}

async function loadLibrary() {
  if (!accessToken()) {
    libraryGrid.innerHTML = `<div class="empty-state"><span class="empty-mark">F</span><strong>Your next creation goes here.</strong><span>Sign in to see generation history.</span></div>`;
    return;
  }
  try {
    const result = await api("/generations?limit=12");
    const rows = result.data || result.generations || [];
    libraryGrid.innerHTML = rows.length ? rows.map(historyCard).join("") : `<div class="empty-state"><span class="empty-mark">F</span><strong>Nothing here yet.</strong><span>Start a generation and it will show up here.</span></div>`;
  } catch (error) {
    if (/unauthorized/i.test(error.message)) { sessionStorage.removeItem(tokenKey); updateAccountLabel(); }
    libraryGrid.innerHTML = `<div class="empty-state"><strong>Library is unavailable.</strong><span>${escapeHtml(error.message)}</span></div>`;
  }
}

async function pollGeneration(id) {
  if (state.polling.has(id)) return;
  state.polling.add(id);
  let attempts = 0;
  while (attempts < 90) {
    attempts += 1;
    await new Promise((resolve) => window.setTimeout(resolve, 5000));
    try {
      const result = await api(`/generations/${encodeURIComponent(id)}`);
      const item = result.data || result;
      if (["success", "succeeded", "completed", "failed", "cancelled"].includes(String(item.status).toLowerCase())) {
        toast(String(item.status).toLowerCase() === "failed" ? "The generation failed. Review the details in Library." : "Your creation is ready.", String(item.status).toLowerCase() === "failed" ? "error" : "");
        await loadLibrary();
        break;
      }
      if (attempts % 3 === 0) await loadLibrary();
    } catch { if (attempts % 3 === 0) await loadLibrary(); }
  }
  state.polling.delete(id);
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  const error = $("[data-auth-error]");
  const button = $("[data-auth-form] button[type='submit']");
  error.textContent = "";
  button.disabled = true;
  try {
    const result = await api("/auth/login", { method: "POST", body: JSON.stringify({ passcode: $("#access-code").value }) });
    sessionStorage.setItem(tokenKey, result.token || result.data?.token || "");
    authDialog.close();
    updateAccountLabel();
    await loadLibrary();
    const pending = state.pendingLaunch;
    state.pendingLaunch = null;
    if (pending) openGenerator(pending);
    toast("Studio unlocked.");
  } catch (err) { error.textContent = err.message; }
  finally { button.disabled = false; }
}

async function loadData() {
  try {
    const appsPromise = fetch("/apps.json", { headers: { Accept: "application/json" } }).then((r) => r.ok ? r.json() : { apps: [] });
    const [apps, modelResponse] = await Promise.all([appsPromise, api("/models")]);
    state.apps = apps.apps || [];
    state.models = modelResponse.data || modelResponse.models || [];
    renderModels();
    renderPresets();
    populateModelSelect();
    renderDynamicFields();
  } catch (error) {
    modelGrid.innerHTML = `<div class="loading-block">${escapeHtml(error.message)} Check the studio connection and reload.</div>`;
    presetGrid.innerHTML = `<div class="loading-block">Freefield presets could not be loaded.</div>`;
  }
  updateAccountLabel();
  await loadLibrary();
}

document.addEventListener("click", (event) => {
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (action === "new-generation") openGenerator();
  if (action === "quick-generate") openGenerator({ prompt: $("#quick-prompt").value.trim() });
  if (action === "use-model") openGenerator({ model: event.target.closest("[data-model]").dataset.model });
  if (action === "use-preset") {
    const app = state.apps.find((item) => item.id === event.target.closest("[data-app]").dataset.app);
    if (app) openGenerator({ app, prompt: defaultPrompt(app) });
  }
  if (action === "show-all-presets") { state.showAllPresets = !state.showAllPresets; renderPresets(); }
  if (action === "account") {
    if (accessToken()) { sessionStorage.removeItem(tokenKey); updateAccountLabel(); loadLibrary(); toast("Signed out."); }
    else openAuth();
  }
  if (action === "refresh-library") loadLibrary();
  if (action === "cancel-generator") generatorDialog.close();
  if (action === "random-prompt") {
    const examples = ["A quiet street just after rain, reflected neon, candid film photograph", "A tiny greenhouse on the roof of a city building at sunrise", "An elegant glass perfume bottle photographed like a music video still", "A curious fox in a paper theater, rich colors and hand-cut textures"];
    $("#quick-prompt").value = examples[Math.floor(Math.random() * examples.length)];
  }
  if (action === "mobile-menu") {
    const nav = $(".main-nav");
    const open = nav.classList.toggle("is-open");
    event.target.closest("button").setAttribute("aria-expanded", String(open));
  }
});

$("[data-category-switch]").addEventListener("click", (event) => {
  const button = event.target.closest("[data-category]");
  if (!button) return;
  setCategory(button.dataset.category);
  const model = $("[data-model-filter='" + CSS.escape(button.dataset.category) + "']");
  if (model) model.click();
});

$("[data-model-filters]").addEventListener("click", (event) => {
  const button = event.target.closest("[data-model-filter]");
  if (!button) return;
  state.filter = button.dataset.modelFilter;
  $$('[data-model-filter]').forEach((item) => {
    const active = item === button;
    item.classList.toggle("is-selected", active);
    item.setAttribute("aria-pressed", String(active));
  });
  renderModels();
});

generatorForm.addEventListener("submit", requestQuote);
generatorForm.addEventListener("input", (event) => {
  if (event.target.matches("button[type='submit']")) return;
  state.quote = null;
  $("[data-quote-panel]").hidden = true;
  $("[data-generate-button]").textContent = "Get estimate";
});
generatorForm.addEventListener("change", (event) => {
  if (event.target.matches("button[type='submit']")) return;
  state.quote = null;
  $("[data-quote-panel]").hidden = true;
  $("[data-generate-button]").textContent = "Get estimate";
});
$("[data-auth-form]").addEventListener("submit", handleAuthSubmit);
$("[data-dynamic-fields]").addEventListener("change", async (event) => {
  const input = event.target.closest("[data-upload-field]");
  if (!input || !input.files?.[0]) return;
  try { await uploadFile(input.files[0], input.dataset.uploadField); }
  catch (error) { $("[data-upload-status]").textContent = error.message; }
});
$("#quick-prompt").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); openGenerator({ prompt: event.currentTarget.value.trim() }); } });

if (!apiBase) toast("Service connection is not configured yet.", "error");
loadData();
