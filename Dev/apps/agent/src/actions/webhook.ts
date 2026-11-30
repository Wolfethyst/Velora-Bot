function isAllowedWebhookUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;

  const host = parsed.hostname;
  // Block private / loopback / link-local ranges
  if (
    host === "localhost" ||
    host.startsWith("127.") ||
    host === "[::1]" ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.endsWith(".local") ||
    host === "0.0.0.0"
  ) {
    return false;
  }
  return true;
}

export async function fireWebhook(url: string, payload: unknown): Promise<void> {
  if (!isAllowedWebhookUrl(url)) {
    throw new Error(`Webhook URL blocked by security policy: ${url}`);
  }
  await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
}
