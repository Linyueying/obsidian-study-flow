import { type App, requestUrl } from "obsidian";
import {
  type CatalogEntry,
  UserError,
  fail,
  decode,
  payload,
  instructions,
  looksSecret,
} from "./protocol";

const LOCAL = "studyflow-ai-service-v1";
const DEFAULT = {
  base: "https://api.openai.com/v1",
  model: "gpt-4.1-mini",
  id: "",
};
export const SERVICE = "/chat/completions";
interface SecretStore {
  getSecret(id: string): string | null;
  setSecret(id: string, value: string): void;
}

export function endpoint(raw: string) {
  const input = raw
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/chat\/completions$/, "");
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    fail("请填写完整的 HTTPS API 根地址。", "Enter an HTTPS base URL.");
  }
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !/^https:\/\/[a-zA-Z0-9.-]+(?::\d+)?(?:\/[a-zA-Z0-9._~-]+)*$/.test(input) ||
    /(?:^|\/)\.{1,2}(?:\/|$)/.test(input) ||
    looksSecret(input) ||
    input.length > 250
  )
    fail(
      "只支持 HTTPS 根地址，不得包含账号、密钥、参数或片段。",
      "Use an HTTPS base URL without credentials, queries or fragments.",
    );
  return u.origin + u.pathname.replace(/\/+$/, "");
}
function modelName(raw: string) {
  const m = raw.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/.test(m) || looksSecret(m))
    fail("请填写服务商提供的模型 ID。", "Enter a valid model ID.");
  return m;
}
function validKey(key: unknown): key is string {
  return typeof key === "string" && /^[\x21-\x7e]{8,500}$/.test(key);
}

export function createService(app: App) {
  let sessionKey = "",
    pending = false,
    alive = true,
    revision = 0;
  // SecretStorage is newer than the minimum Obsidian version.
  const store = (app as App & { secretStorage?: SecretStore }).secretStorage;
  const localPrefs =
    typeof app.saveLocalStorage === "function" &&
    typeof app.loadLocalStorage === "function";
  const rememberOK =
    localPrefs &&
    typeof store?.setSecret === "function" &&
    typeof store?.getSecret === "function";

  function loadService(): typeof DEFAULT {
    try {
      const saved = localPrefs ? app.loadLocalStorage(LOCAL) : null;
      if (saved?.version === 1) {
        const id =
          typeof saved.id === "string" &&
          /^studyflow-ai-[a-f0-9]{32}$/.test(saved.id)
            ? saved.id
            : "";
        return {
          base: endpoint(saved.base),
          model: modelName(saved.model),
          id,
        };
      }
    } catch {
      /* A damaged preference must never select a credential. */
    }
    return { ...DEFAULT };
  }
  let service = loadService();
  let clearing = false;
  function apiKey() {
    if (!alive || clearing) return "";
    if (sessionKey) return sessionKey;
    if (!service.id || !rememberOK) return "";
    try {
      const saved = JSON.parse(store.getSecret(service.id) || "null");
      if (
        saved?.service === "studyflow-ai" &&
        saved.base === service.base &&
        validKey(saved.key)
      )
        return saved.key;
    } catch {
      /* Require manual entry if unavailable. */
    }
    return "";
  }

  function clearKey() {
    const id = service.id;
    revision++;
    sessionKey = "";
    // Keep the handle available for a retry, but stop using it immediately.
    clearing = true;
    if (id) {
      if (!rememberOK) fail("密钥存储不可用。", "Secret storage unavailable.");
      store.setSecret(id, "");
    }
    service = { ...service, id: "" };
    clearing = false;
    if (localPrefs) app.saveLocalStorage(LOCAL, null);
  }

  function saveService(
    base: string,
    model: string,
    input: string,
    remember: boolean,
  ) {
    base = endpoint(base);
    model = modelName(model);
    const old = apiKey();
    const key = input.trim() || (base === service.base ? old : "");
    if (!validKey(key))
      fail(
        "请输入有效的 API Key。更换地址必须重新填写密钥。",
        "Enter a valid API key. Re-enter it when switching endpoints.",
      );
    if ([old, key].some((k) => k && (base.includes(k) || model.includes(k))))
      fail(
        "密钥只能填写在 API Key 栏。",
        "Enter the key in the API key field only.",
      );
    if (remember && !rememberOK)
      fail(
        "不支持密钥存储，请仅本次使用。",
        "Secret storage unavailable. Use a session key.",
      );
    let id = "";
    if (remember && rememberOK) {
      id =
        service.id ||
        "studyflow-ai-" +
          Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
            n.toString(16).padStart(2, "0"),
          ).join("");
    }
    // Persist the handle first so a failed preference write cannot orphan a new secret.
    const next = { base, model, id };
    if (localPrefs) app.saveLocalStorage(LOCAL, { version: 1, ...next });
    try {
      if (remember && rememberOK) {
        // Bind to the approved endpoint even if local preferences are later edited.
        store.setSecret(
          id,
          JSON.stringify({ service: "studyflow-ai", base, key }),
        );
      } else if (service.id && rememberOK) store.setSecret(service.id, "");
    } catch {
      if (localPrefs) app.saveLocalStorage(LOCAL, { version: 1, ...service });
      fail(
        "无法更新密钥，请检查 Obsidian 密钥存储。",
        "Unable to update Obsidian secret storage.",
      );
    }
    sessionKey = remember ? "" : key;
    service = next;
    clearing = false;
    revision++;
  }
  function checkSensitive(...values: string[]) {
    const key = apiKey();
    if (key && values.some((s) => s.includes(key)))
      fail(
        "检测到当前密钥，操作已取消。",
        "The current key was found in the content. Operation cancelled.",
      );
  }

  async function analyze(
    text: string,
    names: CatalogEntry[] | undefined,
    zh: boolean,
  ) {
    if (pending)
      fail("已有请求在处理中。", "A request is already in progress.");
    const key = apiKey();
    if (!key) fail("请先在 AI 设置中填写密钥。", "Enter an API key first.");
    const body = payload(text, names);
    checkSensitive(text, body);
    const rev = revision;
    const params = {
      url: endpoint(service.base) + SERVICE,
      method: "POST",
      throw: false,
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: modelName(service.model),
        stream: false,
        messages: [
          { role: "system", content: instructions(zh) },
          { role: "user", content: body },
        ],
      }),
    };
    pending = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        requestUrl(params),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new UserError(
                  "已等待 60 秒。不会自动重试，服务商可能仍在处理。",
                  "Timed out after 60s. The provider may still be processing. No automatic retry.",
                ),
              ),
            60000,
          );
        }),
      ]);
      if (!alive || rev !== revision)
        fail(
          "配置已变更，已忽略旧回复。",
          "Settings changed. Discarded the response.",
        );
      if ([401, 403].includes(result.status))
        fail(
          "服务拒绝访问。请核对密钥和模型权限。",
          "Check the API key and model permissions.",
        );
      if (result.status === 429)
        fail(
          "服务限流或余额不足。请稍后手动重试。",
          "Rate limit or quota exceeded. Try again later.",
        );
      if (result.status < 200 || result.status >= 300)
        fail(
          "请核对地址和模型。HTTP " + Number(result.status),
          "Check endpoint and model. HTTP " + Number(result.status),
        );
      const answer = result.json?.choices?.[0]?.message?.content;
      if (typeof answer === "string") checkSensitive(answer);
      const suggestion = decode(answer);
      checkSensitive(JSON.stringify(suggestion));
      return suggestion;
    } catch (e) {
      if (e instanceof UserError) throw e;
      fail(
        "连接失败或响应格式不兼容。请检查网络和 API 地址。",
        "Connection failed or incompatible response. Check the API URL.",
      );
    } finally {
      clearTimeout(timer);
      pending = false;
    }
  }

  return {
    get settings() {
      return { ...service, revision, hasKey: !!apiKey() };
    },
    rememberOK,
    saveService,
    clearKey,
    analyze,
    checkSensitive,
    dispose() {
      alive = false;
      revision++;
      sessionKey = "";
    },
  };
}
