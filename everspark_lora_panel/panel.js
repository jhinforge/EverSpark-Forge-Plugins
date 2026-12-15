(() => {
  const words = (en, cn) => document.documentElement.lang.toLowerCase().startsWith("zh") ? cn : en;
  const storageKey = "everspark-lora-catalog-state";
  const filters = {q: "", category: "", model: "", pod: "", notes: "", integrity: "", missingCache: false};
  const defaults = {...filters, sort: "category", pageSize: 50, page: 1, showPreview: true};
  const fields = ["category", "model_support", "trigger_words", "download_url", "effect", "notes"];
  const value = (field) => Array.isArray(field) ? field.map(value).join(" / ") : String(field ?? "");
  const list = (field, separators) => (Array.isArray(field) ? field : value(field).split(separators)).map(value).map((s) => s.trim()).filter(Boolean);
  const category = (row) => list(row.category, /$/);
  const models = (row) => list(row.model_support, /[/,，、|]/);
  const norm = (field) => value(field).trim().toLowerCase();
  const blank = (field) => Array.isArray(field) ? field.every(blank) : !norm(field);
  const loaded = (row) => norm(row.pod_loaded) === "true";

  function create(tag, label, className) {
    const element = document.createElement(tag);
    if (label) element.textContent = label;
    if (className) element.className = className;
    if (tag === "button") element.type = "button";
    return element;
  }

  function media(row, kind) {
    return "/api/plugins/lora/media?" + new URLSearchParams({id: row.id, kind, library: row.library || "lora"});
  }

  function attachPicture(parent, row, preferred, description) {
    const alternatives = (preferred === "preview" ? ["preview", "thumbnail"] : ["thumbnail", "preview"])
      .filter((kind) => row[kind]);
    if (!alternatives.length) return;
    const image = create("img");
    image.alt = description;
    if (preferred === "thumbnail") image.loading = "lazy";
    function loadNext() {
      const kind = alternatives.shift();
      if (kind) image.src = media(row, kind);
      else image.remove();
    }
    image.onerror = loadNext;
    parent.append(image);
    loadNext();
  }

  const modelApi = "/api/plugins/lora/models/";
  const civitaiPage = /^https:\/\/(?:www\.)?civitai\.(?:com|red)\/models\/\d+/i;
  const postModel = (api, action, body) => api(modelApi + action, {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body),
  });

  function makeTransferFeedback() {
    const box = create("div", "", "lora-transfer");
    const status = create("p", "", "section-copy");
    status.setAttribute("role", "status");
    const bar = create("progress");
    const metrics = create("p", "", "section-copy");
    const cleanup = create("p", "", "section-copy");
    cleanup.setAttribute("role", "status");
    bar.hidden = metrics.hidden = cleanup.hidden = true;
    box.append(status, bar, metrics, cleanup);
    return {box, status, bar, metrics, cleanup};
  }

  function transferSize(bytes) {
    for (const [scale, unit] of [[1e9, "GB"], [1e6, "MB"], [1e3, "KB"]]) {
      if (bytes >= scale) return `${(bytes / scale).toFixed(1)} ${unit}`;
    }
    return `${bytes} B`;
  }

  async function archiveModel(api, library, id, source, feedback) {
    const {status, bar, metrics, cleanup} = feedback;
    cleanup.hidden = true;
    const labels = {
      choosing: words("Choose a local model file…", "请选择本地模型文件…"),
      downloading: words("Downloading model weights", "正在下载模型权重"),
      uploading: words("Uploading model weights", "正在上传模型权重"),
      verifying: words("Verifying the cloud copy…", "正在校验云端文件…"),
      cleaning: words("Removing temporary model weights…", "正在清理临时模型文件…"),
    };
    function render(job) {
      const transferring = job.stage === "downloading" || job.stage === "uploading";
      const label = job.stage === "uploading" && job.remote
        ? words(`Uploading to ${job.remote}`, `正在上传到 ${job.remote}`) : labels[job.stage];
      status.textContent = label;
      bar.hidden = job.stage === "choosing";
      bar.removeAttribute("value");
      bar.setAttribute("aria-label", label);
      metrics.hidden = true;
      if (!transferring || !job.progress || !Number.isFinite(job.progress.bytes)) return;
      const {bytes, total_bytes: total, bytes_per_second: speed} = job.progress;
      let amount = transferSize(bytes);
      if (Number.isFinite(total) && total > 0) {
        bar.max = total;
        bar.value = Math.min(bytes, total);
        status.textContent += ` · ${Math.floor(bar.value / total * 100)}%`;
        amount += ` / ${transferSize(total)}`;
      }
      metrics.textContent = speed > 0 ? `${amount} · ${transferSize(speed)}/s` : amount;
      metrics.hidden = false;
    }
    render({stage: source === "local" ? "choosing" : "downloading"});
    try {
      let job = await postModel(api, "upload", {library, id, source});
      while (Object.hasOwn(labels, job.stage)) {
        render(job);
        await new Promise((resolve) => setTimeout(resolve, 500));
        job = await api(modelApi + "upload?" + new URLSearchParams({job_id: job.job_id}));
      }
      if (job.stage === "failed") throw new Error(job.error);
      status.textContent = job.cancelled ? words("File selection cancelled.", "已取消选择文件。")
        : words(`Archived to ${job.destination}`, `已归档至 ${job.destination}`);
      if (job.cleanup === "done" || (source === "civitai" && !job.cancelled && !job.cleanup_pending && !job.cleanup)) {
        cleanup.textContent = words("Temporary model weights removed.", "临时模型文件已清理。");
        cleanup.hidden = false;
      } else if (job.cleanup === "failed" || job.cleanup_pending) {
        cleanup.textContent = words("Could not remove the temporary model weights.", "临时模型文件未能清理。");
        cleanup.hidden = false;
      }
      return !job.cancelled;
    } finally {
      bar.hidden = metrics.hidden = true;
    }
  }

  async function checkMissingNotes(root, api) {
    const label = words("Check for missing notes", "检查缺失笔记");
    const dialog = create("dialog", "", "lora-catalog-dialog lora-delete-dialog");
    dialog.setAttribute("aria-label", label);
    const heading = create("div", "", "section-toolbar lora-detail-heading");
    const close = create("button", words("Close", "关闭"), "ghost-button");
    heading.append(create("h3", label), close);
    close.onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    const status = create("p", words("Comparing cloud models with local notes…", "正在比对云端模型和本地笔记…"), "section-copy");
    status.setAttribute("role", "status");
    dialog.append(heading, status);
    root.append(dialog);
    dialog.showModal();
    try {
      const data = await api(modelApi + "missing-notes");
      status.textContent = words(
        `Cloud models: ${data.total} · With notes: ${data.matched} · Missing notes: ${data.missing.length}`,
        `云端模型 ${data.total} 个 · 已有笔记 ${data.matched} 个 · 缺失笔记 ${data.missing.length} 个`,
      );
      const target = create("p", data.target, "section-copy");
      target.style.overflowWrap = "anywhere";
      dialog.append(target);
      if (data.missing.length) {
        const list = create("ul");
        list.style.overflowWrap = "anywhere";
        for (const filename of data.missing) list.append(create("li", filename));
        dialog.append(list);
      }
    } catch (error) {
      status.textContent = words(`Check failed. ${error.message}`, `检查失败。${error.message}`);
    }
  }

  async function openUploadSettings(root, api) {
    const dialog = create("dialog", "", "lora-catalog-dialog lora-catalog-import");
    const form = create("form");
    const heading = create("div", "", "section-toolbar");
    const close = create("button", words("Close", "关闭"), "ghost-button");
    heading.append(create("h3", words("Model upload settings", "模型上传设置")), close);
    close.onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    const feedback = create("p", words("Loading cloud connections…", "正在读取云端连接…"), "section-copy");
    feedback.setAttribute("role", "status");
    form.append(heading, feedback);
    dialog.append(form);
    root.append(dialog);
    dialog.showModal();
    try {
      const data = await api(modelApi + "settings");
      const grid = create("div", "", "lora-catalog-import-fields");
      const inputs = {};
      for (const [kind, label] of [["lora", "LoRA"], ["checkpoints", "Checkpoints"]]) {
        const saved = data.targets[kind] || "";
        const separator = saved.indexOf(":");
        const savedRemote = separator < 0 ? "" : saved.slice(0, separator);
        const select = create("select");
        const remote = create("label", words(`${label} connection`, `${label} 连接`));
        select.add(new Option(words("Select a cloud connection", "请选择云端连接"), ""));
        for (const name of data.remotes) select.add(new Option(name, name));
        if (savedRemote && !data.remotes.includes(savedRemote)) {
          select.add(new Option(words(`${savedRemote} (unavailable)`, `${savedRemote}（不可用）`), savedRemote));
        }
        select.value = savedRemote;
        remote.append(select);
        const folder = create("label", words(`${label} bucket / directory`, `${label} 桶名 / 目录`));
        const input = create("input");
        input.value = separator < 0 ? "" : saved.slice(separator + 1);
        input.placeholder = "bucket/models/" + kind;
        input.spellcheck = false;
        folder.append(input);
        grid.append(remote, folder);
        inputs[kind] = [select, input];
      }
      const save = create("button", words("Save upload destinations", "保存上传目标"), "primary-button");
      save.type = "submit";
      form.insertBefore(grid, feedback);
      form.append(save);
      feedback.textContent = data.remotes.length ? "" : words(
        "Enable an imported connection in Cloud storage first.", "请先在云端存储中启用已导入的连接。");
      form.onsubmit = async (event) => {
        event.preventDefault();
        const targets = {};
        for (const [kind, [remote, dir]] of Object.entries(inputs)) {
          if (Boolean(remote.value) !== Boolean(dir.value.trim())) {
            feedback.textContent = words(`Choose both a connection and a directory for ${kind}, or clear both.`,
              `请同时填写 ${kind} 的连接和目录，或将两项都清空。`);
            return;
          }
          targets[kind] = remote.value ? `${remote.value}:${dir.value.trim()}` : "";
        }
        save.disabled = true;
        try {
          await postModel(api, "settings", targets);
          feedback.textContent = words("Upload destinations saved.", "上传目标已保存。");
        } catch (error) {
          feedback.textContent = error.message;
        } finally { save.disabled = false; }
      };
    } catch (error) {
      feedback.textContent = error.message;
    }
  }

  function describe(row, checkpoint) {
    const categories = category(row);
    const support = models(row);
    const marks = checkpoint ? (loaded(row) ? "downloaded 已下载" : "not downloaded 未下载") : loaded(row) ? "pod_loaded pod loaded 当前pod已加载" : "pod_unloaded pod unloaded 当前pod未加载";
    return {
      row, categories, support,
      notes: blank(row.notes) ? "missing" : ["无", "none", "n/a", "na"].includes(norm(row.notes)) ? "none" : "has",
      missing: (checkpoint ? ["model_support", "download_url", "notes"] : fields).filter((key) => {
        if (key === "category") return !categories.length;
        if (key === "model_support") return !support.length;
        return blank(row[key]);
      }),
      search: norm([row.title, row.lora_name, row.lora_version, row.effect, row.trigger_words,
        ...support, ...categories, row.download_url, row.notes, row.POSITIVE, row.NEGATIVE, marks]),
    };
  }

  function loadState(key = storageKey) {
    const state = {...defaults};
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      for (const [key, initial] of Object.entries(defaults)) {
        if (typeof saved?.[key] === typeof initial) state[key] = saved[key];
      }
    } catch (_) { /* Storage may be unavailable. */ }
    return state;
  }

  function mount(root, items, api, canImport, canDelete, checkpoint, panelRoot = root, canUpload = false) {
    const key = checkpoint ? storageKey + "-checkpoints" : storageKey;
    const entries = items.map((row) => describe(checkpoint ? {
      ...row, library: "checkpoints", lora_name: row.model_name, lora_version: row.model_version,
      model_support: row.base_model, effect: row.style, pod_loaded: row.tested,
    } : row, checkpoint));
    const state = loadState(key);
    const loadedText = checkpoint ? words("Downloaded", "已下载") : words("Pod loaded", "Pod 已加载");
    const unloadedText = checkpoint ? words("Not downloaded", "未下载") : words("Not loaded", "未加载");
    const modelText = checkpoint ? words("Base architecture", "基底") : words("Base model", "支持模型");
    const compare = (a, b) => a.localeCompare(b, "zh-Hans-CN");
    const stats = create("div", "", "lora-catalog-stats");
    const controls = create("div", "", "lora-catalog-controls");
    const status = create("p", "", "section-copy");
    status.setAttribute("aria-live", "polite");
    const wrapper = create("div", "", "lora-catalog-scroll");
    const table = create("table", "", "lora-catalog-table");
    const header = table.createTHead().insertRow();
    const tbody = table.createTBody();
    wrapper.append(table);
    const pager = create("div", "", "lora-catalog-pager");
    const detail = create("dialog", "", "lora-catalog-dialog");
    detail.setAttribute("aria-label", words("Model details", "模型详情"));
    const hover = create("div", "", "lora-catalog-hover");
    hover.hidden = true;
    hover.setAttribute("aria-hidden", "true");

    let hoverPosition;
    const search = create("input");
    search.type = "search";
    search.placeholder = checkpoint ? words("Search checkpoints and notes", "搜索 Checkpoints 和备注")
      : words("Search models, notes, and trigger words", "搜索模型、备注和触发词");
    search.setAttribute("aria-label", search.placeholder);
    search.value = state.q;
    search.oninput = () => update({q: search.value, missingCache: false});
    controls.append(search);

    const selects = {};
    const choices = (key) => [...new Set(entries.flatMap((entry) => entry[key]))].sort(compare).map((v) => [v, v]);
    function select(key, label, items) {
      const input = create("select");
      input.setAttribute("aria-label", label);
      for (const [id, caption] of items) input.add(new Option(caption, id));
      input.value = state[key];
      if (input.selectedIndex < 0) input.value = defaults[key];
      state[key] = key === "pageSize" ? Number(input.value) : input.value;
      input.onchange = () => update({
        [key]: key === "pageSize" ? Number(input.value) : input.value,
        missingCache: key in filters ? false : state.missingCache,
      });
      selects[key] = input;
      controls.append(input);
    }
    select("category", words("Category", "分类"), [["", words("All categories", "所有分类")], ...choices("categories")]);
    select("model", modelText, [["", checkpoint ? words("All base models", "所有基底") : words("All base models", "所有支持模型")], ...choices("support")]);
    select("pod", checkpoint ? words("Download status", "下载状态") : words("Pod status", "Pod 状态"), [
      ["", words("All states", "所有状态")], ["loaded", loadedText], ["unloaded", unloadedText]]);
    select("notes", words("Notes status", "备注状态"), [
      ["", words("All notes", "所有备注")], ["has", words("Has notes", "有备注")],
      ["missing", words("Blank notes", "备注为空")], ["none", words("Explicitly none", "明确标记为无")]]);
    select("integrity", words("Field completeness", "字段完整性"), [
      ["", words("All records", "所有条目")], ["any", words("Any missing field", "任意字段缺失")],
      ...(!checkpoint ? [["category", words("Missing category", "缺分类")], ["trigger_words", words("Missing trigger words", "缺触发词")],
        ["effect", words("Missing effect", "缺效果")]] : []),
      ["model_support", words("Missing base model", "缺基底")], ["download_url", words("Missing download URL", "缺下载链接")],
      ["notes", words("Missing notes", "缺备注")]]);
    select("sort", words("Sort", "排序"), [
      ["category", checkpoint ? words("Category, then model name", "按分类、模型名") : words("Category, then filename", "按分类、文件名")],
      ["filename", words("Filename", "按文件名")], ["model", modelText],
      ["pod", checkpoint ? words("Downloaded first", "已下载优先") : words("Pod loaded first", "Pod 已加载优先")],
      ["newest", words("Recently modified", "最近修改优先")], ["oldest", words("Oldest modified", "最早修改优先")]]);
    select("pageSize", words("Rows per page", "每页条数"), [25, 50, 100].map((size) => [size, String(size)]));

    function toggle(key, caption) {
      const label = create("label", "", "lora-catalog-toggle");
      const input = create("input");
      input.type = "checkbox";
      input.checked = state[key];
      input.onchange = () => {
        state[key] = input.checked;
        render();
      };
      label.append(input, document.createTextNode(caption));
      controls.append(label);
    }
    toggle("showPreview", words("Show previews", "显示预览"));

    const first = create("button", words("First", "首页"), "ghost-button");
    const previous = create("button", words("Previous", "上一页"), "ghost-button");
    const next = create("button", words("Next", "下一页"), "ghost-button");
    const last = create("button", words("Last", "末页"), "ghost-button");
    const pageLabel = create("span");
    pager.append(first, previous, pageLabel, next, last);
    root.replaceChildren(stats, controls, status, wrapper, pager, detail, hover);
    if (canImport) {
      const actions = create("div", "", "lora-catalog-import-actions");
      const start = create("button", words("Add LoRA", "录入 LoRA"), "primary-button");
      actions.append(start);
      root.prepend(actions);
      start.onclick = async () => {
        start.disabled = true;
        try {
          const {categories} = await api("/api/plugins/lora/import/schema");
          showImport(panelRoot, api, categories, canUpload);
        } catch (error) {
          status.textContent = error.message;
        } finally {
          start.disabled = false;
        }
      };
    }

    function hideHover() {
      hover.hidden = true;
      hoverPosition = null;
      hover.replaceChildren();
    }

    function show(row) {
      hideHover();
      const heading = create("div", "", "section-toolbar lora-detail-heading");
      const close = create("button", words("Close", "关闭"), "ghost-button");
      close.onclick = () => detail.close();
      const actions = create("div", "", "lora-detail-actions");
      const menu = create("details", "", "lora-detail-menu");
      const trigger = create("summary", words("More actions ⋯", "更多操作 ⋯"), "ghost-button");
      const menuItems = create("div", "", "lora-detail-menu-item");
      menu.append(trigger, menuItems);
      const transfer = makeTransferFeedback();
      if (canUpload) {
        const upload = (label, source) => {
          const button = create("button", label, "ghost-button");
          button.onclick = async () => {
            menu.open = false;
            trigger.hidden = close.disabled = true;
            try {
              await archiveModel(api, checkpoint ? "checkpoints" : "lora", row.id, source, transfer);
            } catch (error) {
              transfer.status.textContent = error.message;
            } finally { trigger.hidden = close.disabled = false; }
          };
          menuItems.append(button);
        };
        upload(words("Upload local model file…", "上传本地模型文件…"), "local");
        if (civitaiPage.test(value(row.download_url))) {
          upload(words("Download and archive from Civitai", "从 Civitai 下载并上传"), "civitai");
        }
      }
      detail.oncancel = (event) => { if (close.disabled) event.preventDefault(); };
      if (canDelete) {
        const remove = create("button", words("Delete permanently…", "永久删除…"), "ghost-button lora-danger-action");
        remove.onclick = () => {
          menu.open = false;
          void confirmDeletion(panelRoot, detail, row, api);
        };
        menuItems.append(remove);
      } else if (!checkpoint) {
        menuItems.append(create("p", words("Update and restart the EverSpark Forge client to enable deletion.",
          "更新并重启 EverSpark Forge 客户端后，即可使用永久删除。")));
      }
      if (!checkpoint || canUpload) actions.append(menu);
      actions.append(close);
      heading.append(create("h3", value(row.title)), actions);
      const info = create("dl");
      for (const [key, label] of [
        ["lora_name", words("Original model name", "模型原名")],
        ["id", words("Note", "笔记")], ["lora_version", words("Version", "版本")],
        ["category", words("Category", "分类")],
        ["model_support", modelText], ["effect", checkpoint ? words("Style", "风格") : words("Effect", "效果")],
        ...(checkpoint ? [["POSITIVE", words("Positive prompt", "正向提示词")], ["NEGATIVE", words("Negative prompt", "反向提示词")]]
          : [["trigger_words", words("Trigger words", "触发词")]]),
        ["notes", words("Notes", "备注")], ["download_url", words("Download URL", "下载链接")],
      ]) {
        if (blank(row[key])) continue;
        const entry = create("dd", value(row[key]));
        if (key === "POSITIVE" || key === "NEGATIVE") {
          const copy = create("button", words("Copy", "复制"), "ghost-button");
          copy.setAttribute("aria-label", words("Copy ", "复制") + label);
          copy.onclick = async () => {
            try {
              await navigator.clipboard.writeText(value(row[key]));
              copy.textContent = words("Copied", "已复制");
            } catch (_) {
              copy.textContent = words("Copy failed", "复制失败");
            }
          };
          entry.append(document.createElement("br"), copy);
        }
        info.append(create("dt", label), entry);
      }
      const source = create("details");
      source.append(create("summary", words("View Markdown", "查看 Markdown 原文")));
      const raw = create("pre");
      source.append(raw);
      source.ontoggle = async () => {
        if (!source.open || raw.dataset.loaded) return;
        raw.dataset.loaded = "true";
        raw.textContent = words("Loading…", "读取中…");
        try {
          const result = await fetch(media(row, "note"), {cache: "no-store"});
          if (!result.ok) throw new Error("Note unavailable");
          raw.textContent = await result.text();
        } catch (_) {
          delete raw.dataset.loaded;
          raw.textContent = words("Could not read this note.", "无法读取该笔记。");
        }
      };
      detail.replaceChildren(heading, transfer.box, info);
      if (row.preview_count > 1) {
        const gallery = create("div", "", "lora-catalog-gallery");
        gallery.setAttribute("role", "group");
        gallery.setAttribute("aria-label", words("Model images", "模型图片"));
        for (let index = 0; index < row.preview_count; index++) {
          const image = create("img");
          image.alt = `${value(row.title)} (${index + 1} / ${row.preview_count})`;
          image.loading = "lazy";
          image.onerror = () => image.replaceWith(create("p", words("Image could not be loaded.", "图片无法加载。"), "section-copy"));
          image.src = media(row, `preview:${index}`);
          gallery.append(image);
        }
        detail.append(gallery);
      } else {
        attachPicture(detail, row, "preview", value(row.title));
      }
      detail.append(source);
      detail.showModal();
    }

    function moveHover(event) {
      hoverPosition = event;
      const box = hover.getBoundingClientRect();
      let x = event.clientX + 16;
      if (x + box.width + 12 > window.innerWidth) x = event.clientX - box.width - 16;
      hover.style.left = Math.max(12, x) + "px";
      hover.style.top = Math.max(12, Math.min(event.clientY + 12, window.innerHeight - box.height - 12)) + "px";
    }

    function update(change) {
      Object.assign(state, change, {page: 1});
      search.value = state.q;
      for (const [key, input] of Object.entries(selects)) input.value = state[key];
      render();
    }

    const count = (predicate) => entries.filter(predicate).length;
    const total = entries.length;
    const podCount = count(({row}) => loaded(row));
    const notesCount = count(({notes}) => notes === "has");
    const blankNotes = count(({notes}) => notes === "missing");
    const noneNotes = total - notesCount - blankNotes;
    const incomplete = count(({missing}) => missing.length);
    const cached = count(({row}) => row.thumbnail);
    const noImage = count(({row}) => !(row.image_reference ?? row.preview));

    function card(caption, number, sub, action) {
      const element = create(action ? "button" : "div", "", "lora-catalog-stat");
      element.append(create("span", caption), create("strong", String(number)));
      if (sub) element.append(create("small", sub));
      if (action) element.onclick = action;
      return element;
    }
    const current = card(words("Shown / total", "当前 / 总数"), "", words("Reset filters", "重置筛选"), () => update(filters));
    const cache = card(words("Thumbnail cache", "缩略图缓存"), `${cached} / ${total}`, words(`Missing ${total - cached}`, `缺失 ${total - cached}`),
      cached < total ? () => update({missingCache: !state.missingCache}) : null);
    stats.append(current,
      card(loadedText, podCount, `${unloadedText} ${total - podCount}`, () => update({pod: "loaded", missingCache: false})),
      card(words("Has notes", "有备注"), notesCount, words(`Explicitly none ${noneNotes}`, `明确为无 ${noneNotes}`), () => update({notes: "has", missingCache: false})),
      card(words("Blank notes", "备注为空"), blankNotes, "", () => update({notes: "missing", missingCache: false})),
      card(words("Incomplete fields", "字段缺失"), incomplete, "", () => update({integrity: "any", missingCache: false})),
      cache, card(words("No image reference", "无原图引用"), noImage));

    const sortOrders = {
        category: (a, b) => compare(a.categories[0] || "", b.categories[0] || "")
          || (checkpoint ? compare(value(a.row.lora_name), value(b.row.lora_name)) : 0),
        filename: () => 0,
        model: (a, b) => compare(value(a.support), value(b.support)),
        pod: (a, b) => Number(loaded(b.row)) - Number(loaded(a.row)),
        newest: (a, b) => (b.row.modified || 0) - (a.row.modified || 0),
        oldest: (a, b) => (a.row.modified || 0) - (b.row.modified || 0),
    };

    function sort(a, b) {
      return sortOrders[state.sort](a, b) || compare(a.row.title, b.row.title) || compare(a.row.id, b.row.id);
    }

    function render() {
      hideHover();
      const terms = norm(state.q).split(/\s+/).filter(Boolean);
      const filtered = entries.filter(({row, categories, support, notes, missing, search}) =>
        (!state.category || categories.includes(state.category)) &&
        (!state.model || support.includes(state.model)) &&
        (!state.pod || loaded(row) === (state.pod === "loaded")) &&
        (!state.notes || notes === state.notes) &&
        (!state.integrity || (state.integrity === "any" ? missing.length : missing.includes(state.integrity))) &&
        (!state.missingCache || !row.thumbnail) &&
        terms.every((term) => search.includes(term))).sort(sort);
      const pages = Math.max(1, Math.ceil(filtered.length / state.pageSize));
      state.page = Math.min(pages, Math.max(1, Math.trunc(state.page)));
      const shown = filtered.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);
      current.querySelector("strong").textContent = `${filtered.length} / ${total}`;
      if (cached < total) cache.setAttribute("aria-pressed", String(state.missingCache));
      status.textContent = filtered.length ? words(`${shown.length} on this page`, `本页 ${shown.length} 个模型`)
        : total ? words("No models match the filters.", "没有符合条件的模型。") : words("No model notes found in this folder.", "所选目录里没有模型笔记。");

      const columns = [
        ...(state.showPreview ? [words("Preview", "预览")] : []),
        words("Filename", "文件名"), ...(checkpoint ? [modelText, words("Category", "分类"), words("Style", "风格"), loadedText]
          : [words("Category", "分类"), modelText, loadedText, words("Effect", "效果")]),
      ];
      header.replaceChildren(...columns.map((caption) => {
        const cell = create("th", caption);
        cell.scope = "col";
        return cell;
      }));
      tbody.replaceChildren();
      for (const {row, categories, support} of shown) {
        const line = tbody.insertRow();
        if (state.showPreview) {
          const cell = line.insertCell();
          if (row.thumbnail || row.preview) {
            const button = create("button", "", "lora-catalog-preview");
            button.setAttribute("aria-label", words("Open ", "打开 ") + value(row.title));
            attachPicture(button, row, "thumbnail", "");
            button.onclick = () => show(row);
            button.onpointerenter = (event) => {
              if (event.pointerType === "touch") return;
              hideHover();
              attachPicture(hover, row, "preview", "");
              const image = hover.querySelector("img");
              image.onload = () => {
                if (hoverPosition && hover.contains(image)) moveHover(hoverPosition);
              };
              hover.hidden = false;
              moveHover(event);
            };
            button.onpointermove = moveHover;
            button.onpointerleave = hideHover;
            cell.append(button);
          } else cell.textContent = "—";
        }
        const name = create("button", value(row.title), "ghost-button");
        name.onclick = () => show(row);
        line.insertCell().append(name);
        const stateText = loaded(row) ? (checkpoint ? loadedText : words("Loaded", "已加载")) : "—";
        const cells = checkpoint ? [support, categories, row.effect, stateText] : [categories, support, stateText, row.effect];
        for (const field of cells) {
          line.insertCell().textContent = value(field) || "—";
        }
      }
      pageLabel.textContent = `${state.page} / ${pages}`;
      first.disabled = previous.disabled = state.page <= 1;
      next.disabled = last.disabled = state.page >= pages;
      last.onclick = () => { state.page = pages; render(); };
      try { localStorage.setItem(key, JSON.stringify(state)); } catch (_) { /* Storage may be unavailable. */ }
    }
    first.onclick = () => { state.page = 1; render(); };
    previous.onclick = () => { state.page--; render(); };
    next.onclick = () => { state.page++; render(); };
    render();
  }

  async function confirmDeletion(root, detail, row, api) {
    const dialog = create("dialog", "", "lora-catalog-dialog lora-delete-dialog");
    const title = create("h3", words("Delete LoRA permanently?", "永久删除 LoRA？"));
    dialog.setAttribute("aria-label", title.textContent);
    const name = create("p", value(row.title));
    const summary = create("p", words("Checking files…", "正在核对文件…"), "section-copy");
    summary.setAttribute("role", "status");
    const cancel = create("button", words("Cancel", "取消"), "ghost-button");
    cancel.autofocus = true;
    cancel.onclick = () => dialog.close();
    const remove = create("button", words("Delete permanently", "永久删除"), "ghost-button lora-danger-action");
    remove.disabled = true;
    const actions = create("div", "", "lora-delete-actions");
    actions.append(cancel, remove);
    dialog.append(title, name, summary, actions);
    dialog.onclose = () => dialog.remove();
    root.append(dialog);
    dialog.showModal();
    cancel.focus();

    const post = (action, fields) => api("/api/plugins/lora/delete/" + action, {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({id: row.id, ...fields}),
    });

    try {
      const plan = await post("preview");
      if (!dialog.open) return;
      summary.textContent = words(
        `${plan.notes} Markdown note, ${plan.previews} previews, ${plan.thumbnails} thumbnails. This cannot be undone.`,
        `${plan.notes} 个 Markdown 笔记、${plan.previews} 张预览图、${plan.thumbnails} 张缩略图。删除后无法恢复。`);
      if (plan.kept_previews || plan.kept_thumbnails) {
        const retained = create("p", words(
          `Keeping ${plan.kept_previews} shared previews and ${plan.kept_thumbnails} thumbnails whose ownership is uncertain.`,
          `保留 ${plan.kept_previews} 张共享预览图，以及 ${plan.kept_thumbnails} 张归属不明确的缩略图。`), "section-copy");
        actions.before(retained);
      }
      remove.disabled = false;
      let deleting = false;
      dialog.addEventListener("cancel", (event) => { if (deleting) event.preventDefault(); });
      remove.onclick = async () => {
        deleting = true;
        cancel.disabled = remove.disabled = true;
        summary.textContent = words("Deleting…", "正在删除…");
        let result;
        try {
          result = await post("commit", {token: plan.token});
        } catch (error) {
          summary.textContent = error.message;
          deleting = false;
          cancel.disabled = false;
          return;
        }
        dialog.close();
        detail.close();
        const message = create("p", "", "section-copy");
        message.setAttribute("role", "status");
        try {
          await window.EverSparkLoraCatalog.mount(root, api);
          message.textContent = words("LoRA deleted.", "LoRA 已删除。");
        } catch (_) {
          message.textContent = words("LoRA deleted. Reopen the panel to refresh.", "LoRA 已删除，重新打开面板以刷新列表。");
        }
        if (result.remaining.length) message.textContent += " " + words(
          "Could not permanently remove: ", "以下文件未能永久清除：") + result.remaining.join(" · ");
        root.prepend(message);
      };
    } catch (error) {
      summary.textContent = error.message;
    }
  }

  function showImport(root, api, categories, canUpload) {
    const dialog = create("dialog", "", "lora-catalog-dialog lora-catalog-import");
    const form = create("form");
    const heading = create("div", "", "section-toolbar");
    const close = create("button", words("Close", "关闭"), "ghost-button");
    heading.append(create("h3", words("Add LoRA", "录入 LoRA")), close);
    close.onclick = () => dialog.close();
    let savedNote;
    let needsRefresh = false;
    let uploadSource;
    dialog.onclose = () => {
      dialog.remove();
      if (needsRefresh) void window.EverSparkLoraCatalog.mount(root, api).catch(() => {});
    };

    const mode = create("select");
    mode.setAttribute("aria-label", words("Import mode", "录入方式"));
    mode.add(new Option(words("Manual entry", "手动录入"), "manual"));
    mode.add(new Option(words("Import from Civitai", "从 Civitai 导入"), "civitai"));
    const source = create("div", "", "lora-catalog-import-source");
    source.hidden = true;
    const url = create("input");
    url.type = "url";
    url.placeholder = "https://civitai.com/models/…";
    url.setAttribute("aria-label", words("Civitai model link", "Civitai 模型链接"));
    const lookup = create("button", words("Fetch details", "抓取资料"), "secondary-button");
    const settings = create("button", words("Civitai settings", "Civitai Key 设置"), "ghost-button");
    settings.onclick = () => {
      dialog.close();
      document.getElementById("loraPluginConfigure")?.click();
    };
    source.append(url, lookup, settings);

    const grid = create("div", "", "lora-catalog-import-fields");
    const inputs = {};
    function add(name, label, tag = "input", required = false) {
      const wrapper = create("label", label);
      const input = create(tag);
      input.name = name;
      input.required = required;
      input.maxLength = name === "title" ? 100 : 8000;
      wrapper.append(input);
      grid.append(wrapper);
      inputs[name] = input;
      return input;
    }
    add("title", words("Note filename", "笔记文件名"), "input", true);
    add("lora_name", words("Model name", "模型名称"), "input", true);
    const category = add("category", words("Category", "分类"), "select", true);
    category.add(new Option(words("Choose a category", "请选择分类"), ""));
    for (const item of categories) category.add(new Option(item, item));
    add("lora_version", words("Model version", "模型版本"));
    add("model_support", words("Base model", "支持模型"));
    add("download_url", words("Download URL", "下载链接"));
    add("effect", words("Effect", "效果"));
    add("trigger_words", words("Trigger words", "触发词"), "textarea");
    add("notes", words("Notes", "备注"), "textarea");

    const files = create("input");
    files.type = "file";
    files.multiple = true;
    files.accept = "image/png,image/jpeg,image/gif,image/webp";
    const local = create("label", words("Add local preview images", "选择本地预览图"));
    local.append(files);
    const previews = create("div", "", "lora-catalog-import-previews");
    const approve = create("input");
    approve.type = "checkbox";
    const approval = create("label", "", "lora-catalog-toggle");
    approval.append(approve, document.createTextNode(words("Allow a similar note filename", "允许相似笔记名")));
    const transfer = makeTransferFeedback();
    const feedback = transfer.status;
    const previewCleanup = create("p", "", "section-copy");
    previewCleanup.setAttribute("role", "status");
    previewCleanup.hidden = true;
    const save = create("button", words("Save to catalog", "确认入库"), "primary-button");
    save.type = "submit";
    const saveAndUpload = create("button", words("Save and upload model", "入库并上传模型"), "primary-button");
    saveAndUpload.type = "submit";
    saveAndUpload.hidden = !canUpload;
    const uploadHint = create("p", words("Fetch the Civitai model details to enable upload.", "先抓取 Civitai 模型资料，即可入库并上传。"), "section-copy");
    uploadHint.id = "lora-import-upload-hint";
    let busy = false;
    let fetchedLink;

    function updateUploadButton() {
      const local = mode.value === "manual";
      const needsLookup = canUpload && !savedNote && !local && !fetchedLink;
      uploadHint.hidden = !needsLookup;
      if (needsLookup) saveAndUpload.setAttribute("aria-describedby", uploadHint.id);
      else saveAndUpload.removeAttribute("aria-describedby");
      saveAndUpload.disabled = busy || needsLookup;
      if (!savedNote) {
        saveAndUpload.textContent = local ? words("Save and upload local model", "入库并上传本地模型")
          : words("Save and upload model", "入库并上传模型");
      }
    }
    url.oninput = () => { fetchedLink = undefined; updateUploadButton(); };

    function resetForm() {
      const currentMode = mode.value;
      form.reset();
      mode.value = currentMode;
      source.hidden = currentMode !== "civitai";
      previews.replaceChildren();
      inputs.title.placeholder = "";
      savedNote = uploadSource = fetchedLink = undefined;
      save.hidden = false;
      saveAndUpload.hidden = !canUpload;
      for (const input of form.querySelectorAll("input, select, textarea")) input.disabled = false;
      updateUploadButton();
    }

    async function uploadSavedNote() {
      if (await archiveModel(api, "lora", savedNote, uploadSource, transfer)) resetForm();
    }

    function post(path, payload) {
      return api("/api/plugins/lora/import/" + path, {
        method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload),
      });
    }
    function setBusy(flag) {
      busy = flag;
      for (const button of [save, close]) button.disabled = flag;
      for (const control of [lookup, settings, mode, url]) control.disabled = flag || Boolean(savedNote);
      updateUploadButton();
    }
    mode.onchange = () => {
      source.hidden = mode.value !== "civitai";
      previews.replaceChildren();
      inputs.title.placeholder = "";
      fetchedLink = undefined;
      updateUploadButton();
    };
    lookup.onclick = async () => {
      fetchedLink = undefined;
      setBusy(true);
      previewCleanup.hidden = transfer.cleanup.hidden = true;
      feedback.textContent = words("Loading…", "正在抓取…");
      try {
        const result = await post("civitai", {url: url.value.trim()});
        inputs.title.value = result.title;
        inputs.title.placeholder = result.title ? "" : words("Enter a filename manually", "请手动输入文件名");
        for (const [name, value] of Object.entries(result.fields)) {
          if (name !== "category" || value) inputs[name].value = value;
        }
        previews.replaceChildren();
        fetchedLink = civitaiPage.test(result.model_url || "") ? result.model_url : undefined;
        result.previews.forEach((address, index) => {
          const tile = create("label");
          const image = create("img");
          image.alt = words(`Preview ${index + 1}`, `预览图 ${index + 1}`);
          image.loading = "lazy";
          image.referrerPolicy = "no-referrer";
          image.src = address;
          const checked = create("input");
          checked.type = "checkbox";
          checked.checked = true;
          checked.value = address;
          checked.setAttribute("aria-label", image.alt);
          tile.append(image, checked);
          previews.append(tile);
        });
        feedback.textContent = words("Review the details and select previews to keep.", "请检查字段并勾选要保留的预览图。");
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        setBusy(false);
      }
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (busy) return;
      const wantsUpload = event.submitter === saveAndUpload;
      if (wantsUpload && (saveAndUpload.hidden || saveAndUpload.disabled)) return;
      if (savedNote) {
        setBusy(true);
        try {
          await uploadSavedNote();
        } catch (error) {
          feedback.textContent = words(`Note saved. ${error.message}`, `笔记已入库。${error.message}`);
        } finally { setBusy(false); }
        return;
      }
      const selected = [...previews.querySelectorAll("input:checked")].map((input) => ({url: input.value}));
      const localFiles = [...files.files];
      if (!selected.length && !localFiles.length) {
        feedback.textContent = words("Select at least one preview.", "请至少选择一张预览图。");
        return;
      }
      if (selected.length + localFiles.length > 24 || localFiles.some((file) => file.size > 12 * 1024 * 1024)
          || localFiles.reduce((size, file) => size + file.size, 0) > 24 * 1024 * 1024) {
        feedback.textContent = words("Use up to 24 images, 12 MB each and 24 MB total.", "最多 24 张图，单张 12 MB，合计 24 MB。");
        return;
      }
      setBusy(true);
      previewCleanup.hidden = transfer.cleanup.hidden = true;
      feedback.textContent = words("Saving…", "正在入库…");
      try {
        for (const file of localFiles) {
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(",", 2)[1]);
            reader.onerror = () => reject(new Error(words("Could not read a preview image.", "无法读取预览图。")));
            reader.readAsDataURL(file);
          });
          selected.push({data});
        }
        const {title, ...fields} = Object.fromEntries(Object.entries(inputs).map(([name, input]) => [name, input.value]));
        uploadSource = mode.value === "civitai" ? "civitai" : "local";
        if (wantsUpload && uploadSource === "civitai" && fetchedLink) fields.download_url = fetchedLink;
        const saved = await post("commit", {title, fields, images: selected, approve_similar: approve.checked});
        savedNote = saved.note;
        needsRefresh = true;
        if (saved.preview_cleanup === "done") {
          previewCleanup.textContent = words("Temporary previews removed.", "临时预览图已清理。");
          previewCleanup.hidden = false;
        }
        if (!wantsUpload) {
          feedback.textContent = words(`Saved ${savedNote}`, `已入库 ${savedNote}`);
          resetForm();
          return;
        }
        for (const input of form.querySelectorAll("input, select, textarea")) input.disabled = true;
        save.hidden = true;
        saveAndUpload.textContent = words("Retry model upload", "重试模型上传");
        await uploadSavedNote();
      } catch (error) {
        feedback.textContent = savedNote ? words(`Note saved. ${error.message}`, `笔记已入库。${error.message}`) : error.message;
      } finally {
        setBusy(false);
      }
    };
    dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
    const actions = create("div", "", "lora-delete-actions");
    actions.append(save, saveAndUpload);
    form.append(mode, source, grid, local, previews, approval, uploadHint, transfer.box, previewCleanup, actions);
    updateUploadButton();
    dialog.append(heading, form);
    root.append(dialog);
    dialog.showModal();
  }

  window.EverSparkLoraCatalog = {
    async mount(root, api) {
      const catalogUrl = "/api/plugins/lora/catalog";
      const initial = await api(catalogUrl);
      if (!initial.checkpoints) {
        mount(root, initial.items, api, initial.can_import, initial.can_delete, false);
        return;
      }
      let library = "lora";
      try {
        if (localStorage.getItem(storageKey + "-library") === "checkpoints" ||
            (!initial.lora_configured && initial.checkpoints_configured)) library = "checkpoints";
      } catch (_) { /* Storage may be unavailable. */ }

      const bar = create("div", "", "lora-library-toolbar");
      const tabs = create("div", "", "lora-library-tabs");
      const buttons = ["lora", "checkpoints"].map((kind) => {
        const button = create("button", kind === "lora" ? "LoRA" : "Checkpoints", "ghost-button");
        button.onclick = () => void load(kind);
        tabs.append(button);
        return button;
      });
      const rebuild = create("button", words("Rebuild thumbnails", "重建缩略图"), "ghost-button");
      const feedback = create("p", "", "section-copy");
      feedback.setAttribute("role", "status");
      const content = create("div");
      const operations = create("div", "", "lora-library-tabs");
      const checkNotes = create("button", words("Check for missing notes", "检查缺失笔记"), "ghost-button");
      checkNotes.hidden = true;
      checkNotes.onclick = () => void checkMissingNotes(root, api);
      if (initial.can_upload_models) {
        const configure = create("button", words("Model upload settings", "模型上传设置"), "ghost-button");
        configure.onclick = () => void openUploadSettings(root, api);
        operations.append(configure);
      }
      operations.append(checkNotes, rebuild);
      bar.append(tabs, operations);
      root.replaceChildren(bar, feedback, content);
      let turn = 0;

      async function load(kind, supplied) {
        const ticket = ++turn;
        library = kind;
        checkNotes.hidden = true;
        for (const [i, button] of buttons.entries()) {
          button.setAttribute("aria-pressed", String(i === (kind === "lora" ? 0 : 1)));
        }
        try { localStorage.setItem(storageKey + "-library", kind); } catch (_) { /* Storage may be unavailable. */ }
        rebuild.disabled = true;
        feedback.textContent = "";
        content.replaceChildren();
        try {
          const data = supplied || await api(catalogUrl + "?" + new URLSearchParams({library: kind}));
          if (ticket !== turn) return;
          checkNotes.hidden = kind !== "lora" || !data.can_check_missing_lora_notes;
          if (!data[kind + "_configured"]) {
            const settings = create("button", words("Open directory settings", "打开目录设置"), "ghost-button");
            settings.onclick = () => document.getElementById("loraPluginConfigure")?.click();
            content.append(create("p", words("Choose this library’s four directories first.", "请先为这个模型库指定四个目录。")), settings);
            return;
          }
          rebuild.disabled = !data.can_rebuild;
          mount(content, data.items, api, data.can_import, data.can_delete, kind === "checkpoints", root, data.can_upload_models);
        } catch (error) {
          if (ticket === turn) feedback.textContent = error.message;
        }
      }
      rebuild.onclick = async () => {
        const kind = library;
        rebuild.disabled = true;
        for (const button of buttons) button.disabled = true;
        feedback.textContent = words("Rebuilding thumbnails…", "正在全量重建缩略图…");
        try {
          const result = await api("/api/plugins/lora/thumbnails/rebuild", {
            method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({library: kind}),
          });
          await load(kind);
          feedback.textContent = words(
            `Generated ${result.generated}, missing originals ${result.missing}, failed ${result.failed}.`,
            `已生成 ${result.generated} 张，缺原图 ${result.missing} 条，失败 ${result.failed} 条。`);
        } catch (error) {
          feedback.textContent = error.message;
          rebuild.disabled = false;
        } finally {
          for (const button of buttons) button.disabled = false;
        }
      };
      await load(library, library === "lora" ? initial : undefined);
    },
  };
})();
