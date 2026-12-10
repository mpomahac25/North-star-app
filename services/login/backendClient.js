function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value)
    throw new Error(`${name} is required to reach the auth persistence API.`);
  return value;
}

export async function requestBackend(path, { method = "GET", body, sessionToken, timeout = 5000 } = {}) {
  const backendUrl = requiredEnvironment("BACKEND_URL");
  const headers = { accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (sessionToken) headers["x-session-token"] = sessionToken;

  const response = await fetch(new URL(path, backendUrl), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (response.status === 204) return null;

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof data?.error === "string"
        ? data.error
        : data?.error?.message || "Auth persistence backend request failed.";
    const error = new Error(message);
    error.status = response.status;
    error.publicCode = data?.code || data?.error?.code;
    throw error;
  }
  return data;
}
