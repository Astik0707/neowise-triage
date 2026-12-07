import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

// Exercise the page's actual submit handler with small DOM and fetch doubles.
function page() {
  const elements = new Map(
    ["form", "#message", "#status", "#result", "#topic", "#draft"].map((selector) => [
      selector, {
        textContent: "", hidden: true, attrs: new Map(), events: new Map(),
        addEventListener(name, fn) { this.events.set(name, fn); },
        setAttribute(name, value) { this.attrs.set(name, value); },
        removeAttribute(name) { this.attrs.delete(name); },
        focus() {},
      },
    ]),
  );
  const pending = [];
  runInNewContext(script, {
    document: { querySelector: (selector) => elements.get(selector) },
    AbortController,
    fetch: (_url, options) => new Promise((resolve, reject) =>
      pending.push({ resolve, reject, signal: options.signal })),
  });
  const form = elements.get("form");
  const input = elements.get("#message");
  return {
    elements, pending,
    submit(text) {
      input.value = text;
      return form.events.get("submit")({ preventDefault() {} });
    },
    reply(index, body, status = 200) {
      pending[index].resolve(Response.json(body, { status }));
    },
  };
}

const ready = (topic, draft) => ({ status: "ready", topic, draft });

test("страница очищает старый черновик, не трогая исходную заявку", async () => {
  const ui = page();
  const first = ui.submit("Где доставка?");
  ui.reply(0, ready("delivery", "Проверим адрес."));
  await first;
  assert.equal(ui.elements.get("#draft").textContent, "Проверим адрес.");

  const second = ui.submit("[empty-draft]");
  assert.equal(ui.elements.get("#draft").textContent, "");
  ui.reply(1, { status: "manual_review", topic: null, draft: null });
  await second;
  assert.equal(ui.elements.get("#result").hidden, true);
  assert.match(ui.elements.get("#status").textContent, /Нужен ручной разбор/);
  assert.equal(ui.elements.get("#message").value, "[empty-draft]");
});

test("запоздавший ответ не затирает более свежий результат", async () => {
  const ui = page();
  const first = ui.submit("Где доставка?");
  const second = ui.submit("Сколько стоит?");
  assert.equal(ui.pending[0].signal.aborted, true);
  ui.reply(1, ready("pricing", "Актуальный черновик"));
  await second;
  ui.reply(0, ready("delivery", "Устаревший черновик"));
  await first;
  assert.equal(ui.elements.get("#topic").textContent, "Цена");
  assert.equal(ui.elements.get("#draft").textContent, "Актуальный черновик");
});

test("пустой ввод не запускает запрос и очищает предыдущий результат", async () => {
  const ui = page();
  const first = ui.submit("Где доставка?");
  ui.reply(0, ready("delivery", "Проверим адрес."));
  await first;
  await ui.submit(" \n\t ");
  assert.equal(ui.pending.length, 1);
  assert.equal(ui.elements.get("#draft").textContent, "");
  assert.equal(ui.elements.get("#message").attrs.get("aria-invalid"), "true");
  assert.match(ui.elements.get("#status").textContent, /Введите текст заявки/);
});

test("сетевая ошибка переводит заявку на ручной разбор", async () => {
  const ui = page();
  const pending = ui.submit("Где доставка?");
  ui.pending[0].reject(new TypeError("Network error"));
  await pending;
  assert.match(ui.elements.get("#status").textContent, /Нужен ручной разбор/);
  assert.equal(ui.elements.get("#draft").textContent, "");
});
