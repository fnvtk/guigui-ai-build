/** Shown in the chat when an engine could not start the `agents` MCP server, a bot's only way to reach other bots. */
export const TEAM_TOOLS_FAILED = "此机器人的团队工具连接失败，本次无法联系其他机器人；下次发送消息时会重新连接。";

/** One MCP server's startup state, as Claude Code's `system/init` lists it in `mcp_servers` and
 * Codex's `mcpServer/startupStatus/updated` sends it: the `agents` server failed. */
export function teamToolsFailed(server: unknown): boolean {
  const record = server && typeof server === "object" ? server as { name?: unknown; status?: unknown } : null;
  return record?.name === "agents" && record.status === "failed";
}

/** The servers of `custom` that Claude Code's `system/init` `mcp_servers` lists as failed, for `session.started`. */
export function failedCustomMcp(servers: unknown, custom: Readonly<Record<string, unknown>> | undefined): { mcpFailed?: string[] } {
  if (!Array.isArray(servers) || !custom) return {};
  const failed = servers.flatMap((server) => {
    const record = server && typeof server === "object" ? server as { name?: unknown; status?: unknown } : null;
    return typeof record?.name === "string" && record.status === "failed" && Object.hasOwn(custom, record.name) ? [record.name] : [];
  });
  return failed.length ? { mcpFailed: failed } : {};
}
