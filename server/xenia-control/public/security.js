"use strict";
window.createXeniaAccountSecurity = function ({ api, getUser, getIdentityVersion, onSessionChanged, notice }) {
  const $ = selector => document.querySelector(selector);
  let generation = 0, operation = "", codes = [];
  const formIds = ["twofactor-setup-form", "twofactor-confirm-form", "twofactor-change-form"];
  function clearPrivate() {
    generation++;
    codes = []; operation = "";
    for (const id of formIds) { $("#" + id).reset(); $("#" + id).hidden = true; }
    $("#twofactor-enrollment").hidden = true;
    $("#twofactor-codes").hidden = true;
    $("#twofactor-code-list").replaceChildren();
    $("#twofactor-secret").textContent = "";
    $("#twofactor-qr").removeAttribute("src");
  }
  function stamp() { return { generation, id: getUser()?.id, identity: getIdentityVersion() }; }
  function current(s) { return s.generation === generation && s.id === getUser()?.id && s.identity === getIdentityVersion(); }
  function sameIdentity(s) { return s.id === getUser()?.id && s.identity === getIdentityVersion(); }
  async function refresh() {
    const s = stamp();
    try {
      const value = await api("/security/2fa");
      if (!current(s)) return;
      $("#twofactor-status").textContent = value.enabled ? "Activada" : "Desactivada";
      $("#twofactor-description").textContent = value.enabled
        ? "Tu ingreso requiere la contraseña y un código. Te quedan " + value.recoveryCodesRemaining + " códigos de recuperación."
        : value.setupAvailable ? "Podés sumar un código de tu app autenticadora para proteger el ingreso."
          : "La activación estará disponible cuando se complete un respaldo verificado de la configuración de seguridad.";
      $("#twofactor-begin").hidden = value.enabled;
      $("#twofactor-begin").disabled = !value.setupAvailable;
      $("#twofactor-enabled-actions").hidden = !value.enabled;
    } catch (error) { if (current(s)) notice(error.message, true); }
  }
  async function send(form, action) {
    const button = form.querySelector("button[type=submit]");
    if (button.disabled) return;
    button.disabled = true;
    const values = new FormData(form), s = stamp();
    form.reset();
    try { await action(values, s); }
    catch (error) { if (current(s)) notice(error.message, true); }
    finally { button.disabled = false; }
  }
  function showCodes(value) {
    clearPrivate();
    codes = [...value];
    for (const code of codes) {
      const item = document.createElement("li"), text = document.createElement("code");
      text.textContent = code; item.append(text); $("#twofactor-code-list").append(item);
    }
    $("#twofactor-codes").hidden = false;
    $("#twofactor-codes-title").focus();
  }
  $("#twofactor-begin").addEventListener("click", () => {
    clearPrivate(); $("#twofactor-setup-form").hidden = false; $("#twofactor-setup-password").focus();
  });
  $("#twofactor-setup-form").addEventListener("submit", event => {
    event.preventDefault();
    void send(event.currentTarget, async (data, s) => {
      const result = await api("/security/2fa/setup", { method: "POST", body: { password: data.get("password") } });
      if (!current(s)) return;
      $("#twofactor-setup-form").hidden = true;
      $("#twofactor-secret").textContent = result.secret;
      $("#twofactor-qr").src = result.qrCodeDataUrl;
      $("#twofactor-enrollment").hidden = false;
      $("#twofactor-confirm-form").hidden = false;
      $("#twofactor-confirm-code").focus();
    });
  });
  $("#twofactor-confirm-form").addEventListener("submit", event => {
    event.preventDefault();
    void send(event.currentTarget, async (data, s) => {
      const result = await api("/security/2fa/confirm", { method: "POST", body: { code: data.get("code") } });
      if (!sameIdentity(s)) return;
      onSessionChanged(result);
      showCodes(result.backupCodes);
      await refresh();
      notice("Verificación activada. Guardá tus códigos de recuperación antes de continuar.");
    });
  });
  for (const [id, action, title] of [["twofactor-regenerate", "regenerate", "Renovar códigos de recuperación"], ["twofactor-disable", "disable", "Desactivar verificación en dos pasos"]]) {
    $("#" + id).addEventListener("click", () => {
      clearPrivate(); operation = action;
      $("#twofactor-change-title").textContent = title;
      $("#twofactor-change-submit").textContent = action === "disable" ? "Confirmar desactivación" : "Renovar códigos";
      $("#twofactor-change-form").hidden = false; $("#twofactor-change-password").focus();
    });
  }
  $("#twofactor-change-form").addEventListener("submit", event => {
    event.preventDefault();
    void send(event.currentTarget, async (data, s) => {
      const selected = operation;
      if (!["disable", "regenerate"].includes(selected)) return;
      const result = await api("/security/2fa/" + selected, { method: "POST", body: { password: data.get("password"), code: data.get("code") } });
      if (!sameIdentity(s)) return;
      onSessionChanged(result);
      if (result.backupCodes) showCodes(result.backupCodes); else clearPrivate();
      await refresh();
      notice(selected === "disable" ? "Verificación desactivada. Los accesos anteriores se cerraron." : "Códigos renovados. Guardá los nuevos; los anteriores dejaron de servir.");
    });
  });
  document.querySelectorAll("[data-cancel-twofactor]").forEach(button => button.addEventListener("click", () => {
    clearPrivate();
    void api("/security/2fa/cancel", { method: "POST", body: {} }).catch(error => notice(error.message, true));
  }));
  $("#twofactor-codes-done").addEventListener("click", () => { clearPrivate(); void refresh(); });
  $("#twofactor-copy-codes").addEventListener("click", () => {
    if (!codes.length) return;
    if (!navigator.clipboard?.writeText) { notice("Podés seleccionar los códigos y copiarlos a tu gestor de contraseñas.", true); return; }
    void navigator.clipboard.writeText(codes.join("\n")).then(() => notice("Códigos copiados. Guardalos en tu gestor de contraseñas.")).catch(() => notice("No se pudo copiar. Podés seleccionar los códigos y copiarlos.", true));
  });
  return { enter() { clearPrivate(); void refresh(); }, leave: clearPrivate, clear: clearPrivate };
};
