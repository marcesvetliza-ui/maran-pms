"use strict";
window.createXeniaSupervision = function ({ api, getUser }) {
  const $ = selector => document.querySelector(selector);
  let generation = 0, visible = false, timer, result = null, cursor, previous = [];
  const el = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const dates = new Intl.DateTimeFormat("es-AR", {
    dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires",
  });
  const dollars = new Intl.NumberFormat("es-AR", {
    style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6,
  });
  const date = value => value ? dates.format(new Date(value)) : "Sin información";
  const day = () => {
    const parts = new Intl.DateTimeFormat("en", {
      year: "numeric", month: "2-digit", day: "2-digit", timeZone: "America/Argentina/Buenos_Aires",
    }).formatToParts(new Date());
    return ["year", "month", "day"].map(kind => parts.find(p => p.type === kind).value).join("-");
  };
  const labels = {
    fresh: ["Señal reciente", "good"], stale: ["Datos vencidos", "warning"], missing: ["Sin señal", "neutral"],
    ready: ["Disponible", "good"], disabled: ["Deshabilitado", "neutral"], error: ["Requiere revisión", "danger"],
    unknown: ["Sin información", "neutral"], unverified: ["Sin copia informada", "neutral"],
    running: ["En verificación", "warning"], reported_verified: ["Copia verificada informada", "good"],
    uncertain: ["Consumo por conciliar", "warning"], exhausted: ["Presupuesto agotado", "danger"],
    available: ["Dentro del presupuesto", "good"],
  };
  function badge(status) {
    const [text, tone] = labels[status] || labels.unknown;
    return el("span", text, "supervision-badge " + tone);
  }
  function cell(title, status, text) {
    const section = el("section", undefined, "supervision-metric");
    section.append(el("h4", title), badge(status));
    if (text) section.append(el("p", text, "muted"));
    return section;
  }
  function renderCore() {
    const list = $("#operations-list");
    list.replaceChildren();
    for (const item of result.core?.items || []) {
      const fresh = item.signal === "fresh" && Date.parse(item.expiresAt) > Date.now();
      const card = el("article", undefined, "card supervision-card");
      card.dataset.operationSource = item.source;
      const heading = el("div", undefined, "supervision-card-heading");
      heading.append(el("h3", item.name), badge(fresh ? "fresh" : item.signal === "missing" ? "missing" : "stale"));
      card.append(heading, el("p", "Última observación: " + date(item.observedAt), "muted"));
      const metrics = el("div", undefined, "supervision-metrics");
      metrics.append(cell("Servicio", fresh ? item.health.status : "unknown"));
      const copy = item.backup;
      const copyFresh = fresh && (!copy.expiresAt || Date.parse(copy.expiresAt) > Date.now());
      const state = !copyFresh && copy.state !== "unknown" ? "stale" : copy.state;
      const backupLabels = { current: "reported_verified", failed: "error" };
      const backup = cell(item.source === "control" ? "Copia externa" : "Respaldo", backupLabels[state] || state,
        copy.lastVerifiedAt ? "Última verificación: " + date(copy.lastVerifiedAt) : "Todavía no hay una verificación informada.");
      if (copy.method) backup.append(el("p", copy.method === "manifest_authenticated" ? "Manifiesto autenticado. Recuperación pendiente de comprobar por separado." : "Archivo leído y autenticado al guardarlo. La recuperación se comprueba por separado.", "muted"));
      if (item.source === "control") backup.append(el("p", "Esta señal corresponde a copias externas. Los snapshots de Railway se revisan por separado.", "muted"));
      metrics.append(backup);
      if (item.source === "assistant") {
        const usage = fresh && item.usage?.day === day() ? item.usage : null;
        const status = !usage ? "unknown" : usage.uncertain ? "uncertain" : usage.spentUSD + usage.reservedUSD >= usage.limitUSD ? "exhausted" : "available";
        metrics.append(cell("Consumo de IA de hoy", status, usage ? dollars.format(usage.spentUSD) + " consumidos · " + dollars.format(usage.reservedUSD) + " reservados · Límite " + dollars.format(usage.limitUSD) : "Falta una señal de consumo de hoy."));
      }
      card.append(metrics);
      if (item.health.revision) card.append(el("p", "Revisión: " + item.health.revision, "supervision-revision"));
      list.append(card);
    }
  }
  function render() {
    if (!visible || !getUser()?.platformAdmin || !result) return;
    renderCore();
    const list = $("#supervision-list");
    list.replaceChildren();
    $("#supervision-updated").textContent = "Última consulta: " + date(result.generatedAt) + " · Hora de Argentina";
    for (const item of result.items) {
      const fresh = item.signal === "fresh" && Date.parse(item.expiresAt) > Date.now();
      const signal = item.signal === "fresh" && !fresh ? "stale" : item.signal;
      const card = el("article", undefined, "card supervision-card");
      card.dataset.propertyId = item.id;
      const heading = el("div", undefined, "supervision-card-heading"), identity = el("div");
      identity.append(el("p", item.organization, "eyebrow"), el("h3", item.name));
      heading.append(identity, badge(signal));
      const administrative = { active: "Activo en el catálogo", provisioning: "Alta en preparación", failed: "Alta por revisar" };
      card.append(heading, el("p", administrative[item.administrativeStatus] || "Estado de alta sin confirmar", "muted"));
      card.append(el("p", "Última señal recibida: " + date(item.receivedAt), "supervision-contact"));
      const metrics = el("div", undefined, "supervision-metrics");
      metrics.append(cell("Asistente", fresh ? item.assistant.status : item.assistant.status === "unknown" ? "unknown" : "stale"));
      for (const [kind, title] of [["pms", "Respaldo del PMS"], ["assistant", "Respaldo del asistente"]]) {
        const copy = item.backups[kind];
        // Age a formerly verified copy even if the tab stays open without another request.
        const expiredCopy = copy.verifiedExpiresAt && Date.parse(copy.verifiedExpiresAt) <= Date.now();
        const status = !fresh && copy.status !== "unknown" || expiredCopy && copy.status === "reported_verified" ? "stale" : copy.status;
        metrics.append(cell(title, status, copy.lastVerifiedAt ? "Última verificación informada: " + date(copy.lastVerifiedAt) : "Todavía no se recibió una verificación."));
      }
      const usage = fresh && item.usage?.day === day() ? item.usage : null;
      const budget = cell("Consumo de IA de hoy", usage?.status || "unknown",
        usage ? dollars.format(usage.spentUSD) + " consumidos de " + dollars.format(usage.limitUSD) : "Falta una señal de consumo de hoy.");
      if (usage) budget.append(el("p", dollars.format(usage.reservedUSD) + " reservados · Día de Argentina", "muted"));
      metrics.append(budget);
      card.append(metrics);
      const details = el("details"), summary = el("summary", "Ver datos de la señal");
      details.append(summary, el("p", "Observada: " + date(item.observedAt) + ". Recibida: " + date(item.receivedAt) + "."));
      if (item.assistant.revision) details.append(el("p", "Revisión del asistente: " + item.assistant.revision, "supervision-revision"));
      details.append(el("p", "Los estados y el consumo son informados por la instalación autenticada. Una copia informada no acredita un ensayo de recuperación."));
      card.append(details);
      list.append(card);
    }
    $("#supervision-empty").hidden = result.items.length !== 0;
    $("#supervision-previous").disabled = previous.length === 0;
    $("#supervision-next").disabled = !result.nextCursor;
  }
  async function refresh() {
    const actor = getUser();
    if (!visible || !actor?.platformAdmin) return;
    const version = ++generation, principalId = actor.id;
    const current = () => visible && generation === version && getUser()?.id === principalId && getUser()?.platformAdmin;
    result = null;
    $("#supervision-list").replaceChildren();
    $("#operations-list").replaceChildren();
    $("#supervision-empty").hidden = true;
    $("#supervision-error").hidden = true;
    $("#supervision-updated").textContent = "Consultando señales…";
    $("#supervision-list").setAttribute("aria-busy", "true");
    for (const name of ["refresh", "previous", "next"]) $("#supervision-" + name).disabled = true;
    try {
      const response = await api("/admin/supervision" + (cursor ? "?after=" + encodeURIComponent(cursor) : ""));
      if (!current()) return;
      result = response;
      render();
    } catch {
      if (!current()) return;
      $("#supervision-updated").textContent = "Consulta sin completar";
      $("#supervision-error").hidden = false;
    } finally {
      if (current()) {
        $("#supervision-refresh").disabled = false;
        $("#supervision-list").setAttribute("aria-busy", "false");
      }
    }
  }
  function leave() {
    visible = false;
    generation++;
    clearInterval(timer);
    timer = undefined;
  }
  function clear() {
    leave(); result = null; cursor = undefined; previous = [];
    $("#supervision-list").replaceChildren();
    $("#operations-list").replaceChildren();
    $("#supervision-view").hidden = true;
    $("#supervision-tab").hidden = true;
    $("#supervision-updated").textContent = "";
    $("#supervision-error").hidden = true;
  }
  $("#supervision-refresh").addEventListener("click", () => { void refresh(); });
  $("#supervision-next").addEventListener("click", () => {
    if (!result?.nextCursor) return;
    previous.push(cursor); cursor = result.nextCursor; void refresh();
  });
  $("#supervision-previous").addEventListener("click", () => {
    if (!previous.length) return;
    cursor = previous.pop(); void refresh();
  });
  return {
    clear, leave,
    enter() {
      if (!getUser()?.platformAdmin) return;
      leave(); visible = true;
      // Update displayed ages locally. Never poll provider APIs or start paid work.
      timer = setInterval(render, 30_000);
      void refresh();
    },
  };
};
