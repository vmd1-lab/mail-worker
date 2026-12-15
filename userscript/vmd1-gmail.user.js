// ==UserScript==
// @name         vmd1 mail-worker for Gmail
// @namespace    https://github.com/vmd1/mail-worker
// @version      1.3.2
// @description  Block sender / block domain / unblock / disable alias buttons on Gmail messages that came through the mail worker.
// @match        https://mail.google.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      cf-mail-forwarder.vmd1.workers.dev
// @connect      api.vmd1.dev
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  // Gmail's DOM is not a public API: these selectors can break when Google ships changes.
  // Everything is best-effort and fails quietly (no buttons) rather than touching the page.
  const SEL = {
    subject: "h2.hP",
    message: ".adn",
    sender: "span.gD[email]",
    recipients: "span.g2[email], span[data-hovercard-id].g2",
  };
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const cfg = () => ({
    base: GM_getValue("base", "https://cf-mail-forwarder.vmd1.workers.dev/v1/mail").replace(/\/$/, ""),
    token: GM_getValue("token", ""),
    // Only addresses on these domains get the alias buttons.
    domains: GM_getValue("domains", "vmd1.dev,848226.xyz").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean),
  });

  GM_registerMenuCommand("mail-worker: set API token", () => {
    const t = prompt("API token (Worker secret API_TOKEN):", "");
    if (t !== null) GM_setValue("token", t.trim());
  });
  GM_registerMenuCommand("mail-worker: set base URL", () => {
    const b = prompt("Worker base URL:", cfg().base);
    if (b) GM_setValue("base", b.trim());
  });
  GM_registerMenuCommand("mail-worker: set alias domains (comma separated)", () => {
    const d = prompt("Domains whose addresses can be disabled:", cfg().domains.join(","));
    if (d !== null) GM_setValue("domains", d);
  });

  // ---- API ---------------------------------------------------------------
  function call(path, method, body) {
    const { base, token } = cfg();
    return new Promise((resolve, reject) => {
      if (!token) return reject(new Error("Set your API token from the Tampermonkey menu first."));
      GM_xmlhttpRequest({
        url: base + path,
        method,
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        data: body ? JSON.stringify(body) : undefined,
        timeout: 10000,
        onload: (r) => {
          let json = {};
          try { json = JSON.parse(r.responseText); } catch { /* non-JSON error body */ }
          r.status >= 200 && r.status < 300 ? resolve(json) : reject(new Error(json.error || "Request failed (HTTP " + r.status + ")"));
        },
        onerror: () => reject(new Error("Could not reach the mail worker.")),
        ontimeout: () => reject(new Error("The mail worker took too long to answer.")),
      });
    });
  }

  // ---- Styles (one stylesheet, text set via textContent: Gmail enforces Trusted Types) ----
  const STYLE_ID = "vmd1-style";
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const css = `
.vmd1-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:10px 0 6px;font:500 13px/1 "Google Sans",Roboto,Arial,sans-serif;color:inherit}
.vmd1-bar *{box-sizing:border-box}
.vmd1-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 14px 0 10px;border-radius:16px;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;font:inherit;cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s,box-shadow .12s}
.vmd1-btn:hover{background:rgba(128,128,128,.14)}
.vmd1-btn:focus-visible{outline:2px solid #1a73e8;outline-offset:2px}
.vmd1-btn[disabled]{opacity:.5;cursor:default}
.vmd1-btn svg{width:18px;height:18px;fill:currentColor;flex:none}
.vmd1-btn.danger{color:#d93025;border-color:rgba(217,48,37,.45)}
.vmd1-btn.danger:hover{background:rgba(217,48,37,.1)}
.vmd1-confirm{display:inline-flex;align-items:center;gap:6px;padding:3px 3px 3px 12px;border-radius:18px;background:rgba(217,48,37,.1);border:1px solid rgba(217,48,37,.45);color:#d93025;animation:vmd1-pop .12s ease-out}
.vmd1-confirm span{margin-right:2px}
.vmd1-yes,.vmd1-no{display:inline-grid;place-items:center;width:28px;height:28px;padding:0;border-radius:50%;border:0;cursor:pointer;color:#fff}
.vmd1-yes{background:#d93025}.vmd1-yes:hover{background:#b3261e}
.vmd1-no{background:transparent;color:inherit}.vmd1-no:hover{background:rgba(128,128,128,.2)}
.vmd1-yes svg,.vmd1-no svg{width:18px;height:18px;fill:currentColor}
.vmd1-yes:focus-visible,.vmd1-no:focus-visible{outline:2px solid #1a73e8;outline-offset:2px}
.vmd1-chip{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px 0 10px;border-radius:16px;background:rgba(217,48,37,.12);color:#d93025}
.vmd1-chip svg{width:16px;height:16px;fill:currentColor}
.vmd1-sep{width:1px;height:20px;background:rgba(128,128,128,.35);margin:0 2px}
.vmd1-stats{flex:1 0 100%;display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;font:400 12px/1 Roboto,Arial,sans-serif;opacity:.95}
.vmd1-stats b{font-weight:500;opacity:.7;margin-right:2px}
.vmd1-stat{display:inline-flex;align-items:center;box-sizing:border-box;height:24px;margin:0;padding:0 10px;position:static;top:auto;vertical-align:middle;line-height:1;user-select:none;border-radius:12px;background:rgba(128,128,128,.14)}
.vmd1-stat.vmd1-warn{background:rgba(217,48,37,.12);color:#d93025}
.vmd1-stat.vmd1-ok{background:rgba(30,142,62,.14);color:#188038}
.vmd1-more{display:inline-grid;place-items:center;width:32px;height:32px;padding:0;border-radius:50%;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;cursor:pointer;transition:background .12s}
.vmd1-more:hover{background:rgba(128,128,128,.14)}
.vmd1-more:focus-visible{outline:2px solid #1a73e8;outline-offset:2px}
.vmd1-more svg{width:20px;height:20px;fill:currentColor}
.vmd1-toast{position:fixed;left:24px;bottom:24px;z-index:99999;display:flex;align-items:center;gap:10px;max-width:min(480px,calc(100vw - 48px));padding:14px 16px;border-radius:6px;background:#323232;color:#fff;font:400 14px/1.3 Roboto,Arial,sans-serif;box-shadow:0 3px 8px rgba(0,0,0,.35);animation:vmd1-pop .15s ease-out}
.vmd1-toast svg{width:18px;height:18px;fill:#81c995;flex:none}.vmd1-toast.bad svg{fill:#f28b82}
@keyframes vmd1-pop{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.vmd1-btn,.vmd1-confirm,.vmd1-toast{animation:none;transition:none}}`;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = css;
    document.head.appendChild(s);
  }

  // ---- DOM helpers (no innerHTML) -----------------------------------------
  const SVG_NS = "http://www.w3.org/2000/svg";
  const ICONS = {
    block: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zM4 12c0-4.42 3.58-8 8-8 1.85 0 3.55.63 4.9 1.69L5.69 16.9A7.902 7.902 0 0 1 4 12zm8 8c-1.85 0-3.55-.63-4.9-1.69L18.31 7.1A7.902 7.902 0 0 1 20 12c0 4.42-3.58 8-8 8z",
    check: "M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
    close: "M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z",
    more: "M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z",
    undo: "M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z",
    domain: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm6.93 6h-2.95a15.65 15.65 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.93 8zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2s.06 1.34.14 2H4.26zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.987 7.987 0 0 1 5.08 16zm2.95-8H5.08a7.987 7.987 0 0 1 4.33-3.56A15.65 15.65 0 0 0 8.03 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66c-.1-.66-.16-1.32-.16-2s.06-1.35.16-2h4.68c.09.65.16 1.32.16 2s-.07 1.34-.16 2zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56zM16.36 14c.08-.66.14-1.32.14-2s-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38z",
  };
  function icon(name) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", ICONS[name]);
    svg.appendChild(path);
    return svg;
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text; // textContent only: never inject page-derived strings as HTML
    return e;
  }

  function toast(text, bad) {
    const t = el("div", "vmd1-toast" + (bad ? " bad" : ""));
    t.setAttribute("role", "status");
    t.append(icon(bad ? "close" : "check"), el("span", "", text));
    document.body.appendChild(t);
    setTimeout(() => t.remove(), bad ? 6000 : 3500);
  }

  // ---- Buttons --------------------------------------------------------------
  /**
   * opts: { icon, label, danger, ask, run }
   * With `ask`, the first click swaps the button for "<ask> ✓ ✕" in place; ✓ runs the action.
   */
  function actionButton(opts, onDone) {
    const btn = el("button", "vmd1-btn" + (opts.danger ? " danger" : ""));
    btn.type = "button";
    btn.title = opts.title || opts.label;
    btn.append(icon(opts.icon), el("span", "", opts.label));

    const execute = async (controls) => {
      controls.forEach((c) => (c.disabled = true));
      try {
        toast(await opts.run());
        onDone();
      } catch (err) {
        toast(err.message, true);
        controls.forEach((c) => (c.disabled = false));
      }
    };

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!opts.ask) return execute([btn]);

      const box = el("span", "vmd1-confirm");
      box.setAttribute("role", "group");
      const yes = el("button", "vmd1-yes");
      const no = el("button", "vmd1-no");
      yes.type = no.type = "button";
      yes.setAttribute("aria-label", "Confirm: " + opts.ask);
      no.setAttribute("aria-label", "Cancel");
      yes.title = "Confirm";
      no.title = "Cancel";
      yes.append(icon("check"));
      no.append(icon("close"));
      box.append(el("span", "", opts.ask), yes, no);

      let timer;
      const cancel = () => {
        clearTimeout(timer);
        box.replaceWith(btn);
        btn.focus();
      };
      yes.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        clearTimeout(timer);
        execute([yes, no]);
      });
      no.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        cancel();
      });
      box.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          cancel();
        }
      });
      btn.replaceWith(box);
      yes.focus();
      timer = setTimeout(cancel, 7000); // an unanswered confirm quietly goes away
    });
    return btn;
  }

  // ---- Stats ----------------------------------------------------------------
  const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
  function statChip(text, tone, title) {
    const c = el("span", "vmd1-stat" + (tone ? " vmd1-" + tone : ""), text);
    if (title) c.title = title;
    return c;
  }
  function statsRow(status) {
    const row = el("div", "vmd1-stats");
    const ss = status.senderStats;
    if (ss) {
      row.append(el("b", "", "Sender"));
      const total = ss.delivered + ss.rejected + ss.failed;
      if (!total) row.append(statChip("No mail in the last 14 days"));
      else {
        row.append(statChip(plural(ss.delivered, "delivered", "delivered"), ss.delivered ? "ok" : ""));
        if (ss.rejected) row.append(statChip(ss.rejected + " rejected", "warn"));
        if (ss.failed) row.append(statChip(ss.failed + " failed", "warn"));
        if (ss.last) row.append(statChip("Last " + fmtDate(ss.last)));
      }
    }
    const as = status.aliasStats;
    if (as) {
      row.append(el("b", "", "Alias"));
      row.append(
        as.maxUses
          ? statChip("Used " + as.uses + " of " + as.maxUses, as.uses >= as.maxUses ? "warn" : "", as.uses >= as.maxUses ? "Limit reached: new mail is rejected" : "")
          : statChip("Used " + plural(as.uses, "time", "times")),
      );
      if (as.expires) {
        const expired = new Date(as.expires) < new Date();
        row.append(statChip(expired ? "Expired " + fmtDate(as.expires) : "Expires " + fmtDate(as.expires), expired ? "warn" : ""));
      }
      if (as.onlyDomain) row.append(statChip("Only from " + as.onlyDomain));
      if (as.messages) row.append(statChip(plural(as.messages, "message", "messages") + " in 14 days"));
    }
    return row;
  }

  // ---- Page integration -----------------------------------------------------
  function context() {
    const messages = document.querySelectorAll(SEL.message);
    const last = messages[messages.length - 1];
    if (!last) return null;
    const sender = (last.querySelector(SEL.sender)?.getAttribute("email") || "").toLowerCase();
    if (!EMAIL.test(sender)) return null;
    const { domains } = cfg();
    const alias = [...last.querySelectorAll(SEL.recipients)]
      .map((n) => (n.getAttribute("email") || n.getAttribute("data-hovercard-id") || "").toLowerCase())
      .find((a) => EMAIL.test(a) && domains.some((d) => a.endsWith("@" + d)));
    return { sender, domain: sender.split("@")[1], alias };
  }

  let inflight = "";
  const expanded = new Set(); // messages where the user opened the controls by hand (mail not addressed to the worker)

  // Compact "⋯" bar for mail that did not come through the worker: no API calls until it is opened.
  function moreBar(host, key) {
    const bar = el("div", "vmd1-bar");
    bar.setAttribute("data-vmd1", key + "|more");
    const b = el("button", "vmd1-more");
    b.type = "button";
    b.title = "Show mail worker controls";
    b.setAttribute("aria-label", "Show mail worker controls");
    b.append(icon("more"));
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      expanded.add(key);
      bar.remove();
      render();
    });
    bar.append(b);
    host.querySelector("[data-vmd1]")?.remove();
    host.appendChild(bar);
  }

  async function render() {
    const subject = document.querySelector(SEL.subject);
    const ctx = subject && context();
    const host = subject?.parentElement;
    const existing = host?.querySelector("[data-vmd1]");
    if (!ctx || !host) return existing?.remove();
    // Mail addressed to one of our domains went through the worker. Gmail does not expose headers
    // to userscripts, so the recipient address is the signal. internal.* self-mail is treated as
    // "not via the worker" here because blocking yourself or disabling those addresses does nothing.
    const viaWorker = !!ctx.alias && !ctx.alias.startsWith("internal.");
    const key = ctx.sender + "|" + (ctx.alias || "");
    const full = viaWorker || expanded.has(key);
    const state = key + (full ? "|full" : "|more");
    if ((existing && existing.getAttribute("data-vmd1") === state) || inflight === state) return;
    ensureStyle();
    if (!full) return moreBar(host, key);
    inflight = state;
    const aliasForWorker = viaWorker ? ctx.alias : "";

    // Ask the worker what is already blocked so we only offer actions that make sense.
    let status = {};
    try {
      const q = "?sender=" + encodeURIComponent(ctx.sender) + (aliasForWorker ? "&recipient=" + encodeURIComponent(aliasForWorker) : "");
      status = await call("/api/status" + q, "GET");
    } catch (e) {
      status = { error: e.message };
    }
    if (inflight !== state) return;
    inflight = "";
    // The user may have opened another message while we waited.
    const now = context();
    if (!now || now.sender + "|" + (now.alias || "") !== key) return render();

    const bar = el("div", "vmd1-bar");
    bar.setAttribute("data-vmd1", state);
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Mail worker actions");
    const refresh = () => {
      bar.remove();
      render();
    };

    if (status.error) {
      // Token missing or worker unreachable: say so once instead of silently failing on click.
      const chip = el("span", "vmd1-chip", status.error);
      bar.append(chip);
    } else if (status.blocked) {
      const target = String(status.blocked).replace(/^block:/, "");
      const chip = el("span", "vmd1-chip");
      chip.append(icon("block"), el("span", "", "Blocked: " + target));
      bar.append(
        chip,
        actionButton({ icon: "undo", label: "Unblock", title: "Remove the block on " + target, run: async () => {
          await call("/api/unblock", "POST", { target });
          return "Unblocked " + target;
        } }, refresh),
      );
    } else {
      bar.append(
        actionButton({ icon: "block", label: "Block sender", danger: true, title: "Reject all mail from " + ctx.sender, ask: "Block " + ctx.sender + "?", run: async () => {
          await call("/api/block", "POST", { target: ctx.sender, reason: "Blocked from Gmail" });
          return "Blocked " + ctx.sender;
        } }, refresh),
        actionButton({ icon: "domain", label: "Block domain", danger: true, title: "Reject all mail from " + ctx.domain, ask: "Block all of " + ctx.domain + "?", run: async () => {
          await call("/api/block", "POST", { target: "*@" + ctx.domain, reason: "Domain blocked from Gmail" });
          return "Blocked " + ctx.domain;
        } }, refresh),
      );
    }

    if (aliasForWorker && !status.error) {
      bar.append(el("span", "vmd1-sep"));
      bar.append(
        status.killed
          ? actionButton({ icon: "undo", label: "Re-enable alias", title: "Accept mail to " + aliasForWorker + " again", run: async () => {
              await call("/api/revive", "POST", { recipient: aliasForWorker });
              return "Re-enabled " + aliasForWorker;
            } }, refresh)
          : actionButton({ icon: "block", label: "Disable alias", danger: true, title: "Reject all future mail to " + aliasForWorker, ask: "Disable " + aliasForWorker + "?", run: async () => {
              await call("/api/kill", "POST", { recipient: aliasForWorker });
              return "Disabled " + aliasForWorker;
            } }, refresh),
      );
    }

    if (!viaWorker) {
      // Opened by hand: offer a way to tuck the controls away again.
      const hide = el("button", "vmd1-more");
      hide.type = "button";
      hide.title = "Hide mail worker controls";
      hide.setAttribute("aria-label", "Hide mail worker controls");
      hide.append(icon("close"));
      hide.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        expanded.delete(key);
        bar.remove();
        render();
      });
      bar.append(hide);
    }
    if (!status.error) bar.append(statsRow(status));
    host.querySelector("[data-vmd1]")?.remove();
    host.appendChild(bar);
  }

  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; render(); }, 400);
  }).observe(document.body, { childList: true, subtree: true });
  setTimeout(render, 600); // first pass; later ones are driven by Gmail's own page changes
})();
