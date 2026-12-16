import { redactSecretsInText } from "../../shared/redact";

const EXACT_MESSAGES: Record<string, string> = {
  "MCP server could not start; check its command and installation": "MCP 服务启动失败，请检查服务命令和安装；本次不会重复盲目重试。",
  "MCP server exited before the session closed": "MCP 服务在会话结束前退出了，请检查服务日志后再重试。",
  "MCP server input closed": "MCP 服务输入通道已关闭，请检查服务是否正常运行。",
  "Service temporarily unavailable": "服务暂时不可用，请检查服务状态或稍后重试。",
};

export function localizeUserFacingError(raw: string): string {
  const text = redactSecretsInText(raw.trim());
  if (!text) return text;
  const exact = EXACT_MESSAGES[text];
  if (exact) return exact;
  if (/^MCP server startup timed out\b/i.test(text) || /^MCP startup timed out\b/i.test(text)) return "MCP 服务启动超时，尚未执行工具操作，请检查服务状态后重试。";
  if (/^MCP request timed out\b/i.test(text)) return "MCP 请求超时，执行结果可能未知。请先查看当前操作状态或回执，确认没有产生副作用后再重试。";
  if (/^Failed after one automatic retry:\s*/i.test(text)) return `自动重试一次后仍未完成：${localizeUserFacingError(text.replace(/^Failed after one automatic retry:\s*/i, ""))}`;
  if (/Concurrency limit exceeded for (?:account|user)/i.test(text)) return "当前并发请求已达到服务限制，系统会等待队列空闲后再继续；请勿重复点击。若持续超过 1 分钟，请检查模型服务状态。";
  if (/OpenMausBot restarted while this routine was running/i.test(text)) return "乖乖AI在任务执行期间重启，任务未完成，请重新运行。";
  if (/^MCP transport failed; execution outcome may be uncertain$/i.test(text)) return "MCP 传输失败，执行结果可能未知。请先查看当前操作状态或回执，再决定是否重试。";
  if (/^MCP tool returned invalid content; execution outcome may be uncertain$/i.test(text)) return "MCP 工具返回了无效内容，执行结果可能未知。请先查看当前操作状态或回执。";
  if (/unsupported MCP content item/i.test(text)) return text.replace(/unsupported MCP content item\(s\) omitted/i, "个不支持的 MCP 内容项已省略").replace(/The operation may have taken effect, but its full result cannot be represented; inspect its state before retrying/i, "操作可能已经生效，但无法显示完整结果；请先检查状态再重试");
  if (/^No API key\s*[—-]\s*open Settings\s*[→>]\s*API keys\.?$/i.test(text)) return "未设置 API 密钥，请打开“设置 → API 密钥”完成配置。";
  if (/^No (.+?) API key\s*[—-]\s*open Settings\s*[→>]\s*API keys\.?$/i.test(text)) {
    return `未设置 API 密钥，请打开“设置 → API 密钥”配置${text.match(/^No (.+?) API key/i)?.[1] ?? "对应服务"}。`;
  }
  if (/\b(?:upstream|上游) HTTP 503\b/i.test(text) || /service temporarily unavailable/i.test(text)) {
    return "上游 AI 服务暂时不可用（503），系统已自动重试；请稍后再试，若持续出现请检查服务端状态。";
  }
  if (/provider returned an empty response/i.test(text)) return "模型服务返回空响应，系统已自动重试；请检查模型连接和服务状态后再试。";
  if (/^Grok is not signed in to your grok\.com account\b/i.test(text)) return "Grok 尚未登录 grok.com 账号，请在模型设置中选择“登录 Grok”。";
  if (/ERR_SOCKS_CONNECTION_FAILED/i.test(text)) return "内置浏览器无法连接代理服务，当前不能打开网页。请先检查虚拟机网络和代理服务状态，恢复连接后再继续原任务。";
  if (/^The bot with id .+ is no longer available — call list_bots/i.test(text)) return "指定队友当前不可用。请先查看可联系的队友列表，再选择有效对象。";
  if (/^No bot with id or name .+ call list_bots/i.test(text)) return "没有找到指定队友。请从可联系的队友列表中选择准确对象。";
  if (/^\d+ reachable teammates are named .+ call list_bots/i.test(text)) return "存在多个同名队友，无法确定派给谁。请从可联系的队友列表中选择准确对象。";
  if (/OpenMausBot can't use this computer yet/i.test(text)) return text
    .replace(/OpenMausBot can't use this computer yet\s*[—-]\s*/i, "乖乖AI 暂时无法使用这台电脑：")
    .replace(/OpenMausBot/gi, "乖乖AI")
    .replace(/make sure 乖乖AI has the permissions it asks for, then restart it/i, "请确认乖乖AI已获得所需权限，然后重启乖乖AI。")
    .replace(/embedded host failed:/i, "内置电脑驱动启动失败：")
    .replace(/Relaunch 乖乖AI after granting any missing macOS permission\./i, "补齐缺少的 macOS 权限后，请重启乖乖AI。" );
  if (/coordinate_bots could not confirm dispatch/i.test(text) || /agents_coordinate_bots/i.test(text) || /机器人协作分派/.test(text)) return "机器人协作分派未确认成功。请先核对任务状态、回执或现有分派，再用可达的成员 ID 重试，避免重复派单。";
  if (/MCP request failed; inspect the configured integration/i.test(text)) return "MCP 请求失败，请检查已配置的插件连接和服务状态。";
  if (/the bot's reply isn't proof/i.test(text)) {
    const detail = text
      .replace(/Stopped because the tool calls? (.+?) failed\./i, (_match, tool: string) => `失败步骤：${tool} 调用失败。`)
      .replace(/The bot's reply isn't proof the work was done; the failed step shows the error\./i, "")
      .replace(/fangshitong_source_[a-z0-9_]+/gi, "房市通数据工具")
      .replace(/agents_session_search/g, "历史对话查询")
      .replace(/agents_trigger_info/g, "定时任务查询")
      .replace(/agents_select_computer/g, "选择工作电脑")
      .replace(/agents_coordinate_bots/g, "机器人协作分派")
      .replace(/agents_skill_manage/g, "管理技能")
      .replace(/\bAPI key\b/gi, "API 密钥")
      .replace(/\s+/g, " ")
      .trim();
    return `当前步骤尚未完成。${detail || "请先查看失败步骤。"} 请按失败信息处理后再继续；执行结果未知时先核对状态，避免重复提交。`;
  }
  if (/^MCP server could not start\b/i.test(text)) return `MCP 服务启动失败：${text.slice("MCP server could not start".length).replace(/^[:;\s]+/, "") || "请检查服务命令和安装。"}`;
  return text
    .replace(/fangshitong_source_[a-z0-9_]+/gi, "房市通数据工具")
    .replace(/agents_session_search/g, "历史对话查询")
    .replace(/agents_trigger_info/g, "定时任务查询")
    .replace(/agents_trigger/g, "定时任务")
    .replace(/The bot's reply isn't proof the work was done; the failed step shows the error\./i, "当前步骤尚未完成，请查看失败步骤的具体结果。")
    .replace(/Check it in the Screen panel\.?/gi, "请在“屏幕”面板中检查。")
    .replace(/Stopped because the tool calls? /i, "任务已停止，原因是工具调用")
    .replace(/ failed\.?$/i, "失败。" );
}
