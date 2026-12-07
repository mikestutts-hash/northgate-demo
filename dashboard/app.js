(function () {
  var C = window.CONFIG || {};
  var demo = !C.SUPABASE_URL;
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var LABEL = {
    missed_call: "Missed call", textback_sent: "Text-back sent", lead_captured: "Lead captured",
    appointment_booked: "Appointment booked", ai_call_handled: "AI call handled",
    review_request_sent: "Review request sent", reminder_sent: "Reminder sent"
  };
  var DAY = 86400000;
  var sb = null;
  var S = { clients: [], events: [], prev: [], billing: {}, clientId: "all", days: 30, isAdmin: true, report: false, fixedClient: null };

  function demoData() {
    var seed = 7;
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    var clients = [
      { id: "c1", name: "Gateway Plumbing", avg_job_value: 450 },
      { id: "c2", name: "Arch HVAC", avg_job_value: 600 },
      { id: "c3", name: "Riverfront Dental", avg_job_value: 250 },
      { id: "c4", name: "Lindell Roofing", avg_job_value: 1500 }
    ];
    var billing = {
      c1: { plan: "Growth", monthly_price: 497, est_cost: 35 },
      c2: { plan: "Pro", monthly_price: 797, est_cost: 105 },
      c3: { plan: "Starter", monthly_price: 297, est_cost: 22 },
      c4: { plan: "Growth", monthly_price: 497, est_cost: 35 }
    };
    var events = [], now = Date.now(), n = 0;
    function add(cid, type, t, summary) {
      events.push({ id: "e" + (n++), client_id: cid, type: type, created_at: new Date(t).toISOString(),
        phone: "(314) 555-" + String(1000 + Math.floor(rnd() * 8999)), summary: summary });
    }
    clients.forEach(function (c, i) {
      for (var d = (c.id === "c4" ? 9 : 0); d < 180; d++) {
        var missed = Math.floor(rnd() * (3 + i));
        if (c.id === "c3" && d < 7) missed = Math.floor(missed / 3);
        for (var k = 0; k < missed; k++) {
          var t = now - d * DAY - Math.floor(rnd() * 12) * 3600000 - 60000;
          add(c.id, "missed_call", t, "Caller did not reach the front desk");
          add(c.id, "textback_sent", t + 20000, "Automatic text sent in " + (12 + Math.floor(rnd() * 25)) + " seconds");
          if (rnd() < 0.5) {
            add(c.id, "lead_captured", t + 600000, "Customer replied and asked for a quote");
            if (rnd() < 0.55) add(c.id, "appointment_booked", t + 3600000, "Booked an on-site estimate");
          }
        }
        if (rnd() < 0.4) add(c.id, "ai_call_handled", now - d * DAY - 1800000, "AI receptionist answered after hours");
        if (rnd() < 0.35) add(c.id, "review_request_sent", now - d * DAY - 7200000, "Asked a customer for a Google review");
        if (rnd() < 0.3) add(c.id, "reminder_sent", now - d * DAY - 5400000, "Appointment reminder sent");
      }
    });
    return { clients: clients, events: events, billing: billing };
  }

  function split(all) {
    var now = Date.now(), cut = now - S.days * DAY;
    S.events = all.filter(function (e) { return new Date(e.created_at).getTime() >= cut; });
    S.prev = all.filter(function (e) { return new Date(e.created_at).getTime() < cut; });
  }

  function fetchAll(make) {
    var rows = [], page = 0;
    function next() {
      return make().range(page * 1000, page * 1000 + 999).then(function (r) {
        if (r.error) throw r.error;
        rows = rows.concat(r.data || []);
        if ((r.data || []).length === 1000 && ++page < 30) return next();
        return rows;
      });
    }
    return next();
  }

  function loadData() {
    if (demo) {
      var d = S.demo || (S.demo = demoData());
      var since = Date.now() - 2 * S.days * DAY;
      S.clients = d.clients; S.billing = d.billing;
      split(d.events.filter(function (e) {
        return new Date(e.created_at).getTime() >= since && (S.clientId === "all" || e.client_id === S.clientId);
      }));
      return Promise.resolve();
    }
    var since2 = new Date(Date.now() - 2 * S.days * DAY).toISOString();
    var evP = fetchAll(function () {
      var q = sb.from("events").select("*").gte("created_at", since2).order("created_at", { ascending: false });
      return S.clientId !== "all" ? q.eq("client_id", S.clientId) : q;
    });
    var billP = S.isAdmin ? sb.from("client_billing").select("*") : Promise.resolve({ data: [] });
    return Promise.all([sb.from("clients").select("*").order("name"), evP, billP]).then(function (r) {
      if (r[0].error) throw r[0].error;
      S.clients = r[0].data || [];
      S.billing = {};
      ((r[2] && r[2].data) || []).forEach(function (b) { S.billing[b.client_id] = b; });
      split(r[1]);
    });
  }

  function clientById(id) { return S.clients.filter(function (c) { return c.id === id; })[0]; }
  function count(list, type) { return list.filter(function (e) { return e.type === type; }).length; }
  function money(n) { return "$" + Math.round(n).toLocaleString("en-US"); }

  function revenue(list) {
    var t = 0;
    list.forEach(function (e) {
      if (e.type === "appointment_booked") { var c = clientById(e.client_id); t += c ? Number(c.avg_job_value) || 0 : 0; }
    });
    return t;
  }

  function trend(cur, prev, neutral) {
    if (!prev && !cur) return "";
    if (!prev) return '<div class="tr flat">new this period</div>';
    var pct = Math.round((cur - prev) / prev * 100);
    if (pct === 0) return '<div class="tr flat">no change vs previous</div>';
    var cls = neutral ? "flat" : (pct > 0 ? "up" : "down");
    return '<div class="tr ' + cls + '">' + (pct > 0 ? "&#9650; " : "&#9660; ") + Math.abs(pct) + "% vs previous</div>";
  }

  function kpis() {
    var ev = S.events, pv = S.prev;
    function c(t) { return [count(ev, t), trend(count(ev, t), count(pv, t), t === "missed_call")]; }
    var rev = revenue(ev);
    var items = [
      ["Missed calls"].concat(c("missed_call"), [""]),
      ["Texts sent"].concat(c("textback_sent"), [""]),
      ["Leads captured"].concat(c("lead_captured"), [""]),
      ["Appointments"].concat(c("appointment_booked"), [""]),
      ["AI calls handled"].concat(c("ai_call_handled"), [""]),
      ["Review requests"].concat(c("review_request_sent"), [""]),
      ["Reminders sent"].concat(c("reminder_sent"), [""]),
      ["Est. revenue", money(rev), trend(rev, revenue(pv)), "money"]
    ];
    $("#kpis").innerHTML = items.map(function (i) {
      return '<div class="card kpi ' + i[3] + '"><div class="n">' + esc(i[1]) + '</div><div class="l">' + esc(i[0]) + "</div>" + i[2] + "</div>";
    }).join("");
  }

  function funnel() {
    var m = count(S.events, "missed_call"), l = count(S.events, "lead_captured"), a = count(S.events, "appointment_booked");
    var max = Math.max(m, l, a, 1);
    function bar(label, v, color, note) {
      return '<div class="fn"><div class="fl"><span>' + label + "</span><b>" + v + (note ? " <em>" + note + "</em>" : "") + '</b></div><div class="ft"><div class="ff" style="width:' +
        Math.max(2, Math.round(v / max * 100)) + "%;background:" + color + '"></div></div></div>';
    }
    function pct(x, y) { return y ? Math.round(x / y * 100) + "% of previous step" : ""; }
    $("#funnel").innerHTML =     bar("Missed calls", m, "var(--c1)", "") + bar("Leads captured", l, "var(--c2)", pct(l, m)) +
          bar("Appointments booked", a, "var(--c3)", pct(a, l));
  }

  function health(cid) {
    var now = Date.now(), all = S.events.concat(S.prev), last = 0, before = 0;
    all.forEach(function (e) {
      if (e.client_id !== cid) return;
      var age = now - new Date(e.created_at).getTime();
      if (age < 7 * DAY) last++; else if (age < 14 * DAY) before++;
    });
    if (!last && !before) return ["No data", "gray"];
    if (!last) return ["Quiet", "red"];
    if (before && last < before * 0.5) return ["Slowing", "amber"];
    return ["Healthy", "green"];
  }

  function bizStrip() {
    var ids = S.clients.map(function (c) { return c.id; }), mrr = 0, cost = 0, goal = Number(C.GOAL_MRR) || 150000;
    ids.forEach(function (id) { var b = S.billing[id]; if (b) { mrr += Number(b.monthly_price) || 0; cost += Number(b.est_cost) || 0; } });
    var margin = mrr ? Math.round((mrr - cost) / mrr * 100) : 0, pct = Math.min(100, mrr / goal * 100);
    $("#bizStrip").innerHTML = '<div class="biz"><div><div class="n">' + money(mrr) + '</div><div class="l">Monthly recurring revenue</div></div>' +
      '<div><div class="n">' + ids.length + '</div><div class="l">Clients</div></div>' +
      '<div><div class="n">' + margin + '%</div><div class="l">Est. margin (' + money(mrr - cost) + ')</div></div></div>' +
      '<div class="goal"><div class="gt"><div class="gf" style="width:' + pct.toFixed(1) + '%"></div></div>' +
      '<div class="note">' + pct.toFixed(1) + "% of your " + money(goal) + " / month goal</div></div>";
  }


  function chart() {
    var days = S.days, buckets = [], today = new Date(); today.setHours(0, 0, 0, 0);
    var start = today.getTime() - (days - 1) * DAY, i;
    for (i = 0; i < days; i++) buckets.push({ m: 0, l: 0, a: 0 });
    S.events.forEach(function (e) {
      var idx = Math.floor((new Date(e.created_at).getTime() - start) / DAY);
      if (idx < 0 || idx >= days) return;
      if (e.type === "missed_call") buckets[idx].m++;
      else if (e.type === "lead_captured") buckets[idx].l++;
      else if (e.type === "appointment_booked") buckets[idx].a++;
    });
    var max = 1;
    buckets.forEach(function (b) { max = Math.max(max, b.m, b.l, b.a); });
    var W = 600, H = 180, pad = 18, slot = (W - pad) / days, bw = Math.max(1, slot / 4), out = "";
    for (i = 0; i < 3; i++) {
      var y = H - 20 - (H - 40) * i / 2;
      out += '<line x1="' + pad + '" x2="' + W + '" y1="' + y + '" y2="' + y +       '" stroke="var(--line)"/>' +
              '<text x="0" y="' + (y + 4) + '" font-size="10" style="fill:var(--mute)">' + Math.round(max * i / 2) + "</text>";
    }
          var cols = [["m", "var(--c1)"], ["l", "var(--c2)"], ["a", "var(--c3)"]];
    buckets.forEach(function (b, k) {
      cols.forEach(function (c, j) {
        var h = (H - 40) * b[c[0]] / max;
        out += '<rect x="' + (pad + k * slot + j * bw).toFixed(1) + '" y="' + (H - 20 - h).toFixed(1) +
          '" width="' + (bw * 0.9).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="1" style="fill:' + c[1] + '"/>';
      });
    });
    var labelEvery = days > 30 ? 15 : 7;
    for (i = 0; i < days; i += labelEvery) {
      var d = new Date(start + i * DAY);
      out += '<text x="' + (pad + i * slot) + '" y="' + (H - 4) + '" font-size="10" style="fill:var(--mute)">' + (d.getMonth() + 1) + "/" + d.getDate() + "</text>";
    }
    $("#chart").innerHTML = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Daily activity chart">' + out + "</svg>";
  }

  function clientsTable() {
    var rows = S.clients.map(function (c) {
      var ev = S.events.filter(function (e) { return e.client_id === c.id; });
      var b = S.billing[c.id] || {}, h = health(c.id);
      return "<tr><td>" + esc(c.name) + '</td><td><span class="pill ' + h[1] + '">' + h[0] + "</span></td><td>" + esc(b.plan || "-") +
        "</td><td>" + (b.monthly_price ? money(b.monthly_price) : "-") + "</td><td>" + count(ev, "missed_call") +
        "</td><td>" + count(ev, "appointment_booked") + "</td><td>" + money(revenue(ev)) + "</td></tr>";
    }).join("");
    $("#clientsTable").innerHTML = "<tr><th>Client</th><th>Status</th><th>Plan</th><th>MRR</th><th>Missed</th><th>Booked</th><th>Est. revenue</th></tr>" +
      (rows || '<tr><td colspan="7">No clients yet.</td></tr>');
  }

  function eventsTable() {
    var list = S.events.slice().sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); }).slice(0, 25);
    var rows = list.map(function (e) {
      var c = clientById(e.client_id);
      return "<tr><td>" + esc(new Date(e.created_at).toLocaleString()) + "</td><td>" + esc(c ? c.name : "") + "</td><td>" +
        esc(LABEL[e.type] || e.type) + "</td><td>" + esc(e.phone || "") + '</td><td class="wrap">' + esc(e.summary || "") + "</td></tr>";
    }).join("");
    $("#eventsTable").innerHTML = "<tr><th>When</th><th>Client</th><th>Event</th><th>Phone</th><th>Details</th></tr>" +
      (rows || '<tr><td colspan="5">No activity in this period.</td></tr>');
  }

  function render() {
    var cs = $("#clientSel");
    var opts = (S.isAdmin ? '<option value="all">All clients</option>' : "") +
      S.clients.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + "</option>"; }).join("");
    cs.innerHTML = opts; cs.value = S.clientId;
    var showReport = S.report || !S.isAdmin;
    cs.classList.toggle("hidden", !S.isAdmin || S.report);
    $("#range").classList.toggle("hidden", false);
    $("#clientsBlock").classList.toggle("hidden", showReport || S.clientId !== "all");
    $("#bizStrip").classList.toggle("hidden", showReport || S.clientId !== "all" || !S.isAdmin);
    $("#reportBtn").classList.toggle("hidden", !S.isAdmin || S.clientId === "all");
    $("#reportBtn").textContent = S.report ? "Back to dashboard" : "Client report";
    var c = clientById(S.clientId);
    $("#title").textContent = showReport && c ? c.name + " - results for the last " + S.days + " days" : (c ? c.name : "All clients") + " - last " + S.days + " days";
    $("#printNote").textContent = showReport ? "Tip: use Print and choose Save as PDF to send this report to your client." : "";
    kpis(); funnel(); chart(); if (S.isAdmin) bizStrip(); clientsTable(); eventsTable();
  }

  function refresh() {
    return loadData().then(render).catch(function (e) { alert("Could not load data: " + (e.message || e)); });
  }

  function start() {
    $("#biz").textContent = C.BUSINESS_NAME || "Agent Dashboard";
    $("#app").classList.remove("hidden");
    $("#login").classList.add("hidden");
    $("#demoBadge").classList.toggle("hidden", !demo);
    $("#signOut").classList.toggle("hidden", demo);
    var h = location.hash.match(/^#(client|report)=([\w-]+)$/);
    if (h && S.isAdmin) { S.clientId = h[2]; S.report = h[1] === "report"; }
    refresh();
  }

  function afterLogin() {
    sb.auth.getUser().then(function (u) {
      var uid = u.data && u.data.user && u.data.user.id;
      if (!uid) return;
      return sb.from("profiles").select("*").eq("user_id", uid).maybeSingle().then(function (p) {
        var prof = p.data;
        if (!prof) { $("#loginErr").textContent = "No profile for this user yet. Add one in Supabase (see schema.sql)."; showLogin(); return; }
        S.isAdmin = prof.role === "admin";
        if (!S.isAdmin) { S.clientId = prof.client_id; S.report = true; }
        start();
      });
    });
  }

  function showLogin() {
    $("#app").classList.add("hidden");
    $("#login").classList.remove("hidden");
  }

  $("#clientSel").addEventListener("change", function (e) { S.clientId = e.target.value; refresh(); });
  $("#theme").value = document.documentElement.getAttribute("data-theme") || "carbon";
  $("#theme").addEventListener("change", function (e) {
    document.documentElement.setAttribute("data-theme", e.target.value);
    try { localStorage.setItem("theme", e.target.value); } catch (x) {}
  });
  $("#range").addEventListener("change", function (e) { S.days = Number(e.target.value); refresh(); });
  $("#reportBtn").addEventListener("click", function () { S.report = !S.report; render(); });
  $("#signOut").addEventListener("click", function () { sb.auth.signOut().then(function () { location.reload(); }); });
  $("#loginBtn").addEventListener("click", function () {
    $("#loginErr").textContent = "";
    sb.auth.signInWithPassword({ email: $("#email").value.trim(), password: $("#password").value }).then(function (r) {
      if (r.error) { $("#loginErr").textContent = r.error.message; return; }
      afterLogin();
    });
  });
  $("#password").addEventListener("keydown", function (e) { if (e.key === "Enter") $("#loginBtn").click(); });

  if (demo) { start(); }
  else if (!window.supabase) { showLogin(); $("#loginErr").textContent = "Could not load the Supabase library. Check your connection."; }
  else {
    sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
    sb.auth.getSession().then(function (r) { if (r.data && r.data.session) afterLogin(); else showLogin(); });
  }
})();
