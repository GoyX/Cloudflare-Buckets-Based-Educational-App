/*
 * Charts for the admin analytics pages: single-series SVG line charts drawn from the JSON
 * the page already carries. No library (CSP allows only our own scripts).
 *
 * Point at, tap or arrow through a chart to read a value; the range and measure switches
 * redraw without reloading. Dates run right to left like the rest of the page; positions
 * inside a lecture run left to right like the player.
 */
(function () {
  "use strict";

  var source = document.getElementById("analytics-data");
  if (!source) return;
  var data;
  try {
    data = JSON.parse(source.textContent);
  } catch (e) {
    return;
  }

  var NS = "http://www.w3.org/2000/svg";
  var HEIGHT = 220;
  var number = new Intl.NumberFormat("ar-IQ-u-nu-latn", { maximumFractionDigits: 2 });
  var dateText = new Intl.DateTimeFormat("ar-IQ-u-nu-latn", { day: "numeric", month: "short", timeZone: "UTC" });
  var day = function (iso) { return dateText.format(new Date(iso + "T00:00:00Z")); };
  var clock = function (seconds) {
    var s = Math.max(0, Math.round(seconds));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    return (h ? h + ":" + ("0" + m).slice(-2) : m) + ":" + ("0" + (s % 60)).slice(-2);
  };
  var duration = function (seconds) {
    var minutes = Math.round(seconds / 60);
    if (!minutes) return seconds ? "أقل من دقيقة" : "0 د";
    var h = Math.floor(minutes / 60);
    return h ? h + " س " + (minutes % 60) + " د" : minutes + " د";
  };

  var el = function (name, attrs, parent) {
    var node = document.createElementNS(NS, name);
    for (var key in attrs) node.setAttribute(key, attrs[key]);
    if (parent) parent.appendChild(node);
    return node;
  };
  var html = function (tag, cls, text, parent) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  };

  /** A round number at or above `max`, and the step between grid lines. */
  var scaleFor = function (max) {
    if (max <= 0) return { top: 4, step: 1 };
    var rough = max / 4;
    var power = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
    var step = [1, 2, 2.5, 5, 10].map(function (f) { return f * power; }).filter(function (s) { return s >= rough; })[0];
    if (max >= 4) step = Math.max(1, Math.ceil(step));
    return { top: Math.ceil(max / step) * step, step: step };
  };

  var range = 30;
  var charts = [];

  /** What a chart shows right now: its points, their labels and the unit. */
  var read = function (chart) {
    var key = chart.node.getAttribute("data-series");
    var unit = chart.node.getAttribute("data-unit") || "";
    if (chart.kind === "lecture") {
      var values = data[key] || [];
      var part = (data.lecture.duration || 0) / (values.length || 1);
      return { values: values, unit: unit, rtl: false, label: function (i) { return clock(i * part); }, head: "الموضع" };
    }
    var series = (chart.node.hasAttribute("data-activity") ? data.activity : data.series) || {};
    var days = chart.node.hasAttribute("data-activity") ? data.activity.days : data.days;
    var from = Math.max(0, days.length - range);
    return { values: (series[key] || []).slice(from), unit: unit, rtl: true, label: function (i) { return day(days[from + i]); }, head: "اليوم" };
  };

  var draw = function (chart) {
    var view = read(chart);
    var values = view.values;
    var width = Math.max(240, chart.plot.clientWidth || 600);
    var scale = scaleFor(Math.max.apply(null, values.concat(0)));
    var pad = { side: 40, far: 8, top: 10, bottom: 26 };
    var inner = width - pad.side - pad.far;
    var floor = HEIGHT - pad.bottom;
    var x = function (i) {
      var ratio = values.length > 1 ? i / (values.length - 1) : 0.5;
      return view.rtl ? pad.far + inner * (1 - ratio) : pad.side + inner * ratio;
    };
    var y = function (v) { return floor - (v / scale.top) * (floor - pad.top); };

    chart.plot.textContent = "";
    var title = chart.node.getAttribute("data-title") || "";
    var svg = el("svg", { width: width, height: HEIGHT, viewBox: "0 0 " + width + " " + HEIGHT, role: "img", "aria-label": title, tabindex: "0", class: "chart-svg" }, chart.plot);
    for (var tick = 0; tick <= scale.top + 1e-9; tick += scale.step) {
      el("line", { x1: view.rtl ? pad.far : pad.side, x2: view.rtl ? width - pad.side : width - pad.far, y1: y(tick), y2: y(tick), class: "chart-grid" }, svg);
      el("text", { x: view.rtl ? width - 4 : 4, y: y(tick) + 4, "text-anchor": view.rtl ? "end" : "start", class: "chart-tick" }, svg).textContent = number.format(tick);
    }
    var marks = values.length > 2 ? [0, Math.floor((values.length - 1) / 2), values.length - 1] : values.map(function (v, i) { return i; });
    marks.forEach(function (i) {
      // Anchored inwards at both ends so the first and last label stay inside the box.
      var at = x(i) < width * 0.2 ? "start" : x(i) > width * 0.8 ? "end" : "middle";
      var label = el("text", { x: x(i), y: HEIGHT - 6, "text-anchor": at, class: "chart-tick" }, svg);
      label.textContent = view.label(i);
    });

    if (values.length) {
      var line = values.map(function (v, i) { return (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1); }).join("");
      el("path", { d: line + "L" + x(values.length - 1).toFixed(1) + " " + floor + "L" + x(0).toFixed(1) + " " + floor + "Z", class: "chart-area" }, svg);
      el("path", { d: line, class: "chart-line" }, svg);
      if (values.length === 1) el("circle", { cx: x(0), cy: y(values[0]), r: 4, class: "chart-dot" }, svg);
    }

    var cross = el("line", { y1: pad.top, y2: floor, class: "chart-cross", visibility: "hidden" }, svg);
    var dot = el("circle", { r: 4.5, class: "chart-dot", visibility: "hidden" }, svg);
    var tip = html("div", "chart-tip", undefined, chart.plot);
    tip.hidden = true;
    tip.setAttribute("dir", "rtl");
    var strong = html("strong", "num", "", tip);
    var small = html("span", "", "", tip);
    var current = -1;
    var show = function (i) {
      if (!values.length) return;
      current = Math.max(0, Math.min(values.length - 1, i));
      var px = x(current);
      var py = y(values[current]);
      cross.setAttribute("x1", px);
      cross.setAttribute("x2", px);
      dot.setAttribute("cx", px);
      dot.setAttribute("cy", py);
      cross.setAttribute("visibility", "visible");
      dot.setAttribute("visibility", "visible");
      strong.textContent = number.format(values[current]) + (view.unit ? " " + view.unit : "");
      small.textContent = view.label(current);
      tip.hidden = false;
      var half = tip.offsetWidth / 2;
      tip.style.left = Math.max(0, Math.min(width - tip.offsetWidth, px - half)) + "px";
      tip.style.top = Math.max(0, py - tip.offsetHeight - 12) + "px";
    };
    var hide = function () {
      current = -1;
      tip.hidden = true;
      cross.setAttribute("visibility", "hidden");
      dot.setAttribute("visibility", "hidden");
    };
    var point = function (event) {
      var box = svg.getBoundingClientRect();
      var ratio = (event.clientX - box.left - (view.rtl ? pad.far : pad.side)) / inner;
      if (view.rtl) ratio = 1 - ratio;
      show(Math.round(ratio * (values.length - 1)));
    };
    svg.addEventListener("pointermove", point);
    svg.addEventListener("pointerdown", point);
    svg.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") hide(); });
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", function (e) {
      var step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      if (!step) return;
      e.preventDefault();
      if (view.rtl) step = -step;
      show(current < 0 ? values.length - 1 : current + step);
    });

    if (chart.table) {
      chart.table.textContent = "";
      var head = html("tr", "", undefined, html("thead", "", undefined, chart.table));
      html("th", "", view.head, head);
      html("th", "", title, head);
      var body = html("tbody", "", undefined, chart.table);
      values.forEach(function (v, i) {
        var row = html("tr", "", undefined, body);
        html("td", "", view.label(i), row);
        html("td", "num", number.format(v) + (view.unit ? " " + view.unit : ""), row);
      });
    }
  };

  Array.prototype.forEach.call(document.querySelectorAll("[data-chart]"), function (node) {
    var details = html("details", "chart-data");
    html("summary", "small faint", "عرض الأرقام", details);
    var table = html("table", "", undefined, details);
    var plot = html("div", "chart-plot", undefined, node);
    plot.setAttribute("dir", "ltr");
    node.appendChild(details);
    var chart = { node: node, plot: plot, table: table, kind: node.getAttribute("data-chart") };
    charts.push(chart);
  });
  var redraw = function () { charts.forEach(draw); };

  /* ----- the numbers above the charts follow the chosen range ----- */
  var totals = function () {
    if (!data.totals) return;
    var now = data.totals[range];
    Array.prototype.forEach.call(document.querySelectorAll("[data-total]"), function (node) {
      var key = node.getAttribute("data-total");
      var value = now[key];
      node.textContent = key === "watchSeconds" ? duration(value) : number.format(value);
      var change = document.querySelector('[data-change="' + key + '"]');
      if (!change) return;
      var before = now.before[key];
      var diff = before ? Math.round(((value - before) / before) * 100) : null;
      change.textContent = diff === null ? "لا مقارنة بعد" : (diff > 0 ? "▲ " : diff < 0 ? "▼ " : "") + Math.abs(diff) + "% عن الفترة السابقة";
      change.setAttribute("data-trend", diff > 0 ? "up" : diff < 0 ? "down" : "same");
    });
  };

  document.addEventListener("change", function (event) {
    var input = event.target;
    if (input.name === "range") {
      range = Number(input.value) || 30;
      totals();
      redraw();
    } else if (input.name === "measure") {
      var chart = input.closest("[data-measures]").querySelector("[data-chart]");
      chart.setAttribute("data-series", input.value);
      chart.setAttribute("data-unit", input.getAttribute("data-unit") || "");
      chart.setAttribute("data-title", input.getAttribute("data-title") || "");
      charts.forEach(function (c) { if (c.node === chart) draw(c); });
    }
  });

  var width = 0;
  if ("ResizeObserver" in window) {
    var main = document.getElementById("main");
    new ResizeObserver(function () {
      if (main.clientWidth !== width) {
        width = main.clientWidth;
        redraw();
      }
    }).observe(main);
  }
  totals();
  redraw();
})();
