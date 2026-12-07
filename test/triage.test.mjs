import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { performance } from "node:perf_hooks";
import { createTriageServer } from "../server.mjs";

const server = createTriageServer();
let endpoint;
const manualReview = { status: "manual_review", topic: null, draft: null };

before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  endpoint = `http://127.0.0.1:${server.address().port}/api/triage`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) =>
    error ? reject(error) : resolve()));
});

async function triage(body) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  assert.match(response.headers.get("content-type"), /^application\/json\b/);
  return [response.status, await response.json()];
}

test("валидная заявка возвращает тему и черновик", async () => {
  const [httpStatus, result] = await triage(JSON.stringify({ text: "  Где моя доставка?  " }));
  assert.equal(httpStatus, 200);
  assert.deepEqual(result, {
    status: "ready",
    topic: "delivery",
    draft: "Спасибо за обращение. Уточним детали заявки.",
  });
});

test("битый JSON, отсутствующий, нестроковый и пустой текст дают HTTP 400", async () => {
  for (const body of ["", "{", "null", "{}", '{"text":null}', '{"text":42}',
    '{"text":[]}', '{"text":""}', JSON.stringify({ text: " \n\t " })]) {
    assert.deepEqual(await triage(body), [400, { status: "invalid_input" }], body);
  }
});

for (const marker of ["error", "bad-json", "bad-topic", "empty-draft"]) {
  test(`[${marker}] даёт ручной разбор без частичного черновика`, async () => {
    assert.deepEqual(await triage(JSON.stringify({ text: `[${marker}]` })),
      [200, manualReview]);
  });
}

test("[timeout] переводит заявку на ручной разбор, не ожидая 1200 мс", async () => {
  const started = performance.now();
  assert.deepEqual(await triage(JSON.stringify({ text: "[timeout]" })), [200, manualReview]);
  const elapsed = performance.now() - started;
  // Допуск на планирование и HTTP, но результат должен прийти раньше ответа имитатора.
  assert.ok(elapsed < 1_000, `HTTP запрос занял ${Math.round(elapsed)} мс`);
});
